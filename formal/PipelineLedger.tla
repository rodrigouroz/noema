--------------------------- MODULE PipelineLedger ---------------------------
EXTENDS Naturals, Sequences, FiniteSets

CONSTANTS
  Workers,
  Horizon,
  Window,
  TotalCap,
  BgCap,
  LeaseTTL,
  MaxAttempts,
  MaxTokens,
  MaxClusterVer,
  MaxLog,
  FenceLegacy

VARIABLES
  now,
  liveReqs,
  bgReqs,
  migPhase,
  legacyClaimAfterCutover,
  nextToken,
  jobStatus,
  jobToken,
  jobLeaseUntil,
  jobAttempts,
  jobNextRetry,
  worker,
  zombieWrite,
  clusterVer,
  members,
  storyDirty,
  storyStatus,
  storyVer,
  storyMembers,
  nsStatus,
  logCount,
  nsBuilt,
  nsChecked,
  nsWatermark,
  flippedLog,
  flippedBuilt,
  flippedChecked,
  flippedWatermark,
  cardJobStatus,
  cardJobOwner,
  cardJobToken,
  cardJobAttempts,
  articleCardStatus,
  embedStatus,
  embedOwner,
  embedToken,
  embedAttempts,
  assignStatus,
  assignOwner,
  assignToken,
  assignCount,
  clusterAssigned,
  storyJobStatus,
  chainNextToken

baseVars == <<
  now, liveReqs, bgReqs, migPhase, legacyClaimAfterCutover,
  nextToken, jobStatus, jobToken, jobLeaseUntil, jobAttempts, jobNextRetry,
  worker, zombieWrite,
  clusterVer, members, storyDirty, storyStatus, storyVer, storyMembers,
  nsStatus, logCount, nsBuilt, nsChecked, nsWatermark,
  flippedLog, flippedBuilt, flippedChecked, flippedWatermark
>>

cardVars == <<
  cardJobStatus, cardJobOwner, cardJobToken, cardJobAttempts, articleCardStatus
>>

chainVars == <<
  cardJobStatus, cardJobOwner, cardJobToken, cardJobAttempts, articleCardStatus,
  embedStatus, embedOwner, embedToken, embedAttempts,
  assignStatus, assignOwner, assignToken, assignCount,
  clusterAssigned, storyJobStatus, chainNextToken
>>

vars == <<
  now, liveReqs, bgReqs, migPhase, legacyClaimAfterCutover,
  nextToken, jobStatus, jobToken, jobLeaseUntil, jobAttempts, jobNextRetry,
  worker, zombieWrite,
  clusterVer, members, storyDirty, storyStatus, storyVer, storyMembers,
  nsStatus, logCount, nsBuilt, nsChecked, nsWatermark,
  flippedLog, flippedBuilt, flippedChecked, flippedWatermark,
  cardJobStatus, cardJobOwner, cardJobToken, cardJobAttempts, articleCardStatus,
  embedStatus, embedOwner, embedToken, embedAttempts,
  assignStatus, assignOwner, assignToken, assignCount,
  clusterAssigned, storyJobStatus, chainNextToken
>>

Items == {1, 2}
Cards == {1, 2}
IdleWorker == [kind |-> "none", token |-> 0, phase |-> "idle", readVer |-> 0, readMembers |-> {}]

Recent(log) == Cardinality({i \in 1..Len(log) : log[i] + Window > now})
Prune(log, t) == SelectSeq(log, LAMBDA x : x + Window > t)

JobDue ==
  \/ (jobStatus = "pending" /\ now >= jobNextRetry)
  \/ (jobStatus = "leased" /\ now >= jobLeaseUntil)

ClaimValid(w) ==
  /\ jobStatus = "leased"
  /\ jobToken = worker[w].token
  /\ now < jobLeaseUntil

\* Independent pre-state ownership oracle used on every accepted commit in both
\* fenced and unfenced branches so mutating ClaimValid(w) cannot mask a zombie write.
PreStateClaimHeld(w) ==
  /\ jobStatus = "leased"
  /\ jobToken = worker[w].token
  /\ now < jobLeaseUntil

BaseInit ==
  /\ now = 0
  /\ liveReqs = <<>>
  /\ bgReqs = <<>>
  /\ migPhase = "dual_run"
  /\ legacyClaimAfterCutover = FALSE
  /\ nextToken = 0
  /\ jobStatus = "absent"
  /\ jobToken = 0
  /\ jobLeaseUntil = 0
  /\ jobAttempts = 0
  /\ jobNextRetry = 0
  /\ worker = [w \in Workers |-> IdleWorker]
  /\ zombieWrite = FALSE
  /\ clusterVer = 0
  /\ members = {1}
  /\ storyDirty = TRUE
  /\ storyStatus = "none"
  /\ storyVer = 0
  /\ storyMembers = {}
  /\ nsStatus = "building"
  /\ logCount = 0
  /\ nsBuilt = 0
  /\ nsChecked = 0
  /\ nsWatermark = 0
  /\ flippedLog = 0
  /\ flippedBuilt = 0
  /\ flippedChecked = 0
  /\ flippedWatermark = 0

ChainDefaultInit ==
  /\ cardJobStatus = [c \in Cards |-> "pending"]
  /\ cardJobOwner = [c \in Cards |-> 0]
  /\ cardJobToken = [c \in Cards |-> 0]
  /\ cardJobAttempts = [c \in Cards |-> 0]
  /\ articleCardStatus = [c \in Cards |-> "absent"]
  /\ embedStatus = [c \in Cards |-> "absent"]
  /\ embedOwner = [c \in Cards |-> 0]
  /\ embedToken = [c \in Cards |-> 0]
  /\ embedAttempts = [c \in Cards |-> 0]
  /\ assignStatus = [c \in Cards |-> "absent"]
  /\ assignOwner = [c \in Cards |-> 0]
  /\ assignToken = [c \in Cards |-> 0]
  /\ assignCount = [c \in Cards |-> 0]
  /\ clusterAssigned = [c \in Cards |-> FALSE]
  /\ storyJobStatus = [c \in Cards |-> "absent"]
  /\ chainNextToken = 0

Init ==
  /\ BaseInit
  /\ ChainDefaultInit

\* 1. Rolling-window AI rate limit with discrete timestamps.
ReserveLive ==
  /\ Recent(liveReqs) + Recent(bgReqs) < TotalCap
  /\ liveReqs' = Append(liveReqs, now)
  /\ UNCHANGED <<
       now, bgReqs, migPhase, legacyClaimAfterCutover,
       nextToken, jobStatus, jobToken, jobLeaseUntil, jobAttempts, jobNextRetry,
       worker, zombieWrite,
       clusterVer, members, storyDirty, storyStatus, storyVer, storyMembers,
       nsStatus, logCount, nsBuilt, nsChecked, nsWatermark,
       flippedLog, flippedBuilt, flippedChecked, flippedWatermark,
       chainVars
     >>

ReserveBg ==
  /\ Recent(liveReqs) + Recent(bgReqs) < TotalCap
  /\ Recent(bgReqs) < BgCap
  /\ bgReqs' = Append(bgReqs, now)
  /\ UNCHANGED <<
       now, liveReqs, migPhase, legacyClaimAfterCutover,
       nextToken, jobStatus, jobToken, jobLeaseUntil, jobAttempts, jobNextRetry,
       worker, zombieWrite,
       clusterVer, members, storyDirty, storyStatus, storyVer, storyMembers,
       nsStatus, logCount, nsBuilt, nsChecked, nsWatermark,
       flippedLog, flippedBuilt, flippedChecked, flippedWatermark,
       chainVars
     >>

\* 2. Migration cutover: non-inert transition disabling new legacy claims while
\*    allowing any pre-cutover in-flight legacy worker to still arrive late.
Cutover ==
  /\ migPhase = "dual_run"
  /\ migPhase' = "cutover"
  /\ UNCHANGED <<
       now, liveReqs, bgReqs, legacyClaimAfterCutover,
       nextToken, jobStatus, jobToken, jobLeaseUntil, jobAttempts, jobNextRetry,
       worker, zombieWrite,
       clusterVer, members, storyDirty, storyStatus, storyVer, storyMembers,
       nsStatus, logCount, nsBuilt, nsChecked, nsWatermark,
       flippedLog, flippedBuilt, flippedChecked, flippedWatermark,
       chainVars
     >>

\* 3. Multi-worker ledger claims, expiry/reclamation, defer, and retry/DLQ.
ClaimJob(w, kind) ==
  /\ kind \in {"new", "legacy"}
  /\ kind = "legacy" => migPhase = "dual_run"
  /\ worker[w].kind = "none"
  /\ JobDue
  /\ nextToken < MaxTokens
  /\ nextToken' = nextToken + 1
  /\ jobStatus' = "leased"
  /\ jobToken' = nextToken + 1
  /\ jobLeaseUntil' = now + LeaseTTL
  /\ worker' = [worker EXCEPT ![w] = [
       kind |-> kind,
       token |-> nextToken + 1,
       phase |-> "claimed",
       readVer |-> 0,
       readMembers |-> {}
     ]]
  /\ legacyClaimAfterCutover' = (legacyClaimAfterCutover \/ (kind = "legacy" /\ migPhase = "cutover"))
  /\ UNCHANGED <<
       now, liveReqs, bgReqs, migPhase, jobAttempts, jobNextRetry, zombieWrite,
       clusterVer, members, storyDirty, storyStatus, storyVer, storyMembers,
       nsStatus, logCount, nsBuilt, nsChecked, nsWatermark,
       flippedLog, flippedBuilt, flippedChecked, flippedWatermark,
       chainVars
     >>

\* 4. Non-atomic 2-phase story materialization (Phase A: read, Phase B: fenced write).
StoryRead(w) ==
  /\ worker[w].kind # "none"
  /\ worker[w].phase = "claimed"
  /\ worker' = [worker EXCEPT ![w].phase = "read",
                              ![w].readVer = clusterVer,
                              ![w].readMembers = members]
  /\ UNCHANGED <<
       now, liveReqs, bgReqs, migPhase, legacyClaimAfterCutover,
       nextToken, jobStatus, jobToken, jobLeaseUntil, jobAttempts, jobNextRetry,
       zombieWrite,
       clusterVer, members, storyDirty, storyStatus, storyVer, storyMembers,
       nsStatus, logCount, nsBuilt, nsChecked, nsWatermark,
       flippedLog, flippedBuilt, flippedChecked, flippedWatermark,
       chainVars
     >>

EnqueueDirty ==
  /\ storyDirty
  /\ jobStatus = "absent"
  /\ jobStatus' = "pending"
  /\ UNCHANGED <<
       now, liveReqs, bgReqs, migPhase, legacyClaimAfterCutover,
       nextToken, jobToken, jobLeaseUntil, jobAttempts, jobNextRetry, worker, zombieWrite,
       clusterVer, members, storyDirty, storyStatus, storyVer, storyMembers,
       nsStatus, logCount, nsBuilt, nsChecked, nsWatermark,
       flippedLog, flippedBuilt, flippedChecked, flippedWatermark,
       chainVars
     >>

MutateCluster ==
  /\ clusterVer < MaxClusterVer
  /\ clusterVer' = clusterVer + 1
  /\ members' = IF 2 \in members THEN {1} ELSE {1, 2}
  /\ storyDirty' = TRUE
  \* Track only the current revision. Older claims can no longer publish.
  /\ jobStatus' = "absent"
  /\ jobAttempts' = 0
  /\ jobNextRetry' = 0
  /\ jobToken' = 0
  /\ jobLeaseUntil' = 0
  /\ UNCHANGED <<
       now, liveReqs, bgReqs, migPhase, legacyClaimAfterCutover,
       nextToken, worker, zombieWrite,
       storyStatus, storyVer, storyMembers,
       nsStatus, logCount, nsBuilt, nsChecked, nsWatermark,
       flippedLog, flippedBuilt, flippedChecked, flippedWatermark,
       chainVars
     >>

StoryCommit(w) ==
  LET fenced == worker[w].kind = "new" \/ FenceLegacy
      accepted ==
        IF fenced
        THEN ClaimValid(w) /\ clusterVer = worker[w].readVer
        ELSE TRUE
  IN
  /\ worker[w].kind # "none"
  /\ worker[w].phase = "read"
  /\ worker' = [worker EXCEPT ![w] = IdleWorker]
  /\ IF accepted
     THEN /\ storyStatus' = "live"
          /\ storyVer' = IF fenced THEN worker[w].readVer ELSE clusterVer
          /\ storyMembers' = worker[w].readMembers
          /\ storyDirty' = FALSE
          /\ jobStatus' = "done"
          /\ jobToken' = 0
          /\ jobLeaseUntil' = 0
          /\ zombieWrite' = (zombieWrite \/ ~PreStateClaimHeld(w))
     ELSE UNCHANGED <<
            storyStatus, storyVer, storyMembers, storyDirty,
            jobStatus, jobToken, jobLeaseUntil, zombieWrite
          >>
  /\ UNCHANGED <<
       now, liveReqs, bgReqs, migPhase, legacyClaimAfterCutover,
       nextToken, jobAttempts, jobNextRetry,
       clusterVer, members,
       nsStatus, logCount, nsBuilt, nsChecked, nsWatermark,
       flippedLog, flippedBuilt, flippedChecked, flippedWatermark,
       chainVars
     >>

DeferJob(w) ==
  /\ worker[w].kind # "none"
  /\ worker[w].phase \in {"claimed", "read"}
  /\ worker' = [worker EXCEPT ![w] = IdleWorker]
  /\ IF ClaimValid(w)
     THEN /\ jobStatus' = "pending"
          /\ jobNextRetry' = now + 1
          /\ jobToken' = 0
          /\ jobLeaseUntil' = 0
     ELSE UNCHANGED <<jobStatus, jobNextRetry, jobToken, jobLeaseUntil>>
  /\ UNCHANGED <<
       now, liveReqs, bgReqs, migPhase, legacyClaimAfterCutover,
       nextToken, jobAttempts, zombieWrite,
       clusterVer, members, storyDirty, storyStatus, storyVer, storyMembers,
       nsStatus, logCount, nsBuilt, nsChecked, nsWatermark,
       flippedLog, flippedBuilt, flippedChecked, flippedWatermark,
       chainVars
     >>

FailJob(w) ==
  /\ worker[w].kind # "none"
  /\ worker[w].phase \in {"claimed", "read"}
  /\ worker' = [worker EXCEPT ![w] = IdleWorker]
  /\ IF ClaimValid(w)
     THEN /\ jobAttempts' = jobAttempts + 1
          /\ IF jobAttempts + 1 >= MaxAttempts
             THEN /\ jobStatus' = "dlq"
                  /\ jobNextRetry' = 0
             ELSE /\ jobStatus' = "pending"
                  /\ jobNextRetry' = now + 2^jobAttempts
          /\ jobToken' = 0
          /\ jobLeaseUntil' = 0
     ELSE UNCHANGED <<jobAttempts, jobStatus, jobNextRetry, jobToken, jobLeaseUntil>>
  /\ UNCHANGED <<
       now, liveReqs, bgReqs, migPhase, legacyClaimAfterCutover,
       nextToken, zombieWrite,
       clusterVer, members, storyDirty, storyStatus, storyVer, storyMembers,
       nsStatus, logCount, nsBuilt, nsChecked, nsWatermark,
       flippedLog, flippedBuilt, flippedChecked, flippedWatermark,
       chainVars
     >>

\* 5. Namespace replay build/check/flip guard (blocks partial switch on late arrivals).
ArriveLog ==
  /\ logCount < MaxLog
  /\ logCount' = logCount + 1
  /\ UNCHANGED <<
       now, liveReqs, bgReqs, migPhase, legacyClaimAfterCutover,
       nextToken, jobStatus, jobToken, jobLeaseUntil, jobAttempts, jobNextRetry,
       worker, zombieWrite,
       clusterVer, members, storyDirty, storyStatus, storyVer, storyMembers,
       nsStatus, nsBuilt, nsChecked, nsWatermark,
       flippedLog, flippedBuilt, flippedChecked, flippedWatermark,
       chainVars
     >>

BuildNs ==
  /\ nsStatus = "building"
  /\ nsBuilt < logCount
  /\ nsBuilt' = nsBuilt + 1
  /\ nsWatermark' = nsBuilt + 1
  /\ UNCHANGED <<
       now, liveReqs, bgReqs, migPhase, legacyClaimAfterCutover,
       nextToken, jobStatus, jobToken, jobLeaseUntil, jobAttempts, jobNextRetry,
       worker, zombieWrite,
       clusterVer, members, storyDirty, storyStatus, storyVer, storyMembers,
       nsStatus, logCount, nsChecked,
       flippedLog, flippedBuilt, flippedChecked, flippedWatermark,
       chainVars
     >>

CheckNs ==
  /\ nsStatus = "building"
  /\ nsChecked < nsBuilt
  /\ nsChecked' = nsChecked + 1
  /\ UNCHANGED <<
       now, liveReqs, bgReqs, migPhase, legacyClaimAfterCutover,
       nextToken, jobStatus, jobToken, jobLeaseUntil, jobAttempts, jobNextRetry,
       worker, zombieWrite,
       clusterVer, members, storyDirty, storyStatus, storyVer, storyMembers,
       nsStatus, logCount, nsBuilt, nsWatermark,
       flippedLog, flippedBuilt, flippedChecked, flippedWatermark,
       chainVars
     >>

FlipNs ==
  /\ nsStatus = "building"
  /\ nsBuilt = logCount
  /\ nsChecked = logCount
  /\ nsWatermark = logCount
  /\ nsStatus' = "active"
  /\ flippedLog' = logCount
  /\ flippedBuilt' = nsBuilt
  /\ flippedChecked' = nsChecked
  /\ flippedWatermark' = nsWatermark
  /\ UNCHANGED <<
       now, liveReqs, bgReqs, migPhase, legacyClaimAfterCutover,
       nextToken, jobStatus, jobToken, jobLeaseUntil, jobAttempts, jobNextRetry,
       worker, zombieWrite,
       clusterVer, members, storyDirty, storyStatus, storyVer, storyMembers,
       logCount, nsBuilt, nsChecked, nsWatermark,
       chainVars
     >>

Tick ==
  /\ now < Horizon
  /\ now' = now + 1
  /\ liveReqs' = Prune(liveReqs, now + 1)
  /\ bgReqs' = Prune(bgReqs, now + 1)
  /\ UNCHANGED <<
       migPhase, legacyClaimAfterCutover,
       nextToken, jobStatus, jobToken, jobLeaseUntil, jobAttempts, jobNextRetry,
       worker, zombieWrite,
       clusterVer, members, storyDirty, storyStatus, storyVer, storyMembers,
       nsStatus, logCount, nsBuilt, nsChecked, nsWatermark,
       flippedLog, flippedBuilt, flippedChecked, flippedWatermark,
       chainVars
     >>

Next ==
  \/ ReserveLive
  \/ ReserveBg
  \/ Cutover
  \/ EnqueueDirty
  \/ MutateCluster
  \/ ArriveLog
  \/ BuildNs
  \/ CheckNs
  \/ FlipNs
  \/ Tick
  \/ (\E w \in Workers, k \in {"new", "legacy"} : ClaimJob(w, k))
  \/ (\E w \in Workers : StoryRead(w))
  \/ (\E w \in Workers : StoryCommit(w))
  \/ (\E w \in Workers : DeferJob(w))
  \/ (\E w \in Workers : FailJob(w))
  \/ (now = Horizon /\ UNCHANGED vars)

Spec == Init /\ [][Next]_vars

\* 6. Stage-chain sub-spec: card_generate -> embed -> cluster_assign -> story_materialize
\*    with invalid-card skip (never emits embed), valid-card atomic commit + embed
\*    emission, rate-limit defer (no attempt increment), bounded retries -> DLQ,
\*    strict sort_key ASC barrier (card 1 < card 2), single-writer serialization,
\*    claim-token fencing, and no double assignment across concurrent workers.
StageChainInit ==
  /\ BaseInit
  /\ \/ ChainDefaultInit
     \/ /\ cardJobStatus = [c \in Cards |-> "done"]
        /\ cardJobOwner = [c \in Cards |-> 0]
        /\ cardJobToken = [c \in Cards |-> 0]
        /\ cardJobAttempts = [c \in Cards |-> 0]
        /\ articleCardStatus = [c \in Cards |-> "ready"]
        /\ embedStatus = [c \in Cards |-> IF c = 1 THEN "pending" ELSE "done"]
        /\ embedOwner = [c \in Cards |-> 0]
        /\ embedToken = [c \in Cards |-> 0]
        /\ embedAttempts = [c \in Cards |-> 0]
        /\ assignStatus = [c \in Cards |-> IF c = 1 THEN "absent" ELSE "pending"]
        /\ assignOwner = [c \in Cards |-> 0]
        /\ assignToken = [c \in Cards |-> 0]
        /\ assignCount = [c \in Cards |-> 0]
        /\ clusterAssigned = [c \in Cards |-> FALSE]
        /\ storyJobStatus = [c \in Cards |-> "absent"]
        /\ chainNextToken = 0

ChainCardClaim(w, c) ==
  /\ cardJobStatus[c] = "pending"
  /\ \A c2 \in Cards : cardJobOwner[c2] # w
  /\ chainNextToken < MaxTokens
  /\ chainNextToken' = chainNextToken + 1
  /\ cardJobStatus' = [cardJobStatus EXCEPT ![c] = "leased"]
  /\ cardJobOwner' = [cardJobOwner EXCEPT ![c] = w]
  /\ cardJobToken' = [cardJobToken EXCEPT ![c] = chainNextToken + 1]
  /\ UNCHANGED <<
       cardJobAttempts, articleCardStatus,
       embedStatus, embedOwner, embedToken, embedAttempts,
       assignStatus, assignOwner, assignToken, assignCount,
       clusterAssigned, storyJobStatus, baseVars
     >>

ChainCardExpire(c) ==
  /\ cardJobStatus[c] = "leased"
  /\ cardJobStatus' = [cardJobStatus EXCEPT ![c] = "pending"]
  /\ cardJobOwner' = [cardJobOwner EXCEPT ![c] = 0]
  /\ cardJobToken' = [cardJobToken EXCEPT ![c] = 0]
  /\ UNCHANGED <<
       cardJobAttempts, articleCardStatus,
       embedStatus, embedOwner, embedToken, embedAttempts,
       assignStatus, assignOwner, assignToken, assignCount,
       clusterAssigned, storyJobStatus, chainNextToken, baseVars
     >>

ChainCardDefer(w, c) ==
  /\ cardJobStatus[c] = "leased"
  /\ cardJobOwner[c] = w
  /\ cardJobToken[c] > 0
  /\ cardJobStatus' = [cardJobStatus EXCEPT ![c] = "pending"]
  /\ cardJobOwner' = [cardJobOwner EXCEPT ![c] = 0]
  /\ cardJobToken' = [cardJobToken EXCEPT ![c] = 0]
  /\ UNCHANGED <<
       cardJobAttempts, articleCardStatus,
       embedStatus, embedOwner, embedToken, embedAttempts,
       assignStatus, assignOwner, assignToken, assignCount,
       clusterAssigned, storyJobStatus, chainNextToken, baseVars
     >>

ChainCardFail(w, c) ==
  /\ cardJobStatus[c] = "leased"
  /\ cardJobOwner[c] = w
  /\ cardJobToken[c] > 0
  /\ cardJobAttempts' = [cardJobAttempts EXCEPT ![c] = cardJobAttempts[c] + 1]
  /\ cardJobStatus' = [cardJobStatus EXCEPT ![c] =
       IF cardJobAttempts[c] + 1 >= MaxAttempts THEN "dlq" ELSE "pending"]
  /\ cardJobOwner' = [cardJobOwner EXCEPT ![c] = 0]
  /\ cardJobToken' = [cardJobToken EXCEPT ![c] = 0]
  /\ articleCardStatus' = [articleCardStatus EXCEPT ![c] = "failed"]
  /\ UNCHANGED <<
       embedStatus, embedOwner, embedToken, embedAttempts,
       assignStatus, assignOwner, assignToken, assignCount,
       clusterAssigned, storyJobStatus, chainNextToken, baseVars
     >>

ChainCardCompleteValid(w, c) ==
  /\ cardJobStatus[c] = "leased"
  /\ cardJobOwner[c] = w
  /\ cardJobToken[c] > 0
  /\ cardJobStatus' = [cardJobStatus EXCEPT ![c] = "done"]
  /\ cardJobOwner' = [cardJobOwner EXCEPT ![c] = 0]
  /\ cardJobToken' = [cardJobToken EXCEPT ![c] = 0]
  /\ articleCardStatus' = [articleCardStatus EXCEPT ![c] = "ready"]
  /\ embedStatus' = [embedStatus EXCEPT ![c] =
       IF embedStatus[c] = "absent" THEN "pending" ELSE embedStatus[c]]
  /\ UNCHANGED <<
       cardJobAttempts,
       embedOwner, embedToken, embedAttempts,
       assignStatus, assignOwner, assignToken, assignCount,
       clusterAssigned, storyJobStatus, chainNextToken, baseVars
     >>

ChainCardCompleteInvalid(w, c) ==
  /\ cardJobStatus[c] = "leased"
  /\ cardJobOwner[c] = w
  /\ cardJobToken[c] > 0
  /\ cardJobStatus' = [cardJobStatus EXCEPT ![c] = "skipped"]
  /\ cardJobOwner' = [cardJobOwner EXCEPT ![c] = 0]
  /\ cardJobToken' = [cardJobToken EXCEPT ![c] = 0]
  /\ articleCardStatus' = [articleCardStatus EXCEPT ![c] = "invalid"]
  /\ UNCHANGED <<
       cardJobAttempts,
       embedStatus, embedOwner, embedToken, embedAttempts,
       assignStatus, assignOwner, assignToken, assignCount,
       clusterAssigned, storyJobStatus, chainNextToken, baseVars
     >>

ChainClaimEmbed(w, c) ==
  /\ embedStatus[c] = "pending"
  /\ \A c2 \in Cards : embedOwner[c2] # w
  /\ chainNextToken < MaxTokens
  /\ chainNextToken' = chainNextToken + 1
  /\ embedStatus' = [embedStatus EXCEPT ![c] = "leased"]
  /\ embedOwner' = [embedOwner EXCEPT ![c] = w]
  /\ embedToken' = [embedToken EXCEPT ![c] = chainNextToken + 1]
  /\ UNCHANGED <<
       cardVars,
       embedAttempts, assignStatus, assignOwner, assignToken, assignCount,
       clusterAssigned, storyJobStatus, baseVars
     >>

ChainEmbedExpire(c) ==
  /\ embedStatus[c] = "leased"
  /\ embedStatus' = [embedStatus EXCEPT ![c] = "pending"]
  /\ embedOwner' = [embedOwner EXCEPT ![c] = 0]
  /\ embedToken' = [embedToken EXCEPT ![c] = 0]
  /\ UNCHANGED <<
       cardVars,
       embedAttempts, assignStatus, assignOwner, assignToken, assignCount,
       clusterAssigned, storyJobStatus, chainNextToken, baseVars
     >>

ChainEmbedRelease(w, c, outcome) ==
  /\ embedStatus[c] = "leased"
  /\ embedOwner[c] = w
  /\ embedToken[c] > 0
  /\ embedStatus' = [embedStatus EXCEPT ![c] = outcome]
  /\ embedOwner' = [embedOwner EXCEPT ![c] = 0]
  /\ embedToken' = [embedToken EXCEPT ![c] = 0]
  /\ UNCHANGED <<
       cardVars,
       embedAttempts, assignStatus, assignOwner, assignToken, assignCount,
       clusterAssigned, storyJobStatus, chainNextToken, baseVars
     >>

\* A ready servicio card can be rejected at embed or legacy assignment.
ChainEmbedDefer(w, c) == ChainEmbedRelease(w, c, "pending")
ChainEmbedSkip(w, c) == ChainEmbedRelease(w, c, "skipped")

ChainEmbedFail(w, c) ==
  /\ embedStatus[c] = "leased"
  /\ embedOwner[c] = w
  /\ embedToken[c] > 0
  /\ embedAttempts' = [embedAttempts EXCEPT ![c] = embedAttempts[c] + 1]
  /\ embedStatus' = [embedStatus EXCEPT ![c] =
       IF embedAttempts[c] + 1 >= MaxAttempts THEN "dlq" ELSE "pending"]
  /\ embedOwner' = [embedOwner EXCEPT ![c] = 0]
  /\ embedToken' = [embedToken EXCEPT ![c] = 0]
  /\ UNCHANGED <<
       cardVars,
       assignStatus, assignOwner, assignToken, assignCount,
       clusterAssigned, storyJobStatus, chainNextToken, baseVars
     >>

ChainEmbedComplete(w, c) ==
  /\ embedStatus[c] = "leased"
  /\ embedOwner[c] = w
  /\ embedToken[c] > 0
  /\ embedStatus' = [embedStatus EXCEPT ![c] = "done"]
  /\ embedOwner' = [embedOwner EXCEPT ![c] = 0]
  /\ embedToken' = [embedToken EXCEPT ![c] = 0]
  /\ assignStatus' = [assignStatus EXCEPT ![c] =
       IF assignStatus[c] = "absent" THEN "pending" ELSE assignStatus[c]]
  /\ UNCHANGED <<
       cardVars,
       embedAttempts, assignOwner, assignToken, assignCount,
       clusterAssigned, storyJobStatus, chainNextToken, baseVars
     >>

ChainClaimAssign(w, c) ==
  /\ assignStatus[c] = "pending"
  /\ \A c2 \in Cards : assignStatus[c2] # "leased"
  /\ chainNextToken < MaxTokens
  /\ chainNextToken' = chainNextToken + 1
  /\ assignStatus' = [assignStatus EXCEPT ![c] = "leased"]
  /\ assignOwner' = [assignOwner EXCEPT ![c] = w]
  /\ assignToken' = [assignToken EXCEPT ![c] = chainNextToken + 1]
  /\ UNCHANGED <<
       cardVars,
       embedStatus, embedOwner, embedToken, embedAttempts,
       assignCount, clusterAssigned, storyJobStatus, baseVars
     >>

ChainAssignRelease(w, c, outcome) ==
  /\ assignStatus[c] = "leased"
  /\ assignOwner[c] = w
  /\ assignToken[c] > 0
  /\ assignStatus' = [assignStatus EXCEPT ![c] = outcome]
  /\ assignOwner' = [assignOwner EXCEPT ![c] = 0]
  /\ assignToken' = [assignToken EXCEPT ![c] = 0]
  /\ UNCHANGED <<
       cardVars,
       embedStatus, embedOwner, embedToken, embedAttempts,
       assignCount, clusterAssigned, storyJobStatus, chainNextToken, baseVars
     >>

\* A ready servicio card can be rejected at embed or legacy assignment.
ChainAssignDefer(w, c) == ChainAssignRelease(w, c, "pending")
ChainAssignSkip(w, c) == ChainAssignRelease(w, c, "skipped")

ChainAssignComplete(w, c) ==
  /\ assignStatus[c] = "leased"
  /\ assignOwner[c] = w
  /\ assignToken[c] > 0
  /\ ~clusterAssigned[c]
  /\ \A earlier \in Cards :
       earlier < c =>
         (articleCardStatus[earlier] # "ready"
          \/ embedStatus[earlier] \in {"dlq", "skipped"} \/ assignStatus[earlier] = "skipped"
          \/ clusterAssigned[earlier])
  /\ assignStatus' = [assignStatus EXCEPT ![c] = "done"]
  /\ assignOwner' = [assignOwner EXCEPT ![c] = 0]
  /\ assignToken' = [assignToken EXCEPT ![c] = 0]
  /\ assignCount' = [assignCount EXCEPT ![c] = assignCount[c] + 1]
  /\ clusterAssigned' = [clusterAssigned EXCEPT ![c] = TRUE]
  /\ storyJobStatus' = [storyJobStatus EXCEPT ![c] =
       IF storyJobStatus[c] = "absent" THEN "pending" ELSE storyJobStatus[c]]
  /\ UNCHANGED <<
       cardVars,
       embedStatus, embedOwner, embedToken, embedAttempts,
       chainNextToken, baseVars
     >>

ChainStoryComplete(c) ==
  /\ storyJobStatus[c] = "pending"
  /\ clusterAssigned[c]
  /\ storyJobStatus' = [storyJobStatus EXCEPT ![c] = "done"]
  /\ UNCHANGED <<
       cardVars,
       embedStatus, embedOwner, embedToken, embedAttempts,
       assignStatus, assignOwner, assignToken, assignCount,
       clusterAssigned, chainNextToken, baseVars
     >>

ChainDone ==
  /\ \/ (\A c \in Cards :
           cardJobStatus[c] \in {"skipped", "dlq"}
           \/ embedStatus[c] \in {"dlq", "skipped"} \/ assignStatus[c] = "skipped"
           \/ storyJobStatus[c] = "done")
     \/ (/\ chainNextToken = MaxTokens
         /\ \A c \in Cards : cardJobStatus[c] # "leased"
         /\ \A c \in Cards : embedStatus[c] # "leased"
         /\ \A c \in Cards : assignStatus[c] # "leased"
         /\ \A c \in Cards : storyJobStatus[c] # "pending")
  /\ UNCHANGED vars

StageChainNext ==
  \/ (\E w \in Workers, c \in Cards : ChainCardClaim(w, c))
  \/ (\E c \in Cards : ChainCardExpire(c))
  \/ (\E w \in Workers, c \in Cards : ChainCardDefer(w, c))
  \/ (\E w \in Workers, c \in Cards : ChainCardFail(w, c))
  \/ (\E w \in Workers, c \in Cards : ChainCardCompleteValid(w, c))
  \/ (\E w \in Workers, c \in Cards : ChainCardCompleteInvalid(w, c))
  \/ (\E w \in Workers, c \in Cards : ChainClaimEmbed(w, c))
  \/ (\E c \in Cards : ChainEmbedExpire(c))
  \/ (\E w \in Workers, c \in Cards : ChainEmbedDefer(w, c))
  \/ (\E w \in Workers, c \in Cards : ChainEmbedSkip(w, c))
  \/ (\E w \in Workers, c \in Cards : ChainEmbedFail(w, c))
  \/ (\E w \in Workers, c \in Cards : ChainEmbedComplete(w, c))
  \/ (\E w \in Workers, c \in Cards : ChainClaimAssign(w, c))
  \/ (\E w \in Workers, c \in Cards : ChainAssignDefer(w, c))
  \/ (\E w \in Workers, c \in Cards : ChainAssignSkip(w, c))
  \/ (\E w \in Workers, c \in Cards : ChainAssignComplete(w, c))
  \/ (\E c \in Cards : ChainStoryComplete(c))
  \/ ChainDone

StageChainSpec == StageChainInit /\ [][StageChainNext]_vars

TypeOK ==
  /\ now \in 0..Horizon
  /\ migPhase \in {"dual_run", "cutover"}
  /\ jobStatus \in {"absent", "pending", "leased", "done", "dlq"}
  /\ jobAttempts \in 0..MaxAttempts
  /\ jobToken \in 0..MaxTokens
  /\ clusterVer \in 0..MaxClusterVer
  /\ members \subseteq Items
  /\ storyDirty \in BOOLEAN
  /\ storyStatus \in {"none", "live", "deleted"}
  /\ storyMembers \subseteq Items
  /\ nsStatus \in {"building", "active"}
  /\ logCount \in 0..MaxLog
  /\ nsBuilt \in 0..MaxLog
  /\ nsChecked \in 0..MaxLog
  /\ nsWatermark \in 0..MaxLog

RateLimitBounded ==
  /\ Recent(liveReqs) + Recent(bgReqs) <= TotalCap
  /\ Recent(bgReqs) <= BgCap

LiveNeverStarvedByBg ==
  (Recent(liveReqs) + Recent(bgReqs) < TotalCap /\ Recent(bgReqs) = BgCap)
    => ENABLED ReserveLive

\* Strict reader invariant matching readMaterializedStory():
\* every story eligible to be served matches authoritative members.
ServedOutput ==
  IF storyStatus = "live" /\ ~storyDirty /\ storyVer = clusterVer
  THEN storyMembers
  ELSE members

ServedOutputAlwaysMatchesMembers == ServedOutput = members

ServedStoryConsistent ==
  (storyStatus = "live" /\ ~storyDirty /\ storyVer = clusterVer)
    => storyMembers = members

NoZombieWrite == ~zombieWrite
NoCutoverLegacyClaim == ~legacyClaimAfterCutover
BoundedAttempts == jobAttempts \in 0..MaxAttempts

ClaimTokenExclusive ==
  /\ (jobStatus = "leased") =>
       /\ jobToken > 0
       /\ Cardinality({w \in Workers : worker[w].token = jobToken}) <= 1
  /\ \A w1, w2 \in Workers :
       (worker[w1].kind # "none" /\ worker[w2].kind # "none" /\ ClaimValid(w1) /\ ClaimValid(w2))
         => w1 = w2

FlipGuardSound ==
  nsStatus = "active" =>
    (flippedBuilt = flippedLog /\ flippedChecked = flippedLog /\ flippedWatermark = flippedLog)

DeferDoesNotBumpAttempts ==
  [][(\E w \in Workers : DeferJob(w)) => jobAttempts' = jobAttempts]_vars

StageChainTypeOK ==
  /\ cardJobStatus \in [Cards -> {"pending", "leased", "done", "skipped", "dlq"}]
  /\ cardJobOwner \in [Cards -> {0} \cup Workers]
  /\ cardJobToken \in [Cards -> 0..MaxTokens]
  /\ cardJobAttempts \in [Cards -> 0..MaxAttempts]
  /\ articleCardStatus \in [Cards -> {"absent", "ready", "invalid", "failed"}]
  /\ embedStatus \in [Cards -> {"absent", "pending", "leased", "done", "dlq", "skipped"}]
  /\ embedOwner \in [Cards -> {0} \cup Workers]
  /\ embedToken \in [Cards -> 0..MaxTokens]
  /\ embedAttempts \in [Cards -> 0..MaxAttempts]
  /\ assignStatus \in [Cards -> {"absent", "pending", "leased", "done", "skipped"}]
  /\ assignOwner \in [Cards -> {0} \cup Workers]
  /\ assignToken \in [Cards -> 0..MaxTokens]
  /\ assignCount \in [Cards -> 0..2]
  /\ clusterAssigned \in [Cards -> BOOLEAN]
  /\ storyJobStatus \in [Cards -> {"absent", "pending", "done"}]
  /\ chainNextToken \in 0..MaxTokens

StageChainSound ==
  /\ \A c \in Cards :
       (cardJobStatus[c] = "done") =>
         (articleCardStatus[c] = "ready" /\ embedStatus[c] # "absent")
  /\ \A c \in Cards :
       (cardJobStatus[c] = "skipped") =>
         (articleCardStatus[c] = "invalid" /\ embedStatus[c] = "absent")
  /\ \A c \in Cards :
       (articleCardStatus[c] = "invalid") =>
         (cardJobStatus[c] = "skipped" /\ embedStatus[c] = "absent")
  /\ \A c \in Cards :
       (embedStatus[c] \in {"pending", "leased", "done", "dlq", "skipped"}) =>
         (cardJobStatus[c] = "done" /\ articleCardStatus[c] = "ready")
  /\ \A c \in Cards :
       (cardJobStatus[c] \in {"pending", "leased", "dlq"}) =>
         (embedStatus[c] = "absent")
  /\ \A c \in Cards :
       (assignStatus[c] \in {"pending", "leased", "done", "skipped"}) => embedStatus[c] = "done"
  /\ \A c \in Cards :
       clusterAssigned[c] => assignStatus[c] = "done"
  /\ \A c \in Cards :
       (storyJobStatus[c] \in {"pending", "done"}) => clusterAssigned[c]

InvalidNeverEmitsEmbed ==
  \A c \in Cards :
    (articleCardStatus[c] = "invalid" \/ cardJobStatus[c] = "skipped")
      => (embedStatus[c] = "absent" /\ assignStatus[c] = "absent" /\ ~clusterAssigned[c])

\* Checked on state transitions (independent of ChainAssignComplete) because
\* card_generate runs newest-first and may turn an older card ready after a
\* newer ready card was already assigned; the embed/cluster barrier blocks
\* assigning card 2 whenever card 1 is already ready.
StrictAssignOrder ==
  [][(~clusterAssigned[2] /\ clusterAssigned'[2]) =>
       (articleCardStatus[1] # "ready"
        \/ embedStatus[1] \in {"dlq", "skipped"} \/ assignStatus[1] = "skipped"
        \/ clusterAssigned[1])]_chainVars

NoDoubleAssign ==
  /\ \A c \in Cards : assignCount[c] <= 1
  /\ \A c \in Cards : (assignCount[c] = 1) <=> clusterAssigned[c]

SingleClusterWriter ==
  Cardinality({c \in Cards : assignStatus[c] = "leased"}) <= 1

ChainTokenExclusive ==
  /\ \A c \in Cards :
       (cardJobStatus[c] = "leased") => (cardJobOwner[c] \in Workers /\ cardJobToken[c] > 0)
  /\ \A c \in Cards :
       (embedStatus[c] = "leased") => (embedOwner[c] \in Workers /\ embedToken[c] > 0)
  /\ \A c \in Cards :
       (assignStatus[c] = "leased") => (assignOwner[c] \in Workers /\ assignToken[c] > 0)

CardDeferDoesNotBumpAttempts ==
  [][(\E w \in Workers, c \in Cards : ChainCardDefer(w, c)) => cardJobAttempts' = cardJobAttempts]_chainVars

EmbedDeferDoesNotBumpAttempts ==
  [][(\E w \in Workers, c \in Cards : ChainEmbedDefer(w, c)) => embedAttempts' = embedAttempts]_chainVars

=============================================================================

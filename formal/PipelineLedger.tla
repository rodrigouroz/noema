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
  flippedWatermark

vars == <<
  now, liveReqs, bgReqs, migPhase, legacyClaimAfterCutover,
  nextToken, jobStatus, jobToken, jobLeaseUntil, jobAttempts, jobNextRetry,
  worker, zombieWrite,
  clusterVer, members, storyDirty, storyStatus, storyVer, storyMembers,
  nsStatus, logCount, nsBuilt, nsChecked, nsWatermark,
  flippedLog, flippedBuilt, flippedChecked, flippedWatermark
>>

Items == {1, 2}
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

Init ==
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
       flippedLog, flippedBuilt, flippedChecked, flippedWatermark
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
       flippedLog, flippedBuilt, flippedChecked, flippedWatermark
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
       flippedLog, flippedBuilt, flippedChecked, flippedWatermark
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
       flippedLog, flippedBuilt, flippedChecked, flippedWatermark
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
       flippedLog, flippedBuilt, flippedChecked, flippedWatermark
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
       flippedLog, flippedBuilt, flippedChecked, flippedWatermark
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
       flippedLog, flippedBuilt, flippedChecked, flippedWatermark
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
       flippedLog, flippedBuilt, flippedChecked, flippedWatermark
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
       flippedLog, flippedBuilt, flippedChecked, flippedWatermark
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
       flippedLog, flippedBuilt, flippedChecked, flippedWatermark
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
       flippedLog, flippedBuilt, flippedChecked, flippedWatermark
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
       flippedLog, flippedBuilt, flippedChecked, flippedWatermark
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
       flippedLog, flippedBuilt, flippedChecked, flippedWatermark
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
       logCount, nsBuilt, nsChecked, nsWatermark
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
       flippedLog, flippedBuilt, flippedChecked, flippedWatermark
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

=============================================================================

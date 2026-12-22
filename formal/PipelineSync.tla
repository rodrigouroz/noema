---------------------------- MODULE PipelineSync ----------------------------
(***************************************************************************)
(* Formal TLA+ specification for Noema Pipeline Sync v2.                   *)
(*                                                                         *)
(* Actions abstract database effects and local control transitions in      *)
(* the Cloudflare Worker + D1 implementation:                              *)
(*   - AcquireLease       : atomic D1 conditional UPSERT on pipeline_leases*)
(*   - ReleaseLease       : atomic D1 CAS DELETE WHERE owner_id = :w       *)
(*   - CrashWorker        : unclean Worker exit (lease left until expiry)  *)
(*   - PollFeedSuccess    : atomic D1 UPDATE on feed_state[f]              *)
(*   - PollFeedFail       : atomic D1 UPDATE on feed_state[f] w/ backoff   *)
(*   - AttachArticle      : atomic D1 batch inserting article + updating   *)
(*                          cluster revision/source_count (ready preserved)*)
(*   - StartSynthesis     : read eligible cluster (revision, source_count) *)
(*   - CommitSynthesis    : atomic D1 CAS batch (tones + cluster commit,   *)
(*                          bumping revision = revision + 1)               *)
(*   - RejectSynthesis    : atomic D1 conditional UPDATE (backoff + cap,   *)
(*                          ready preserved, pending -> failed at cap)     *)
(*   - Tick               : logical clock advancement                      *)
(***************************************************************************)

EXTENDS Integers, FiniteSets

CONSTANTS
  Workers,               \* e.g. {1, 2}
  Feeds,                 \* e.g. {"f1", "f2"} — sibling feeds of one source
  NoWorker,              \* sentinel e.g. 0 (not in Workers)
  MaxTime,               \* finite clock horizon
  LeaseTTL,              \* lease duration in ticks
  MinSources,            \* minimum distinct sources for synthesis (3)
  ResynthDelta,          \* extra distinct sources required to re-synthesize ready (2)
  ResynthCooldown,       \* minimum ticks since last synthesis to re-synthesize ready
  MaxSources,            \* upper bound on distinct sources attached to cluster
  MaxSameSourceAttaches, \* upper bound on same-source article attaches
  MaxAttempts,           \* synthesis failure cap before stop / failed (3)
  FeedPollInterval,      \* normal per-feed poll interval in ticks
  FeedBackoffMax         \* cap on per-feed exponential failure backoff

ASSUME
  /\ NoWorker \notin Workers
  /\ Cardinality(Workers) >= 2
  /\ Cardinality(Feeds) >= 2
  /\ MaxTime >= 4
  /\ LeaseTTL >= 1
  /\ MinSources >= 2
  /\ ResynthDelta >= 1
  /\ ResynthCooldown >= 1
  /\ MaxSources >= MinSources + ResynthDelta
  /\ MaxAttempts >= 2
  /\ FeedPollInterval >= 2
  /\ FeedBackoffMax >= 2

VARIABLES
  \* Logical clock
  now,

  \* D1 table: pipeline_leases (single row for name = 'pipeline')
  leaseOwner,            \* NoWorker or w \in Workers
  leaseExpires,          \* 0 when unheld, else acquired_at + LeaseTTL

  \* Per-worker local volatile state
  wState,                \* [Workers -> {"idle", "running", "synthesizing"}]
  wLeaseExp,             \* [Workers -> Nat]: worker's acquired lease expiry
  wReadRev,              \* [Workers -> Nat]: cluster revision snapshot for synthesis
  wReadSources,          \* [Workers -> Nat]: source_count snapshot for synthesis

  \* D1 table: clusters (single cluster tracked across its full lifecycle)
  cStatus,               \* "pending" | "ready" | "failed"
  cRev,                  \* monotonic revision counter (starts at 1)
  cSources,              \* distinct source_count (0..MaxSources)
  cSameAttaches,         \* bounded counter of same-source attaches
  cSynthSources,         \* synthesized_source_count (0 until first commit)
  cSynthAt,              \* synthesized_at timestamp (0 until first commit)
  cSynthFromRev,         \* cluster revision from which latest synthesis was built
  cAttempts,             \* synthesis_attempts (0..MaxAttempts)
  cNextSynthAt,          \* next_synthesis_at backoff timestamp
  everReady,             \* history variable: TRUE once cluster has ever been ready
  staleOverwrite,        \* history flag: TRUE if stale commit ever mutated cluster

  \* D1 table: feed_state (two sibling feeds belonging to the same source)
  fLastSuccess,          \* [Feeds -> {-1} \cup 0..MaxTime] (-1 = never succeeded)
  fFailures,             \* [Feeds -> Nat]: consecutive_failures
  fNextRetry             \* [Feeds -> Nat]: next_retry_at

vars == <<
  now,
  leaseOwner, leaseExpires,
  wState, wLeaseExp, wReadRev, wReadSources,
  cStatus, cRev, cSources, cSameAttaches,
  cSynthSources, cSynthAt, cSynthFromRev, cAttempts, cNextSynthAt,
  everReady, staleOverwrite,
  fLastSuccess, fFailures, fNextRetry
>>

leaseVars == <<leaseOwner, leaseExpires>>
workerVars == <<wState, wLeaseExp, wReadRev, wReadSources>>
clusterVars == <<
  cStatus, cRev, cSources, cSameAttaches,
  cSynthSources, cSynthAt, cSynthFromRev, cAttempts, cNextSynthAt,
  everReady, staleOverwrite
>>
feedVars == <<fLastSuccess, fFailures, fNextRetry>>

-----------------------------------------------------------------------------
(* Helper predicates & backoff curves *)

Min(a, b) == IF a <= b THEN a ELSE b

\* Exponential backoff for synthesis rejection (attempt = 1 -> 1 tick, 2 -> 2 ticks, ...)
SynthBackoff(attempt) ==
  IF attempt <= 1 THEN 1 ELSE 2

\* Exponential backoff for feed failures (1 -> 1, 2 -> 2, >=3 -> FeedBackoffMax)
FeedBackoff(failures) ==
  IF failures <= 1 THEN 1
  ELSE IF failures = 2 THEN Min(2, FeedBackoffMax)
  ELSE FeedBackoffMax

\* Worker believes it holds a live (non-expired) lease
CanWrite(w) == leaseOwner = w /\ leaseExpires > now

WorkerHoldsLiveLease(w) ==
  wState[w] # "idle" /\ wLeaseExp[w] > now

\* Exact SQL due-feed predicate for feed_state row f:
\*   next_retry_at <= now
\*   AND (consecutive_failures > 0 OR last_success_at + poll_interval <= now)
FeedDue(f) ==
  /\ fNextRetry[f] <= now
  /\ \/ fFailures[f] > 0
     \/ fLastSuccess[f] = -1
     \/ fLastSuccess[f] + FeedPollInterval <= now

\* Exact SQL synthesis eligibility predicate for clusters row:
\*   source_count >= MinSources
\*   AND synthesis_attempts < MaxAttempts
\*   AND next_synthesis_at <= now
\*   AND (status = 'pending'
\*        OR (status = 'ready'
\*            AND source_count >= synthesized_source_count + ResynthDelta
\*            AND synthesized_at + ResynthCooldown <= now))
ClusterEligibleForSynthesis ==
  /\ cSources >= MinSources
  /\ cAttempts < MaxAttempts
  /\ cNextSynthAt <= now
  /\ \/ cStatus = "pending"
     \/ /\ cStatus = "ready"
        /\ cSources >= cSynthSources + ResynthDelta
        /\ cSynthAt + ResynthCooldown <= now

-----------------------------------------------------------------------------
(* Initial state *)

Init ==
  /\ now = 0
  /\ leaseOwner = NoWorker
  /\ leaseExpires = 0
  /\ wState = [w \in Workers |-> "idle"]
  /\ wLeaseExp = [w \in Workers |-> 0]
  /\ wReadRev = [w \in Workers |-> 0]
  /\ wReadSources = [w \in Workers |-> 0]
  /\ cStatus = "pending"
  /\ cRev = 1
  /\ cSources = 0
  /\ cSameAttaches = 0
  /\ cSynthSources = 0
  /\ cSynthAt = 0
  /\ cSynthFromRev = 0
  /\ cAttempts = 0
  /\ cNextSynthAt = 0
  /\ everReady = FALSE
  /\ staleOverwrite = FALSE
  /\ fLastSuccess = [f \in Feeds |-> -1]
  /\ fFailures = [f \in Feeds |-> 0]
  /\ fNextRetry = [f \in Feeds |-> 0]

-----------------------------------------------------------------------------
(* Atomic actions *)

(* 1. Atomic D1 lease acquire / stale-lease takeover:
 *    INSERT INTO pipeline_leases(name, owner_id, acquired_at, expires_at)
 *    VALUES ('pipeline', :w, :now, :now + :LeaseTTL)
 *    ON CONFLICT(name) DO UPDATE SET ...
 *    WHERE pipeline_leases.expires_at <= excluded.acquired_at
 *)
AcquireLease(w) ==
  /\ wState[w] = "idle"
  /\ (leaseOwner = NoWorker \/ leaseExpires <= now)
  /\ leaseOwner' = w
  /\ leaseExpires' = now + LeaseTTL
  /\ wState' = [wState EXCEPT ![w] = "running"]
  /\ wLeaseExp' = [wLeaseExp EXCEPT ![w] = now + LeaseTTL]
  /\ UNCHANGED <<now, wReadRev, wReadSources, clusterVars, feedVars>>

(* 2. Atomic D1 CAS lease release (in worker finally block):
 *    DELETE FROM pipeline_leases WHERE name = 'pipeline' AND owner_id = :w
 *    Note: allowed even if worker's lease already expired (zombie exiting).
 *)
ReleaseLease(w) ==
  /\ wState[w] = "running"
  /\ IF leaseOwner = w
     THEN /\ leaseOwner' = NoWorker
          /\ leaseExpires' = 0
     ELSE UNCHANGED leaseVars
  /\ wState' = [wState EXCEPT ![w] = "idle"]
  /\ wLeaseExp' = [wLeaseExp EXCEPT ![w] = 0]
  /\ wReadRev' = [wReadRev EXCEPT ![w] = 0]
  /\ wReadSources' = [wReadSources EXCEPT ![w] = 0]
  /\ UNCHANGED <<now, clusterVars, feedVars>>

(* 3. Unclean worker crash / timeout (finally never executes; lease stays until expiry) *)
CrashWorker(w) ==
  /\ wState[w] \in {"running", "synthesizing"}
  /\ wState' = [wState EXCEPT ![w] = "idle"]
  /\ wLeaseExp' = [wLeaseExp EXCEPT ![w] = 0]
  /\ wReadRev' = [wReadRev EXCEPT ![w] = 0]
  /\ wReadSources' = [wReadSources EXCEPT ![w] = 0]
  /\ UNCHANGED <<now, leaseVars, clusterVars, feedVars>>

(* 4. Per-feed poll success (atomic UPDATE on feed_state WHERE feed_url = :f) *)
PollFeedSuccess(w, f) ==
  /\ wState[w] = "running"
  /\ CanWrite(w)
  /\ FeedDue(f)
  /\ fLastSuccess' = [fLastSuccess EXCEPT ![f] = now]
  /\ fFailures' = [fFailures EXCEPT ![f] = 0]
  /\ fNextRetry' = [fNextRetry EXCEPT ![f] = 0]
  /\ UNCHANGED <<now, leaseVars, workerVars, clusterVars>>

(* 5. Per-feed poll failure with independent exponential backoff
 *    (atomic UPDATE on feed_state WHERE feed_url = :f)
 *)
PollFeedFail(w, f) ==
  /\ wState[w] = "running"
  /\ CanWrite(w)
  /\ FeedDue(f)
  /\ LET nextFail == fFailures[f] + 1
     IN /\ fFailures' = [fFailures EXCEPT ![f] = nextFail]
        /\ fNextRetry' = [fNextRetry EXCEPT ![f] = now + FeedBackoff(nextFail)]
  /\ UNCHANGED <<now, leaseVars, workerVars, clusterVars, fLastSuccess>>

(* 6. Attach an article to the cluster (atomic D1 batch).
 *    newSource = TRUE  : article from a new distinct source (source_count + 1)
 *    newSource = FALSE : article from an already-represented source (source_count unchanged)
 *
 *    Preserves status = 'ready' unconditionally.
 *    Resets synthesis_attempts/next_synthesis_at (and revives 'failed' -> 'pending')
 *    ONLY when a genuinely new distinct source arrives.
 *)
AttachArticle(w, newSource) ==
  /\ wState[w] = "running"
  /\ CanWrite(w)
  /\ IF newSource
     THEN cSources < MaxSources
     ELSE cSources >= 1 /\ cSameAttaches < MaxSameSourceAttaches
  /\ cRev' = cRev + 1
  /\ cSources' = IF newSource THEN cSources + 1 ELSE cSources
  /\ cSameAttaches' = IF newSource THEN cSameAttaches ELSE cSameAttaches + 1
  /\ cStatus' =
       IF cStatus = "ready" THEN "ready"
       ELSE IF cStatus = "failed" /\ newSource THEN "pending"
       ELSE cStatus
  /\ cAttempts' = IF newSource THEN 0 ELSE cAttempts
  /\ cNextSynthAt' = IF newSource THEN 0 ELSE cNextSynthAt
  /\ UNCHANGED <<
       now, leaseVars, workerVars,
       cSynthSources, cSynthAt, cSynthFromRev, everReady, staleOverwrite,
       feedVars
     >>

(* 7. Start synthesis: read eligible cluster's (revision, source_count) snapshot
 *    and begin async Workers AI synthesis call.
 *)
StartSynthesis(w) ==
  /\ wState[w] = "running"
  /\ CanWrite(w)
  /\ ClusterEligibleForSynthesis
  /\ wState' = [wState EXCEPT ![w] = "synthesizing"]
  /\ wReadRev' = [wReadRev EXCEPT ![w] = cRev]
  /\ wReadSources' = [wReadSources EXCEPT ![w] = cSources]
  /\ UNCHANGED <<now, leaseVars, wLeaseExp, clusterVars, feedVars>>

(* 8. Atomic D1 CAS synthesis commit:
 *    db.batch([
 *      UPDATE cluster_articles SET headline_tone = ... WHERE ... EXISTS (... revision = :readRev),
 *      UPDATE clusters SET status='ready', synthesized_source_count=source_count,
 *        synthesized_at=:now, synthesis_attempts=0, next_synthesis_at=0,
 *        revision=revision+1
 *      WHERE id=:id AND revision=:readRev
 *    ])
 *    Expired completions return locally without writing. See README for fence.
 *)
CommitSynthesis(w) ==
  /\ wState[w] = "synthesizing"
  /\ IF CanWrite(w) /\ cRev = wReadRev[w]
     THEN /\ cStatus' = "ready"
          /\ cRev' = cRev + 1
          /\ cSynthSources' = wReadSources[w]
          /\ cSynthAt' = now
          /\ cSynthFromRev' = wReadRev[w]
          /\ cAttempts' = 0
          /\ cNextSynthAt' = 0
          /\ everReady' = TRUE
          /\ staleOverwrite' =
               (staleOverwrite \/ wReadRev[w] # cRev \/ wReadSources[w] # cSources \/ wReadSources[w] < cSynthSources)
     ELSE UNCHANGED <<
            cStatus, cRev, cSynthSources, cSynthAt, cSynthFromRev,
            cAttempts, cNextSynthAt, everReady, staleOverwrite
          >>
  /\ wState' = [wState EXCEPT ![w] = "running"]
  /\ wReadRev' = [wReadRev EXCEPT ![w] = 0]
  /\ wReadSources' = [wReadSources EXCEPT ![w] = 0]
  /\ UNCHANGED <<now, leaseVars, wLeaseExp, cSources, cSameAttaches, feedVars>>

(* 9. Atomic D1 synthesis rejection with exponential backoff & max attempt cap:
 *    UPDATE clusters SET
 *      synthesis_attempts = synthesis_attempts + 1,
 *      status = CASE
 *        WHEN status = 'ready' THEN 'ready'
 *        WHEN synthesis_attempts + 1 >= :MaxAttempts THEN 'failed'
 *        ELSE status
 *      END,
 *      next_synthesis_at = CASE
 *        WHEN synthesis_attempts + 1 >= :MaxAttempts THEN 0
 *        ELSE :now + backoff(synthesis_attempts + 1)
 *      END
 *    WHERE id=:id AND revision=:readRev AND synthesis_attempts < :MaxAttempts
 *    Expired completions return locally without writing. See README for fence.
 *)
RejectSynthesis(w) ==
  /\ wState[w] = "synthesizing"
  /\ IF CanWrite(w) /\ cRev = wReadRev[w] /\ cAttempts < MaxAttempts
     THEN LET nextAtt == cAttempts + 1
          IN /\ cAttempts' = nextAtt
             /\ cStatus' =
                  IF cStatus = "ready" THEN "ready"
                  ELSE IF nextAtt >= MaxAttempts THEN "failed"
                  ELSE cStatus
             /\ cNextSynthAt' =
                  IF nextAtt >= MaxAttempts THEN 0
                  ELSE now + SynthBackoff(nextAtt)
     ELSE UNCHANGED <<cStatus, cAttempts, cNextSynthAt>>
  /\ wState' = [wState EXCEPT ![w] = "running"]
  /\ wReadRev' = [wReadRev EXCEPT ![w] = 0]
  /\ wReadSources' = [wReadSources EXCEPT ![w] = 0]
  /\ UNCHANGED <<
       now, leaseVars, wLeaseExp,
       cRev, cSources, cSameAttaches,
       cSynthSources, cSynthAt, cSynthFromRev, everReady, staleOverwrite,
       feedVars
     >>

(* 10. Advance logical clock *)
Tick ==
  /\ now < MaxTime
  /\ now' = now + 1
  /\ UNCHANGED <<leaseVars, workerVars, clusterVars, feedVars>>

(* Finite-horizon boundary only: if the clock reached MaxTime while a crashed
 * worker left a lease expiring strictly past MaxTime, allow stuttering so
 * deadlock checking still catches every genuine deadlock before MaxTime. *)
HorizonDone ==
  /\ now = MaxTime
  /\ \A w \in Workers : wState[w] = "idle"
  /\ leaseOwner # NoWorker
  /\ leaseExpires > now
  /\ UNCHANGED vars

Next ==
  \/ \E w \in Workers :
       \/ AcquireLease(w)
       \/ ReleaseLease(w)
       \/ CrashWorker(w)
       \/ AttachArticle(w, TRUE)
       \/ AttachArticle(w, FALSE)
       \/ StartSynthesis(w)
       \/ CommitSynthesis(w)
       \/ RejectSynthesis(w)
       \/ \E f \in Feeds :
            \/ PollFeedSuccess(w, f)
            \/ PollFeedFail(w, f)
  \/ Tick
  \/ HorizonDone

Spec == Init /\ [][Next]_vars

-----------------------------------------------------------------------------
(* Safety Invariants *)

TypeOK ==
  /\ now \in 0..MaxTime
  /\ leaseOwner \in ({NoWorker} \cup Workers)
  /\ leaseExpires \in 0..(MaxTime + LeaseTTL)
  /\ wState \in [Workers -> {"idle", "running", "synthesizing"}]
  /\ wLeaseExp \in [Workers -> 0..(MaxTime + LeaseTTL)]
  /\ wReadRev \in [Workers -> Nat]
  /\ wReadSources \in [Workers -> 0..MaxSources]
  /\ cStatus \in {"pending", "ready", "failed"}
  /\ cRev \in Nat /\ cRev >= 1
  /\ cSources \in 0..MaxSources
  /\ cSameAttaches \in 0..MaxSameSourceAttaches
  /\ cSynthSources \in 0..MaxSources
  /\ cSynthAt \in 0..MaxTime
  /\ cSynthFromRev \in Nat
  /\ cAttempts \in 0..MaxAttempts
  /\ cNextSynthAt \in 0..(MaxTime + 2)
  /\ everReady \in BOOLEAN
  /\ staleOverwrite \in BOOLEAN
  /\ fLastSuccess \in [Feeds -> ({-1} \cup (0..MaxTime))]
  /\ fFailures \in [Feeds -> Nat]
  /\ fNextRetry \in [Feeds -> 0..(MaxTime + FeedBackoffMax)]

(* Invariant 1: No two live non-expired workers hold the lease simultaneously *)
MutualExclusionLiveLease ==
  \A w1, w2 \in Workers :
    (WorkerHoldsLiveLease(w1) /\ WorkerHoldsLiveLease(w2)) => w1 = w2

(* Invariant 2: Any worker holding a non-expired lease matches the D1 lease row;
 * a stale/zombie worker's CAS release can never delete a newer owner's lease. *)
LeaseOwnershipIntegrity ==
  \A w \in Workers :
    WorkerHoldsLiveLease(w) =>
      /\ leaseOwner = w
      /\ leaseExpires = wLeaseExp[w]

(* Invariant 3: A ready cluster never loses its synthesis and never drops back
 * to pending or failed. *)
ReadyClusterPreserved ==
  /\ everReady =>
       /\ cStatus = "ready"
       /\ cSynthSources >= MinSources
       /\ cSynthSources <= cSources
       /\ cSynthFromRev >= 1
       /\ cSynthFromRev < cRev
  /\ (~everReady) =>
       /\ cStatus \in {"pending", "failed"}
       /\ cSynthSources = 0
       /\ cSynthFromRev = 0

(* Invariant 4: No stale synthesis can overwrite a newer revision *)
NoStaleOverwrite ==
  /\ ~staleOverwrite
  /\ cSynthFromRev <= cRev

(* Invariant 5: Rejected syntheses respect max attempts cap, and exhausted
 * clusters stop retrying until a new distinct source arrives. *)
AttemptsBounded ==
  /\ cAttempts <= MaxAttempts
  /\ (cStatus = "failed") =>
       /\ ~everReady
       /\ cAttempts = MaxAttempts
       /\ cNextSynthAt = 0
  /\ (cAttempts = MaxAttempts) => (cStatus # "pending" /\ cNextSynthAt = 0)
  /\ ((cAttempts = 0) <=> (cNextSynthAt = 0 /\ cAttempts < MaxAttempts))
  /\ (cAttempts = MaxAttempts) => ~ClusterEligibleForSynthesis

(* Invariant 6: A failed feed backs off independently and never blocks or forces
 * re-polls of a healthy sibling feed belonging to the same source. *)
FeedIndependence ==
  \A f \in Feeds :
    /\ (fFailures[f] = 0) =>
         /\ fNextRetry[f] = 0
         /\ (FeedDue(f) <=> (fLastSuccess[f] = -1 \/ fLastSuccess[f] + FeedPollInterval <= now))
    /\ (fFailures[f] > 0) =>
         /\ fNextRetry[f] > 0
         /\ (FeedDue(f) <=> now >= fNextRetry[f])

-----------------------------------------------------------------------------
(* Action Properties (checked across every single transition (s, s')) *)

\* Cluster revision and source count are strictly monotonic
MonotonicProgress ==
  [][/\ cRev' >= cRev
     /\ cSources' >= cSources]_vars

\* Once ready, status stays ready and synthesized revision/coverage never regress
ReadyNeverRegresses ==
  [][(cStatus = "ready") =>
       /\ cStatus' = "ready"
       /\ cSynthSources' >= cSynthSources
       /\ cSynthFromRev' >= cSynthFromRev]_vars

\* Every synthesis commit must match the exact live revision (no stale commit)
\* and bump revision monotonically; re-synthesis of ready clusters only commits
\* when material delta + cooldown were satisfied.
SynthesisCommitSafety ==
  [][(cSynthFromRev' # cSynthFromRev) =>
       /\ cRev' = cRev + 1
       /\ ClusterEligibleForSynthesis
       /\ cSynthAt' = now
       /\ cAttempts' = 0
       /\ cSynthFromRev' = cRev
       /\ cSynthSources' = cSources
       /\ (cStatus = "ready") =>
            /\ cSynthSources' >= cSynthSources + ResynthDelta
            /\ now >= cSynthAt + ResynthCooldown]_vars


\* Identify the returning worker by its local transition, independently of
\* the SQL guard. A new owner may be live while this worker is stale.
CompletionSafety ==
  [][\A w \in Workers :
       (wState[w] = "synthesizing" /\ wState'[w] = "running" /\
        (leaseOwner # w \/ now >= leaseExpires \/ wReadRev[w] # cRev))
       => UNCHANGED clusterVars]_vars

RetrySafety ==
  [][/\ (cAttempts' > cAttempts) =>
          /\ ClusterEligibleForSynthesis
          /\ cAttempts' = cAttempts + 1
          /\ cNextSynthAt' = (IF cAttempts' = MaxAttempts THEN 0
                               ELSE now + (IF cAttempts = 0 THEN 1 ELSE 2))
     /\ (cSources' > cSources) =>
          /\ cAttempts' = 0
          /\ cStatus' # "failed"
     /\ (cSources' = cSources /\ cSynthFromRev' = cSynthFromRev /\
         cAttempts' <= cAttempts) =>
          UNCHANGED <<cAttempts, cNextSynthAt, cStatus>>
     /\ (cSameAttaches' > cSameAttaches \/ cSources' > cSources) =>
          cRev' = cRev + 1]_vars

FeedWriteSafety ==
  [][\A f \in Feeds :
       (fFailures'[f] # fFailures[f] \/ fLastSuccess'[f] # fLastSuccess[f] \/
        fNextRetry'[f] # fNextRetry[f]) =>
         /\ FeedDue(f)
         /\ \A g \in Feeds : g # f =>
              UNCHANGED <<fFailures[g], fLastSuccess[g], fNextRetry[g]>>
         /\ IF fFailures'[f] = 0
            THEN fLastSuccess'[f] = now
            ELSE /\ fFailures'[f] = fFailures[f] + 1
                 /\ fLastSuccess'[f] = fLastSuccess[f]
                 /\ fNextRetry'[f] = now + Min(2 ^ fFailures[f], FeedBackoffMax)]_vars

=============================================================================

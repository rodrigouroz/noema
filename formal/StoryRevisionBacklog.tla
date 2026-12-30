--------------------------- MODULE StoryRevisionBacklog ---------------------------
(***************************************************************************)
(* TLA+ model for PR #27 (fix/story-rank-refresh-backlog).                 *)
(*                                                                         *)
(* Models a single story/cluster with multiple pending story_materialize   *)
(* jobs keyed by integer revision, matching:                               *)
(*   - refreshStaleClusterRanks (src/pipeline/stages/cluster.ts):          *)
(*       updates rank_score only; does NOT bump cluster_ver, set           *)
(*       story_dirty, or enqueue a story job.                              *)
(*   - drainStoryMaterializationWithSummary (src/pipeline/stages/stories.ts):*)
(*       1. seeds a pending job for the current cluster_ver when           *)
(*          story_dirty = 1 and no job exists for that revision,           *)
(*       2. skips up to MAX_SUPERSEDED_SKIP_PER_RUN (modeled as            *)
(*          MaxSkipPerRun) pending jobs with input_revision < cluster_ver  *)
(*          without touching leased jobs or the current revision,          *)
(*       3. claims pending jobs and runs materializeStory.                 *)
(*   - materializeStory (src/pipeline/story-writer.ts):                    *)
(*       commits the story only when job revision = cluster_ver, clearing  *)
(*       story_dirty and marking that job done; a leased superseded job    *)
(*       may be marked skipped only by the claim/materialize path.         *)
(*                                                                         *)
(* Existing PipelineLedger.tla tracks only the job for the current         *)
(* revision and resets it on mutation, so it cannot represent multiple     *)
(* pending revisions of the same story. This module complements it.        *)
(***************************************************************************)
EXTENDS Integers

CONSTANTS
  MaxClusterVer,    \* Highest modeled cluster_ver (e.g. 4 => revisions 0..4)
  MaxRankUpdates,   \* Bound on rank refresh steps (e.g. 2)
  MaxSkipPerRun     \* Bounded pre-claim skip batch per drain (models 200)

ASSUME MaxClusterVer >= 2
ASSUME MaxRankUpdates >= 1
ASSUME MaxSkipPerRun >= 1

Revs == 0..MaxClusterVer
JobStates == {"absent", "pending", "leased", "done", "skipped"}
DrainPhases == {"idle", "seeded", "skipping"}
SkipKinds == {"none", "preclaim", "claim"}
StoryStatuses == {"none", "live"}

VARIABLES
  clusterVer,       \* Current shadow_clusters.cluster_ver (0..MaxClusterVer)
  storyDirty,       \* Current shadow_clusters.story_dirty (BOOLEAN)
  rankSeq,          \* Counter representing rank_score updates only
  jobs,             \* [Revs -> JobStates]: stage_jobs keyed by input_revision
  drainPhase,       \* "idle" -> "seeded" -> "skipping" -> "idle"
  skippedInRun,     \* Number of pending superseded jobs skipped in current drain
  storyStatus,      \* "none" | "live"
  storyVer,         \* Materialized story's recorded cluster_ver
  storyContent,     \* Membership snapshot version materialized in the story
  skipKind,         \* [Revs -> SkipKinds]: history of how a job was skipped
  skipClusterVer,   \* [Revs -> Revs \cup {-1}]: clusterVer at moment of skip
  skipPrevState     \* [Revs -> JobStates]: job status immediately before skip

vars == <<
  clusterVer,
  storyDirty,
  rankSeq,
  jobs,
  drainPhase,
  skippedInRun,
  storyStatus,
  storyVer,
  storyContent,
  skipKind,
  skipClusterVer,
  skipPrevState
>>

-----------------------------------------------------------------------------
(* Initial state                                                           *)
(*                                                                         *)
(* Start either from a dirty cluster at revision 0 without a seeded job    *)
(* (matching backfill seeding in drainStoryMaterializationWithSummary) or  *)
(* with revision 0 already pending.                                        *)
-----------------------------------------------------------------------------
Init ==
  /\ clusterVer = 0
  /\ storyDirty = TRUE
  /\ rankSeq = 0
  /\ jobs \in {[r \in Revs |-> "absent"],
               [r \in Revs |-> IF r = 0 THEN "pending" ELSE "absent"]}
  /\ drainPhase = "idle"
  /\ skippedInRun = 0
  /\ storyStatus = "none"
  /\ storyVer = 0
  /\ storyContent = 0
  /\ skipKind = [r \in Revs |-> "none"]
  /\ skipClusterVer = [r \in Revs |-> -1]
  /\ skipPrevState = [r \in Revs |-> "absent"]

-----------------------------------------------------------------------------
(* Actions                                                                 *)
-----------------------------------------------------------------------------

(* Membership change bumps cluster_ver, sets story_dirty, and enqueues a   *)
(* pending job for the new revision. Older pending/leased jobs remain as   *)
(* they are (they are not deleted by the mutation).                        *)
MutateCluster ==
  /\ clusterVer < MaxClusterVer
  /\ LET nextVer == clusterVer + 1 IN
     /\ clusterVer' = nextVer
     /\ storyDirty' = TRUE
     /\ jobs' = [jobs EXCEPT ![nextVer] =
                  IF @ = "absent" THEN "pending" ELSE @]
     /\ UNCHANGED <<rankSeq, drainPhase, skippedInRun,
                    storyStatus, storyVer, storyContent,
                    skipKind, skipClusterVer, skipPrevState>>

(* Rank refresh (fixed PR #27 behavior): updates rank_score only.          *)
(* Must NOT change cluster_ver, story_dirty, or enqueue/modify any job.    *)
RankRefresh ==
  /\ rankSeq < MaxRankUpdates
  /\ rankSeq' = rankSeq + 1
  /\ UNCHANGED <<clusterVer, storyDirty, jobs, drainPhase, skippedInRun,
                 storyStatus, storyVer, storyContent,
                 skipKind, skipClusterVer, skipPrevState>>

(* Drain step 1: seed a pending job for the current cluster_ver when the   *)
(* cluster is dirty and no job row exists yet for that revision.           *)
DrainSeed ==
  /\ drainPhase = "idle"
  /\ drainPhase' = "seeded"
  /\ skippedInRun' = 0
  /\ jobs' =
       IF storyDirty /\ jobs[clusterVer] = "absent"
       THEN [jobs EXCEPT ![clusterVer] = "pending"]
       ELSE jobs
  /\ UNCHANGED <<clusterVer, storyDirty, rankSeq,
                 storyStatus, storyVer, storyContent,
                 skipKind, skipClusterVer, skipPrevState>>

(* Drain step 2: skip up to MaxSkipPerRun pending superseded jobs          *)
(* (input_revision < cluster_ver), marking them skipped with               *)
(* output_ref = 'superseded'. Never touches leased jobs or current rev.    *)
DrainSkipSuperseded(r) ==
  /\ drainPhase \in {"seeded", "skipping"}
  /\ skippedInRun < MaxSkipPerRun
  /\ r < clusterVer
  /\ jobs[r] = "pending"
  /\ jobs' = [jobs EXCEPT ![r] = "skipped"]
  /\ drainPhase' = "skipping"
  /\ skippedInRun' = skippedInRun + 1
  /\ skipKind' = [skipKind EXCEPT ![r] = "preclaim"]
  /\ skipClusterVer' = [skipClusterVer EXCEPT ![r] = clusterVer]
  /\ skipPrevState' = [skipPrevState EXCEPT ![r] = jobs[r]]
  /\ UNCHANGED <<clusterVer, storyDirty, rankSeq,
                 storyStatus, storyVer, storyContent>>

(* End the bounded pre-claim skip step and return to idle / claimable.     *)
DrainEndSkip ==
  /\ drainPhase \in {"seeded", "skipping"}
  /\ drainPhase' = "idle"
  /\ skippedInRun' = 0
  /\ UNCHANGED <<clusterVer, storyDirty, rankSeq, jobs,
                 storyStatus, storyVer, storyContent,
                 skipKind, skipClusterVer, skipPrevState>>

(* Claim a pending job (any pending revision may be claimed if still       *)
(* pending after the bounded skip step, e.g. when > MaxSkipPerRun existed  *)
(* or a mutation occurred between skip and claim).                         *)
ClaimJob(r) ==
  /\ drainPhase = "idle"
  /\ jobs[r] = "pending"
  /\ jobs' = [jobs EXCEPT ![r] = "leased"]
  /\ UNCHANGED <<clusterVer, storyDirty, rankSeq, drainPhase, skippedInRun,
                 storyStatus, storyVer, storyContent,
                 skipKind, skipClusterVer, skipPrevState>>

(* Commit a leased job whose revision matches cluster_ver.                 *)
(* Materializes the story, clears story_dirty, and marks that job done.    *)
CommitCurrentJob(r) ==
  /\ jobs[r] = "leased"
  /\ r = clusterVer
  /\ jobs' = [jobs EXCEPT ![r] = "done"]
  /\ storyDirty' = FALSE
  /\ storyStatus' = "live"
  /\ storyVer' = r
  /\ storyContent' = r
  /\ UNCHANGED <<clusterVer, rankSeq, drainPhase, skippedInRun,
                 skipKind, skipClusterVer, skipPrevState>>

(* Existing claim/materialize path may skip a leased superseded job        *)
(* (r < clusterVer). Pre-claim skip never touches leased jobs.             *)
ClaimSkipSuperseded(r) ==
  /\ jobs[r] = "leased"
  /\ r < clusterVer
  /\ jobs' = [jobs EXCEPT ![r] = "skipped"]
  /\ skipKind' = [skipKind EXCEPT ![r] = "claim"]
  /\ skipClusterVer' = [skipClusterVer EXCEPT ![r] = clusterVer]
  /\ skipPrevState' = [skipPrevState EXCEPT ![r] = jobs[r]]
  /\ UNCHANGED <<clusterVer, storyDirty, rankSeq, drainPhase, skippedInRun,
                 storyStatus, storyVer, storyContent>>

(* Terminal stuttering at the end of bounded model exploration.            *)
Done ==
  /\ clusterVer = MaxClusterVer
  /\ rankSeq = MaxRankUpdates
  /\ drainPhase = "idle"
  /\ \A r \in Revs : jobs[r] \in {"absent", "done", "skipped"}
  /\ UNCHANGED vars

Next ==
  \/ MutateCluster
  \/ RankRefresh
  \/ DrainSeed
  \/ \E r \in Revs : DrainSkipSuperseded(r)
  \/ DrainEndSkip
  \/ \E r \in Revs : ClaimJob(r)
  \/ \E r \in Revs : CommitCurrentJob(r)
  \/ \E r \in Revs : ClaimSkipSuperseded(r)
  \/ Done

Spec == Init /\ [][Next]_vars

-----------------------------------------------------------------------------
(* Invariants and action properties                                        *)
-----------------------------------------------------------------------------

TypeOK ==
  /\ clusterVer \in Revs
  /\ storyDirty \in BOOLEAN
  /\ rankSeq \in 0..MaxRankUpdates
  /\ jobs \in [Revs -> JobStates]
  /\ drainPhase \in DrainPhases
  /\ skippedInRun \in 0..MaxSkipPerRun
  /\ storyStatus \in StoryStatuses
  /\ storyVer \in Revs
  /\ storyContent \in Revs
  /\ skipKind \in [Revs -> SkipKinds]
  /\ skipClusterVer \in [Revs -> (Revs \cup {-1})]
  /\ skipPrevState \in [Revs -> JobStates]

(* A job skipped by the pre-claim superseded skip must have had            *)
(* input_revision strictly less than cluster_ver at the moment it was      *)
(* skipped, and its previous status must have been pending (not leased).   *)
SupersededPreClaimSkipSound ==
  \A r \in Revs :
    skipKind[r] = "preclaim" =>
      /\ r < skipClusterVer[r]
      /\ skipPrevState[r] = "pending"

(* The current revision job is never skipped by the superseded-skip path.  *)
CurrentRevNeverPreClaimSkipped ==
  \A r \in Revs :
    skipKind[r] = "preclaim" => skipClusterVer[r] # r

(* A job skipped by the claim/materialize path must have been leased and   *)
(* strictly superseded at the moment it was skipped.                       *)
ClaimSkipSound ==
  \A r \in Revs :
    skipKind[r] = "claim" =>
      /\ r < skipClusterVer[r]
      /\ skipPrevState[r] = "leased"

(* Pre-claim skip budget per drain run is respected.                       *)
SkipBatchBounded ==
  skippedInRun <= MaxSkipPerRun

(* Rank refresh never changes cluster_ver, story_dirty, or story jobs.     *)
RankRefreshOnlyUpdatesRank ==
  [][rankSeq' > rankSeq =>
       /\ clusterVer' = clusterVer
       /\ storyDirty' = storyDirty
       /\ jobs' = jobs]_vars

(* After drain seeding (and during the pre-claim skip step), a dirty       *)
(* current revision always has a pending, leased, or done job.             *)
DirtySeededHasCurrentJob ==
  (storyDirty /\ drainPhase \in {"seeded", "skipping"}) =>
    jobs[clusterVer] \in {"pending", "leased", "done"}

(* A served materialized story matching the current cluster_ver has        *)
(* content matching the current cluster membership version.                *)
ServedStoryConsistent ==
  (storyStatus = "live" /\ ~storyDirty /\ storyVer = clusterVer) =>
    storyContent = clusterVer

=============================================================================

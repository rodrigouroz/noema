---------------------------- MODULE ScopeFilter ----------------------------
(***************************************************************************)
(* Formal TLA+ specification for Noema's geographic scope filter.          *)
(*                                                                         *)
(* Models the code changes in feat/scope-pais:                             *)
(*   - src/sources/scope.ts        : parseScope, articleCountry, inScope   *)
(*   - src/pipeline/noise-filter.ts: removed "en"/"estados unidos" blocks  *)
(*   - src/pipeline/feeds.ts       : admission gate before INSERT INTO     *)
(*                                   articles (scope -> noise -> age)      *)
(*   - src/index.ts                : articleFilter SQL predicate and       *)
(*                                   /api/stories, /api/stories/:id read   *)
(*                                   visibility (including mixed clusters) *)
(*                                                                         *)
(* Complements PipelineSync.tla (which abstracts away article admission).  *)
(***************************************************************************)

EXTENDS Integers, FiniteSets

CONSTANTS
  Scope,          \* Initial NOEMA_SCOPE ("AR" or "GLOBAL")
  Countries,      \* Country codes modeled, e.g. {"AR", "US"}
  MaxIngested     \* Bound on newly ingested items per behavior

ASSUME
  /\ Scope \in {"AR", "GLOBAL"}
  /\ "AR" \in Countries
  /\ "US" \in Countries
  /\ MaxIngested >= 1

VARIABLES
  scope,          \* Active NOEMA_SCOPE: "AR" | "GLOBAL"
  articles,       \* Set of stored article records (D1 articles table)
  ingestedCount,  \* Number of new ingest decisions that stored an article
  lastItem,       \* Record of most recent FetchAndDecide candidate (or "NONE")
  lastDecision,   \* Outcome of most recent FetchAndDecide
  lastStep,       \* "init" | "ingest" | "read" | "switch"
  readVisible,    \* Set of articles visible on last Read step
  readClusterView \* Summary of cluster view evaluated on last Read step

vars == <<
  scope, articles, ingestedCount, lastItem, lastDecision,
  lastStep, readVisible, readClusterView
>>

-----------------------------------------------------------------------------
(* Pure helper operators mirroring src/sources/scope.ts *)

EditionSegments == {"none", "en", "estados-unidos", "other"}

\* Edition mapping mirroring catalog.ts (lanacion, cronista):
\*   "en" and "estados-unidos" map to "US"; "other" models a foreign edition
\*   mapped to a non-AR country; "none" falls back to source.country.
ValidEdition(seg, ed) ==
  CASE seg = "none"           -> ed = "NONE"
    [] seg = "en"             -> ed = "US"
    [] seg = "estados-unidos" -> ed = "US"
    [] seg = "other"          -> ed \in (Countries \ {"AR"})

\* articleCountry(source, url) in src/sources/scope.ts
ArticleCountry(srcCountry, edition) ==
  IF edition = "NONE" THEN srcCountry ELSE edition

\* inScope(scope, country) in src/sources/scope.ts
InScope(s, c) ==
  s = "GLOBAL" \/ s = c

\* Old noise-filter.ts blocked "en" and "estados unidos" sections.
\* New noise-filter.ts removed those two so editions map them via scope.ts.
OldNoiseKeep(noiseKeep, seg) ==
  noiseKeep /\ seg \notin {"en", "estados-unidos"}

\* Read-time predicate articleFilter(scope) in src/index.ts
ArticleInScope(s, a) ==
  InScope(s, ArticleCountry(a.srcCountry, a.edition))

\* Evaluate cluster visibility for /api/stories and /api/stories/:id
EvaluateClusterView(s, stored) ==
  LET vis == {a \in stored : ArticleInScope(s, a)}
      isMixed == s # "GLOBAL" /\ Cardinality(vis) < Cardinality(stored)
  IN IF vis = {}
     THEN [
            visible        |-> FALSE,
            mixed          |-> FALSE,
            status         |-> "not_found",
            showSummary    |-> FALSE,
            showCanonical  |-> FALSE,
            visibleCount   |-> 0
          ]
     ELSE [
            visible        |-> TRUE,
            mixed          |-> isMixed,
            status         |-> IF isMixed THEN "pending" ELSE "ready",
            showSummary    |-> ~isMixed,
            showCanonical  |-> ~isMixed,
            visibleCount   |-> Cardinality(vis)
          ]

-----------------------------------------------------------------------------
(* Initial state: legacy D1 rows already exist before scope change *)

LegacyAR == [
  srcCountry  |-> "AR",
  edition     |-> "NONE",
  editionSeg  |-> "none",
  country     |-> "AR",
  noiseKeep   |-> TRUE,
  withinAge   |-> TRUE,
  legacy      |-> TRUE,
  storedUnder |-> "LEGACY"
]

LegacyUS == [
  srcCountry  |-> "AR",
  edition     |-> "US",
  editionSeg  |-> "estados-unidos",
  country     |-> "US",
  noiseKeep   |-> TRUE,
  withinAge   |-> TRUE,
  legacy      |-> TRUE,
  storedUnder |-> "LEGACY"
]

NoItem == [
  srcCountry  |-> "NONE",
  edition     |-> "NONE",
  editionSeg  |-> "none",
  country     |-> "NONE",
  noiseKeep   |-> FALSE,
  withinAge   |-> FALSE,
  scope       |-> "NONE"
]

Init ==
  /\ scope = Scope
  /\ articles = {LegacyAR, LegacyUS}
  /\ ingestedCount = 0
  /\ lastItem = NoItem
  /\ lastDecision = "none"
  /\ lastStep = "init"
  /\ readVisible = {a \in {LegacyAR, LegacyUS} : ArticleInScope(Scope, a)}
  /\ readClusterView = EvaluateClusterView(Scope, {LegacyAR, LegacyUS})

-----------------------------------------------------------------------------
(* Actions *)

(* One indivisible ingest step matching src/pipeline/feeds.ts:
 *   if (!inScope(scope, articleCountry(s, a.url)) ||
 *       !filterNoise({ ...a, sourceId: s.id }).keep ||
 *       published < now - WINDOW)
 *     continue;
 *   INSERT INTO articles ...
 *)
FetchAndDecide(srcCountry, seg, ed, noiseKeep, withinAge) ==
  /\ ingestedCount < MaxIngested
  /\ ValidEdition(seg, ed)
  /\ LET country == ArticleCountry(srcCountry, ed)
         scopeOk == InScope(scope, country)
         admit   == scopeOk /\ noiseKeep /\ withinAge
         reason  == IF ~scopeOk THEN "skip_scope"
                    ELSE IF ~noiseKeep THEN "skip_noise"
                    ELSE IF ~withinAge THEN "skip_age"
                    ELSE "store"
         rec     == [
                      srcCountry  |-> srcCountry,
                      edition     |-> ed,
                      editionSeg  |-> seg,
                      country     |-> country,
                      noiseKeep   |-> noiseKeep,
                      withinAge   |-> withinAge,
                      legacy      |-> FALSE,
                      storedUnder |-> scope
                    ]
     IN /\ lastItem' = [
                         srcCountry  |-> srcCountry,
                         edition     |-> ed,
                         editionSeg  |-> seg,
                         country     |-> country,
                         noiseKeep   |-> noiseKeep,
                         withinAge   |-> withinAge,
                         scope       |-> scope
                       ]
        /\ lastDecision' = reason
        /\ lastStep' = "ingest"
        /\ IF admit
           THEN /\ articles' = articles \cup {rec}
                /\ ingestedCount' = ingestedCount + 1
           ELSE /\ UNCHANGED <<articles, ingestedCount>>
        /\ UNCHANGED <<scope, readVisible, readClusterView>>

(* Read step matching src/index.ts articleFilter(scope), /api/stories and
 * /api/stories/:id over all currently stored articles (including legacy). *)
Read ==
  /\ lastStep' = "read"
  /\ readVisible' = {a \in articles : ArticleInScope(scope, a)}
  /\ readClusterView' = EvaluateClusterView(scope, articles)
  /\ UNCHANGED <<scope, articles, ingestedCount, lastItem, lastDecision>>

(* Scope switch between pipeline runs (e.g. changing NOEMA_SCOPE env var). *)
SwitchScope ==
  /\ \E nextScope \in {"AR", "GLOBAL"} :
       /\ nextScope # scope
       /\ scope' = nextScope
       /\ lastStep' = "switch"
       /\ readVisible' = {a \in articles : ArticleInScope(nextScope, a)}
       /\ readClusterView' = EvaluateClusterView(nextScope, articles)
  /\ UNCHANGED <<articles, ingestedCount, lastItem, lastDecision>>

Next ==
  \/ \E srcCountry \in {"AR"},
        seg \in EditionSegments,
        ed \in (Countries \cup {"NONE"}),
        noiseKeep \in BOOLEAN,
        withinAge \in BOOLEAN :
       FetchAndDecide(srcCountry, seg, ed, noiseKeep, withinAge)
  \/ Read
  \/ SwitchScope

Spec == Init /\ [][Next]_vars

-----------------------------------------------------------------------------
(* Invariants *)

TypeOK ==
  /\ scope \in {"AR", "GLOBAL"}
  /\ ingestedCount \in 0..MaxIngested
  /\ lastDecision \in {"none", "store", "skip_scope", "skip_noise", "skip_age"}
  /\ lastStep \in {"init", "ingest", "read", "switch"}
  /\ readVisible \subseteq articles

(* Invariant 1: Every article stored by the new ingest under scope AR
 * has country AR (legacy rows excluded by storedUnder = "AR" / ~legacy). *)
StoredInScope ==
  \A a \in articles :
    (~a.legacy /\ a.storedUnder = "AR") => a.country = "AR"

(* Invariant 2: Under GLOBAL, an item is stored iff it passes noise and age.
 * Explicitly captures the noise-filter change: "en" and "estados-unidos"
 * are no longer dropped by noise-filter.ts; they are mapped to US instead. *)
GlobalSameAsBefore ==
  (lastStep = "ingest" /\ lastItem.scope = "GLOBAL") =>
    /\ (lastDecision = "store") <=> (lastItem.noiseKeep /\ lastItem.withinAge)
    /\ (lastItem.editionSeg \notin {"en", "estados-unidos"}) =>
         ((lastDecision = "store") <=> (OldNoiseKeep(lastItem.noiseKeep, lastItem.editionSeg) /\ lastItem.withinAge))
    /\ (lastItem.editionSeg \in {"en", "estados-unidos"} /\ lastItem.noiseKeep /\ lastItem.withinAge) =>
         /\ lastDecision = "store"
         /\ lastItem.country = "US"

(* Invariant 3: Under AR, no visible article is out of scope, including
 * legacy rows already present in D1 or rows ingested under GLOBAL. *)
ReadHidesOutOfScope ==
  (scope = "AR" /\ lastStep \in {"init", "read", "switch"}) =>
    \A a \in readVisible : a.country = "AR"

(* Invariant 4: Under GLOBAL, every stored article is visible. *)
GlobalReadsAll ==
  (scope = "GLOBAL" /\ lastStep \in {"init", "read", "switch"}) =>
    readVisible = articles

(* Invariant 5: Mixed-scope clusters hide synthesized content under AR and
 * preserve it under GLOBAL. *)
MixedClusterSafety ==
  /\ (scope = "AR" /\ lastStep \in {"init", "read", "switch"} /\
      \E a \in articles : a.country # "AR") =>
       /\ ~readClusterView.showSummary
       /\ ~readClusterView.showCanonical
       /\ readClusterView.status \in {"pending", "not_found"}
  /\ (scope = "GLOBAL" /\ lastStep \in {"init", "read", "switch"} /\
      articles # {}) =>
       /\ readClusterView.visible
       /\ ~readClusterView.mixed
       /\ readClusterView.showSummary
       /\ readClusterView.visibleCount = Cardinality(articles)

=============================================================================

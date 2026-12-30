------------------------- MODULE ShadowClustering -------------------------
EXTENDS Naturals, FiniteSets

CONSTANTS N, MaxAttempts
Cards == 1..N
Clusters == 1..N
Workers == {1, 2}

VARIABLES
  (* Independent card generation state holding the "pipeline" lease *)
  cardPublished,       (* [Cards -> BOOLEAN] *)
  cardGenState,        (* [Cards -> {"none","ready"}] *)
  cardLeaseOwner,      (* 0 or w \in Workers for independent "pipeline" lease *)

  (* Shadow clustering lease state ("shadow_cluster") *)
  shadowLeaseOwner,    (* 0 = free/expired, w \in Workers = held by w *)
  shadowEpoch,         (* monotonic lease token / epoch *)
  workerEpoch,         (* [Workers -> Nat]: epoch observed by worker when it acquired lease *)
  workerAborted,       (* [Workers -> BOOLEAN]: TRUE after ambiguous commit; MUST abort run before consolidating *)

  (* Shadow clustering D1 tables *)
  cardState,           (* [Cards -> {"none","pending","embedded","assigned","failed"}] *)
  hasVectors,          (* [Cards -> BOOLEAN]: vectors persist across retries *)
  attempts,            (* [Cards -> 0..MaxAttempts] *)
  members,             (* SUBSET (Cards \X Clusters): NOT a single-valued function! *)
  clusterStatus,       (* [Clusters -> {"none","active","merged"}] *)
  clusterCount,        (* [Clusters -> Nat]: persisted card_count aggregate *)
  mergedInto,          (* [Clusters -> 0..N]: 0 = not merged *)

  (* Historical ghost / verification state *)
  everAssigned,        (* SUBSET Cards: every card ever committed to a cluster *)
  assignCount,         (* [Cards -> Nat]: total times a card was assigned across generations *)
  gen,                 (* [Cards -> 0..1]: processing generation; incremented only by in-window legacy reset *)
  genAssignCount,      (* [Cards -> Nat]: times a card was assigned in its current generation *)
  resetCards,          (* SUBSET Cards: in-window legacy cards temporarily reset for reprocessing *)
  expiredCards,        (* SUBSET Cards: cards strictly outside the 36h matching window *)
  retiredCards,        (* SUBSET Cards: out-of-window cards permanently retired by explicit cleanup *)
  cardGenError         (* BOOLEAN: TRUE if shadow failure ever corrupted cardGenState *)

vars == <<cardPublished, cardGenState, cardLeaseOwner, shadowLeaseOwner,
          shadowEpoch, workerEpoch, workerAborted, cardState, hasVectors, attempts,
          members, clusterStatus, clusterCount, mergedInto, everAssigned, assignCount,
          gen, genAssignCount, resetCards, expiredCards, retiredCards, cardGenError>>

activeClusters == {cl \in Clusters : clusterStatus[cl] = "active"}

CardHasMembership(c) == \E cl \in Clusters : <<c, cl>> \in members

Init ==
  /\ cardPublished = [c \in Cards |-> FALSE]
  /\ cardGenState = [c \in Cards |-> "none"]
  /\ cardLeaseOwner = 0
  /\ shadowLeaseOwner = 0
  /\ shadowEpoch = 0
  /\ workerEpoch = [w \in Workers |-> 0]
  /\ workerAborted = [w \in Workers |-> FALSE]
  /\ cardState = [c \in Cards |-> "none"]
  /\ hasVectors = [c \in Cards |-> FALSE]
  /\ attempts = [c \in Cards |-> 0]
  /\ members = {}
  /\ clusterStatus = [k \in Clusters |-> "none"]
  /\ clusterCount = [k \in Clusters |-> 0]
  /\ mergedInto = [k \in Clusters |-> 0]
  /\ everAssigned = {}
  /\ assignCount = [c \in Cards |-> 0]
  /\ gen = [c \in Cards |-> 0]
  /\ genAssignCount = [c \in Cards |-> 0]
  /\ resetCards = {}
  /\ expiredCards = {}
  /\ retiredCards = {}
  /\ cardGenError = FALSE

(* Card generation acquires its own independent "pipeline" lease *)
CardGenAcquire(w) ==
  /\ cardLeaseOwner = 0
  /\ cardLeaseOwner' = w
  /\ UNCHANGED <<cardPublished, cardGenState, shadowLeaseOwner, shadowEpoch,
                 workerEpoch, workerAborted, cardState, hasVectors, attempts, members,
                 clusterStatus, clusterCount, mergedInto, everAssigned,
                 assignCount, gen, genAssignCount, resetCards, expiredCards, retiredCards, cardGenError>>

CardGenPublish(w, c) ==
  /\ cardLeaseOwner = w
  /\ ~cardPublished[c]
  /\ cardPublished' = [cardPublished EXCEPT ![c] = TRUE]
  /\ cardGenState' = [cardGenState EXCEPT ![c] = "ready"]
  /\ cardState' = [cardState EXCEPT ![c] = "pending"]
  /\ UNCHANGED <<cardLeaseOwner, shadowLeaseOwner, shadowEpoch, workerEpoch,
                 workerAborted, hasVectors, attempts, members, clusterStatus, clusterCount,
                 mergedInto, everAssigned, assignCount, gen, genAssignCount, resetCards,
                 expiredCards, retiredCards, cardGenError>>

CardGenRelease(w) ==
  /\ cardLeaseOwner = w
  /\ cardLeaseOwner' = 0
  /\ UNCHANGED <<cardPublished, cardGenState, shadowLeaseOwner, shadowEpoch,
                 workerEpoch, workerAborted, cardState, hasVectors, attempts, members,
                 clusterStatus, clusterCount, mergedInto, everAssigned,
                 assignCount, gen, genAssignCount, resetCards, expiredCards, retiredCards, cardGenError>>

(* A published card ages strictly outside the 36h matching window (monotonic). *)
CardWindowExpire(c) ==
  /\ cardPublished[c]
  /\ c \notin expiredCards
  /\ expiredCards' = expiredCards \cup {c}
  /\ UNCHANGED <<cardPublished, cardGenState, cardLeaseOwner, shadowLeaseOwner,
                 shadowEpoch, workerEpoch, workerAborted, cardState, hasVectors, attempts,
                 members, clusterStatus, clusterCount, mergedInto, everAssigned,
                 assignCount, gen, genAssignCount, resetCards, retiredCards, cardGenError>>

(* Shadow clustering acquires its own independent "shadow_cluster" lease *)
ShadowAcquire(w) ==
  /\ shadowLeaseOwner = 0
  /\ shadowEpoch < 2
  /\ shadowLeaseOwner' = w
  /\ shadowEpoch' = shadowEpoch + 1
  /\ workerEpoch' = [workerEpoch EXCEPT ![w] = shadowEpoch + 1]
  /\ workerAborted' = [workerAborted EXCEPT ![w] = FALSE]
  /\ UNCHANGED <<cardPublished, cardGenState, cardLeaseOwner, cardState,
                 hasVectors, attempts, members, clusterStatus, clusterCount,
                 mergedInto, everAssigned, assignCount, gen, genAssignCount, resetCards,
                 expiredCards, retiredCards, cardGenError>>

(* Lease expires WITHOUT immediate takeover; owner becomes 0 while old workerEpoch persists *)
ShadowExpire(w) ==
  /\ shadowLeaseOwner = w
  /\ shadowLeaseOwner' = 0
  /\ UNCHANGED <<cardPublished, cardGenState, cardLeaseOwner, shadowEpoch,
                 workerEpoch, workerAborted, cardState, hasVectors, attempts, members,
                 clusterStatus, clusterCount, mergedInto, everAssigned,
                 assignCount, gen, genAssignCount, resetCards, expiredCards, retiredCards, cardGenError>>

(* Lease expiry with immediate takeover by another worker at a higher epoch *)
ShadowExpireAndTakeover(w) ==
  /\ shadowLeaseOwner # 0
  /\ shadowLeaseOwner # w
  /\ shadowEpoch < 2
  /\ shadowLeaseOwner' = w
  /\ shadowEpoch' = shadowEpoch + 1
  /\ workerEpoch' = [workerEpoch EXCEPT ![w] = shadowEpoch + 1]
  /\ workerAborted' = [workerAborted EXCEPT ![w] = FALSE]
  /\ UNCHANGED <<cardPublished, cardGenState, cardLeaseOwner, cardState,
                 hasVectors, attempts, members, clusterStatus, clusterCount,
                 mergedInto, everAssigned, assignCount, gen, genAssignCount, resetCards,
                 expiredCards, retiredCards, cardGenError>>

ShadowRelease(w) ==
  /\ shadowLeaseOwner = w
  /\ shadowLeaseOwner' = 0
  /\ workerAborted' = [workerAborted EXCEPT ![w] = FALSE]
  /\ UNCHANGED <<cardPublished, cardGenState, cardLeaseOwner, shadowEpoch,
                 workerEpoch, cardState, hasVectors, attempts, members,
                 clusterStatus, clusterCount, mergedInto, everAssigned,
                 assignCount, gen, genAssignCount, resetCards, expiredCards, retiredCards, cardGenError>>

(* Step 1: Embed a pending or retryable failed card (vectors persisted across retries).
   Read-only pipeline lease check ensures shadow AI skips while card generation is active. *)
ShadowEmbed(w, c) ==
  /\ shadowLeaseOwner = w
  /\ cardLeaseOwner = 0
  /\ workerEpoch[w] = shadowEpoch
  /\ ~workerAborted[w]
  /\ cardPublished[c]
  /\ c \notin retiredCards
  /\ cardState[c] \in {"pending", "failed"}
  /\ ~CardHasMembership(c)
  /\ attempts[c] < MaxAttempts
  /\ ~hasVectors[c]
  /\ hasVectors' = [hasVectors EXCEPT ![c] = TRUE]
  /\ cardState' = [cardState EXCEPT ![c] = "embedded"]
  /\ UNCHANGED <<cardPublished, cardGenState, cardLeaseOwner, shadowLeaseOwner,
                 shadowEpoch, workerEpoch, workerAborted, attempts, members, clusterStatus,
                 clusterCount, mergedInto, everAssigned, assignCount,
                 gen, genAssignCount, resetCards, expiredCards, retiredCards, cardGenError>>

(* Embedding chunk D1 write failure: AI returned vectors, but D1 commit threw.
   Vectors MUST NOT be exposed as assignable; card moves to 'failed' with attempts incremented. *)
ShadowEmbedWriteFail(w, c) ==
  /\ shadowLeaseOwner = w
  /\ cardLeaseOwner = 0
  /\ workerEpoch[w] = shadowEpoch
  /\ ~workerAborted[w]
  /\ cardPublished[c]
  /\ c \notin retiredCards
  /\ cardState[c] \in {"pending", "failed"}
  /\ ~CardHasMembership(c)
  /\ attempts[c] < MaxAttempts
  /\ ~hasVectors[c]
  /\ cardState' = [cardState EXCEPT ![c] = "failed"]
  /\ attempts' = [attempts EXCEPT ![c] = @ + 1]
  /\ UNCHANGED <<cardPublished, cardGenState, cardLeaseOwner, shadowLeaseOwner,
                 shadowEpoch, workerEpoch, workerAborted, hasVectors, members, clusterStatus,
                 clusterCount, mergedInto, everAssigned, assignCount,
                 gen, genAssignCount, resetCards, expiredCards, retiredCards, cardGenError>>

(* Retry using already-persisted vectors without re-embedding.
   Cards with persisted vectors (including reset legacy cards) stay retry-eligible
   even after MaxAttempts failures with capped backoff while in the window. *)
ShadowRetryWithVectors(w, c) ==
  /\ shadowLeaseOwner = w
  /\ workerEpoch[w] = shadowEpoch
  /\ ~workerAborted[w]
  /\ cardPublished[c]
  /\ c \notin retiredCards
  /\ cardState[c] \in {"pending", "failed"}
  /\ ~CardHasMembership(c)
  /\ hasVectors[c]
  /\ cardState' = [cardState EXCEPT ![c] = "embedded"]
  /\ UNCHANGED <<cardPublished, cardGenState, cardLeaseOwner, shadowLeaseOwner,
                 shadowEpoch, workerEpoch, workerAborted, hasVectors, attempts, members,
                 clusterStatus, clusterCount, mergedInto, everAssigned,
                 assignCount, gen, genAssignCount, resetCards, expiredCards, retiredCards, cardGenError>>

(* Step 2a: Assign card as a new singleton cluster (lease + PK guarded) *)
ShadowAssignSingleton(w, c) ==
  /\ shadowLeaseOwner = w
  /\ workerEpoch[w] = shadowEpoch
  /\ ~workerAborted[w]
  /\ c \notin retiredCards
  /\ cardState[c] = "embedded"
  /\ hasVectors[c]
  /\ ~CardHasMembership(c)
  /\ clusterStatus[c] = "none"
  /\ members' = members \cup {<<c, c>>}
  /\ clusterStatus' = [clusterStatus EXCEPT ![c] = "active"]
  /\ clusterCount' = [clusterCount EXCEPT ![c] = 1]
  /\ cardState' = [cardState EXCEPT ![c] = "assigned"]
  /\ everAssigned' = everAssigned \cup {c}
  /\ assignCount' = [assignCount EXCEPT ![c] = @ + 1]
  /\ genAssignCount' = [genAssignCount EXCEPT ![c] = @ + 1]
  /\ resetCards' = resetCards \ {c}
  /\ UNCHANGED <<cardPublished, cardGenState, cardLeaseOwner, shadowLeaseOwner,
                 shadowEpoch, workerEpoch, workerAborted, hasVectors, attempts, mergedInto,
                 gen, expiredCards, retiredCards, cardGenError>>

(* Step 2b: Assign card into an existing active cluster (lease + PK guarded) *)
ShadowAssignJoin(w, c, k) ==
  /\ shadowLeaseOwner = w
  /\ workerEpoch[w] = shadowEpoch
  /\ ~workerAborted[w]
  /\ c \notin retiredCards
  /\ cardState[c] = "embedded"
  /\ hasVectors[c]
  /\ ~CardHasMembership(c)
  /\ clusterStatus[k] = "active"
  /\ members' = members \cup {<<c, k>>}
  /\ clusterCount' = [clusterCount EXCEPT ![k] = @ + 1]
  /\ cardState' = [cardState EXCEPT ![c] = "assigned"]
  /\ everAssigned' = everAssigned \cup {c}
  /\ assignCount' = [assignCount EXCEPT ![c] = @ + 1]
  /\ genAssignCount' = [genAssignCount EXCEPT ![c] = @ + 1]
  /\ resetCards' = resetCards \ {c}
  /\ UNCHANGED <<cardPublished, cardGenState, cardLeaseOwner, shadowLeaseOwner,
                 shadowEpoch, workerEpoch, workerAborted, hasVectors, attempts, clusterStatus,
                 mergedInto, gen, expiredCards, retiredCards, cardGenError>>

(* Ambiguous commit: D1 batch ACTUALLY committed singleton membership, then transport threw.
   The guarded recordFailure() MUST NOT overwrite status='assigned' or existing membership.
   Worker marks itself aborted and MUST return immediately before consolidating or assigning more. *)
ShadowAmbiguousCommit(w, c) ==
  /\ shadowLeaseOwner = w
  /\ workerEpoch[w] = shadowEpoch
  /\ ~workerAborted[w]
  /\ c \notin retiredCards
  /\ cardState[c] = "embedded"
  /\ hasVectors[c]
  /\ ~CardHasMembership(c)
  /\ clusterStatus[c] = "none"
  /\ members' = members \cup {<<c, c>>}
  /\ clusterStatus' = [clusterStatus EXCEPT ![c] = "active"]
  /\ clusterCount' = [clusterCount EXCEPT ![c] = 1]
  /\ everAssigned' = everAssigned \cup {c}
  /\ assignCount' = [assignCount EXCEPT ![c] = @ + 1]
  /\ genAssignCount' = [genAssignCount EXCEPT ![c] = @ + 1]
  /\ resetCards' = resetCards \ {c}
  (* Guarded failure update is a no-op because card is already in members & assigned *)
  /\ cardState' = [cardState EXCEPT ![c] = "assigned"]
  (* Worker observed transport error on commit and holds stale local view: MUST abort run *)
  /\ workerAborted' = [workerAborted EXCEPT ![w] = TRUE]
  /\ UNCHANGED <<cardPublished, cardGenState, cardLeaseOwner, shadowLeaseOwner,
                 shadowEpoch, workerEpoch, hasVectors, attempts, mergedInto,
                 gen, expiredCards, retiredCards, cardGenError>>

(* Temporary reset of an in-window legacy (gen=0) active singleton cluster for reprocessing.
   Removes only singleton membership/cluster/state atomically, preserves vectors for reuse,
   advances processing generation, and never retires or loses the card. *)
ShadowResetLegacyInWindow(w, c) ==
  /\ shadowLeaseOwner = w
  /\ workerEpoch[w] = shadowEpoch
  /\ ~workerAborted[w]
  /\ gen[c] < 1
  /\ c \notin expiredCards
  /\ c \notin retiredCards
  /\ \E k \in Clusters :
       /\ clusterStatus[k] = "active"
       /\ clusterCount[k] = 1
       /\ <<c, k>> \in members
       /\ ~\E other \in Clusters : mergedInto[other] = k
       /\ members' = members \ {<<c, k>>}
       /\ clusterStatus' = [clusterStatus EXCEPT ![k] = "none"]
       /\ clusterCount' = [clusterCount EXCEPT ![k] = 0]
       /\ cardState' = [cardState EXCEPT ![c] = "pending"]
       /\ gen' = [gen EXCEPT ![c] = @ + 1]
       /\ genAssignCount' = [genAssignCount EXCEPT ![c] = 0]
       /\ resetCards' = resetCards \cup {c}
  /\ UNCHANGED <<cardPublished, cardGenState, cardLeaseOwner, shadowLeaseOwner,
                 shadowEpoch, workerEpoch, workerAborted, hasVectors, attempts,
                 mergedInto, everAssigned, assignCount, expiredCards, retiredCards, cardGenError>>

(* Permanent retirement of an out-of-window active singleton cluster.
   Never harms multi-card or merged_into-referenced clusters. Only explicitly
   expired, retired cards may permanently disappear from active cluster memberships. *)
ShadowRetireOutOfWindow(w, c) ==
  /\ shadowLeaseOwner = w
  /\ workerEpoch[w] = shadowEpoch
  /\ ~workerAborted[w]
  /\ c \in expiredCards
  /\ c \notin retiredCards
  /\ \E k \in Clusters :
       /\ clusterStatus[k] = "active"
       /\ clusterCount[k] = 1
       /\ <<c, k>> \in members
       /\ ~\E other \in Clusters : mergedInto[other] = k
       /\ members' = members \ {<<c, k>>}
       /\ clusterStatus' = [clusterStatus EXCEPT ![k] = "none"]
       /\ clusterCount' = [clusterCount EXCEPT ![k] = 0]
       /\ cardState' = [cardState EXCEPT ![c] = "none"]
       /\ resetCards' = resetCards \ {c}
       /\ retiredCards' = retiredCards \cup {c}
  /\ UNCHANGED <<cardPublished, cardGenState, cardLeaseOwner, shadowLeaseOwner,
                 shadowEpoch, workerEpoch, workerAborted, hasVectors, attempts,
                 mergedInto, everAssigned, assignCount, gen, genAssignCount, expiredCards, cardGenError>>

(* Step 3: Atomic consolidation moves all pairs from src to dst and zeros src count *)
ShadowConsolidate(w, dst, src) ==
  /\ shadowLeaseOwner = w
  /\ workerEpoch[w] = shadowEpoch
  /\ ~workerAborted[w]
  /\ dst # src
  /\ clusterStatus[dst] = "active"
  /\ clusterStatus[src] = "active"
  /\ LET moved == {c \in Cards : <<c, src>> \in members}
     IN
       /\ members' = (members \ {<<c, src>> : c \in moved})
                     \cup {<<c, dst>> : c \in moved}
       /\ clusterStatus' = [clusterStatus EXCEPT ![src] = "merged"]
       /\ clusterCount' = [clusterCount EXCEPT ![dst] = @ + Cardinality(moved),
                                                 ![src] = 0]
       /\ mergedInto' = [mergedInto EXCEPT ![src] = dst]
  /\ UNCHANGED <<cardPublished, cardGenState, cardLeaseOwner, shadowLeaseOwner,
                 shadowEpoch, workerEpoch, workerAborted, cardState, hasVectors, attempts,
                 everAssigned, assignCount, gen, genAssignCount, resetCards, expiredCards,
                 retiredCards, cardGenError>>

(* Step 4: Guarded failure & backoff retry never overwrites committed membership or cardGenState.
   Cards with persisted vectors can continue failing with attempts capped at MaxAttempts. *)
ShadowFail(w, c) ==
  /\ shadowLeaseOwner = w
  /\ workerEpoch[w] = shadowEpoch
  /\ ~workerAborted[w]
  /\ c \notin retiredCards
  /\ cardState[c] \in {"pending", "embedded"}
  /\ ~CardHasMembership(c)
  /\ (attempts[c] < MaxAttempts \/ hasVectors[c])
  /\ cardState' = [cardState EXCEPT ![c] = "failed"]
  /\ attempts' = [attempts EXCEPT ![c] = IF @ < MaxAttempts THEN @ + 1 ELSE MaxAttempts]
  /\ UNCHANGED <<cardPublished, cardGenState, cardLeaseOwner, shadowLeaseOwner,
                 shadowEpoch, workerEpoch, workerAborted, hasVectors, members, clusterStatus,
                 clusterCount, mergedInto, everAssigned, assignCount,
                 gen, genAssignCount, resetCards, expiredCards, retiredCards, cardGenError>>

(* Stale worker write attempt is rejected by lease guard (no-op) *)
StaleWriteRejected(w) ==
  /\ shadowLeaseOwner # w
  /\ workerEpoch[w] > 0
  /\ workerEpoch[w] <= shadowEpoch
  /\ UNCHANGED vars

Next ==
  \/ \E w \in Workers : CardGenAcquire(w) \/ CardGenRelease(w)
  \/ \E w \in Workers, c \in Cards : CardGenPublish(w, c)
  \/ \E c \in Cards : CardWindowExpire(c)
  \/ \E w \in Workers :
       ShadowAcquire(w) \/ ShadowExpire(w) \/ ShadowExpireAndTakeover(w)
       \/ ShadowRelease(w) \/ StaleWriteRejected(w)
  \/ \E w \in Workers, c \in Cards :
       ShadowEmbed(w, c) \/ ShadowEmbedWriteFail(w, c) \/ ShadowRetryWithVectors(w, c)
       \/ ShadowAssignSingleton(w, c) \/ ShadowAmbiguousCommit(w, c)
       \/ ShadowResetLegacyInWindow(w, c) \/ ShadowRetireOutOfWindow(w, c)
       \/ ShadowFail(w, c)
  \/ \E w \in Workers, c \in Cards, k \in Clusters : ShadowAssignJoin(w, c, k)
  \/ \E w \in Workers, dst \in Clusters, src \in Clusters : ShadowConsolidate(w, dst, src)

Spec == Init /\ [][Next]_vars

(* Invariants checked across all reachable states *)
AtMostOneCluster ==
  \A c \in Cards :
    Cardinality({cl \in Clusters : <<c, cl>> \in members}) <= 1

(* Any assigned card not explicitly retired or temporarily reset remains in an active cluster. *)
ConsolidationNoCardLoss ==
  \A c \in everAssigned :
    (c \notin retiredCards /\ c \notin resetCards)
      => (\E cl \in activeClusters : <<c, cl>> \in members)

(* In-window cards reset for reprocessing are never lost, keep their vectors,
   and remain either assigned to an active cluster or retry-eligible. *)
RetryEligible(c) ==
  /\ c \notin retiredCards
  /\ ~CardHasMembership(c)
  /\ (cardState[c] \in {"pending", "embedded"}
      \/ (cardState[c] = "failed" /\ (attempts[c] < MaxAttempts \/ hasVectors[c])))

ResetCardsReprocessable ==
  \A c \in resetCards :
    /\ c \notin retiredCards
    /\ hasVectors[c]
    /\ cardPublished[c]
    /\ cardGenState[c] = "ready"
    /\ ((\E cl \in activeClusters : <<c, cl>> \in members) /\ cardState[c] = "assigned")
       \/ RetryEligible(c)

(* Only explicitly retired out-of-window cards may permanently leave active memberships. *)
RetiredDisjointFromReset ==
  retiredCards \cap resetCards = {}

(* Every permanently retired card must have already expired out of the matching window. *)
RetiredCardsExpired ==
  retiredCards \subseteq expiredCards

(* Concurrent runs never double-assign within a generation or without a legacy reset. *)
NoDoubleAssign ==
  \A c \in Cards :
    /\ genAssignCount[c] <= 1
    /\ (gen[c] = 0 => assignCount[c] <= 1)

AssignBoundedByGeneration ==
  \A c \in Cards : assignCount[c] <= gen[c] + 1

MembershipHasVectors ==
  \A c \in Cards : CardHasMembership(c) => hasVectors[c]

CardGenIsolated ==
  /\ ~cardGenError
  /\ (\A c \in Cards :
        (cardState[c] # "none" \/ c \in retiredCards)
          => cardPublished[c] /\ cardGenState[c] = "ready")

ActiveMembershipOnly ==
  \A p \in members : clusterStatus[p[2]] = "active"

AggregateConsistent ==
  \A cl \in Clusters :
    clusterCount[cl] = Cardinality({c \in Cards : <<c, cl>> \in members})

CommittedMembershipAssigned ==
  \A c \in Cards : CardHasMembership(c) => cardState[c] = "assigned"

(* Action property: every consolidation step itself preserves the exact set of
   cards belonging to active clusters. *)
ConsolidationActionPreservesCards ==
  [][(\E dst \in Clusters, src \in Clusters :
        /\ dst # src
        /\ clusterStatus[dst] = "active"
        /\ clusterStatus[src] = "active"
        /\ clusterStatus'[src] = "merged"
        /\ mergedInto'[src] = dst)
     => ({c \in Cards : \E cl \in Clusters : clusterStatus'[cl] = "active" /\ <<c, cl>> \in members'}
         = {c \in Cards : \E cl \in Clusters : clusterStatus[cl] = "active" /\ <<c, cl>> \in members})]_vars
=============================================================================

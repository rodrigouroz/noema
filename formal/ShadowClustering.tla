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
  assignCount,         (* [Cards -> Nat]: how many times a card was assigned *)
  cardGenError         (* BOOLEAN: TRUE if shadow failure ever corrupted cardGenState *)

vars == <<cardPublished, cardGenState, cardLeaseOwner, shadowLeaseOwner,
          shadowEpoch, workerEpoch, workerAborted, cardState, hasVectors, attempts,
          members, clusterStatus, clusterCount, mergedInto, everAssigned, assignCount,
          cardGenError>>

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
  /\ cardGenError = FALSE

(* Card generation acquires its own independent "pipeline" lease *)
CardGenAcquire(w) ==
  /\ cardLeaseOwner = 0
  /\ cardLeaseOwner' = w
  /\ UNCHANGED <<cardPublished, cardGenState, shadowLeaseOwner, shadowEpoch,
                 workerEpoch, workerAborted, cardState, hasVectors, attempts, members,
                 clusterStatus, clusterCount, mergedInto, everAssigned,
                 assignCount, cardGenError>>

CardGenPublish(w, c) ==
  /\ cardLeaseOwner = w
  /\ ~cardPublished[c]
  /\ cardPublished' = [cardPublished EXCEPT ![c] = TRUE]
  /\ cardGenState' = [cardGenState EXCEPT ![c] = "ready"]
  /\ cardState' = [cardState EXCEPT ![c] = "pending"]
  /\ UNCHANGED <<cardLeaseOwner, shadowLeaseOwner, shadowEpoch, workerEpoch,
                 workerAborted, hasVectors, attempts, members, clusterStatus, clusterCount,
                 mergedInto, everAssigned, assignCount, cardGenError>>

CardGenRelease(w) ==
  /\ cardLeaseOwner = w
  /\ cardLeaseOwner' = 0
  /\ UNCHANGED <<cardPublished, cardGenState, shadowLeaseOwner, shadowEpoch,
                 workerEpoch, workerAborted, cardState, hasVectors, attempts, members,
                 clusterStatus, clusterCount, mergedInto, everAssigned,
                 assignCount, cardGenError>>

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
                 mergedInto, everAssigned, assignCount, cardGenError>>

(* Lease expires WITHOUT immediate takeover; owner becomes 0 while old workerEpoch persists *)
ShadowExpire(w) ==
  /\ shadowLeaseOwner = w
  /\ shadowLeaseOwner' = 0
  /\ UNCHANGED <<cardPublished, cardGenState, cardLeaseOwner, shadowEpoch,
                 workerEpoch, workerAborted, cardState, hasVectors, attempts, members,
                 clusterStatus, clusterCount, mergedInto, everAssigned,
                 assignCount, cardGenError>>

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
                 mergedInto, everAssigned, assignCount, cardGenError>>

ShadowRelease(w) ==
  /\ shadowLeaseOwner = w
  /\ shadowLeaseOwner' = 0
  /\ workerAborted' = [workerAborted EXCEPT ![w] = FALSE]
  /\ UNCHANGED <<cardPublished, cardGenState, cardLeaseOwner, shadowEpoch,
                 workerEpoch, cardState, hasVectors, attempts, members,
                 clusterStatus, clusterCount, mergedInto, everAssigned,
                 assignCount, cardGenError>>

(* Step 1: Embed a pending or retryable failed card (vectors persisted across retries) *)
ShadowEmbed(w, c) ==
  /\ shadowLeaseOwner = w
  /\ workerEpoch[w] = shadowEpoch
  /\ ~workerAborted[w]
  /\ cardPublished[c]
  /\ cardState[c] \in {"pending", "failed"}
  /\ ~CardHasMembership(c)
  /\ attempts[c] < MaxAttempts
  /\ ~hasVectors[c]
  /\ hasVectors' = [hasVectors EXCEPT ![c] = TRUE]
  /\ cardState' = [cardState EXCEPT ![c] = "embedded"]
  /\ UNCHANGED <<cardPublished, cardGenState, cardLeaseOwner, shadowLeaseOwner,
                 shadowEpoch, workerEpoch, workerAborted, attempts, members, clusterStatus,
                 clusterCount, mergedInto, everAssigned, assignCount,
                 cardGenError>>

(* Retry using already-persisted vectors without re-embedding *)
ShadowRetryWithVectors(w, c) ==
  /\ shadowLeaseOwner = w
  /\ workerEpoch[w] = shadowEpoch
  /\ ~workerAborted[w]
  /\ cardPublished[c]
  /\ cardState[c] = "failed"
  /\ ~CardHasMembership(c)
  /\ attempts[c] < MaxAttempts
  /\ hasVectors[c]
  /\ cardState' = [cardState EXCEPT ![c] = "embedded"]
  /\ UNCHANGED <<cardPublished, cardGenState, cardLeaseOwner, shadowLeaseOwner,
                 shadowEpoch, workerEpoch, workerAborted, hasVectors, attempts, members,
                 clusterStatus, clusterCount, mergedInto, everAssigned,
                 assignCount, cardGenError>>

(* Step 2a: Assign card as a new singleton cluster (lease + PK guarded) *)
ShadowAssignSingleton(w, c) ==
  /\ shadowLeaseOwner = w
  /\ workerEpoch[w] = shadowEpoch
  /\ ~workerAborted[w]
  /\ cardState[c] = "embedded"
  /\ ~CardHasMembership(c)
  /\ clusterStatus[c] = "none"
  /\ members' = members \cup {<<c, c>>}
  /\ clusterStatus' = [clusterStatus EXCEPT ![c] = "active"]
  /\ clusterCount' = [clusterCount EXCEPT ![c] = 1]
  /\ cardState' = [cardState EXCEPT ![c] = "assigned"]
  /\ everAssigned' = everAssigned \cup {c}
  /\ assignCount' = [assignCount EXCEPT ![c] = @ + 1]
  /\ UNCHANGED <<cardPublished, cardGenState, cardLeaseOwner, shadowLeaseOwner,
                 shadowEpoch, workerEpoch, workerAborted, hasVectors, attempts, mergedInto,
                 cardGenError>>

(* Step 2b: Assign card into an existing active cluster (lease + PK guarded) *)
ShadowAssignJoin(w, c, k) ==
  /\ shadowLeaseOwner = w
  /\ workerEpoch[w] = shadowEpoch
  /\ ~workerAborted[w]
  /\ cardState[c] = "embedded"
  /\ ~CardHasMembership(c)
  /\ clusterStatus[k] = "active"
  /\ members' = members \cup {<<c, k>>}
  /\ clusterCount' = [clusterCount EXCEPT ![k] = @ + 1]
  /\ cardState' = [cardState EXCEPT ![c] = "assigned"]
  /\ everAssigned' = everAssigned \cup {c}
  /\ assignCount' = [assignCount EXCEPT ![c] = @ + 1]
  /\ UNCHANGED <<cardPublished, cardGenState, cardLeaseOwner, shadowLeaseOwner,
                 shadowEpoch, workerEpoch, workerAborted, hasVectors, attempts, clusterStatus,
                 mergedInto, cardGenError>>

(* Ambiguous commit: D1 batch ACTUALLY committed singleton membership, then transport threw.
   The guarded recordFailure() MUST NOT overwrite status='assigned' or existing membership.
   Worker marks itself aborted and MUST return immediately before consolidating or assigning more. *)
ShadowAmbiguousCommit(w, c) ==
  /\ shadowLeaseOwner = w
  /\ workerEpoch[w] = shadowEpoch
  /\ ~workerAborted[w]
  /\ cardState[c] = "embedded"
  /\ ~CardHasMembership(c)
  /\ clusterStatus[c] = "none"
  /\ members' = members \cup {<<c, c>>}
  /\ clusterStatus' = [clusterStatus EXCEPT ![c] = "active"]
  /\ clusterCount' = [clusterCount EXCEPT ![c] = 1]
  /\ everAssigned' = everAssigned \cup {c}
  /\ assignCount' = [assignCount EXCEPT ![c] = @ + 1]
  (* Guarded failure update is a no-op because card is already in members & assigned *)
  /\ cardState' = [cardState EXCEPT ![c] = "assigned"]
  (* Worker observed transport error on commit and holds stale local view: MUST abort run *)
  /\ workerAborted' = [workerAborted EXCEPT ![w] = TRUE]
  /\ UNCHANGED <<cardPublished, cardGenState, cardLeaseOwner, shadowLeaseOwner,
                 shadowEpoch, workerEpoch, hasVectors, attempts, mergedInto,
                 cardGenError>>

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
                 everAssigned, assignCount, cardGenError>>

(* Step 4: Guarded failure & backoff retry never overwrites committed membership or cardGenState *)
ShadowFail(w, c) ==
  /\ shadowLeaseOwner = w
  /\ workerEpoch[w] = shadowEpoch
  /\ ~workerAborted[w]
  /\ cardState[c] \in {"pending", "embedded"}
  /\ ~CardHasMembership(c)
  /\ attempts[c] < MaxAttempts
  /\ cardState' = [cardState EXCEPT ![c] = "failed"]
  /\ attempts' = [attempts EXCEPT ![c] = @ + 1]
  /\ UNCHANGED <<cardPublished, cardGenState, cardLeaseOwner, shadowLeaseOwner,
                 shadowEpoch, workerEpoch, workerAborted, hasVectors, members, clusterStatus,
                 clusterCount, mergedInto, everAssigned, assignCount,
                 cardGenError>>

(* Stale worker write attempt is rejected by lease guard (no-op) *)
StaleWriteRejected(w) ==
  /\ shadowLeaseOwner # w
  /\ workerEpoch[w] > 0
  /\ workerEpoch[w] <= shadowEpoch
  /\ UNCHANGED vars

Next ==
  \/ \E w \in Workers : CardGenAcquire(w) \/ CardGenRelease(w)
  \/ \E w \in Workers, c \in Cards : CardGenPublish(w, c)
  \/ \E w \in Workers :
       ShadowAcquire(w) \/ ShadowExpire(w) \/ ShadowExpireAndTakeover(w)
       \/ ShadowRelease(w) \/ StaleWriteRejected(w)
  \/ \E w \in Workers, c \in Cards :
       ShadowEmbed(w, c) \/ ShadowRetryWithVectors(w, c)
       \/ ShadowAssignSingleton(w, c) \/ ShadowAmbiguousCommit(w, c)
       \/ ShadowFail(w, c)
  \/ \E w \in Workers, c \in Cards, k \in Clusters : ShadowAssignJoin(w, c, k)
  \/ \E w \in Workers, dst \in Clusters, src \in Clusters : ShadowConsolidate(w, dst, src)

Spec == Init /\ [][Next]_vars

(* Invariants checked across all reachable states *)
AtMostOneCluster ==
  \A c \in Cards :
    Cardinality({cl \in Clusters : <<c, cl>> \in members}) <= 1

ConsolidationNoCardLoss ==
  \A c \in everAssigned :
    \E cl \in activeClusters : <<c, cl>> \in members

NoDoubleAssign ==
  \A c \in Cards : assignCount[c] <= 1

CardGenIsolated ==
  /\ ~cardGenError
  /\ (\A c \in Cards : cardState[c] # "none" => cardPublished[c] /\ cardGenState[c] = "ready")

ActiveMembershipOnly ==
  \A p \in members : clusterStatus[p[2]] = "active"

AggregateConsistent ==
  \A cl \in Clusters :
    clusterCount[cl] = Cardinality({c \in Cards : <<c, cl>> \in members})

CommittedMembershipAssigned ==
  \A c \in Cards : CardHasMembership(c) => cardState[c] = "assigned"
=============================================================================

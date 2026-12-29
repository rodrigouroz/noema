------------------------- MODULE ShadowClustering -------------------------
EXTENDS Naturals

CONSTANTS N, MaxAttempts
Cards == 1..N
Clusters == 1..N
Workers == {1, 2}

VARIABLES
  (* Independent card generation state *)
  cardPublished,       (* [Cards -> BOOLEAN] *)
  cardLeaseOwner,      (* 0 or 1..2 for independent "pipeline" lease *)

  (* Shadow clustering lease state ("shadow_cluster") *)
  shadowLeaseOwner,    (* 0 = free, w \in Workers = held by w *)
  shadowEpoch,         (* monotonic lease token / epoch *)
  workerEpoch,         (* [Workers -> Nat]: epoch observed by worker when it acquired lease *)

  (* Shadow clustering D1 tables *)
  cardState,           (* [Cards -> {"none","pending","embedded","assigned","failed"}] *)
  attempts,            (* [Cards -> 0..MaxAttempts] *)
  memberOf,            (* [Cards -> 0..N]: 0 = unassigned *)
  clusterStatus,       (* [Clusters -> {"none","active","merged"}] *)
  mergedInto,          (* [Clusters -> 0..N]: 0 = not merged *)

  (* Ghost / verification counters *)
  assignCount,         (* [Cards -> Nat]: how many times a card was assigned *)
  cardGenError         (* BOOLEAN: TRUE if shadow failure ever corrupted card gen *)

vars == <<cardPublished, cardLeaseOwner, shadowLeaseOwner, shadowEpoch,
          workerEpoch, cardState, attempts, memberOf, clusterStatus,
          mergedInto, assignCount, cardGenError>>

Init ==
  /\ cardPublished = [c \in Cards |-> FALSE]
  /\ cardLeaseOwner = 0
  /\ shadowLeaseOwner = 0
  /\ shadowEpoch = 0
  /\ workerEpoch = [w \in Workers |-> 0]
  /\ cardState = [c \in Cards |-> "none"]
  /\ attempts = [c \in Cards |-> 0]
  /\ memberOf = [c \in Cards |-> 0]
  /\ clusterStatus = [k \in Clusters |-> "none"]
  /\ mergedInto = [k \in Clusters |-> 0]
  /\ assignCount = [c \in Cards |-> 0]
  /\ cardGenError = FALSE

(* Card generation acquires its own independent "pipeline" lease *)
CardGenAcquire(w) ==
  /\ cardLeaseOwner = 0
  /\ cardLeaseOwner' = w
  /\ UNCHANGED <<cardPublished, shadowLeaseOwner, shadowEpoch, workerEpoch,
                 cardState, attempts, memberOf, clusterStatus, mergedInto,
                 assignCount, cardGenError>>

CardGenPublish(w, c) ==
  /\ cardLeaseOwner = w
  /\ ~cardPublished[c]
  /\ cardPublished' = [cardPublished EXCEPT ![c] = TRUE]
  /\ cardState' = [cardState EXCEPT ![c] = "pending"]
  /\ UNCHANGED <<cardLeaseOwner, shadowLeaseOwner, shadowEpoch, workerEpoch,
                 attempts, memberOf, clusterStatus, mergedInto, assignCount,
                 cardGenError>>

CardGenRelease(w) ==
  /\ cardLeaseOwner = w
  /\ cardLeaseOwner' = 0
  /\ UNCHANGED <<cardPublished, shadowLeaseOwner, shadowEpoch, workerEpoch,
                 cardState, attempts, memberOf, clusterStatus, mergedInto,
                 assignCount, cardGenError>>

(* Shadow clustering acquires its own independent "shadow_cluster" lease *)
ShadowAcquire(w) ==
  /\ shadowLeaseOwner = 0
  /\ shadowEpoch < 2
  /\ shadowLeaseOwner' = w
  /\ shadowEpoch' = shadowEpoch + 1
  /\ workerEpoch' = [workerEpoch EXCEPT ![w] = shadowEpoch + 1]
  /\ UNCHANGED <<cardPublished, cardLeaseOwner, cardState, attempts, memberOf,
                 clusterStatus, mergedInto, assignCount, cardGenError>>

(* Lease expiry allows another worker to take over with a higher epoch *)
ShadowExpireAndTakeover(w) ==
  /\ shadowLeaseOwner # 0
  /\ shadowLeaseOwner # w
  /\ shadowEpoch < 2
  /\ shadowLeaseOwner' = w
  /\ shadowEpoch' = shadowEpoch + 1
  /\ workerEpoch' = [workerEpoch EXCEPT ![w] = shadowEpoch + 1]
  /\ UNCHANGED <<cardPublished, cardLeaseOwner, cardState, attempts, memberOf,
                 clusterStatus, mergedInto, assignCount, cardGenError>>

ShadowRelease(w) ==
  /\ shadowLeaseOwner = w
  /\ shadowLeaseOwner' = 0
  /\ UNCHANGED <<cardPublished, cardLeaseOwner, shadowEpoch, workerEpoch,
                 cardState, attempts, memberOf, clusterStatus, mergedInto,
                 assignCount, cardGenError>>

(* Step 1: Embed a pending or retryable failed card (lease-guarded) *)
ShadowEmbed(w, c) ==
  /\ shadowLeaseOwner = w
  /\ workerEpoch[w] = shadowEpoch
  /\ cardPublished[c]
  /\ cardState[c] \in {"pending", "failed"}
  /\ attempts[c] < MaxAttempts
  /\ cardState' = [cardState EXCEPT ![c] = "embedded"]
  /\ UNCHANGED <<cardPublished, cardLeaseOwner, shadowLeaseOwner, shadowEpoch,
                 workerEpoch, attempts, memberOf, clusterStatus, mergedInto,
                 assignCount, cardGenError>>

(* Step 2a: Assign card as a new singleton cluster (lease + PK guarded) *)
ShadowAssignSingleton(w, c) ==
  /\ shadowLeaseOwner = w
  /\ workerEpoch[w] = shadowEpoch
  /\ cardState[c] = "embedded"
  /\ memberOf[c] = 0
  /\ clusterStatus[c] = "none"
  /\ memberOf' = [memberOf EXCEPT ![c] = c]
  /\ clusterStatus' = [clusterStatus EXCEPT ![c] = "active"]
  /\ cardState' = [cardState EXCEPT ![c] = "assigned"]
  /\ assignCount' = [assignCount EXCEPT ![c] = @ + 1]
  /\ UNCHANGED <<cardPublished, cardLeaseOwner, shadowLeaseOwner, shadowEpoch,
                 workerEpoch, attempts, mergedInto, cardGenError>>

(* Step 2b: Assign card into an existing active cluster (lease + PK guarded) *)
ShadowAssignJoin(w, c, k) ==
  /\ shadowLeaseOwner = w
  /\ workerEpoch[w] = shadowEpoch
  /\ cardState[c] = "embedded"
  /\ memberOf[c] = 0
  /\ clusterStatus[k] = "active"
  /\ memberOf' = [memberOf EXCEPT ![c] = k]
  /\ cardState' = [cardState EXCEPT ![c] = "assigned"]
  /\ assignCount' = [assignCount EXCEPT ![c] = @ + 1]
  /\ UNCHANGED <<cardPublished, cardLeaseOwner, shadowLeaseOwner, shadowEpoch,
                 workerEpoch, attempts, clusterStatus, mergedInto, cardGenError>>

(* Step 3: Atomic consolidation moves all members from src to dst and marks src merged *)
ShadowConsolidate(w, dst, src) ==
  /\ shadowLeaseOwner = w
  /\ workerEpoch[w] = shadowEpoch
  /\ dst # src
  /\ clusterStatus[dst] = "active"
  /\ clusterStatus[src] = "active"
  /\ memberOf' = [c \in Cards |-> IF memberOf[c] = src THEN dst ELSE memberOf[c]]
  /\ clusterStatus' = [clusterStatus EXCEPT ![src] = "merged"]
  /\ mergedInto' = [mergedInto EXCEPT ![src] = dst]
  /\ UNCHANGED <<cardPublished, cardLeaseOwner, shadowLeaseOwner, shadowEpoch,
                 workerEpoch, cardState, attempts, assignCount, cardGenError>>

(* Step 4: Failure & backoff retry never touches card generation *)
ShadowFail(w, c) ==
  /\ shadowLeaseOwner = w
  /\ workerEpoch[w] = shadowEpoch
  /\ cardState[c] \in {"pending", "embedded"}
  /\ attempts[c] < MaxAttempts
  /\ cardState' = [cardState EXCEPT ![c] = "failed"]
  /\ attempts' = [attempts EXCEPT ![c] = @ + 1]
  /\ UNCHANGED <<cardPublished, cardLeaseOwner, shadowLeaseOwner, shadowEpoch,
                 workerEpoch, memberOf, clusterStatus, mergedInto, assignCount,
                 cardGenError>>

(* Stale worker write attempt is rejected by lease guard (no-op) *)
StaleWriteRejected(w) ==
  /\ shadowLeaseOwner # w
  /\ workerEpoch[w] > 0
  /\ workerEpoch[w] < shadowEpoch
  /\ UNCHANGED vars

Next ==
  \/ \E w \in Workers : CardGenAcquire(w) \/ CardGenRelease(w)
  \/ \E w \in Workers, c \in Cards : CardGenPublish(w, c)
  \/ \E w \in Workers : ShadowAcquire(w) \/ ShadowExpireAndTakeover(w) \/ ShadowRelease(w)
  \/ \E w \in Workers : StaleWriteRejected(w)
  \/ \E w \in Workers, c \in Cards : ShadowEmbed(w, c) \/ ShadowAssignSingleton(w, c) \/ ShadowFail(w, c)
  \/ \E w \in Workers, c \in Cards, k \in Clusters : ShadowAssignJoin(w, c, k)
  \/ \E w \in Workers, dst \in Clusters, src \in Clusters : ShadowConsolidate(w, dst, src)

Spec == Init /\ [][Next]_vars

(* Required invariants *)
AtMostOneCluster ==
  \A c \in Cards : assignCount[c] <= 1 /\ (memberOf[c] = 0 \/ memberOf[c] \in Clusters)

ConsolidationNoCardLoss ==
  \A c \in Cards :
    cardState[c] = "assigned" =>
      memberOf[c] # 0 /\ clusterStatus[memberOf[c]] = "active"

NoDoubleAssign ==
  \A c \in Cards : assignCount[c] <= 1

CardGenIsolated ==
  ~cardGenError /\ (\A c \in Cards : cardState[c] # "none" => cardPublished[c])

ActiveMembershipOnly ==
  \A c \in Cards :
    memberOf[c] # 0 => clusterStatus[memberOf[c]] = "active"
=============================================================================

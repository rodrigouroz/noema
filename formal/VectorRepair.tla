-------------------------- MODULE VectorRepair --------------------------
EXTENDS Integers, FiniteSets

\* IDs order publication and, independently for survivor selection, stand
\* for cluster age with ties broken by id. One lease holder, one replay subject per step.
CONSTANT N
Ids == 1..N
VARIABLES pc, live, articles, indexed, version, stored, full, members, metadata,
          pending, ready, item, target
vars == <<pc, live, articles, indexed, version, stored, full, members, metadata,
          pending, ready, item, target>>
db == <<articles, indexed, version, stored, members, pending, ready>>
store == <<full, metadata>>
Cluster(a) == CHOOSE c \in Ids : <<a,c>> \in members
Legacy == {a \in live \cap indexed : version[a] = 1}
Protected == {Cluster(a) : a \in {i \in articles : version[i] = 4}}
Replay == {a \in live \cap indexed : version[a] = 2 /\ Cluster(a) \notin Protected}
Dirty == live \cap pending
First(S) == CHOOSE a \in S : \A b \in S : a <= b

Init ==
  /\ pc = "migration" /\ live = Ids /\ articles = Ids \ {N}
  /\ indexed = articles /\ version = [a \in Ids |-> 0]
  /\ stored = {} /\ full = {} /\ members = {<<a,a>> : a \in articles}
  /\ metadata = [a \in Ids |-> a] /\ pending = {}
  /\ ready = {2,4}
  /\ item = 0 /\ target = 0

MarkLegacy ==
  /\ pc = "migration" /\ pc' = "idle"
  /\ version' = [a \in Ids |-> 1]
  /\ UNCHANGED <<live, articles, indexed, stored, members, pending, ready, store, item, target>>

\* A Vectorize hit can have any index score. Only a stored neighbor
\* passing fresh cosine can supply its current cluster. Zero means no match.
Incoming == {a \in live \cap indexed \cap stored : Cluster(a) \in live}
Attach(b) ==
  /\ pc = "idle" /\ N \notin articles /\ N \in live
  /\ b \in Incoming \cup {0}
  /\ articles' = articles \cup {N}
  /\ members' = members \cup {<<N, IF b = 0 THEN N ELSE Cluster(b)>>}
  /\ UNCHANGED <<pc, live, indexed, pending, ready, metadata, item, target>>
  \* Legacy attach, or an on-mode commit followed by legacy repair (shadow or unset).
  /\ \/ UNCHANGED <<version, stored, full>>
     \/ /\ version' = [version EXCEPT ![N] = 4]
        /\ stored' = stored \cup {N} /\ full' = full \cup {N}

\* New indexing and phase A use the same AI and upsert steps. A crash
\* before marking a new article leaves it eligible for backlog indexing.
StartEmbed(a) ==
  /\ pc = "idle" /\ a \in Legacy \cup {i \in (articles \cap live) \ indexed : version[i] < 4}
  /\ item' = a /\ pc' = "embed"
  /\ UNCHANGED <<live, db, store, target>>

Embed ==
  /\ pc = "embed" /\ pc' = "upsert"
  /\ UNCHANGED <<live, db, store, item, target>>

Upsert ==
  /\ pc = "upsert" /\ pc' = "mark2"
  /\ full' = full \cup {item}
  /\ metadata' = [metadata EXCEPT ![item] = Cluster(item)]
  /\ UNCHANGED <<live, db, item, target>>

\* The same fenced D1 write stores the fresh vector and marks version 2.
MarkTwo ==
  /\ pc = "mark2" /\ pc' = "idle"
  /\ stored' = stored \cup {item}
  /\ indexed' = indexed \cup {item}
  /\ version' = [version EXCEPT ![item] = 2]
  /\ UNCHANGED <<live, articles, members, pending, ready, store, item, target>>

StartReplay ==
  /\ pc = "idle" /\ Legacy = {} /\ Dirty = {} /\ Replay # {}
  /\ item' = First(Replay) /\ pc' = IF Cluster(item') \in live THEN "reembed" ELSE "mark3"
  /\ UNCHANGED <<live, db, store, target>>

\* Re-embed the subject and restore its Vectorize entry without reading the index.
Reembed ==
  /\ pc = "reembed" /\ pc' = "restore"
  /\ UNCHANGED <<live, db, store, item, target>>

Restore ==
  /\ pc = "restore" /\ pc' = "match"
  /\ full' = full \cup {item}
  /\ metadata' = [metadata EXCEPT ![item] = Cluster(item)]
  /\ UNCHANGED <<live, db, item, target>>

\* Compare fresh AI output against all D1 vectors with current membership.
\* Abstract the strongest qualifying cosine match, or 0 for none.
Eligible == {a \in live \cap indexed \cap stored :
  Cluster(a) \in live /\ Cluster(a) # Cluster(item) /\ Cluster(a) \notin Protected}
Match(b) ==
  /\ pc = "match" /\ b \in Eligible \cup {0}
  /\ target' = IF b = 0 THEN Cluster(item) ELSE Cluster(b)
  /\ pc' = IF target' = Cluster(item) THEN "mark3" ELSE "merge"
  /\ UNCHANGED <<live, db, store, item>>

Merge ==
  LET keep == First({Cluster(item), target})
      drop == IF keep = target THEN Cluster(item) ELSE target
      moved == {a \in articles : <<a,drop>> \in members}
  IN /\ pc = "merge" /\ pc' = "drain"
     /\ members' = (members \ (moved \X {drop})) \cup (moved \X {keep})
     /\ version' = [version EXCEPT ![item] = 3]
     /\ pending' = pending \cup moved
     /\ ready' = IF drop \in ready THEN ready \cup {keep} ELSE ready
     /\ UNCHANGED <<live, articles, indexed, stored, store, item, target>>

\* The budget can defer refresh after the merge has durably queued it.
DeferRefresh ==
  /\ pc = "drain" /\ pc' = "advance"
  /\ UNCHANGED <<live, db, store, item, target>>

ReadMoved ==
  /\ pc \in {"idle","drain"} /\ Dirty # {}
  /\ pc' = IF pc = "idle" THEN "recover" ELSE "refresh"
  /\ UNCHANGED <<live, db, store, item, target>>

Refresh ==
  /\ pc \in {"recover","refresh"}
  /\ metadata' = [a \in Ids |-> IF a \in Dirty THEN Cluster(a) ELSE metadata[a]]
  /\ pc' = IF pc = "recover" THEN "recoverAck" ELSE "ack"
  /\ UNCHANGED <<live, db, full, item, target>>

Ack ==
  /\ pc \in {"recoverAck","ack"} /\ pending' = pending \ Dirty
  /\ pc' = IF pc = "recoverAck" THEN "idle" ELSE "advance"
  /\ UNCHANGED <<live, articles, indexed, version, stored, members, ready, store, item, target>>

MarkThree ==
  /\ pc = "mark3"
  /\ version' = [version EXCEPT ![item] = 3]
  /\ pc' = "advance"
  /\ UNCHANGED <<live, articles, indexed, stored, members, pending, ready, store, item, target>>

\* Both paths have committed version 3, even if refresh was deferred.
Advance ==
  /\ pc = "advance"
  /\ \/ pc' = "idle" /\ item' = item
     \/ /\ Replay # {}
        /\ item' = First(Replay)
        /\ pc' = IF Cluster(item') \in live THEN "restore" ELSE "mark3"
  /\ UNCHANGED <<live, db, store, target>>

\* With a valid lease a provider rejection records a partial run and
\* proceeds directly to synthesis admission. Crash covers lease loss.
ProviderFailure ==
  /\ pc \in {"embed","upsert","reembed","restore","recover","refresh"}
  /\ pc' = "partialSynthesis"
  /\ UNCHANGED <<live, db, store, item, target>>

Synthesis ==
  /\ pc = "partialSynthesis" /\ pc' = "idle"
  /\ UNCHANGED <<live, db, store, item, target>>

Crash ==
  /\ pc \notin {"idle","migration"} /\ pc' = "idle"
  /\ item' = 0 /\ target' = 0
  /\ UNCHANGED <<live, db, store>>

\* The cutoff is fixed within a run. Advance it between runs.
Expire ==
  /\ pc = "idle" /\ live # {} /\ live' = live \ {First(live)}
  /\ UNCHANGED <<pc, db, store, item, target>>

Next == MarkLegacy \/ (\E b \in 0..N : Attach(b)) \/ (\E a \in Ids : StartEmbed(a))
        \/ Embed \/ Upsert \/ MarkTwo \/ StartReplay \/ Reembed \/ Restore
        \/ (\E b \in 0..N : Match(b)) \/ Merge \/ DeferRefresh \/ ReadMoved \/ Refresh \/ Ack
        \/ MarkThree \/ Advance \/ ProviderFailure \/ Synthesis \/ Crash \/ Expire \/ (live = {} /\ UNCHANGED vars)
Spec == Init /\ [][Next]_vars

FreshAttachment == [][(N \notin articles /\ N \in articles') =>
  (Cluster(N)' = N \/ \E a \in Incoming : Cluster(a) = Cluster(N)')]_vars
VersionsMonotonic == [][\A a \in Ids : version'[a] >= version[a]]_vars
HasFullVector == \A a \in articles : version[a] >= 2 => a \in full \cap stored
PhaseOrdering ==
  pc \in {"reembed","restore","match","merge","drain","refresh","ack","mark3","advance"} =>
    /\ live \cap indexed \subseteq full \cap stored
    /\ Legacy = {}
ReplayProgress ==
  /\ pc \in {"reembed","restore","match","merge","mark3"} => version[item] = 2
  /\ pc \in {"drain","refresh","ack","advance"} => version[item] = 3
OneCluster ==
  /\ members \subseteq articles \X Ids
  /\ \A a \in articles : Cardinality({c \in Ids : <<a,c>> \in members}) = 1
Conservation == [][(pc = "merge") =>
  /\ articles' = articles /\ Cardinality(members') = Cardinality(members)]_vars
LiveMerge == pc = "merge" =>
  /\ Cluster(item) \in live /\ target \in live /\ Cluster(item) # target
ProtectedMerge == pc = "merge" =>
  /\ Cluster(item) \notin Protected /\ target \notin Protected
PublishedPreserved == [][(pc = "merge") =>
  \A a \in articles : Cluster(a) \in ready => Cluster(a)' \in ready']_vars
MetadataRecoverable ==
  \A a \in live \cap indexed : metadata[a] = Cluster(a) \/ a \in pending
=============================================================================

-------------------------- MODULE VectorRepair --------------------------
EXTENDS Integers, FiniteSets

\* IDs order publication and, independently for survivor selection, stand
\* for cluster age with ties broken by id. One lease holder, singleton batches.
CONSTANT N
Ids == 1..N
VARIABLES pc, live, articles, indexed, version, full, members, metadata,
          pending, item, target
vars == <<pc, live, articles, indexed, version, full, members, metadata,
          pending, item, target>>
db == <<articles, indexed, version, members, pending>>
store == <<full, metadata>>
Cluster(a) == CHOOSE c \in Ids : <<a,c>> \in members
Legacy == {a \in live \cap indexed : version[a] = 1}
Replay == {a \in live \cap indexed : version[a] = 2}
Dirty == live \cap pending
First(S) == CHOOSE a \in S : \A b \in S : a <= b

Init ==
  /\ pc = "migration" /\ live = Ids /\ articles = Ids \ {N}
  /\ indexed = articles /\ version = [a \in Ids |-> 0]
  /\ full = {} /\ members = {<<a,a>> : a \in articles}
  /\ metadata = [a \in Ids |-> a] /\ pending = {}
  /\ item = 0 /\ target = 0

MarkLegacy ==
  /\ pc = "migration" /\ pc' = "idle"
  /\ version' = [a \in Ids |-> 1]
  /\ UNCHANGED <<live, articles, indexed, members, pending, store, item, target>>

Attach ==
  /\ pc = "idle" /\ N \notin articles /\ N \in live
  /\ articles' = articles \cup {N} /\ members' = members \cup {<<N,N>>}
  /\ UNCHANGED <<pc, live, indexed, version, pending, store, item, target>>

\* New indexing and phase A use the same AI and upsert steps. A crash
\* before marking a new article leaves it eligible for backlog indexing.
StartEmbed(a) ==
  /\ pc = "idle" /\ a \in Legacy \cup ((articles \cap live) \ indexed)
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

MarkTwo ==
  /\ pc = "mark2" /\ pc' = "idle"
  /\ indexed' = indexed \cup {item}
  /\ version' = [version EXCEPT ![item] = 2]
  /\ UNCHANGED <<live, articles, members, pending, store, item, target>>

ReadVector ==
  /\ pc = "idle" /\ Legacy = {} /\ Dirty = {} /\ Replay # {}
  /\ item' = First(Replay) /\ pc' \in {"match","miss"}
  /\ UNCHANGED <<live, db, store, target>>

\* A transient getByIds miss causes an extra AI call and upsert.
Reembed ==
  /\ pc = "miss" /\ pc' = "restore"
  /\ UNCHANGED <<live, db, store, item, target>>

Restore ==
  /\ pc = "restore" /\ pc' = "match"
  /\ full' = full \cup {item}
  /\ metadata' = [metadata EXCEPT ![item] = Cluster(item)]
  /\ UNCHANGED <<live, db, item, target>>

\* Abstract the best qualifying neighbor by any other live indexed ID,
\* or 0 for no match. Resolve its membership in D1.
Match(b) ==
  /\ pc = "match" /\ b \in ((live \cap indexed) \ {item}) \cup {0}
  /\ target' = IF b = 0 THEN Cluster(item) ELSE Cluster(b)
  /\ pc' = IF target' = Cluster(item) THEN "mark3" ELSE "merge"
  /\ UNCHANGED <<live, db, store, item>>

Merge ==
  LET keep == First({Cluster(item), target})
      drop == IF keep = target THEN Cluster(item) ELSE target
      moved == {a \in articles : <<a,drop>> \in members}
  IN /\ pc = "merge" /\ pc' = "drain"
     /\ members' = (members \ (moved \X {drop})) \cup (moved \X {keep})
     /\ pending' = pending \cup moved
     /\ UNCHANGED <<live, articles, indexed, version, store, item, target>>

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
  /\ pc' = IF pc = "recoverAck" THEN "idle" ELSE "mark3"
  /\ UNCHANGED <<live, articles, indexed, version, members, store, item, target>>

MarkThree ==
  /\ pc = "mark3" /\ pc' = "idle"
  /\ version' = [version EXCEPT ![item] = 3]
  /\ UNCHANGED <<live, articles, indexed, members, pending, store, item, target>>

Crash ==
  /\ pc \notin {"idle","migration"} /\ pc' = "idle"
  /\ item' = 0 /\ target' = 0
  /\ UNCHANGED <<live, db, store>>

\* The cutoff is fixed within a run. Advance it between runs.
Expire ==
  /\ pc = "idle" /\ live # {} /\ live' = live \ {First(live)}
  /\ UNCHANGED <<pc, db, store, item, target>>

Next == MarkLegacy \/ Attach \/ (\E a \in Ids : StartEmbed(a))
        \/ Embed \/ Upsert \/ MarkTwo \/ ReadVector \/ Reembed \/ Restore
        \/ (\E b \in 0..N : Match(b)) \/ Merge \/ ReadMoved \/ Refresh \/ Ack
        \/ MarkThree \/ Crash \/ Expire \/ (live = {} /\ UNCHANGED vars)
Spec == Init /\ [][Next]_vars

VersionsMonotonic == [][\A a \in Ids : version'[a] >= version[a]]_vars
HasFullVector == \A a \in articles : version[a] = 3 => a \in full
PhaseOrdering ==
  pc \in {"miss","restore","match","merge","drain","refresh","ack","mark3"} =>
    /\ live \cap indexed \subseteq full
    /\ Legacy = {}
OneCluster ==
  /\ members \subseteq articles \X Ids
  /\ \A a \in articles : Cardinality({c \in Ids : <<a,c>> \in members}) = 1
Conservation == [][(pc = "merge") =>
  /\ articles' = articles /\ Cardinality(members') = Cardinality(members)]_vars
MetadataRecoverable ==
  \A a \in live \cap indexed : metadata[a] = Cluster(a) \/ a \in pending
=============================================================================

--------------------------- MODULE TemaClustering ---------------------------
EXTENDS Naturals, FiniteSets

Notes == 1..7
Outlets == <<1,2,3,1,2,4,5>>
Fact(i) == i # 7
VARIABLES n, event, topic, counts, shownE, shownT, forbidden
vars == <<n,event,topic,counts,shownE,shownT,forbidden>>

Active(f,k) == {f[i] : i \in 1..k}
Events == Active(event,n)
Topics == Active(topic,n)
Sources(e) == {Outlets[i] : i \in {j \in 1..n : event[j] = e}}
Big(e) == Cardinality(Sources(e)) >= 3
Veto(a,b) == Big(a) /\ Big(b) /\ Cardinality(Sources(a) \cap Sources(b)) >= 2
Size(t) == Cardinality({i \in 1..n : topic[i] = t})
Pairs(f,k) == {p \in (1..k) \X (1..k) : f[p[1]] = f[p[2]]}

Init ==
  /\ n = 0
  /\ event = [i \in Notes |-> 0]
  /\ topic = event
  /\ counts = event
  /\ shownE = {}
  /\ shownT = {}
  /\ forbidden = FALSE

\* Any committed state may have been shown. Preserve all previously shown pairs.
Publish ==
  /\ shownE' = shownE \cup Pairs(event,n)
  /\ shownT' = shownT \cup Pairs(topic,n)
  /\ counts' = [t \in Notes |-> Cardinality(
       {e \in Active(event',n') : topic'[e] = t /\ Fact(e)})]

\* Two trios of reports plus a profile. Within each trio the later reports
\* may join its lead or start a new event. Classifier outcomes are abstract.
Arrive ==
  /\ n < 7
  /\ n' = n+1
  /\ \E e \in (IF n \in {1,2} THEN {1,n+1}
               ELSE IF n \in {4,5} THEN {4,n+1} ELSE {n+1}) :
      \E t \in (IF e <= n THEN {topic[e]} ELSE Topics \cup {n+1}) :
        /\ event' = [event EXCEPT ![n+1] = e]
        /\ topic' = [topic EXCEPT ![n+1] = t]
  /\ UNCHANGED forbidden

F3b ==
  /\ n >= 6
  /\ \E a,b \in Events :
      /\ a < b /\ topic[a] = topic[b] /\ Fact(a) = Fact(b)
      /\ ~Veto(a,b)
      /\ event' = [i \in Notes |-> IF event[i] = b THEN a ELSE event[i]]
      /\ forbidden' = (Cardinality(Sources(a)) >= 3 /\
                       Cardinality(Sources(b)) >= 3 /\
                       Cardinality(Sources(a) \cap Sources(b)) >= 2)
  /\ UNCHANGED <<n,topic>>

\* An eligible lexical match with positive confirmation only moves topics.
L2 ==
  /\ \E a,b \in Topics :
      /\ a # b /\ Size(a) <= 3 /\ Size(b) >= 3
      /\ topic' = [i \in Notes |-> IF topic[i] = a THEN b ELSE topic[i]]
  /\ UNCHANGED <<n,event,forbidden>>

Next == ((Arrive \/ F3b \/ L2) /\ Publish) \/ UNCHANGED vars
Spec == Init /\ [][Next]_vars
Membership == \A i \in 1..n :
  /\ event[i] \in 1..n /\ event[event[i]] = event[i]
  /\ topic[i] \in 1..n /\ topic[topic[i]] = topic[i]
ActiveParents == \A e \in Events :
  /\ topic[e] \in Topics
  /\ \A i \in 1..n : event[i] = e => topic[i] = topic[e]
NeverSplit == shownE \subseteq Pairs(event,n) /\ shownT \subseteq Pairs(topic,n)
SiblingSafety == ~forbidden
OnlyFacts == \A t \in Topics :
  counts[t] = Cardinality({event[i] : i \in {j \in 1..n : topic[j] = t /\ Fact(j)}})
=============================================================================

--------------------------- MODULE TemaClustering ---------------------------
EXTENDS Naturals, FiniteSets

Notes == 1..7
Outlets == <<1,2,3,1,2,4,5>>
Fact(i) == i # 7
VARIABLES n, event, topic, counts, shownE, shownT, forbidden, namedAt, drift, churn
vars == <<n,event,topic,counts,shownE,shownT,forbidden,namedAt,drift,churn>>

Active(f,k) == {f[i] : i \in 1..k}
Events == Active(event,n)
Topics == Active(topic,n)
Sources(e) == {Outlets[i] : i \in {j \in 1..n : event[j] = e}}
Big(e) == Cardinality(Sources(e)) >= 3
Veto(a,b) == Big(a) /\ Big(b) /\ Cardinality(Sources(a) \cap Sources(b)) >= 2
Size(t) == Cardinality({i \in 1..n : topic[i] = t})
Pairs(f,k) == {p \in (1..k) \X (1..k) : f[p[1]] = f[p[2]]}

\* Abstract core by the seminal event. Compatibility is non-transitive:
\* adjacent cores can overlap even though the endpoints cannot.
Compatible(i,t) == i <= t + 4 /\ t <= i + 4
\* Abstract entity or trigger evidence separately from compatibility.
Evidence(i,t) == i <= t + 2 /\ t <= i + 2
Covered(t) == Cardinality({Outlets[i] : i \in {j \in 1..n : topic[j] = t}}) > 1
\* A strong triggering pair (>= 0.72) can span weak cores (< 0.5).
\* Core distance abstracts similarity independently of the pair vote.
Bridge(a,b,strongPair) == strongPair /\ (a > b + 1 \/ b > a + 1)
Supported(a,b,strongPair) ==
  Evidence(a,b) \/ (~Bridge(a,b,strongPair) /\ Covered(a) /\ Covered(b))
\* The seminal event represents the online candidate.
Anchored(i,t) == i = t \/ (Compatible(i,t) /\
    (Cardinality(Sources(event[t])) > 1 \/ Evidence(i,t)))
EventCount(e,f,k,t) == Cardinality({e[i] : i \in {j \in 1..k : f[j] = t}})
Before(t) == EventCount(event,topic,n,t)
After(t) == EventCount(event',topic',n',t)
MultiMerge(t) == Before(t) >= 2 /\
  \E s \in Topics : s # t /\ topic'[s] = t /\ Before(s) >= 2
\* A publish step abstracts successful naming at reconciliation.
Name ==
  /\ namedAt' = [t \in Notes |->
       IF After(t) = 0 THEN 0
       ELSE IF After(t) >= 2 /\ (After(t) >= 3 * namedAt[t] \/ MultiMerge(t))
            THEN After(t) ELSE namedAt[t]]
  /\ churn' = (\E t \in Topics \cap Active(topic',n') :
       namedAt[t] > 0 /\ namedAt'[t] # namedAt[t] /\
       After(t) < 3 * namedAt[t] /\ ~MultiMerge(t))

Init ==
  /\ n = 0
  /\ event = [i \in Notes |-> 0]
  /\ topic = event
  /\ counts = event
  /\ shownE = {}
  /\ shownT = {}
  /\ forbidden = FALSE
  /\ namedAt = event
  /\ drift = FALSE
  /\ churn = FALSE

\* Any committed state may have been shown. Preserve all previously shown pairs.
\* Audit the actual new event parent and every displaced root against the
\* previous core, independently of the candidate chosen by the classifier.
CheckCores(strongPair) ==
  /\ drift' = ((n' > n /\ event'[n'] = n' /\ ~Anchored(n',topic'[n']))
                \/ (\E s \in Topics :
                      LET t == topic'[s] IN
                        \/ ~Compatible(s,t)
                        \/ ~Supported(s,t,strongPair)
                        \/ (Bridge(s,t,strongPair) /\ ~Evidence(s,t))))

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
        /\ (e <= n \/ Anchored(n+1,t))
        /\ event' = [event EXCEPT ![n+1] = e]
        /\ topic' = [topic EXCEPT ![n+1] = t]
  /\ UNCHANGED forbidden

\* Both strict and paraphrase confirmations use this same transition.
\* Next permits it after L2, checking the new siblings and live sources.
\* Abstract positive votes. Within a trio linkage is strict. Across
\* trios an overlapping paraphrase also needs high similarity.
Strict(a,b) == (a <= 3) = (b <= 3)
High(a,b) == b <= a + 3
F3b ==
  /\ n >= 6
  /\ \E a,b \in Events :
      /\ a < b /\ topic[a] = topic[b] /\ Fact(a) = Fact(b)
      /\ ~Veto(a,b)
      /\ Strict(a,b) \/ (~(Big(a) /\ Big(b)) /\
          (Sources(a) \cap Sources(b) = {} \/ High(a,b)))
      /\ event' = [i \in Notes |-> IF event[i] = b THEN a ELSE event[i]]
      /\ forbidden' = ((Cardinality(Sources(a)) >= 3 /\
                       Cardinality(Sources(b)) >= 3 /\
                       Cardinality(Sources(a) \cap Sources(b)) >= 2)
                      \/ (~Strict(a,b) /\ Sources(a) \cap Sources(b) # {} /\ ~High(a,b)))
  /\ UNCHANGED <<n,topic>>

\* A T vote or lexical confirmation moves topics only with core support.
L2(strongPair) ==
  /\ \E a,b \in Topics :
      /\ a # b /\ Size(a) <= 3 /\ Size(b) >= 3
      /\ Compatible(a,b) /\ Supported(a,b,strongPair)
      /\ topic' = [i \in Notes |-> IF topic[i] = a THEN b ELSE topic[i]]
  /\ UNCHANGED <<n,event,forbidden>>

\* T votes explore both pair strengths. Multi-outlet lexical matches use
\* TRUE to require Evidence for weak cores. Other lexical matches use FALSE.
Next == ( (((Arrive \/ F3b) /\ CheckCores(FALSE))
           \/ (\E strongPair \in BOOLEAN : L2(strongPair) /\ CheckCores(strongPair)))
          /\ Publish /\ Name)
        \/ UNCHANGED vars
Spec == Init /\ [][Next]_vars
Membership == \A i \in 1..n :
  /\ event[i] \in 1..n /\ event[event[i]] = event[i]
  /\ topic[i] \in 1..n /\ topic[topic[i]] = topic[i]
ActiveParents == \A e \in Events :
  /\ topic[e] \in Topics
  /\ \A i \in 1..n : event[i] = e => topic[i] = topic[e]
NeverSplit == shownE \subseteq Pairs(event,n) /\ shownT \subseteq Pairs(topic,n)
CoreAnchored == ~drift
StableTitles == ~churn /\
  \A t \in Topics : Before(t) >= 2 => (namedAt[t] >= 2 /\ Before(t) < 3 * namedAt[t])
SiblingSafety == ~forbidden
OnlyFacts == \A t \in Topics :
  counts[t] = Cardinality({event[i] : i \in {j \in 1..n : topic[j] = t /\ Fact(j)}})
=============================================================================

----------------------------- MODULE TwoStage -----------------------------
EXTENDS Naturals
CONSTANT N, Budget
Ids == 1..N
Modes == {"shadow", "on"}
VARIABLES mode, published, baseline, proposed, outcome, calls, runs, pending, queued, lost, oldFacts, oldGroups, stale, applied
vars == <<mode, published, baseline, proposed, outcome, calls, runs, pending, queued, lost, oldFacts, oldGroups, stale, applied>>

Init ==
    /\ mode \in Modes
    /\ published = [i \in Ids |-> 0]
    /\ baseline = published
    /\ proposed = published
    /\ outcome = [i \in Ids |-> "waiting"]
    /\ calls = 0
    /\ runs = 1
    /\ pending = 0
    /\ queued = {} /\ lost = {} /\ oldFacts = {} /\ oldGroups = {} /\ stale = {} /\ applied = {}

aux == <<queued, lost, oldFacts, oldGroups, stale, applied>>
(* The legacy choice commits before an independent queue attempt. *)
Publish(i) ==
    /\ mode # "on" /\ published[i] = 0
    /\ \E c \in Ids :
        /\ c = i \/ published[c] = c
        /\ published' = [published EXCEPT ![i] = c]
        /\ baseline' = [baseline EXCEPT ![i] = c]
    /\ UNCHANGED <<mode, proposed, outcome, calls, runs, pending, aux>>

Enqueue(i) ==
    /\ mode = "shadow" /\ published[i] # 0 /\ proposed[i] = 0 /\ i \notin queued \cup lost
    /\ \/ /\ queued' = queued \cup {i} /\ UNCHANGED lost
       \/ /\ lost' = lost \cup {i} /\ UNCHANGED queued
    /\ UNCHANGED <<mode, published, baseline, proposed, outcome, calls, runs, pending, oldFacts, oldGroups, stale, applied>>

Eligible(j) == proposed[j] # 0 /\ j \notin stale
Ready(i) == proposed[i] = 0 /\ (mode = "on" \/ i \in queued)
Start(i) ==
    /\ pending = 0 /\ Ready(i) /\ calls < Budget
    /\ \E j \in Ids : Eligible(j)
    /\ pending' = i /\ calls' = calls + 1
    /\ UNCHANGED <<mode, published, baseline, proposed, outcome, runs, aux>>

Commit(i, c, why) ==
    /\ proposed' = [proposed EXCEPT ![i] = c]
    /\ outcome' = [outcome EXCEPT ![i] = why]
    /\ published' = IF mode = "on" THEN [published EXCEPT ![i] = c] ELSE published
    /\ pending' = 0
    /\ UNCHANGED <<mode, baseline, calls, runs, aux>>

Decide(i) ==
    \/ /\ pending = i
       /\ (\/ \E j \in Ids : Eligible(j) /\ Commit(i, proposed[j], "join")
           \/ \E why \in {"reject", "failure"} : Commit(i, i, why))
    \/ /\ pending = 0 /\ Ready(i)
       /\ Commit(i, i, IF calls = Budget THEN "budget" ELSE "no_candidate")

(* Discard in-flight work on lease loss. Committed decisions survive. *)
Restart ==
    /\ runs < 2 /\ runs' = runs + 1
    /\ calls' = 0 /\ pending' = 0
    /\ oldFacts' \in SUBSET {i \in Ids : proposed[i] = i}
    /\ oldGroups' \in SUBSET {i \in Ids : published[i] = i}
    /\ stale' = {j \in Ids : proposed[j] \in oldFacts'}
    /\ mode' \in IF mode = "on" THEN {"shadow","unset","on"} ELSE {mode}
    /\ baseline' = IF mode' # mode THEN published ELSE baseline
    /\ applied' = IF mode = "on" THEN {i \in Ids : published[i] # 0} ELSE applied
    /\ UNCHANGED <<published, proposed, outcome, queued, lost>>
Next == Restart \/ (\E i \in Ids : Publish(i) \/ Enqueue(i) \/ Start(i) \/ Decide(i))
        \/ (mode = "unset" /\ UNCHANGED vars)
        \/ ((\A i \in Ids : proposed[i] # 0 \/ i \in lost) /\ UNCHANGED vars)
Spec == Init /\ [][Next]_vars

Isolated == IF mode = "on" THEN published = proposed ELSE published = baseline
Rollback == \A i \in applied : published[i] = proposed[i] /\ i \notin queued
QueueIsolation == \A i \in lost : published[i] # 0 /\ proposed[i] = 0
Window == \A j \in Ids : proposed[j] # 0 =>
    /\ Eligible(j) = (proposed[j] \notin oldFacts)
    /\ (published[j] \in oldGroups /\ proposed[j] \notin oldFacts => Eligible(j))
LiveJoin == [][\A i \in Ids : proposed[i] = 0 /\ outcome'[i] = "join" =>
    proposed'[i] \notin oldFacts]_vars
Bounded == calls \in 0..Budget
SafeDecision == \A i \in Ids :
    /\ (outcome[i] = "waiting") = (proposed[i] = 0)
    /\ (proposed[i] # 0 =>
        /\ published[i] # 0
        /\ proposed[proposed[i]] = proposed[i]
        /\ (outcome[i] = "join") = (proposed[i] # i))
Durable == [][\A i \in Ids : proposed[i] # 0 =>
              /\ proposed'[i] = proposed[i]
              /\ outcome'[i] = outcome[i]]_vars
=============================================================================

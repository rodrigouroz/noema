----------------------------- MODULE TwoStage -----------------------------
EXTENDS Naturals
CONSTANT N, Budget
Ids == 1..N
Modes == {"shadow", "on"}
VARIABLES mode, published, baseline, proposed, outcome, calls, runs, pending
vars == <<mode, published, baseline, proposed, outcome, calls, runs, pending>>

Init ==
    /\ mode \in Modes
    /\ published = [i \in Ids |-> 0]
    /\ baseline = published
    /\ proposed = published
    /\ outcome = [i \in Ids |-> "waiting"]
    /\ calls = 0
    /\ runs = 1
    /\ pending = 0

(* Publication and enqueue are one fenced write. The legacy choice is arbitrary. *)
Publish(i) ==
    /\ mode = "shadow" /\ published[i] = 0
    /\ \E c \in Ids :
        /\ c = i \/ published[c] = c
        /\ published' = [published EXCEPT ![i] = c]
        /\ baseline' = [baseline EXCEPT ![i] = c]
    /\ UNCHANGED <<mode, proposed, outcome, calls, runs, pending>>

Ready(i) == proposed[i] = 0 /\ (mode = "on" \/ published[i] # 0)
Start(i) ==
    /\ pending = 0 /\ Ready(i) /\ calls < Budget
    /\ \E j \in Ids : proposed[j] # 0
    /\ pending' = i /\ calls' = calls + 1
    /\ UNCHANGED <<mode, published, baseline, proposed, outcome, runs>>

Commit(i, c, why) ==
    /\ proposed' = [proposed EXCEPT ![i] = c]
    /\ outcome' = [outcome EXCEPT ![i] = why]
    /\ published' = IF mode = "on" THEN [published EXCEPT ![i] = c] ELSE published
    /\ pending' = 0
    /\ UNCHANGED <<mode, baseline, calls, runs>>

Decide(i) ==
    \/ /\ pending = i
       /\ (\/ \E j \in Ids : proposed[j] # 0 /\ Commit(i, proposed[j], "join")
           \/ \E why \in {"reject", "failure"} : Commit(i, i, why))
    \/ /\ pending = 0 /\ Ready(i)
       /\ Commit(i, i, IF calls = Budget THEN "budget" ELSE "no_candidate")

(* Discard in-flight work on lease loss. Committed decisions survive. *)
Restart ==
    /\ runs < 2 /\ runs' = runs + 1
    /\ calls' = 0 /\ pending' = 0
    /\ UNCHANGED <<mode, published, baseline, proposed, outcome>>
Next == Restart \/ (\E i \in Ids : Publish(i) \/ Start(i) \/ Decide(i))
        \/ ((\A i \in Ids : proposed[i] # 0) /\ UNCHANGED vars)
Spec == Init /\ [][Next]_vars

Isolated == IF mode = "shadow" THEN published = baseline ELSE published = proposed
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

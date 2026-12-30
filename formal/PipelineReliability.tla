------------------------ MODULE PipelineReliability ------------------------
EXTENDS Naturals, Sequences, FiniteSets
CONSTANTS W, CardCap, ShadowCap, MaxAttempts, StaleTTL, Horizon
VARIABLES now, cards, shadow, status, attempts, nextRetryAt, startedAt,
          token, reserved, inflight, staleWrite

row == <<status, attempts, nextRetryAt, startedAt, token>>
vars == <<now, cards, shadow, row, reserved, inflight, staleWrite>>

Init ==
  /\ now = 0 /\ cards = <<>> /\ shadow = <<>>
  /\ status = "pending" /\ attempts = 0 /\ nextRetryAt = 0
  /\ startedAt = 0 /\ token = 0 /\ reserved = {} /\ inflight = {} /\ staleWrite = FALSE

\* Count reservations by index so equal timestamps are distinct requests.
Recent(log) == Cardinality({i \in 1..Len(log) : log[i] + W > now})
Due == attempts < MaxAttempts /\
       (status = "pending" \/
        (status = "failed" /\ now >= nextRetryAt) \/
        (status = "started" /\ now >= startedAt + StaleTTL))
\* A slot is charged before a worker claims the row. A delayed worker
\* can lose the race, or disappear without using its reservation.
Reserve ==
  /\ Due /\ Recent(cards) < CardCap
  /\ cards' = Append(cards, now)
  /\ reserved' = reserved \cup {Len(cards) + 1}
  /\ UNCHANGED <<now, shadow, row, inflight, staleWrite>>

Claim(worker) ==
  /\ worker \in reserved
  /\ reserved' = reserved \ {worker}
  /\ IF Due
     THEN /\ token' = worker
          /\ inflight' = inflight \cup {worker}
          /\ status' = "started" /\ startedAt' = now
     ELSE UNCHANGED <<token, inflight, status, startedAt>>
  /\ UNCHANGED <<now, cards, shadow, attempts, nextRetryAt, staleWrite>>

Finish(worker, failed) ==
  /\ worker \in inflight
  /\ inflight' = inflight \ {worker}
  /\ IF status = "started" /\ token = worker
     THEN /\ status' = IF failed THEN "failed" ELSE "ready"
          /\ attempts' = IF failed THEN attempts + 1 ELSE attempts
          /\ nextRetryAt' = IF failed THEN now + 3^attempts ELSE nextRetryAt
          /\ token' = 0 /\ startedAt' = startedAt
     ELSE UNCHANGED row
  /\ staleWrite' = ((worker # token \/ status # "started") /\ row' # row)
  /\ UNCHANGED <<now, cards, shadow, reserved>>

ShadowCall ==
  /\ Recent(shadow) < ShadowCap
  /\ shadow' = Append(shadow, now)
  /\ UNCHANGED <<now, cards, row, reserved, inflight, staleWrite>>

Tick ==
  /\ now < Horizon
  /\ now' = now + 1
  /\ UNCHANGED <<cards, shadow, row, reserved, inflight, staleWrite>>

Next == Reserve \/ ShadowCall \/ Tick
        \/ (\E w \in reserved : Claim(w))
        \/ (\E w \in inflight, f \in BOOLEAN : Finish(w, f))
        \/ (now = Horizon /\ UNCHANGED vars)
Spec == Init /\ [][Next]_vars /\ WF_vars(Reserve)

RateLimitNeverExceeded ==
  /\ Recent(cards) <= CardCap
  /\ Recent(shadow) <= ShadowCap
  /\ Recent(cards) + Recent(shadow) <= CardCap + ShadowCap
CardNeverStarvedByShadow ==
  (Due /\ Recent(cards) < CardCap /\ Recent(shadow) = ShadowCap) => ENABLED Reserve
NoStaleOverwrite == ~staleWrite
BoundedRetries == attempts \in 0..MaxAttempts
NoCardLost ==
  \/ status = "ready"
  \/ (status = "pending" /\ Due)
  \/ (status = "started" /\ token \in inflight /\ token # 0
      /\ attempts < MaxAttempts /\ (now < startedAt + StaleTTL \/ Due))
  \/ (status = "failed" /\ token = 0 /\
      (attempts = MaxAttempts \/ (attempts < MaxAttempts /\ (now < nextRetryAt \/ Due))))
AdmissionProgress == (Due /\ Recent(cards) < CardCap) ~> (~Due \/ Recent(cards) = CardCap)
=============================================================================

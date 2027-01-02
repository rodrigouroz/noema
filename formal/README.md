# Noema Pipeline Sync v2 — Architecture & Formal Verification

This document describes the pipeline implementation and its TLA+ model. The bounded model checks lease, feed and cluster safety. It does not prove throughput, AI quality, external service behavior or liveness. See §4 for verification.

## 1. Pipeline architecture

### Fix 1 — Concurrency, Bounded Runtime & Run-Overlap Guard
- **Atomic D1 lease (`pipeline_leases`)**: Single row keyed by `name = 'pipeline'` with `owner_id` (unique `runId`), `acquired_at`, and `expires_at = now + LEASE_TTL_MS` (`240_000` ms = 4 min, strictly less than the 15-minute cron interval and well above the run budget).
- **Atomic acquire / stale-lease takeover**: Single conditional upsert using SQLite time for acquisition and expiry (`ON CONFLICT(name) DO UPDATE ... WHERE pipeline_leases.expires_at <= excluded.acquired_at`). If `meta.changes === 0`, log `{ event: "pipeline_skipped", reason: "lease_held" }` and return early without writing a `'running'` row to `pipeline_runs` (keeping `/api/sources` `latestRun` clean).
- **Atomic CAS release**: In `finally`, run `DELETE FROM pipeline_leases WHERE name = 'pipeline' AND owner_id = ?`. A stalled/zombie worker whose lease expired and was taken over by another worker cannot delete the new owner's lease.
- **Bounded feed concurrency**: Feeds run in a fixed-concurrency worker pool (`FEED_CONCURRENCY = 4`, safely below Cloudflare Workers' 6 simultaneous outbound connection limit).
- **Soft admission budget**: The worker measures elapsed time from run start. It stops admitting Vectorize backlog items at 30 seconds and skips the pending query and new triage work at 60 seconds. This reserves about 30 seconds for repair and synthesis within the 90-second run budget. Feeds and in-flight calls can consume that time. The worker logs `budget_reached: true` when the full budget expires. A release failure emits `lease_release_failed` and preserves the run log and any prior error.

### Fix 2 — Queue Ordering & Cold-Start Source Balancing
- `src/pipeline/run.ts` selects pending articles with a freshest-first, source-balanced window query:
  ```sql
  WITH ranked AS (
    SELECT
      a.*,
      ROW_NUMBER() OVER (
        PARTITION BY a.source_id
        ORDER BY a.published_at DESC, a.id ASC
      ) AS rn
    FROM articles a
    WHERE a.published_at >= ? AND a.is_hard_news IS NULL
  )
  SELECT id, source_id, url, title, COALESCE(description, '') AS description,
         excerpt, published_at
  FROM ranked
  ORDER BY rn ASC, published_at DESC, id ASC
  LIMIT 80
  ```
- Backed by partial index `articles_pending_triage(source_id, published_at DESC) WHERE is_hard_news IS NULL`.
- With 14 outlets each supplying enough rows, the first 80 selections include 5–6 per outlet. A short budget can truncate this prefix. Neither successful triage nor multi-source matches are guaranteed. Join enabled sources if disabled outlets must be excluded. The partial index may help ordering but the window still ranks the eligible set.

### Fix 3 — Bounded Re-Synthesis & Retry Backoff
- **Non-destructive `ready` preservation**: Attaching a new article to a `ready` cluster NEVER blanks its synthesis or flips `status` back to `'pending'`. Readers always see the last committed synthesis while updates happen in the background.
- **Material re-synthesis trigger**: A `ready` cluster is only eligible for re-synthesis when ALL of:
  1. `source_count >= synthesized_source_count + 2` (`RESYNTH_SOURCE_DELTA = 2`)
  2. `synthesized_at + 3_600_000 <= now` (`RESYNTH_COOLDOWN_MS = 1h`)
  3. `synthesis_attempts < 3` (`MAX_SYNTHESIS_ATTEMPTS = 3`)
  4. `next_synthesis_at <= now`
- **Priority ordering**: Synthesis selection prioritizes unsynthesized clusters first (`CASE WHEN status = 'pending' THEN 0 ELSE 1 END ASC, source_count DESC, updated_at DESC LIMIT 10`) so pending work wins each selection. Continuous pending demand can defer refreshes.
- **Lease-fenced monotonic CAS commit (`revision = revision + 1`)**: `CommitSynthesis` runs a single `db.batch()` that updates `cluster_articles.headline_tone` guarded by `EXISTS (... WHERE id = ? AND revision = ?)` FIRST, then updates `clusters` setting `status = 'ready'`, `synthesized_source_count = source_count`, `synthesized_at = now`, `synthesis_attempts = 0`, `next_synthesis_at = 0`, and **`revision = revision + 1`** `WHERE id = ? AND revision = ?`.
  - Bumping `revision` on commit ensures a stale/zombie worker that started at the same revision cannot overwrite a newly committed synthesis or clobber its `synthesis_attempts`.
  - Read the **last** batch result for the cluster update. If `write.meta.changes === 0`, treat as an optimistic concurrency conflict (`synthesis_stale`), not a quality rejection (no backoff applied to the newer revision).
- **Exponential backoff & attempt cap on rejection**: After final AI/validation failure (one attempt per synthesis job, including internal retries), execute a fenced conditional update `WHERE id = ? AND revision = ? AND synthesis_attempts < 3`:
  - Do not charge database errors, lease loss or ambiguous commit responses as AI failures.
  - Failure 1 -> `synthesis_attempts = 1`, `next_synthesis_at = now + 15m`
  - Failure 2 -> `synthesis_attempts = 2`, `next_synthesis_at = now + 30m`
  - Failure 3 -> `synthesis_attempts = 3`, `next_synthesis_at = 0`; if `status = 'pending'` (never synthesized), transition to `status = 'failed'`; if `status = 'ready'`, **stay `status = 'ready'`** and stop retrying until a new distinct source arrives.
- **New-source revival**: When `AttachArticle` increases `source_count` (a genuinely new distinct outlet), reset `synthesis_attempts = 0, next_synthesis_at = 0` and revive `'failed' -> 'pending'` (while leaving `'ready'` as `'ready'`). Same-source attaches bump `revision` and `updated_at` without resetting backoff or `'failed'`.
- `client/Detail.tsx` treats all non-ready clusters as unsynthesized. The integration test applies migration 0002 and checks revision 5 after synthesis and 6 after a concurrent update.

### Fix 4 — Infobae Feeds & Per-Feed Polling State
- **Independent `feed_state` table** keyed by `feed_url` (referencing `sources(id)`): tracks `last_success_at`, `last_attempt_at`, `consecutive_failures`, `next_retry_at`, and `last_error`.
- **Bootstrap** after source upserts and before due selection. Insert each current catalog URL with its source ID and `ON CONFLICT(feed_url) DO NOTHING`. Require unique URL ownership, schedule only current catalog pairs, and dispatch once per URL per run. New rows are immediately due. Do not infer per-feed success from legacy source timestamps.
- **Independent scheduling**: A feed is due iff `s.enabled = 1 AND f.next_retry_at <= now AND (f.consecutive_failures > 0 OR f.last_success_at = 0 OR f.last_success_at + s.poll_interval_minutes * 60000 <= now)`.
- **Independent exponential backoff**: Failure on one feed updates ONLY its own `feed_state` row with `backoff = min(6h, 15m * 2^(consecutive_failures - 1))` (15m, 30m, 60m, 120m, 240m, capped at 360m). Healthy sibling feeds for the same outlet record `last_success_at = now` and keep their normal poll cadence — never blocked and never forced into early re-polls.
- **Diagnostics & RSS headers**:
  - `fetchFeed` sends `Accept: application/rss+xml, application/atom+xml, application/xml;q=0.9, text/xml;q=0.8, */*;q=0.1` and `Accept-Language: es-AR,es;q=0.9`.
  - The worker stores sanitized failure details in `feed_state.last_error`, logs a structured `feed_error` event and includes a bounded summary in the publicly visible `pipeline_runs.error_message`.

### Fix 5 — Clustering Quality (Title + Cleaned Description Snippet)
- Pending clustering and backlog indexing both call `embeddingInput` in `src/pipeline/cluster.ts`. It collapses whitespace, removes duplicate title text and limits the description snippet to 240 characters and the combined input to 400 characters.
- The worker indexes committed memberships using stable article metadata, including publication time. It sets the D1 flag after a successful Vectorize upsert. Vectorize writes occur outside the D1 transaction. Existing vectors retain their original input until replaced.

---

## 2. One-time D1 migration (`migrations/0002_pipeline_sync.sql`)

Drain legacy writers before cutover. Apply once after 0001 in each database. The migration restores ready rows that the legacy attach path demoted without clearing `prompt_version` or facts. Counts and update times are conservative baselines because the original synthesis snapshot cannot be recovered. No JSON, votes, revisions or article links change.

```sql
CREATE TABLE IF NOT EXISTS pipeline_leases (
  name TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  acquired_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS feed_state (
  feed_url TEXT PRIMARY KEY,
  source_id TEXT NOT NULL REFERENCES sources(id),
  last_success_at INTEGER NOT NULL DEFAULT 0,
  last_attempt_at INTEGER NOT NULL DEFAULT 0,
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  next_retry_at INTEGER NOT NULL DEFAULT 0,
  last_error TEXT
);


ALTER TABLE clusters ADD COLUMN synthesized_source_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE clusters ADD COLUMN synthesized_at INTEGER NOT NULL DEFAULT 0;
ALTER TABLE clusters ADD COLUMN synthesis_attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE clusters ADD COLUMN next_synthesis_at INTEGER NOT NULL DEFAULT 0;

UPDATE clusters
SET status = 'ready',
    synthesized_source_count = source_count,
    synthesized_at = updated_at
WHERE status = 'ready' OR (status = 'pending' AND prompt_version IS NOT NULL);

CREATE INDEX IF NOT EXISTS articles_pending_triage
  ON articles(source_id, published_at DESC)
  WHERE is_hard_news IS NULL;


```

---

Both story endpoints select explicit columns and return all statuses. Ranking has no status filter. A failed story remains public. The two detail reads can straddle a commit, so batch them if a consistent facts/tones snapshot is required. A crash can leave a running log row until a newer run supersedes it. Defer extra feed and cluster indexes pending query-plan evidence. The existing recent_clusters index covers the time window.

## 3. Transaction boundaries

Use a fresh UUID per invocation. Acquire using the UPSERT below with both timestamps computed in that statement from SQLite time. Never reuse the run-start timestamp for lease checks, cooldowns or backoff.

**Fence every shared write batch** including source/bootstrap writes, each article chunk, feed outcomes, negative triage, attachments, synthesis outcomes and vector flags. Prepend this statement inside the same D1 batch. The deliberate NOT NULL violation aborts the batch on missing, replaced or expired ownership. No worker-side preflight or check of a zero-row result after the batch can roll back later statements. Use normal abort semantics, never OR IGNORE on this guard.

```sql
INSERT INTO pipeline_leases(name, owner_id, acquired_at, expires_at)
SELECT 'pipeline', NULL, 0, 0
WHERE NOT EXISTS (
  SELECT 1 FROM pipeline_leases
  WHERE name = 'pipeline' AND owner_id = ?
    AND expires_at > CAST(strftime('%s','now') AS INTEGER)*1000
                     + CAST(substr(strftime('%f','now'),4,3) AS INTEGER)
);
```

Lease validity is evaluated at transaction admission. A takeover cannot interleave between statements. Stop on fence failure. Keep infrastructure errors separate from feed/AI failures. Release by owner even after expiry. Only a run's own log may be finalized without the fence. Skip all finalization for a lost acquisition. Keep triage and synthesis serial per owner. Require is_hard_news IS NULL on decisions and retain the strict unique membership insert so duplicates roll back. Compute distinct counts inside the attach batch. Feed inserts may partially complete before a crash, so retain URL-hash deduplication and record success only after all chunks commit.

Use positional bindings for symbolic timestamps in the SQL sketches. The table lists batch bodies **after** the fence. Reads, network calls and writes are separate. Read synthesis inputs with the selected revision in one consistent query or read batch. Recheck revision in every tone update and the final cluster update. Never split a synthesis commit across batches. A rejected job leaves revision unchanged, which is safe only with the lease fence and one job per cluster per owner at a time.

| TLA+ Action | Exact SQL / Worker Step |
|---|---|
| `AcquireLease(w)` | `INSERT INTO pipeline_leases(name, owner_id, acquired_at, expires_at) SELECT 'pipeline', ?, t, t+240000 FROM (SELECT CAST(strftime('%s','now') AS INTEGER)*1000 + CAST(substr(strftime('%f','now'),4,3) AS INTEGER) AS t) WHERE true ON CONFLICT(name) DO UPDATE SET owner_id=excluded.owner_id, acquired_at=excluded.acquired_at, expires_at=excluded.expires_at WHERE pipeline_leases.expires_at <= excluded.acquired_at` (succeeds iff `meta.changes === 1`) |
| `ReleaseLease(w)` | `DELETE FROM pipeline_leases WHERE name = 'pipeline' AND owner_id = ?` (executed in `finally`; no-op if lease was taken over by another owner) |
| `CrashWorker(w)` | Unclean Worker exit / CPU limit / OOM (`finally` skipped; lease remains in `pipeline_leases` until `expires_at <= now`) |
| `PollFeedSuccess(w, f)` | Recheck due at write time in the UPDATE predicate; after batch-inserting articles: `UPDATE feed_state SET last_success_at=?, last_attempt_at=?, consecutive_failures=0, next_retry_at=0, last_error=NULL WHERE feed_url=? AND next_retry_at<=:now AND EXISTS (SELECT 1 FROM sources s WHERE s.id=feed_state.source_id AND s.enabled=1 AND (consecutive_failures>0 OR last_success_at=0 OR last_success_at+s.poll_interval_minutes*60000<=:now))` |
| `PollFeedFail(w, f)` | Recheck due at write time in the UPDATE predicate; on fetch/parse error: `UPDATE feed_state SET last_attempt_at=?, consecutive_failures=consecutive_failures+1, next_retry_at=? + MIN(?, ? * (1 << MIN(consecutive_failures, 10))), last_error=? WHERE feed_url=? AND next_retry_at<=:now AND EXISTS (SELECT 1 FROM sources s WHERE s.id=feed_state.source_id AND s.enabled=1 AND (consecutive_failures>0 OR last_success_at=0 OR last_success_at+s.poll_interval_minutes*60000<=:now))` |
| `AttachArticle(w, newSource)` | Atomic `db.batch()`: `UPDATE articles ...`, `INSERT OR IGNORE INTO clusters ...`, `INSERT INTO cluster_articles ...`, and `WITH counts AS (SELECT COUNT(DISTINCT a.source_id) AS n FROM articles a JOIN cluster_articles ca ON ca.article_id=a.id WHERE ca.cluster_id=?) UPDATE clusters SET revision=revision+1, source_count=counts.n, status=CASE WHEN status='ready' THEN 'ready' WHEN status='failed' AND counts.n > source_count THEN 'pending' ELSE status END, synthesis_attempts=CASE WHEN counts.n > source_count THEN 0 ELSE synthesis_attempts END, next_synthesis_at=CASE WHEN counts.n > source_count THEN 0 ELSE next_synthesis_at END, updated_at=? FROM counts WHERE clusters.id=?` |
| `StartSynthesis(w)` | Guarded by time budget; executes synthesis eligibility `SELECT id, revision, source_count, status FROM clusters WHERE first_seen_at>=? AND source_count>=3 AND synthesis_attempts<? AND next_synthesis_at<=? AND (status='pending' OR (status='ready' AND source_count>=synthesized_source_count+? AND synthesized_at+?<=?)) ...` and starts async Workers AI synthesis |
| `CommitSynthesis(w)` | Atomic `db.batch()` (live owner only): (1) `UPDATE cluster_articles SET headline_tone=? WHERE cluster_id=? AND article_id=? AND EXISTS (SELECT 1 FROM clusters WHERE id=cluster_articles.cluster_id AND revision=?)` for each tone; (2) `UPDATE clusters SET canonical_headline=?, shared_facts_json=?, attributed_claims_json=?, status='ready', prompt_version=?, synthesized_source_count=source_count, synthesized_at=?, synthesis_attempts=0, next_synthesis_at=0, revision=revision+1 WHERE id=? AND revision=?` |
| `RejectSynthesis(w)` | Atomic conditional `UPDATE` (live owner only): `UPDATE clusters SET synthesis_attempts=synthesis_attempts+1, status=CASE WHEN status='ready' THEN 'ready' WHEN synthesis_attempts+1>=? THEN 'failed' ELSE status END, next_synthesis_at=CASE WHEN synthesis_attempts+1>=? THEN 0 ELSE ? + (? * (1 << synthesis_attempts)) END WHERE id=? AND revision=? AND synthesis_attempts<?` |
| `Tick` | Monotonic logical clock advancement (`now -> now + 1`) |

---

## 4. Verification scope

Run `npx everystate -workers auto formal/PipelineSync.tla`. See PipelineSync.cfg for the bounds. Two reusable worker slots model separate invocations with no outstanding work after crash or release. One enabled source has two feeds. One in-window cluster starts empty. Ticks compress real time, including the feed cap and cooldown. The clock stops at tick 4. HorizonDone permits stuttering for an abandoned live lease at that boundary.

- TypeOK, MutualExclusionLiveLease and LeaseOwnershipIntegrity check state domains and live ownership.
- ReadyClusterPreserved, ReadyNeverRegresses, MonotonicProgress, NoStaleOverwrite and SynthesisCommitSafety check committed coverage, eligibility, revision and status.
- CompletionSafety requires an expired, displaced or revision-stale AI completion to leave the whole modeled cluster unchanged, including retry state.
- AttemptsBounded and RetrySafety check exhaustion, retry delays, same-source preservation, revision bumps and revival on distinct sources.
- FeedIndependence and FeedWriteSafety check due times, sibling isolation and backoff.

Feed and attach actions represent successful database mutations only. Delayed requests can arrive at any tick while running. Fenced no-ops are stuttering. AI returns are explicit transitions. The model assumes D1 serialization and correct use of the fence. It omits SQL execution, tone/content values, membership uniqueness, catalog changes, queue ordering, run logs, budgets and external effects. A crash discards local work. Deadlock checks do not guarantee eventual processing.

Everystate 0.4.13 completed with 80,526,235 generated states, 14,400,934 distinct states, depth 32 and an empty queue in 60 seconds. No errors were reported. Removing the lease checks from the two AI completion actions in a temporary copy produced a CompletionSafety violation.

---

## 5. Geographic Scope Filter (`ScopeFilter.tla`)

`formal/ScopeFilter.tla` (with `formal/ScopeFilter.cfg`) complements `PipelineSync.tla` by modeling article admission at ingest and read-time visibility for `NOEMA_SCOPE` (`"AR"` or `"GLOBAL"`). It starts from a legacy D1 state containing both an in-scope `AR` row and an out-of-scope `US` row, and also allows switching scope between runs (`SwitchScope`) so both `AR` and `GLOBAL` behaviors are checked in a single run.

### Code mapping

| TLA+ Action / Operator | Code |
|---|---|
| `ArticleCountry(srcCountry, edition)` | `articleCountry(source, url)` in `src/sources/scope.ts` (edition by first URL path segment, else `source.country`) |
| `InScope(s, c)` | `inScope(scope, country)` in `src/sources/scope.ts` (`scope === "GLOBAL" \|\| scope === country`) |
| `OldNoiseKeep(noiseKeep, seg)` | Previous `filterNoise` behavior before `estados unidos` and `en` were removed in `src/pipeline/noise-filter.ts` |
| `FetchAndDecide(...)` | Admission gate before `INSERT INTO articles` in `src/pipeline/feeds.ts`: `!inScope(...) \|\| !filterNoise(...).keep \|\| published < now - WINDOW` |
| `ArticleInScope(s, a)` / `Read` | `articleFilter(scope)` SQL predicate in `src/index.ts` applied in `/api/stories` and `/api/stories/:id` |
| `EvaluateClusterView(s, stored)` | Mixed-cluster handling in `src/index.ts`: hides synthesized summary/canonical headline and reports `status = 'pending'` when `scope !== "GLOBAL"` and some cluster members are out of scope |

### Invariants

- `TypeOK`: state domains and subset bounds.
- `StoredInScope`: every article stored by the new ingest under `AR` has country `AR` (legacy rows and rows ingested under `GLOBAL` are excluded).
- `GlobalSameAsBefore`: under `GLOBAL`, an item is stored iff `noiseKeep /\ withinAge`. For segments other than `en` / `estados-unidos`, this matches the old filter; for `en` / `estados-unidos`, items passing noise and age are now stored and mapped to `US` (whereas the old noise filter blocked them).
- `ReadHidesOutOfScope`: under `AR`, no visible article is out of scope, including legacy rows and rows ingested under `GLOBAL`.
- `GlobalReadsAll`: under `GLOBAL`, every stored article is visible.
- `MixedClusterSafety`: under `AR`, a cluster containing any out-of-scope row hides synthesized content and reports `pending` (or `not_found`); under `GLOBAL`, the cluster is visible with its full count and summary.

### Rerun commands

```bash
npx everystate -workers auto formal/ScopeFilter.tla
npx everystate -workers auto formal/PipelineSync.tla
```

Everystate 0.4.13 verified `ScopeFilter.tla` with 62,971 generated states, 3,829 distinct states, depth 8 and 0 errors (in `<1s`), and re-verified `PipelineSync.tla` with 80,526,235 generated states, 14,400,934 distinct states, depth 32 and 0 errors (in 12s). Temporarily dropping `scopeOk` in `FetchAndDecide` violated `StoredInScope`, and temporarily dropping `ArticleInScope` in `Read` violated `ReadHidesOutOfScope` (both in scratch copies, not committed).

## 6. Vector repair

Migration 0004 adds `articles.embedding` and resets earlier version 2 and 3 rows to version 1 for recomputation. Repair runs after pending clustering and stops admitting batches at 75 seconds. An admitted batch finishes even if it overruns. The first eligible synthesis can still start after 90 seconds, and later jobs observe the 90-second cutoff. The 40-article limit includes metadata refreshes. After a successful Vectorize upsert, both normal indexing and repair store the title-plus-description vector in D1 in the same fenced write that marks version 2. Version 3 records completed replay.

Incoming articles use up to 20 Vectorize hits to reduce crowding by legacy vectors. One D1 query retrieves current active memberships and stored version 2 or 3 embeddings. Only fresh cosine scores of at least 0.82 qualify. A valid neighbor outside the shortlist can still be missed. Phase A also recomputes version 2 rows with missing embeddings.

Replay waits for a run with no indexed legacy rows in the window and skips IDs indexed during that run as replay subjects. It marks articles in expired clusters complete without matching. The Worker loads active in-window indexed hard-news vectors once per run in pages of 100, re-embeds subjects in batches of up to five, and compares each against every stored vector in a different active cluster. It selects the highest cosine score of at least 0.82 and updates cached membership after each committed merge. Vectorize visibility and result limits do not affect these comparisons. A merge sets `cluster_articles.metadata_pending` in the same transaction that moves members. A retry can therefore refresh even members already at version 3.

`VectorRepair.tla` models three legacy articles and one new arrival, a single lease holder, separate AI, Vectorize and D1 steps, crashes and expiry between runs. It checks incoming assignment against stored neighbors, version monotonicity, vector content, phase ordering, unique membership, article conservation, recovery of stale metadata, live cross-cluster merges and preservation of published status. The new arrival can also commit a version 4 content vector in D1 before switching back to legacy repair. The model checks that neither merge endpoint contains that article. It abstracts similarity as a choice of eligible neighbor or no match. It assumes successful upserts persist and does not establish visibility timing or eventual completion.

```bash
npx everystate -workers auto formal/VectorRepair.tla
```

Everystate 0.4.13 completed all four models with empty queues and no errors.

| Model | Generated | Distinct | Depth |
|---|---:|---:|---:|
| VectorRepair | 202,390 | 87,118 | 50 |
| TwoStage | 108,626 | 48,457 | 13 |
| PipelineSync | 80,526,235 | 14,400,934 | 32 |
| ScopeFilter | 62,971 | 3,829 | 8 |

## 7. Two-stage clustering

Apply migration 0005 before setting `CLUSTER_MODE`. An unset mode retains the existing pipeline. In `shadow`, publication commits first. A separate lease-guarded batch queues the article in `cluster_decisions`. An enqueue error records a partial run and rechecks the lease before continuing. A crash between writes can lose a sample. Neither write is retried on an uncertain result. After synthesis the worker processes up to 80 queued articles in insertion order, subject to the run deadline. A new lease holder can resume pending rows within 36 hours. The published ID is a snapshot at attachment, before any legacy repair. Each shadow member stores the simulated fact’s creation time, inherited on join. Both the article and the simulated fact must be within 36 hours. Invalid vectors are skipped and counted. Window initialization runs at most once per invocation.

After synthesis, if time permits, both configured modes clear shadow vectors for up to 100 expired articles per run and mark expired pending decisions as `expired`. Completed decision metadata stays available. With the variable unset, the worker never queries migration 0005.

In `on`, the decision, membership and version 4 embedding commit in one fenced batch. This mode skips Vectorize, backlog indexing and legacy repair. It uses actual memberships, including when reading vectors computed in shadow. Historical articles without a shadow vector use their previous D1 embeddings until they age out. When switching to `shadow` or unsetting the variable, backlog indexing skips version 4 articles. Legacy replay excludes every group containing a version 4 member as both a source and a destination, including mixed groups.

The judge receives the original headline and description only. Set `CLUSTER_JUDGE_MODEL` to override `@cf/meta/llama-3.3-70b-instruct-fp8-fast`, and `CLUSTER_JUDGE_BUDGET` to limit calls per invocation (default 20, maximum 80, zero disables calls). A 4-second timeout, invalid response, provider failure or exhausted budget results in a separate fact. The decision row records the reason.

Run `npx everystate -workers 2 formal/TwoStage.tla`. The model checks three articles, up to two invocations and a one-call budget. It verifies that shadow publication follows the legacy baseline, on-mode publication matches decisions, only joins reuse a group, committed decisions persist and the call count stays bounded. A restart discards a pending call. It models queue loss after publication, independent expiry of simulated and published groups at restart, and switching from `on` to `shadow` or unset. It assumes fenced commits and abstracts away individual article expiry, cleanup and synthesis. It abstracts vector search and judge quality as nondeterministic choices. PipelineSync covers lease ownership separately.

## ShadowClustering

Run `npx everystate -deadlock -workers 2 formal/ShadowClustering.tla -config formal/ShadowClustering.cfg`.

Bounded model scope: `N = 2` cards/clusters, `Workers = {1, 2}`, `MaxAttempts = 3` (matching `MAX_RETRY_ATTEMPTS = 3`), `shadowEpoch <= 2`, `gen \in 0..1`. Models concurrent shadow clustering workers competing over the independent `shadow_cluster` lease (acquire, expiry without immediate takeover, epoch-fenced takeover, release, stale-write rejection) alongside independent card generation holding the `pipeline` lease. Also models:

- read-only `pipeline` lease checking before shadow AI calls (`ShadowEmbed`, `ShadowEmbedWriteFail`),
- vector persistence across retries and embedding chunk D1 write failure (`ShadowEmbedWriteFail` leaves `hasVectors[c] = FALSE` so cards cannot be assigned without persisted vectors),
- ambiguous D1 commits followed by guarded failure updates and immediate run abort,
- explicit window expiration (`CardWindowExpire`, adding published cards monotonically to `expiredCards`) and explicit temporary reset of in-window legacy singletons (`ShadowResetLegacyInWindow`, guarded by `c \notin expiredCards`, preserving `hasVectors[c]`, never removing multi-card or `merged_into`-referenced clusters, advancing generation `gen[c]` so new singletons are never repeatedly deleted) distinct from permanent retirement of out-of-window singletons (`ShadowRetireOutOfWindow`, guarded by `c \in expiredCards`, the only transition that may permanently remove a card from active memberships), and
- atomic consolidation merges that zero absorbed cluster counts.

Memberships are modeled as a relation (`members \subseteq Cards \X Clusters`, not a single-valued function) and historical assignments are tracked in `everAssigned \subseteq Cards`. Everystate 0.4.14 checks twelve invariants and one action property across all 2,049,181 generated / 360,639 distinct states (depth 30) with 0 errors:

- `AtMostOneCluster`: `\A c \in Cards : Cardinality({cl \in Clusters : <<c, cl>> \in members}) <= 1`.
- `ConsolidationNoCardLoss`: `\A c \in everAssigned : (c \notin retiredCards /\ c \notin resetCards) => (\E cl \in activeClusters : <<c, cl>> \in members)` — consolidation, retries, and failures never lose assigned cards; only explicitly retired out-of-window cards (`retiredCards`) may permanently leave active memberships, and temporarily reset in-window cards (`resetCards`) return to active clusters upon reassignment.
- `ResetCardsReprocessable`: `\A c \in resetCards : c \notin retiredCards /\ hasVectors[c] /\ cardPublished[c] /\ cardGenState[c] = "ready" /\ cardState[c] \in {"pending", "embedded", "assigned", "failed"}` — in-window legacy cards reset for reprocessing retain their vectors, are never retired, and remain in a non-lost state (retryable if a transient failure occurs before reassignment).
- `RetiredDisjointFromReset`: `retiredCards \cap resetCards = {}` — permanent retirement and temporary reset are disjoint.
- `RetiredCardsExpired`: `retiredCards \subseteq expiredCards` — every permanently retired card must have already expired out of the matching window.
- `NoDoubleAssign`: `\A c \in Cards : genAssignCount[c] <= 1 /\ (gen[c] = 0 => assignCount[c] <= 1)` — concurrent runs never double-assign within a generation or without an explicit legacy reset.
- `AssignBoundedByGeneration`: `\A c \in Cards : assignCount[c] <= gen[c] + 1`.
- `MembershipHasVectors`: `\A c \in Cards : CardHasMembership(c) => hasVectors[c]` — cards are never assigned without persisted vectors.
- `CardGenIsolated`: shadow clustering failures and retries leave card generation (`cardGenState`) completely unaffected.
- `ActiveMembershipOnly`: no cluster member references a merged or nonexistent cluster.
- `AggregateConsistent`: every cluster's persisted `card_count` equals the exact cardinality of its members in `members`.
- `CommittedMembershipAssigned`: every card with a membership row in `members` has `cardState[c] = "assigned"`.
- `ConsolidationActionPreservesCards` (action property): every consolidation step itself preserves the exact set of cards belonging to active clusters.

## Pipeline reliability

Run from the repository root with Everystate cached locally.

```bash
npx --offline everystate -config formal/PipelineReliability.cfg formal/PipelineReliability.tla
```

Everystate 0.4.14 exhaustively checked 693,834 generated states and 228,212 distinct states at depth 21. The queue was empty and there were no errors. Deadlock checking is enabled. Time advances through ticks 0–5, with an explicit stuttering step at the horizon.

This model supersedes the pipeline-lease deferral assumption in the earlier ShadowClustering model. Independent shadow calls can interleave with multiple card workers, each identified by its unique reservation index. The model tracks one in-window article. Slot reservation and claiming are separate actions. A crash can leave a reservation unused or a claim unfinished. After three ticks another worker can reclaim it. Late completions must leave the row unchanged. A successful terminal result represents either ready or invalid. Failures schedule delays of 1, 3 and 9 ticks, with exhaustion at three failures.

The model counts durable reservations in the rolling interval `(now - W, now]`, including multiple calls at the same tick. The bounds use a two-tick window with one card slot and two shadow slots. Production uses ten slots per lane over 60 seconds. Reservations conservatively count even if a worker loses a claim or stops before contacting AI. The model assumes serialized D1 writes and abstracts provider timing.

The five invariants check per-lane and combined limits, enabled card admission at full shadow capacity, token fencing, bounded failures and preservation of the card. Under weak fairness of reservation, AdmissionProgress checks that a due card with available capacity eventually leaves the due set or fills the card budget. This does not guarantee provider success or eventual completion after repeated crashes. In scratch copies, removing the token comparison violated NoStaleOverwrite and requiring spare shadow capacity violated CardNeverStarvedByShadow.

## Pipeline ledger, unified limiter, story materialization, and namespace flip

Run from the repository root with Everystate cached locally:

```bash
npx --offline everystate -workers 2 -config formal/PipelineLedger.cfg formal/PipelineLedger.tla
npx --offline everystate -workers 2 -config formal/PipelineLedgerStageChain.cfg formal/PipelineLedger.tla
npx --offline everystate -workers 2 -config formal/PipelineLedgerUnfencedLegacy.cfg formal/PipelineLedger.tla
```

Everystate 0.4.14 checked `PipelineLedger.cfg` with fencing and deadlock checking enabled. It generated 58,624,553 states, found 6,906,176 distinct states at depth 26, and finished with an empty queue and zero errors.

Everystate 0.4.14 checked `PipelineLedgerStageChain.cfg` (`StageChainSpec`, 2 cards with `sort_key(1) < sort_key(2)`, `Workers = {1, 2}`, `MaxAttempts = 2`, `MaxTokens = 6`, covering both cold-start 4-stage `card_generate -> embed -> cluster_assign -> story_materialize` and pre-embedded-card-2 initial states). It generated 41,984 states, found 7,932 distinct states at depth 15, and finished with an empty queue and zero errors, verifying `StageChainSound` (`card_generate` valid commits atomically mark `article_cards='ready'` and emit `embed`; invalid cards mark `article_cards='invalid'` + `card_generate='skipped'` with no `embed`; `embed -> cluster_assign -> story_materialize` ordering), `InvalidNeverEmitsEmbed`, `StrictAssignOrder` (action property checked on the state transition `~clusterAssigned[2] /\ clusterAssigned'[2]`, independent of `ChainAssignComplete`: card 2 is never assigned while an earlier card is already `ready` and unassigned unless it reached `dlq`; checked as an action property because `card_generate` runs newest-first and may turn card 1 `ready` after a newer ready card was already assigned), `NoDoubleAssign`, `SingleClusterWriter`, `ChainTokenExclusive`, `ServedOutputAlwaysMatchesMembers`, `CardDeferDoesNotBumpAttempts`, and `EmbedDeferDoesNotBumpAttempts`. In scratch copies outside the repo, adding a `ChainAssignCompleteBypass(w, 2)` action that assigns card 2 without the barrier violated `StrictAssignOrder` at depth 3 (50 generated / 31 distinct states, exit 13), and emitting `embed` on an invalid card violated `StageChainSound` (16 generated / 15 distinct states, exit 12).

The negative control `PipelineLedgerUnfencedLegacy.cfg` failed as expected with `NoZombieWrite` at depth 6 after 4,155 generated and 1,668 distinct states (exit 12). A legacy worker claimed a job, lost ownership when the cluster changed, then read and committed without fencing. The independent `PreStateClaimHeld` predicate checks ownership at commit. The first counterexample and its counts can vary with worker scheduling.

The model tracks one cluster and the job for its current revision. Initial dirty rows and new revisions start without a job. `EnqueueDirty` models a backfill selection separately from mutation and claim. A revision change invalidates old claims for publication while older workers can still attempt a commit. The model abstracts queue ordering, batch limits, and terminal bookkeeping for superseded revisions.

Scope and verified properties (`Workers = {1, 2}`, `Horizon = 3`, `Window = 2`, `TotalCap = 2`, `BgCap = 1`, `LeaseTTL = 2`, `MaxAttempts = 2`, `MaxTokens = 3`, `MaxClusterVer = 2`, `MaxLog = 2`):

- **Discrete-timestamp rolling AI limiter**: `liveReqs` and `bgReqs` store exact integer timestamps pruned strictly when `t + Window <= now`. `RateLimitBounded` checks combined and background caps across the rolling interval `(now - Window, now]`, and `LiveNeverStarvedByBg` proves `ReserveLive` stays enabled when background fills `BgCap` while total capacity remains.
- **2-phase story materialization & strict reader invariant**: `StoryRead` snapshots `clusterVer` and `members` non-atomically; concurrent `MutateCluster` advances `clusterVer`, changes `members`, and sets `storyDirty = TRUE`; `StoryCommit` is fenced by both the claim guardrail and `clusterVer = readVer`. `ServedStoryConsistent` enforces that any story eligible to be served (`status = "live" /\ ~storyDirty /\ storyVer = clusterVer`) matches authoritative `members`. `ServedOutputAlwaysMatchesMembers` also checks the fallback branch of `ServedOutput`. Here `members` represents the visible members of a feed-eligible cluster. SQL timestamp and visibility checks further restrict cache hits.
- **Multi-worker claims, expiry, defer, and retry/DLQ**: `ClaimTokenExclusive` ensures at most one worker holds the current leased token and at most one worker holds a valid claim at any time. `BoundedAttempts` bounds retries to `0..MaxAttempts`. Action property `DeferDoesNotBumpAttempts` verifies `DeferJob` leaves `attempts` unchanged.
- **Non-inert migration `Cutover`**: `dual_run` allows both legacy and new workers to claim jobs; `Cutover` disables new legacy claims (`NoCutoverLegacyClaim`) while allowing already in-flight pre-cutover legacy workers to attempt late commits, fenced by the shared claim/version guardrail (`NoZombieWrite`).
- **Namespace flip guard**: `FlipGuardSound` verifies a candidate namespace can become `active` only when `built = log`, `checked = log`, and `watermark = log` (blocking partial switches after late `ArriveLog` arrivals).

## Story revision backlog (PR #27)

`formal/StoryRevisionBacklog.tla` (with `formal/StoryRevisionBacklog.cfg`) complements `PipelineLedger.tla` by modeling multiple pending `story_materialize` revisions for the same cluster. `PipelineLedger.tla` tracks only the job for the current revision and resets it on mutation, so it cannot represent superseded pending revisions accumulating in `stage_jobs`.

Run from the repository root with Everystate cached locally:

```bash
npx --offline everystate -workers 2 -config formal/StoryRevisionBacklog.cfg formal/StoryRevisionBacklog.tla
```

Scope (`MaxClusterVer = 4`, `MaxRankUpdates = 2`, `MaxSkipPerRun = 2`):

- One story/cluster with `clusterVer`, `storyDirty`, `rankSeq` (rank-score update counter), and `jobs` keyed by integer revision (`absent | pending | leased | done | skipped`).
- `MutateCluster` bumps `clusterVer`, sets `storyDirty = TRUE`, and enqueues a `pending` job for the new revision without deleting or overwriting older pending/leased jobs.
- `RankRefresh` models the fixed PR #27 `refreshStaleClusterRanks` behavior: increments `rankSeq` only, without changing `clusterVer`, `storyDirty`, or `jobs`.
- `DrainSeed` seeds a `pending` job for the current `clusterVer` when `storyDirty = TRUE` and no job exists for that revision, matching `drainStoryMaterializationWithSummary`.
- `DrainSkipSuperseded` skips up to `MaxSkipPerRun` (modeling `MAX_SUPERSEDED_SKIP_PER_RUN = 200`) `pending` jobs with `r < clusterVer`, marking them `skipped` without touching `leased` jobs or the current revision.
- `ClaimJob` / `CommitCurrentJob` materialize the story only when `r = clusterVer`, clearing `storyDirty` and marking that job `done`. `ClaimSkipSuperseded` models the existing claim/materialize path skipping a `leased` superseded job (`r < clusterVer`).
- History variables `skipKind`, `skipClusterVer`, and `skipPrevState` record the skip path, `clusterVer`, and previous job status at the exact moment a job is skipped so later version bumps cannot hide a bad skip.

Verified invariants and action property:

- `SupersededPreClaimSkipSound`: every pre-claim skipped job had `r < skipClusterVer[r]` and `skipPrevState[r] = "pending"` (never `leased`).
- `CurrentRevNeverPreClaimSkipped`: pre-claim skip never skips the current revision (`skipClusterVer[r] # r`).
- `ClaimSkipSound`: every claim-path skipped job had `r < skipClusterVer[r]` and `skipPrevState[r] = "leased"`.
- `SkipBatchBounded`: `skippedInRun <= MaxSkipPerRun`.
- `DirtySeededHasCurrentJob`: after `DrainSeed` (and during the pre-claim skip phase), a dirty current revision always has a `pending`, `leased`, or `done` job.
- `ServedStoryConsistent`: when `storyStatus = "live" /\ ~storyDirty /\ storyVer = clusterVer`, `storyContent = clusterVer`.
- `RankRefreshOnlyUpdatesRank` (action property): `rankSeq' > rankSeq => clusterVer' = clusterVer /\ storyDirty' = storyDirty /\ jobs' = jobs`.

Everystate 0.4.14 completed with 316,221 generated states, 99,240 distinct states, depth 20, 0 states left on queue, and 0 errors (in `<1s`).

Negative controls (run in scratch copies outside the repo):

- Restoring the old `RankRefresh` behavior (bumping `clusterVer`, setting `storyDirty = TRUE`, and enqueuing a pending job for `clusterVer + 1`) violated `RankRefreshOnlyUpdatesRank` at depth 2 (4 generated, 4 distinct, exit 13).
- Changing `DrainSkipSuperseded` to allow `r <= clusterVer` (marking the current revision skipped) violated `SupersededPreClaimSkipSound` at depth 3 (19 generated, 16 distinct, exit 12).



### Tema clustering

Run `npx everystate formal/TemaClustering.tla` from the repository root.
Everystate 0.4.14 checked 373,331 states (55,052 distinct, depth 16), with
an empty queue and zero violations. Seven arrivals model two three-outlet
events with two common outlets and a profile. Reports may also form smaller
events. Every commit is a potential reader snapshot. The seven invariants
check membership, active parents, preservation of shown pairs at both levels,
the dynamic F3b sibling veto, per-topic fact counts, core support and title
stability. The model allows L2 at any step and checks F3b after the two
trios arrive.

For T votes, L2 explores both sides of the 0.72 pair threshold. A distance
greater than one between seminal events represents core similarity below
0.5. When both conditions form a bridge, CoreAnchored independently checks
for shared entity or trigger evidence even if both topics have multiple
outlets. Multi-outlet lexical matches use the strong-pair branch because
weak cores require the same evidence without a support vote. For closer
cores the model allows all positive corroboration outcomes. Cross-topic
E votes are outside this model. Restoring the old
coverage shortcut in Supported violates CoreAnchored after 237 generated
states. The model abstracts similarity and votes and does not measure
classifier quality.

import { parseCard } from "../../cards/card";
import {
  generate,
  inputFor,
  model as cardModel,
  version as cardVersion,
  type Article,
} from "../../cards/model";
import {
  CARD_RETRY_BASE_MS,
  CARD_STARTED_STALE_MS,
  cardDue,
  cardStore,
  MAX_CARD_RETRY_ATTEMPTS,
  retryParams,
} from "../../cards/store";
import {
  pruneAiRateRequests,
  reserveAiSlot,
  resolveAiLimitMode,
} from "../ai-limiter";
import { WINDOW } from "../cluster";
import { within } from "../deadline";
import {
  claimDueJobs,
  completeJob,
  deferJob,
  failJob,
  nowClause,
  requireChangedRowStatement,
  skipJob,
  type JobKey,
  type StageJobRow,
} from "../ledger";
import type {
  StageContext,
  StageDefinition,
  StageDispatchSummary,
  StageOutcome,
} from "../registry";
import { EMBED_ALGO_VERSION, EMBED_STAGE } from "./embed";

export const CARD_GENERATE_STAGE = "card_generate";
export const CARD_GENERATE_BATCH_SIZE = 10;
export const CARD_AI_TIMEOUT_MS = 15_000;
export const CARD_MIN_REMAINING_MS = 15_000;
export const CARD_RATE_LIMIT_DEFER_MS = 60_000;

interface CardJobContextRow extends Article {
  card_status: "started" | "invalid" | "failed" | "ready" | null;
  card_attempts: number | null;
  card_next_retry_at: number | null;
  card_started_at: number | null;
}

interface CardDrainDetails {
  attempted: number;
  ready: number;
  invalid: number;
  failed: number;
  skippedExpired: number;
  rateLimited: number;
}

function keyFromRow(row: StageJobRow): JobKey {
  return {
    namespace: row.namespace,
    stage: row.stage,
    subjectId: row.subject_id,
    inputRevision: row.input_revision,
    algoVersion: row.algo_version,
  };
}

async function loadCardContext(
  db: D1Database,
  articleId: string,
): Promise<CardJobContextRow | null> {
  return db
    .prepare(
      `SELECT a.id, a.title, a.description, a.excerpt, a.published_at, a.fetched_at,
              c.status AS card_status,
              c.attempts AS card_attempts,
              c.next_retry_at AS card_next_retry_at,
              c.started_at AS card_started_at
       FROM articles a
       LEFT JOIN article_cards c ON c.article_id = a.id
       WHERE a.id = ?`,
    )
    .bind(articleId)
    .first<CardJobContextRow>();
}

async function deferRemaining(
  db: D1Database,
  jobs: readonly StageJobRow[],
  nowMs: number | undefined,
  retryAfterMs: number,
): Promise<number> {
  let deferred = 0;
  for (const job of jobs) {
    const ok = await deferJob(db, {
      key: keyFromRow(job),
      claimToken: job.claim_token!,
      nowMs,
      retryAfterMs,
    });
    if (ok) deferred++;
  }
  return deferred;
}

async function deferForCardState(
  db: D1Database,
  key: JobKey,
  claimToken: string,
  row: CardJobContextRow | null,
  nowMs: number | undefined,
  currentNow: number,
): Promise<"skipped" | "deferred"> {
  if (!row) {
    await skipJob(db, { key, claimToken, nowMs, outputRef: "missing" });
    return "skipped";
  }
  if (row.card_status === "ready" || row.card_status === "invalid") {
    await skipJob(db, {
      key,
      claimToken,
      nowMs,
      outputRef: "already_processed",
    });
    return "skipped";
  }
  if (
    row.card_status === "failed" &&
    (row.card_attempts ?? 0) >= MAX_CARD_RETRY_ATTEMPTS
  ) {
    await skipJob(db, { key, claimToken, nowMs, outputRef: "exhausted" });
    return "skipped";
  }
  let retryAfterMs = 0;
  if (
    row.card_status === "failed" &&
    (row.card_next_retry_at ?? 0) > currentNow
  ) {
    retryAfterMs = (row.card_next_retry_at ?? 0) - currentNow;
  } else if (
    row.card_status === "started" &&
    (row.card_started_at ?? 0) > currentNow - CARD_STARTED_STALE_MS
  ) {
    retryAfterMs =
      (row.card_started_at ?? 0) + CARD_STARTED_STALE_MS - currentNow;
  }
  const ok = await deferJob(db, { key, claimToken, nowMs, retryAfterMs });
  return ok ? "deferred" : "skipped";
}

/**
 * Backfill-seed up to `limit` in-window articles that lack an `article_cards`
 * row or have a reclaimable row (due failed or stale started), newest first.
 * Existing `stage_jobs` rows for the same key never consume `limit`.
 */
export async function seedCardJobs(
  db: D1Database,
  namespace = "live",
  nowMs = Date.now(),
  limit = CARD_GENERATE_BATCH_SIZE,
): Promise<number> {
  limit = Math.floor(limit);
  if (!(limit > 0)) return 0;
  const res = await db
    .prepare(
      `INSERT OR IGNORE INTO stage_jobs(
         namespace, stage, subject_id, input_revision, algo_version,
         status, sort_key, priority, attempts, next_retry_at,
         claim_token, lease_until, last_error, output_ref,
         created_at, updated_at
       )
       SELECT ?, ?, a.id, ?, ?,
              'pending', -a.published_at, 0, 0, 0,
              NULL, 0, NULL, NULL,
              ?, ?
       FROM articles a
       LEFT JOIN article_cards c ON c.article_id = a.id
       WHERE a.published_at >= ?
         AND (${cardDue})
         AND NOT EXISTS (
           SELECT 1 FROM stage_jobs j
           WHERE j.namespace = ?
             AND j.stage = ?
             AND j.subject_id = a.id
             AND j.input_revision = ?
             AND j.algo_version = ?
         )
       ORDER BY a.published_at DESC, a.id ASC
       LIMIT ?`,
    )
    .bind(
      namespace,
      CARD_GENERATE_STAGE,
      cardVersion,
      cardVersion,
      nowMs,
      nowMs,
      nowMs - WINDOW,
      ...retryParams(nowMs),
      namespace,
      CARD_GENERATE_STAGE,
      cardVersion,
      cardVersion,
      limit,
    )
    .run();
  return res.meta.changes ?? 0;
}

type ProcessCardResult =
  | "done"
  | "invalid"
  | "failed"
  | "skipped"
  | "expired"
  | "deferred"
  | "rate_limit"
  | "deadline";

async function processClaimedCardJob(
  job: StageJobRow,
  ctx: StageContext,
  store: ReturnType<typeof cardStore>,
  aiLimitMode: ReturnType<typeof resolveAiLimitMode>,
  details: CardDrainDetails,
): Promise<ProcessCardResult> {
  const key = keyFromRow(job);
  const claimToken = job.claim_token!;
  const currentNowMs = () => ctx.nowMs ?? Date.now();

  if (Date.now() >= ctx.deadlineMs - CARD_MIN_REMAINING_MS) {
    return "deadline";
  }

  const row = await loadCardContext(ctx.db, job.subject_id);
  if (!row) {
    await skipJob(ctx.db, {
      key,
      claimToken,
      nowMs: ctx.nowMs,
      outputRef: "missing",
    });
    return "skipped";
  }
  if (row.card_status === "ready" || row.card_status === "invalid") {
    await skipJob(ctx.db, {
      key,
      claimToken,
      nowMs: ctx.nowMs,
      outputRef: "already_processed",
    });
    return "skipped";
  }

  const nowPre = currentNowMs();
  if (row.published_at < nowPre - WINDOW) {
    const skipped = await skipJob(ctx.db, {
      key,
      claimToken,
      nowMs: ctx.nowMs,
      outputRef: "expired",
    });
    if (skipped) details.skippedExpired++;
    return "expired";
  }

  if (
    row.card_status === "failed" &&
    (row.card_attempts ?? 0) >= MAX_CARD_RETRY_ATTEMPTS
  ) {
    await skipJob(ctx.db, {
      key,
      claimToken,
      nowMs: ctx.nowMs,
      outputRef: "exhausted",
    });
    return "skipped";
  }
  if (
    (row.card_status === "started" &&
      (row.card_started_at ?? 0) > nowPre - CARD_STARTED_STALE_MS) ||
    (row.card_status === "failed" && (row.card_next_retry_at ?? 0) > nowPre)
  ) {
    const outcome = await deferForCardState(
      ctx.db,
      key,
      claimToken,
      row,
      ctx.nowMs,
      nowPre,
    );
    return outcome === "deferred" ? "deferred" : "skipped";
  }

  if (!ctx.env.AI) {
    const ok = await deferJob(ctx.db, {
      key,
      claimToken,
      nowMs: ctx.nowMs,
      retryAfterMs: 0,
    });
    return ok ? "deferred" : "skipped";
  }

  const slotGranted = await reserveAiSlot(ctx.db, {
    model: cardModel,
    lane: "live",
    mode: aiLimitMode,
    nowMs: ctx.nowMs,
  });
  if (!slotGranted) {
    details.rateLimited++;
    return "rate_limit";
  }

  if (Date.now() >= ctx.deadlineMs - CARD_MIN_REMAINING_MS) {
    return "deadline";
  }
  const nowPostSlot = currentNowMs();
  if (row.published_at < nowPostSlot - WINDOW) {
    const skipped = await skipJob(ctx.db, {
      key,
      claimToken,
      nowMs: ctx.nowMs,
      outputRef: "expired",
    });
    if (skipped) details.skippedExpired++;
    return "expired";
  }

  const reserved = await store.reserve(
    row.id,
    cardVersion,
    claimToken,
    nowPostSlot,
  );
  if (!reserved) {
    const latest = await loadCardContext(ctx.db, job.subject_id);
    const outcome = await deferForCardState(
      ctx.db,
      key,
      claimToken,
      latest,
      ctx.nowMs,
      currentNowMs(),
    );
    return outcome === "deferred" ? "deferred" : "skipped";
  }

  details.attempted++;
  let output: unknown;
  try {
    output = await within(ctx.deadlineMs, CARD_AI_TIMEOUT_MS, (signal) =>
      generate(ctx.env.AI!, inputFor(row), signal),
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error("Card inference failed", {
      article_id: row.id,
      error: message.slice(0, 200),
    });
    const now = nowClause(ctx.nowMs);
    const failedOk = await failJob(ctx.db, {
      key,
      claimToken,
      nowMs: ctx.nowMs,
      error: message,
      maxRetries: MAX_CARD_RETRY_ATTEMPTS,
      baseBackoffMs: CARD_RETRY_BASE_MS,
      backoffFactor: 3,
      writes: [
        ctx.db
          .prepare(
            `UPDATE article_cards
             SET status='failed',
                 attempts=attempts+1,
                 next_retry_at=${now.expr} + ? * CASE attempts WHEN 0 THEN 1 WHEN 1 THEN 3 ELSE 9 END,
                 claim_token=NULL,
                 last_error=?,
                 updated_at=${now.expr}
             WHERE article_id=? AND status='started' AND claim_token=?`,
          )
          .bind(
            ...now.params,
            CARD_RETRY_BASE_MS,
            message.slice(0, 200),
            ...now.params,
            row.id,
            claimToken,
          ),
        requireChangedRowStatement(ctx.db),
      ],
    });
    if (failedOk) {
      details.failed++;
      return "failed";
    }
    return "skipped";
  }

  const card = parseCard(output);
  const writeNowMs = currentNowMs();
  if (!card) {
    const skipped = await skipJob(ctx.db, {
      key,
      claimToken,
      nowMs: ctx.nowMs,
      outputRef: "invalid",
      writes: [
        ctx.db
          .prepare(
            `UPDATE article_cards
             SET status='invalid', card=NULL, claim_token=NULL, last_error=NULL, updated_at=?
             WHERE article_id=? AND status='started' AND claim_token=?`,
          )
          .bind(writeNowMs, row.id, claimToken),
        requireChangedRowStatement(ctx.db),
      ],
    });
    if (skipped) {
      details.invalid++;
      return "invalid";
    }
    return "skipped";
  }

  const completed = await completeJob(ctx.db, {
    key,
    claimToken,
    nowMs: ctx.nowMs,
    outputRef: `card:${row.id}`,
    writes: [
      ctx.db
        .prepare(
          `UPDATE article_cards
           SET status='ready', card=?, claim_token=NULL, last_error=NULL, updated_at=?
           WHERE article_id=? AND status='started' AND claim_token=?`,
        )
        .bind(JSON.stringify(card), writeNowMs, row.id, claimToken),
      requireChangedRowStatement(ctx.db),
    ],
    emit: [
      {
        namespace: ctx.namespace,
        stage: EMBED_STAGE,
        subjectId: row.id,
        inputRevision: cardVersion,
        algoVersion: EMBED_ALGO_VERSION,
        sortKey: row.published_at,
      },
    ],
  });
  if (completed) {
    details.ready++;
    return "done";
  }
  return "skipped";
}

/**
 * Drain up to `CARD_GENERATE_BATCH_SIZE` due `card_generate` jobs newest-first.
 * Prunes request logs once per drain, fences every commit/skip by `claim_token`,
 * and atomically emits downstream `embed` jobs only for valid ready cards.
 */
export async function drainCardJobs(
  ctx: StageContext,
): Promise<StageDispatchSummary> {
  const details: CardDrainDetails = {
    attempted: 0,
    ready: 0,
    invalid: 0,
    failed: 0,
    skippedExpired: 0,
    rateLimited: 0,
  };
  const summary: StageDispatchSummary = {
    stage: CARD_GENERATE_STAGE,
    seeded: 0,
    claimed: 0,
    done: 0,
    deferred: 0,
    failed: 0,
    details: details as unknown as Record<string, unknown>,
  };

  const store = cardStore(ctx.db);
  await store.pruneRequests();
  await pruneAiRateRequests(ctx.db, ctx.nowMs);

  const currentNowMs = () => ctx.nowMs ?? Date.now();
  summary.seeded = await seedCardJobs(
    ctx.db,
    ctx.namespace,
    currentNowMs(),
    CARD_GENERATE_BATCH_SIZE,
  );

  if (!ctx.env.AI) {
    summary.skipped = "ai_unavailable";
    return summary;
  }
  if (Date.now() >= ctx.deadlineMs - CARD_MIN_REMAINING_MS) {
    summary.skipped = "deadline";
    return summary;
  }

  const jobs = await claimDueJobs(ctx.db, {
    namespace: ctx.namespace,
    stage: CARD_GENERATE_STAGE,
    limit: CARD_GENERATE_BATCH_SIZE,
    leaseTtlMs: CARD_STARTED_STALE_MS,
    nowMs: ctx.nowMs,
  });
  summary.claimed = jobs.length;
  if (jobs.length === 0) return summary;

  const aiLimitMode = resolveAiLimitMode(ctx.env.AI_LIMIT_MODE);
  for (let i = 0; i < jobs.length; i++) {
    const job = jobs[i];
    const outcome = await processClaimedCardJob(
      job,
      ctx,
      store,
      aiLimitMode,
      details,
    );
    if (outcome === "done") {
      summary.done++;
    } else if (outcome === "failed") {
      summary.failed++;
    } else if (outcome === "deferred") {
      summary.deferred++;
    } else if (outcome === "deadline") {
      summary.skipped = "deadline";
      summary.deferred += await deferRemaining(
        ctx.db,
        jobs.slice(i),
        ctx.nowMs,
        0,
      );
      break;
    } else if (outcome === "rate_limit") {
      summary.skipped = "rate_limit";
      const ok = await deferJob(ctx.db, {
        key: keyFromRow(job),
        claimToken: job.claim_token!,
        nowMs: ctx.nowMs,
        retryAfterMs: CARD_RATE_LIMIT_DEFER_MS,
      });
      if (ok) summary.deferred++;
      summary.deferred += await deferRemaining(
        ctx.db,
        jobs.slice(i + 1),
        ctx.nowMs,
        0,
      );
      break;
    }
  }

  return summary;
}

async function runSingleCardJob(
  job: StageJobRow,
  ctx: StageContext,
): Promise<StageOutcome> {
  const details: CardDrainDetails = {
    attempted: 0,
    ready: 0,
    invalid: 0,
    failed: 0,
    skippedExpired: 0,
    rateLimited: 0,
  };
  const outcome = await processClaimedCardJob(
    job,
    ctx,
    cardStore(ctx.db),
    resolveAiLimitMode(ctx.env.AI_LIMIT_MODE),
    details,
  );
  if (outcome === "deadline") {
    return { status: "defer", retryAfterMs: 0 };
  }
  if (outcome === "rate_limit") {
    return { status: "defer", retryAfterMs: CARD_RATE_LIMIT_DEFER_MS };
  }
  return { status: "handled" };
}

export const cardGenerateStage: StageDefinition = {
  stage: CARD_GENERATE_STAGE,
  algoVersion: cardVersion,
  leaseTtlMs: CARD_STARTED_STALE_MS,
  maxRetries: MAX_CARD_RETRY_ATTEMPTS,
  baseBackoffMs: CARD_RETRY_BASE_MS,
  batchSize: CARD_GENERATE_BATCH_SIZE,
  aiModel: cardModel,
  aiLane: "live",
  seed: (ctx) =>
    seedCardJobs(
      ctx.db,
      ctx.namespace,
      ctx.nowMs ?? Date.now(),
      CARD_GENERATE_BATCH_SIZE,
    ),
  run: runSingleCardJob,
  drain: drainCardJobs,
};

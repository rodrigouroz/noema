import { isServicio } from "../../cards/servicio";
import {
  reserveAiSlot,
  resolveAiLimitMode,
} from "../ai-limiter";
import {
  ProviderTimeout,
  TimeBudgetExhausted,
  within,
} from "../deadline";
import { pipelineLease } from "../lease";
import {
  claimDueJobs,
  completeJob,
  completeJobStatements,
  deferJob,
  enqueueStatements,
  failJob,
  isGuardrailError,
  jobClaimGuardStatement,
  skipJob,
  type JobKey,
  type StageJobRow,
} from "../ledger";
import { clusterTablesFor } from "../story-writer";
import {
  EMBEDDING_DIM,
  EMBEDDING_MODEL,
  type ContentType,
  type DatePrecision,
  type ShadowCard,
} from "../../shadow-cluster/types";
import { SHADOW_WINDOW_MS } from "../../shadow-cluster/pending";
import {
  buildFactText,
  buildNeutralTitleText,
  buildOriginalTitleSummaryText,
  buildTitleFactsText,
  packFactVectors,
  quantizeInt8,
} from "../../shadow-cluster/vectors";
import type {
  StageContext,
  StageDefinition,
  StageDispatchSummary,
  StageOutcome,
} from "../registry";

export const EMBED_STAGE = "embed";
export const EMBED_ALGO_VERSION = "bge-m3-v1";
export const CLUSTER_ASSIGN_STAGE_NAME = "cluster_assign";
export const CLUSTER_ASSIGN_ALGO_VERSION = "cluster-v2";
export const EMBED_LEASE_TTL_MS = 60_000;
export const EMBED_MAX_RETRIES = 3;
export const EMBED_BASE_BACKOFF_MS = 60_000;
export const EMBED_BATCH_SIZE = 50;
export const MAX_EMBED_CHUNK = 80;
export const MAX_EMBED_REQUESTS_PER_RUN = 5;
export const MAX_SHADOW_AI_REQUESTS_PER_RUN = 8;
export const EMBED_TIMEOUT_MS = 20_000;
export const EMBED_MIN_REMAINING_MS = EMBED_TIMEOUT_MS + 5_000;
/**
 * Immediate retry delay on rate-limit / deadline deferrals: the run stops right
 * away so it never spins, `attempts` stays untouched, and the next invocation
 * (next cron tick or manual call once capacity opens) picks the job up cleanly.
 */
export const EMBED_DEFER_RETRY_MS = 0;

interface EmbedCardRow {
  article_id: string;
  source_id: string;
  original_title: string;
  summary: string | null;
  published_at: number;
  fetched_at: number;
  card: string;
  card_version: string;
  card_status: string;
  has_vectors: number;
  shadow_attempts: number | null;
}

export interface EmbedJobCard {
  job: StageJobRow;
  key: JobKey;
  card: ShadowCard;
  texts: string[];
  shadowAttempts: number;
}

export interface EmbedChunkResult {
  seeded: number;
  claimed: number;
  done: number;
  deferred: number;
  failed: number;
  embedded: number;
  embedRequests: number;
  totalAiRequests: number;
  skipped?: "ai_unavailable" | "deadline" | "rate_limit" | "budget";
  stopped: boolean;
  committedVectors: Array<{
    article_id: string;
    embedding_model: string;
    vec_title_facts: Uint8Array;
    vec_neutral_title: Uint8Array;
    vec_orig_title_summary: Uint8Array;
    fact_vectors: Uint8Array;
    fact_count: number;
  }>;
  committedIds: string[];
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

function parseShadowCard(row: EmbedCardRow): ShadowCard {
  const parsed = JSON.parse(row.card) as {
    content_type?: ContentType;
    neutral_headline?: string;
    facts?: string[];
    entities?: string[];
    category?: string;
    scope?: string;
    canonical_event_date?: string | null;
    date_precision?: DatePrecision;
  };
  return {
    article_id: row.article_id,
    source_id: row.source_id,
    published_at: row.published_at,
    fetched_at: row.fetched_at,
    content_type: parsed.content_type ?? "news",
    neutral_headline: parsed.neutral_headline ?? row.original_title,
    original_title: row.original_title,
    summary: row.summary ?? "",
    facts: Array.isArray(parsed.facts) ? parsed.facts : [],
    entities: Array.isArray(parsed.entities) ? parsed.entities : [],
    category: parsed.category ?? "Otros",
    scope: parsed.scope ?? "argentina",
    canonical_event_date: parsed.canonical_event_date ?? null,
    date_precision: parsed.date_precision ?? "unknown",
  };
}

function isEligibleCard(card: ShadowCard, status: string): boolean {
  return (
    status === "ready" &&
    card.content_type !== "evergreen" &&
    !isServicio(card.original_title) &&
    card.facts.length > 0
  );
}

function retryBackoffMs(attempts: number): number {
  if (attempts <= 1) return 60_000;
  if (attempts === 2) return 300_000;
  return 900_000;
}

/**
 * Guarded legacy `shadow_cluster_state` failure update kept synchronized during
 * the Step 5b transition so existing metrics and retries never overwrite `assigned`.
 */
export async function recordShadowFailure(
  db: D1Database,
  articleId: string,
  prevAttempts: number,
  error: unknown,
  nowMs: number,
  lease?: ReturnType<typeof pipelineLease>,
): Promise<void> {
  const attempts = prevAttempts + 1;
  const msg = (error instanceof Error ? error.message : String(error)).slice(
    0,
    500,
  );
  const nextRetryAt = nowMs + retryBackoffMs(attempts);
  const stmt = db
    .prepare(
      `INSERT INTO shadow_cluster_state(article_id,status,attempts,next_retry_at,last_error,updated_at)
       SELECT ?, 'failed', ?, ?, ?, ?
       WHERE NOT EXISTS (
         SELECT 1 FROM shadow_cluster_members WHERE article_id = ?
       )
       ON CONFLICT(article_id) DO UPDATE SET
         status='failed',
         attempts=excluded.attempts,
         next_retry_at=excluded.next_retry_at,
         last_error=excluded.last_error,
         updated_at=excluded.updated_at
       WHERE shadow_cluster_state.status != 'assigned'
         AND NOT EXISTS (
           SELECT 1 FROM shadow_cluster_members WHERE article_id = excluded.article_id
         )`,
    )
    .bind(articleId, attempts, nextRetryAt, msg, nowMs, articleId);
  try {
    if (lease) {
      await lease.write([stmt]);
    } else {
      await stmt.run();
    }
  } catch (writeErr) {
    console.error("Shadow failure state write failed", {
      article_id: articleId,
      error: writeErr instanceof Error ? writeErr.message : String(writeErr),
    });
  }
}

async function embedTexts(
  ai: Ai,
  texts: string[],
  deadline: number,
): Promise<number[][]> {
  const out: number[][] = [];
  for (let i = 0; i < texts.length; i += MAX_EMBED_CHUNK) {
    const chunk = texts.slice(i, i + MAX_EMBED_CHUNK);
    const result = await within(deadline, EMBED_TIMEOUT_MS, (signal) =>
      ai.run(
        EMBEDDING_MODEL as Parameters<Ai["run"]>[0],
        { text: chunk } as Parameters<Ai["run"]>[1],
        { signal },
      ),
    );
    const data = (result as { data?: number[][] })?.data;
    if (!Array.isArray(data) || data.length !== chunk.length) {
      throw new Error(
        `Unexpected bge-m3 output length: got ${Array.isArray(data) ? data.length : "non-array"}, expected ${chunk.length}`,
      );
    }
    out.push(...data);
  }
  return out;
}

/**
 * Idempotently enqueue `embed` jobs in `stage_jobs` for in-window (36h) ready,
 * non-evergreen, factual `article_cards` that have no `shadow_card_vectors` row yet.
 * Existing keys (including done/dlq/retrying) never consume `limit`.
 */
export async function seedEmbedJobs(
  db: D1Database,
  namespace = "live",
  nowMs = Date.now(),
  limit = EMBED_BATCH_SIZE,
): Promise<number> {
  limit = Math.floor(limit);
  if (!(limit > 0)) return 0;
  const { members, scoped } = clusterTablesFor(namespace);
  const res = await db
    .prepare(
      `INSERT OR IGNORE INTO stage_jobs(
         namespace, stage, subject_id, input_revision, algo_version,
         status, sort_key, priority, attempts, next_retry_at,
         claim_token, lease_until, last_error, output_ref,
         created_at, updated_at
       )
       SELECT ?, ?, c.article_id, c.version, ?,
              'pending', a.published_at, 0, 0, 0,
              NULL, 0, NULL, NULL,
              ?, ?
       FROM article_cards c
       JOIN articles a ON a.id = c.article_id
       LEFT JOIN shadow_card_vectors v ON v.article_id = c.article_id
       LEFT JOIN ${members} m ON m.article_id = c.article_id ${scoped ? "AND m.namespace = ?" : ""}
       WHERE c.status = 'ready'
         AND COALESCE(json_extract(c.card, '$.content_type'), 'news') != 'evergreen'
         AND COALESCE(json_array_length(c.card, '$.facts'), 0) > 0
         AND a.published_at >= ?
         AND v.article_id IS NULL
         AND m.article_id IS NULL
         AND NOT EXISTS (
           SELECT 1 FROM stage_jobs j
           WHERE j.namespace = ? AND j.stage = ?
             AND j.subject_id = c.article_id
             AND j.input_revision = c.version
             AND j.algo_version = ?
         )
       ORDER BY a.published_at ASC, c.article_id ASC
       LIMIT ?`,
    )
    .bind(
      namespace,
      EMBED_STAGE,
      EMBED_ALGO_VERSION,
      nowMs,
      nowMs,
      ...(scoped ? [namespace] : []),
      nowMs - SHADOW_WINDOW_MS,
      namespace,
      EMBED_STAGE,
      EMBED_ALGO_VERSION,
      limit,
    )
    .run();
  return res.meta.changes ?? 0;
}

async function loadEmbedRows(
  db: D1Database,
  articleIds: readonly string[],
): Promise<Map<string, EmbedCardRow>> {
  const byId = new Map<string, EmbedCardRow>();
  for (let i = 0; i < articleIds.length; i += 80) {
    const chunk = articleIds.slice(i, i + 80);
    const placeholders = chunk.map(() => "?").join(",");
    const { results } = await db
      .prepare(
        `SELECT a.id AS article_id,
                a.source_id AS source_id,
                a.title AS original_title,
                COALESCE(a.description, a.excerpt, '') AS summary,
                a.published_at AS published_at,
                a.fetched_at AS fetched_at,
                c.card AS card,
                c.version AS card_version,
                c.status AS card_status,
                CASE WHEN v.article_id IS NOT NULL THEN 1 ELSE 0 END AS has_vectors,
                st.attempts AS shadow_attempts
         FROM article_cards c
         JOIN articles a ON a.id = c.article_id
         LEFT JOIN shadow_card_vectors v ON v.article_id = c.article_id
         LEFT JOIN shadow_cluster_state st ON st.article_id = c.article_id
         WHERE c.article_id IN (${placeholders})`,
      )
      .bind(...chunk)
      .all<EmbedCardRow>();
    for (const r of results) byId.set(r.article_id, r);
  }
  return byId;
}

function buildClusterJob(row: StageJobRow) {
  return {
    namespace: row.namespace,
    stage: CLUSTER_ASSIGN_STAGE_NAME,
    subjectId: row.subject_id,
    inputRevision: row.input_revision,
    algoVersion: CLUSTER_ASSIGN_ALGO_VERSION,
    sortKey: row.sort_key,
  };
}

async function deferRemaining(
  db: D1Database,
  jobs: readonly StageJobRow[],
  nowMs: number | undefined,
  retryAfterMs = EMBED_DEFER_RETRY_MS,
): Promise<number> {
  let count = 0;
  for (const row of jobs) {
    const ok = await deferJob(db, {
      key: keyFromRow(row),
      claimToken: row.claim_token!,
      nowMs,
      retryAfterMs,
    });
    if (ok) count++;
  }
  return count;
}

export interface DrainEmbedOptions {
  lease?: ReturnType<typeof pipelineLease>;
  limit?: number;
  maxChunks?: number;
  maxEmbedRequests?: number;
  maxTotalAiRequests?: number;
  embedRequestsUsed?: number;
  totalAiRequestsUsed?: number;
  skipSeed?: boolean;
}

/**
 * Drain due `embed` jobs from `stage_jobs`, packing consecutive cards up to
 * `MAX_EMBED_CHUNK = 80` texts per `bge-m3` call. Atomically commits
 * `shadow_card_vectors`, marks each `embed` job `done` (claim-token +
 * `changes() = 1`), and enqueues the downstream `cluster_assign` job.
 */
export async function drainEmbedJobs(
  ctx: StageContext,
  options: DrainEmbedOptions = {},
): Promise<EmbedChunkResult> {
  const result: EmbedChunkResult = {
    seeded: 0,
    claimed: 0,
    done: 0,
    deferred: 0,
    failed: 0,
    embedded: 0,
    embedRequests: 0,
    totalAiRequests: 0,
    stopped: false,
    committedVectors: [],
    committedIds: [],
  };

  if (!ctx.env.AI) {
    result.skipped = "ai_unavailable";
    result.stopped = true;
    return result;
  }

  const currentNowMs = () => ctx.nowMs ?? Date.now();
  const limit = Math.min(Math.floor(options.limit ?? EMBED_BATCH_SIZE), EMBED_BATCH_SIZE);
  const maxChunks = options.maxChunks ?? Infinity;
  const maxEmbedRequests = options.maxEmbedRequests ?? MAX_EMBED_REQUESTS_PER_RUN;
  const maxTotalAiRequests = options.maxTotalAiRequests ?? MAX_SHADOW_AI_REQUESTS_PER_RUN;
  const aiLimitMode = resolveAiLimitMode(ctx.env.AI_LIMIT_MODE);

  if (!options.skipSeed) {
    result.seeded = await seedEmbedJobs(ctx.db, ctx.namespace, currentNowMs(), limit);
  }

  if (limit <= 0 || Date.now() >= ctx.deadlineMs) {
    if (Date.now() >= ctx.deadlineMs) {
      result.skipped = "deadline";
      result.stopped = true;
    }
    return result;
  }

  const claimedJobs = await claimDueJobs(ctx.db, {
    namespace: ctx.namespace,
    stage: EMBED_STAGE,
    limit,
    leaseTtlMs: EMBED_LEASE_TTL_MS,
    nowMs: ctx.nowMs,
  });
  result.claimed = claimedJobs.length;
  if (claimedJobs.length === 0) {
    return result;
  }

  const rowsById = await loadEmbedRows(
    ctx.db,
    claimedJobs.map((j) => j.subject_id),
  );

  let idx = 0;
  let chunksCompleted = 0;
  let embedUsed = options.embedRequestsUsed ?? 0;
  let totalAiUsed = options.totalAiRequestsUsed ?? 0;
  const currentWindowCutoff = () => currentNowMs() - SHADOW_WINDOW_MS;

  while (idx < claimedJobs.length) {
    // Handle any already-embedded, missing, superseded, expired, or ineligible jobs first.
    let handledInline = false;
    while (idx < claimedJobs.length) {
      const job = claimedJobs[idx];
      const row = rowsById.get(job.subject_id);
      if (!row || row.card_version !== job.input_revision) {
        await skipJob(ctx.db, {
          key: keyFromRow(job),
          claimToken: job.claim_token!,
          nowMs: ctx.nowMs,
          outputRef: !row ? "missing" : "superseded",
        });
        idx++;
        handledInline = true;
        continue;
      }
      if (row.published_at < currentWindowCutoff()) {
        await skipJob(ctx.db, {
          key: keyFromRow(job),
          claimToken: job.claim_token!,
          nowMs: ctx.nowMs,
          outputRef: "expired",
        });
        idx++;
        handledInline = true;
        continue;
      }
      const card = parseShadowCard(row);
      if (!isEligibleCard(card, row.card_status)) {
        await skipJob(ctx.db, {
          key: keyFromRow(job),
          claimToken: job.claim_token!,
          nowMs: ctx.nowMs,
          outputRef: "ineligible",
        });
        idx++;
        handledInline = true;
        continue;
      }
      if (row.has_vectors === 1) {
        const ok = await completeJob(ctx.db, {
          key: keyFromRow(job),
          claimToken: job.claim_token!,
          nowMs: ctx.nowMs,
          outputRef: `vec:${job.subject_id}`,
          emit: [buildClusterJob(job)],
        });
        if (ok) {
          result.done++;
          result.committedIds.push(job.subject_id);
        }
        idx++;
        handledInline = true;
        continue;
      }
      break;
    }

    if (idx >= claimedJobs.length) break;
    if (handledInline && chunksCompleted >= maxChunks) break;

    if (chunksCompleted >= maxChunks) {
      result.deferred += await deferRemaining(
        ctx.db,
        claimedJobs.slice(idx),
        ctx.nowMs,
      );
      break;
    }

    if (Date.now() >= ctx.deadlineMs - EMBED_MIN_REMAINING_MS) {
      result.skipped = "deadline";
      result.stopped = true;
      result.deferred += await deferRemaining(
        ctx.db,
        claimedJobs.slice(idx),
        ctx.nowMs,
      );
      break;
    }

    if (embedUsed >= maxEmbedRequests || totalAiUsed >= maxTotalAiRequests) {
      result.skipped = "budget";
      result.stopped = true;
      result.deferred += await deferRemaining(
        ctx.db,
        claimedJobs.slice(idx),
        ctx.nowMs,
      );
      break;
    }

    // Pack consecutive cards needing embeddings up to MAX_EMBED_CHUNK = 80 texts.
    const chunkWindowCutoff = currentWindowCutoff();
    const chunkItems: EmbedJobCard[] = [];
    let currentTextCount = 0;
    while (idx < claimedJobs.length) {
      const job = claimedJobs[idx];
      const row = rowsById.get(job.subject_id);
      if (
        !row ||
        row.card_version !== job.input_revision ||
        row.published_at < chunkWindowCutoff ||
        row.has_vectors === 1
      ) {
        break;
      }
      const card = parseShadowCard(row);
      if (!isEligibleCard(card, row.card_status)) break;
      const texts = [
        buildTitleFactsText(card.neutral_headline, card.facts),
        buildNeutralTitleText(card.neutral_headline),
        buildOriginalTitleSummaryText(card.original_title, card.summary),
        ...card.facts.map((f) => buildFactText(f)),
      ];
      if (
        chunkItems.length > 0 &&
        currentTextCount + texts.length > MAX_EMBED_CHUNK
      ) {
        break;
      }
      chunkItems.push({
        job,
        key: keyFromRow(job),
        card,
        texts,
        shadowAttempts: row.shadow_attempts ?? 0,
      });
      currentTextCount += texts.length;
      idx++;
    }

    if (chunkItems.length === 0) continue;

    // Reserve rolling 60s Workers AI slot; on denial defer without incrementing attempts.
    const aiSlotGranted = await reserveAiSlot(ctx.db, {
      model: EMBEDDING_MODEL,
      lane: "background",
      mode: aiLimitMode,
      lease: options.lease,
    });
    if (!aiSlotGranted) {
      result.skipped = "rate_limit";
      result.stopped = true;
      result.deferred += await deferRemaining(
        ctx.db,
        [...chunkItems.map((c) => c.job), ...claimedJobs.slice(idx)],
        ctx.nowMs,
      );
      break;
    }

    // Recheck deadline after async AI slot reservation before invoking bge-m3.
    if (Date.now() >= ctx.deadlineMs - EMBED_MIN_REMAINING_MS) {
      result.skipped = "deadline";
      result.stopped = true;
      result.deferred += await deferRemaining(
        ctx.db,
        [...chunkItems.map((c) => c.job), ...claimedJobs.slice(idx)],
        ctx.nowMs,
      );
      break;
    }

    // Recheck the 36h cutoff after async AI slot reservation and immediately
    // before calling AI so expired cards are skipped and never hit bge-m3.
    let activeItems = chunkItems;
    while (activeItems.length > 0) {
      const preAiCutoff = currentWindowCutoff();
      const survivors: EmbedJobCard[] = [];
      let skippedAny = false;
      for (const item of activeItems) {
        if (item.card.published_at < preAiCutoff) {
          await skipJob(ctx.db, {
            key: item.key,
            claimToken: item.job.claim_token!,
            nowMs: ctx.nowMs,
            outputRef: "expired",
          });
          skippedAny = true;
          continue;
        }
        survivors.push(item);
      }
      activeItems = survivors;
      if (!skippedAny) break;
    }
    if (activeItems.length === 0) {
      continue;
    }

    if (Date.now() >= ctx.deadlineMs - EMBED_MIN_REMAINING_MS) {
      result.skipped = "deadline";
      result.stopped = true;
      result.deferred += await deferRemaining(
        ctx.db,
        [...activeItems.map((c) => c.job), ...claimedJobs.slice(idx)],
        ctx.nowMs,
      );
      break;
    }

    const texts: string[] = [];
    const offsets: Array<{
      item: EmbedJobCard;
      start: number;
      factCount: number;
    }> = [];
    for (const item of activeItems) {
      offsets.push({
        item,
        start: texts.length,
        factCount: item.card.facts.length,
      });
      texts.push(...item.texts);
    }

    try {
      embedUsed++;
      totalAiUsed++;
      result.embedRequests++;
      result.totalAiRequests++;

      const embeddings = await embedTexts(ctx.env.AI, texts, ctx.deadlineMs);
      const writeNowMs = currentNowMs();
      const chunkVectors = offsets.map((off) => {
        const id = off.item.card.article_id;
        const vecTf = quantizeInt8(embeddings[off.start]);
        const vecNt = quantizeInt8(embeddings[off.start + 1]);
        const vecOts = quantizeInt8(embeddings[off.start + 2]);
        const qFacts = [];
        for (let k = 0; k < off.factCount; k++) {
          qFacts.push(quantizeInt8(embeddings[off.start + 3 + k]));
        }
        return {
          item: off.item,
          vector: {
            article_id: id,
            embedding_model: EMBEDDING_MODEL,
            vec_title_facts: vecTf,
            vec_neutral_title: vecNt,
            vec_orig_title_summary: vecOts,
            fact_vectors: packFactVectors(qFacts, EMBEDDING_DIM),
            fact_count: off.factCount,
          },
        };
      });

      const buildItemStatements = (entry: (typeof chunkVectors)[number]) => {
        const { item, vector } = entry;
        const stmts: D1PreparedStatement[] = [
          jobClaimGuardStatement(
            ctx.db,
            item.key,
            item.job.claim_token!,
            ctx.nowMs,
          ),
          ctx.db
            .prepare(
              `INSERT INTO shadow_card_vectors(
                 article_id, embedding_model, vec_title_facts, vec_neutral_title,
                 vec_orig_title_summary, fact_vectors, fact_count, created_at
               ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
               ON CONFLICT(article_id) DO NOTHING`,
            )
            .bind(
              vector.article_id,
              EMBEDDING_MODEL,
              vector.vec_title_facts,
              vector.vec_neutral_title,
              vector.vec_orig_title_summary,
              vector.fact_vectors,
              vector.fact_count,
              writeNowMs,
            ),
        ];
        if (ctx.namespace === "live") {
          stmts.push(
            ctx.db
              .prepare(
                `INSERT INTO shadow_cluster_state(
                   article_id, status, attempts, next_retry_at, last_error, updated_at
                 ) VALUES (?, 'embedded', 0, 0, NULL, ?)
                 ON CONFLICT(article_id) DO UPDATE SET
                   status='embedded', next_retry_at=0, last_error=NULL, updated_at=excluded.updated_at
                   WHERE shadow_cluster_state.status != 'assigned'`,
              )
              .bind(vector.article_id, writeNowMs),
          );
        }
        stmts.push(
          ...completeJobStatements(ctx.db, {
            key: item.key,
            claimToken: item.job.claim_token!,
            nowMs: ctx.nowMs,
            outputRef: `vec:${vector.article_id}`,
          }),
          ...enqueueStatements(
            ctx.db,
            [buildClusterJob(item.job)],
            ctx.nowMs,
          ),
        );
        return stmts;
      };

      const batchStmts = chunkVectors.flatMap(buildItemStatements);
      try {
        if (options.lease) {
          await options.lease.write(batchStmts);
        } else {
          await ctx.db.batch(batchStmts);
        }
        for (const entry of chunkVectors) {
          result.committedVectors.push(entry.vector);
          result.committedIds.push(entry.vector.article_id);
          result.embedded++;
          result.done++;
        }
      } catch (batchErr) {
        if (!isGuardrailError(batchErr)) {
          throw batchErr;
        }
        // One job in the chunk lost its lease: commit surviving items individually.
        for (const entry of chunkVectors) {
          try {
            const perItemStmts = buildItemStatements(entry);
            if (options.lease) {
              await options.lease.write(perItemStmts);
            } else {
              await ctx.db.batch(perItemStmts);
            }
            result.committedVectors.push(entry.vector);
            result.committedIds.push(entry.vector.article_id);
            result.embedded++;
            result.done++;
          } catch (itemErr) {
            if (!isGuardrailError(itemErr)) throw itemErr;
          }
        }
      }
      chunksCompleted++;
    } catch (err) {
      const isDeadlineDeferral =
        err instanceof TimeBudgetExhausted ||
        (err instanceof ProviderTimeout && Date.now() >= ctx.deadlineMs - 1000);
      if (isDeadlineDeferral) {
        result.skipped = "deadline";
        result.stopped = true;
        result.deferred += await deferRemaining(
          ctx.db,
          [...activeItems.map((c) => c.job), ...claimedJobs.slice(idx)],
          ctx.nowMs,
        );
        break;
      }
      const failNowMs = currentNowMs();
      const message = err instanceof Error ? err.message : String(err);
      for (const item of activeItems) {
        result.failed++;
        await failJob(ctx.db, {
          key: item.key,
          claimToken: item.job.claim_token!,
          nowMs: ctx.nowMs,
          error: message,
          maxRetries: EMBED_MAX_RETRIES,
          baseBackoffMs: EMBED_BASE_BACKOFF_MS,
        });
        if (ctx.namespace === "live") {
          await recordShadowFailure(
            ctx.db,
            item.card.article_id,
            item.shadowAttempts,
            err,
            failNowMs,
            options.lease,
          );
        }
      }
      result.deferred += await deferRemaining(
        ctx.db,
        claimedJobs.slice(idx),
        ctx.nowMs,
      );
      result.stopped = true;
      break;
    }
  }

  return result;
}

async function runSingleEmbedJob(
  job: StageJobRow,
  ctx: StageContext,
): Promise<StageOutcome> {
  if (!ctx.env.AI) {
    return { status: "defer", retryAfterMs: EMBED_DEFER_RETRY_MS };
  }
  const rowsById = await loadEmbedRows(ctx.db, [job.subject_id]);
  const row = rowsById.get(job.subject_id);
  const key = keyFromRow(job);
  if (!row || row.card_version !== job.input_revision) {
    await skipJob(ctx.db, {
      key,
      claimToken: job.claim_token!,
      nowMs: ctx.nowMs,
      outputRef: !row ? "missing" : "superseded",
    });
    return { status: "handled" };
  }
  const currentNowMs = () => ctx.nowMs ?? Date.now();
  if (row.published_at < currentNowMs() - SHADOW_WINDOW_MS) {
    await skipJob(ctx.db, {
      key,
      claimToken: job.claim_token!,
      nowMs: ctx.nowMs,
      outputRef: "expired",
    });
    return { status: "handled" };
  }
  const card = parseShadowCard(row);
  if (!isEligibleCard(card, row.card_status)) {
    await skipJob(ctx.db, {
      key,
      claimToken: job.claim_token!,
      nowMs: ctx.nowMs,
      outputRef: "ineligible",
    });
    return { status: "handled" };
  }
  if (row.has_vectors === 1) {
    return {
      status: "done",
      outputRef: `vec:${job.subject_id}`,
      emit: [buildClusterJob(job)],
    };
  }
  if (Date.now() >= ctx.deadlineMs - EMBED_MIN_REMAINING_MS) {
    return { status: "defer", retryAfterMs: EMBED_DEFER_RETRY_MS };
  }
  const aiLimitMode = resolveAiLimitMode(ctx.env.AI_LIMIT_MODE);
  const aiSlotGranted = await reserveAiSlot(ctx.db, {
    model: EMBEDDING_MODEL,
    lane: "background",
    mode: aiLimitMode,
  });
  if (!aiSlotGranted) {
    return { status: "defer", retryAfterMs: EMBED_DEFER_RETRY_MS };
  }
  if (Date.now() >= ctx.deadlineMs - EMBED_MIN_REMAINING_MS) {
    return { status: "defer", retryAfterMs: EMBED_DEFER_RETRY_MS };
  }
  if (row.published_at < currentNowMs() - SHADOW_WINDOW_MS) {
    await skipJob(ctx.db, {
      key,
      claimToken: job.claim_token!,
      nowMs: ctx.nowMs,
      outputRef: "expired",
    });
    return { status: "handled" };
  }
  const texts = [
    buildTitleFactsText(card.neutral_headline, card.facts),
    buildNeutralTitleText(card.neutral_headline),
    buildOriginalTitleSummaryText(card.original_title, card.summary),
    ...card.facts.map((f) => buildFactText(f)),
  ];
  try {
    const embeddings = await embedTexts(ctx.env.AI, texts, ctx.deadlineMs);
    const writeNowMs = currentNowMs();
    const vecTf = quantizeInt8(embeddings[0]);
    const vecNt = quantizeInt8(embeddings[1]);
    const vecOts = quantizeInt8(embeddings[2]);
    const qFacts = card.facts.map((_, k) => quantizeInt8(embeddings[3 + k]));
    const packedFacts = packFactVectors(qFacts, EMBEDDING_DIM);
    const writes: D1PreparedStatement[] = [
      ctx.db
        .prepare(
          `INSERT INTO shadow_card_vectors(
             article_id, embedding_model, vec_title_facts, vec_neutral_title,
             vec_orig_title_summary, fact_vectors, fact_count, created_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(article_id) DO NOTHING`,
        )
        .bind(
          card.article_id,
          EMBEDDING_MODEL,
          vecTf,
          vecNt,
          vecOts,
          packedFacts,
          card.facts.length,
          writeNowMs,
        ),
    ];
    if (ctx.namespace === "live") {
      writes.push(
        ctx.db
          .prepare(
            `INSERT INTO shadow_cluster_state(
               article_id, status, attempts, next_retry_at, last_error, updated_at
             ) VALUES (?, 'embedded', 0, 0, NULL, ?)
             ON CONFLICT(article_id) DO UPDATE SET
               status='embedded', next_retry_at=0, last_error=NULL, updated_at=excluded.updated_at
               WHERE shadow_cluster_state.status != 'assigned'`,
          )
          .bind(card.article_id, writeNowMs),
      );
    }
    return {
      status: "done",
      outputRef: `vec:${card.article_id}`,
      writes,
      emit: [buildClusterJob(job)],
    };
  } catch (err) {
    const isDeadlineDeferral =
      err instanceof TimeBudgetExhausted ||
      (err instanceof ProviderTimeout && Date.now() >= ctx.deadlineMs - 1000);
    if (isDeadlineDeferral) {
      return { status: "defer", retryAfterMs: EMBED_DEFER_RETRY_MS };
    }
    if (ctx.namespace === "live") {
      await recordShadowFailure(
        ctx.db,
        card.article_id,
        row.shadow_attempts ?? 0,
        err,
        currentNowMs(),
      );
    }
    return {
      status: "fail",
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export const embedStage: StageDefinition = {
  stage: EMBED_STAGE,
  algoVersion: EMBED_ALGO_VERSION,
  leaseTtlMs: EMBED_LEASE_TTL_MS,
  maxRetries: EMBED_MAX_RETRIES,
  baseBackoffMs: EMBED_BASE_BACKOFF_MS,
  batchSize: EMBED_BATCH_SIZE,
  aiModel: EMBEDDING_MODEL,
  aiLane: "background",
  seed: (ctx) =>
    seedEmbedJobs(ctx.db, ctx.namespace, ctx.nowMs ?? Date.now(), EMBED_BATCH_SIZE),
  run: runSingleEmbedJob,
  async drain(ctx): Promise<StageDispatchSummary> {
    const res = await drainEmbedJobs(ctx);
    return {
      stage: EMBED_STAGE,
      ...(res.skipped ? { skipped: res.skipped } : {}),
      seeded: res.seeded,
      claimed: res.claimed,
      done: res.done,
      deferred: res.deferred,
      failed: res.failed,
      details: {
        embedded: res.embedded,
        embed_requests: res.embedRequests,
        total_ai_requests: res.totalAiRequests,
      },
    };
  },
};

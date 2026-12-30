import { drainStoryMaterialization } from "../pipeline/stages/stories";
import { STORY_MATERIALIZE_STAGE } from "../pipeline/story-writer";
import { logStage } from "../pipeline/metrics";
import {
  buildAiCapacityClause,
  pruneAiRateStatements,
  reserveAiSlot,
  resolveAiLimitMode,
} from "../pipeline/ai-limiter";
import { SHADOW_WINDOW_MS, MAX_RETRY_ATTEMPTS, shadowWindow, shadowDue } from "./pending";
import type { Env } from "../env";
import {
  ProviderTimeout,
  TimeBudgetExhausted,
  within,
} from "../pipeline/deadline";
import { pipelineLease, sqliteNow } from "../pipeline/lease";
import { planConsolidationMerges, type ActiveCluster } from "./consolidate";
import { callWorkersAiJudge, selectGrayBandCandidate } from "./judge";
import { computeClusterMetrics, computeRankScore } from "./metrics";
import { extractFeatures, scoreCluster } from "./rules";
import {
  DEFAULT_JUDGE_BUDGET,
  DEFAULT_JUDGE_MODEL,
  DEFAULT_RULE_THRESHOLDS,
  EMBEDDING_DIM,
  EMBEDDING_MODEL,
  type AssignedBy,
  type CardVectors,
  type ContentType,
  type DatePrecision,
  type MemberVectorData,
  type ShadowCard,
} from "./types";
import {
  buildFactText,
  buildNeutralTitleText,
  buildOriginalTitleSummaryText,
  buildTitleFactsText,
  packFactVectors,
  quantizeInt8,
  toUint8Array,
} from "./vectors";

export const SHADOW_LEASE_NAME = "shadow_cluster";
/** Prefix for cluster IDs created by the fixed version; legacy rows use "sc_". */
export const SHADOW_CLUSTER_ID_PREFIX = "sc2_";
export { SHADOW_WINDOW_MS, MAX_RETRY_ATTEMPTS };
/** Aligned with SHADOW_WINDOW_MS so every selected card sees matching in-window candidates. */
export const ACTIVE_WINDOW_MS = SHADOW_WINDOW_MS;
export const LIVE_CARD_AGE_MS = 6 * 3_600_000;
export const BACKLOG_JUDGE_BUDGET_SHARE = 0.5;
export const VECTOR_RETENTION_MS = 72 * 3_600_000;
export const TABLE_RETENTION_MS = 7 * 24 * 3_600_000;
export const RANK_REFRESH_INTERVAL_MS = 15 * 60_000;
export const MAX_CARDS_PER_RUN = 50;
export const MAX_EMBED_CHUNK = 80;
export const MAX_EMBED_REQUESTS_PER_RUN = 5;
export const MAX_JUDGE_CALLS_PER_RUN = 3;
/** Hard combined Workers AI request budget (embeddings + judge) per shadow run. */
export const MAX_SHADOW_AI_REQUESTS_PER_RUN = 8;
/** Durable rolling 60-second Workers AI budget across all shadow invocations. */
export const SHADOW_AI_RATE_LIMIT_WINDOW_MS = 60_000;
export const MAX_SHADOW_AI_REQUESTS_PER_MINUTE = 10;
export const ACTIVE_MEMBER_PAGE_SIZE = 200;
export const MAX_CONSOLIDATION_CLUSTERS = 120;
export const MAX_CONSOLIDATION_MERGES = 20;
export const MAX_RANK_REFRESH_PER_RUN = 50;
export const MAX_RETENTION_BATCH = 200;
export const MAX_OUT_OF_WINDOW_CLEANUP = 200;
export const MAX_LEGACY_CLEANUP = 200;
export const MAX_RETENTION_ID_CHUNK = 40;
export const ASSIGN_BATCH_SIZE = 10;
export const ASSIGN_BATCH_MAX_STATEMENTS = 30;
export const RUN_DEADLINE_MS = 45_000;
export const EMBED_TIMEOUT_MS = 20_000;
export const EMBED_MIN_REMAINING_MS = EMBED_TIMEOUT_MS + 5_000;
const JUDGE_TIMEOUT_MS = 12_000;
const EMPTY_BYTES = new Uint8Array(0);

interface PendingCardRow {
  article_id: string;
  source_id: string;
  original_title: string;
  summary: string | null;
  published_at: number;
  fetched_at: number;
  card: string;
  attempts: number | null;
  has_vectors: number;
}

interface VectorRow {
  article_id: string;
  embedding_model: string;
  vec_title_facts: unknown;
  vec_neutral_title: unknown;
  vec_orig_title_summary: unknown;
  fact_vectors: unknown;
  fact_count: number;
}

interface FactVectorRow {
  article_id: string;
  fact_vectors: unknown;
  fact_count: number;
}

interface ActiveMemberRow {
  cluster_id: string;
  first_published_at: number;
  article_id: string;
  source_id: string;
  original_title: string;
  summary: string | null;
  published_at: number;
  fetched_at: number;
  card: string;
  embedding_model: string;
  vec_title_facts: unknown;
  vec_neutral_title: unknown;
  vec_orig_title_summary: unknown;
  fact_count: number;
  is_syndicated_copy: number;
  new_facts_json: string;
  new_fact_count: number;
}

interface MemberPersistedMeta {
  is_syndicated_copy: number;
  new_facts_json: string;
  new_fact_count: number;
}

interface StaleRankClusterRow {
  id: string;
  independent_outlet_count: number;
  last_new_fact_at: number;
}

export interface ShadowClusterSummary {
  skipped?: "lease" | "ai_unavailable" | "idle";
  attempted: number;
  embedded: number;
  assigned: number;
  merged_event: number;
  merged_judge: number;
  singletons: number;
  judge_calls: number;
  consolidated: number;
  ranks_refreshed: number;
  legacy_cleaned: number;
  out_of_window_cleaned: number;
  retention_deleted: number;
  failed: number;
}

/**
 * Atomically reserve a durable rolling 60-second Workers AI request slot in
 * shadow_ai_requests before calling env.AI.run. Uses SQLite wall-clock time so
 * cron, delayed, and manual invocations share the same 10-request/minute limit.
 */
export async function reserveShadowAiRequest(
  lease: ReturnType<typeof pipelineLease>,
  kind: "embed" | "judge",
): Promise<boolean> {
  const [res] = await lease.write([
    lease.sql(
      `INSERT INTO shadow_ai_requests(kind, created_at)
       SELECT ?, ${sqliteNow}
       WHERE (
         SELECT COUNT(*) FROM shadow_ai_requests
         WHERE created_at > ${sqliteNow} - ?
       ) < ?`,
      kind,
      SHADOW_AI_RATE_LIMIT_WINDOW_MS,
      MAX_SHADOW_AI_REQUESTS_PER_MINUTE,
    ),
  ]);
  return (res?.meta.changes ?? 0) === 1;
}

/**
 * Count how many shadow AI requests were durably reserved in the last 60 seconds.
 */
export async function countRecentShadowAiRequests(
  db: D1Database,
): Promise<number> {
  const row = await db
    .prepare(
      `SELECT COUNT(*) AS count
       FROM shadow_ai_requests
       WHERE created_at > ${sqliteNow} - ?`,
    )
    .bind(SHADOW_AI_RATE_LIMIT_WINDOW_MS)
    .first<{ count: number }>();
  return row?.count ?? 0;
}

/**
 * Read-only check for whether the card-generation 'pipeline' lease is currently held.
 * Never acquires, modifies, or deletes the pipeline lease.
 */
export async function isPipelineLeaseActive(db: D1Database): Promise<boolean> {
  const row = await db
    .prepare(
      `SELECT 1 FROM pipeline_leases WHERE name = 'pipeline' AND expires_at > ${sqliteNow}`,
    )
    .first();
  return row !== null;
}

/**
 * Parse CLUSTER_JUDGE_BUDGET as a strict nonnegative integer.
 * Returns DEFAULT_JUDGE_BUDGET (280) for missing or invalid values; 0 disables the judge.
 */
export function parseJudgeBudget(raw: unknown): number {
  if (raw === undefined || raw === null || raw === "") {
    return DEFAULT_JUDGE_BUDGET;
  }
  if (typeof raw === "number") {
    return Number.isInteger(raw) && raw >= 0 ? raw : DEFAULT_JUDGE_BUDGET;
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (/^\d+$/.test(trimmed)) {
      const n = Number(trimmed);
      if (Number.isSafeInteger(n) && n >= 0) return n;
    }
  }
  return DEFAULT_JUDGE_BUDGET;
}

function parseShadowCard(row: {
  article_id: string;
  source_id: string;
  original_title: string;
  summary: string | null;
  published_at: number;
  fetched_at: number;
  card: string;
}): ShadowCard {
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

function parseVectorRow(row: VectorRow): CardVectors {
  return {
    article_id: row.article_id,
    embedding_model: row.embedding_model,
    vec_title_facts: toUint8Array(row.vec_title_facts),
    vec_neutral_title: toUint8Array(row.vec_neutral_title),
    vec_orig_title_summary: toUint8Array(row.vec_orig_title_summary),
    fact_vectors: toUint8Array(row.fact_vectors),
    fact_count: row.fact_count,
  };
}

function retryBackoffMs(attempts: number): number {
  // Exponential backoff capped at 15 minutes so cards with persisted vectors
  // (including reset legacy singletons) remain retry-eligible in the matching window.
  if (attempts <= 1) return 60_000;
  if (attempts === 2) return 300_000;
  return 900_000;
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
 * Guarded failure-state write: NEVER overwrites status='assigned' or any article_id
 * that already exists in shadow_cluster_members.
 */
async function recordFailure(
  lease: ReturnType<typeof pipelineLease>,
  articleId: string,
  prevAttempts: number,
  error: unknown,
  nowMs: number,
): Promise<void> {
  const attempts = prevAttempts + 1;
  const msg = (error instanceof Error ? error.message : String(error)).slice(
    0,
    500,
  );
  const nextRetryAt = nowMs + retryBackoffMs(attempts);
  try {
    await lease.write([
      lease.sql(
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
        articleId,
        attempts,
        nextRetryAt,
        msg,
        nowMs,
        articleId,
      ),
    ]);
  } catch (writeErr) {
    console.error("Shadow failure state write failed", {
      article_id: articleId,
      error: writeErr instanceof Error ? writeErr.message : String(writeErr),
    });
  }
}

/**
 * Lazily load fact_vectors only for members of a cluster that actually need
 * metric / novelty recomputation.
 */
async function loadClusterFactVectors(
  db: D1Database,
  members: MemberVectorData[],
): Promise<void> {
  const missingIds = members
    .filter((m) => m.vectors.fact_count > 0 && m.vectors.fact_vectors.byteLength === 0)
    .map((m) => m.card.article_id);
  if (missingIds.length === 0) return;

  for (let i = 0; i < missingIds.length; i += 80) {
    const chunk = missingIds.slice(i, i + 80);
    const placeholders = chunk.map(() => "?").join(",");
    const { results } = await db
      .prepare(
        `SELECT article_id, fact_vectors, fact_count
         FROM shadow_card_vectors
         WHERE article_id IN (${placeholders})`,
      )
      .bind(...chunk)
      .all<FactVectorRow>();
    const byId = new Map<string, FactVectorRow>();
    for (const r of results) byId.set(r.article_id, r);
    for (const m of members) {
      const found = byId.get(m.card.article_id);
      if (found) {
        m.vectors.fact_vectors = toUint8Array(found.fact_vectors);
        m.vectors.fact_count = found.fact_count;
      }
    }
  }
}

/**
 * Load active clusters inside the 24h window in bounded pages without loading fact_vectors.
 */
async function loadActiveClustersPaged(
  db: D1Database,
  windowStartMs: number,
  pageSize: number,
): Promise<{
  activeClusters: Map<string, ActiveCluster>;
  memberMetaById: Map<string, MemberPersistedMeta>;
}> {
  const activeClusters = new Map<string, ActiveCluster>();
  const memberMetaById = new Map<string, MemberPersistedMeta>();
  let cursorFirstPub: number | null = null;
  let cursorClusterId: string | null = null;
  let cursorArtPub: number | null = null;
  let cursorArtId: string | null = null;

  while (true) {
    const stmt: D1PreparedStatement =
      cursorClusterId === null
        ? db
            .prepare(
              `SELECT cl.id AS cluster_id,
                      cl.first_published_at AS first_published_at,
                      a.id AS article_id,
                      a.source_id AS source_id,
                      a.title AS original_title,
                      COALESCE(a.description, a.excerpt, '') AS summary,
                      a.published_at AS published_at,
                      a.fetched_at AS fetched_at,
                      c.card AS card,
                      v.embedding_model AS embedding_model,
                      v.vec_title_facts AS vec_title_facts,
                      v.vec_neutral_title AS vec_neutral_title,
                      v.vec_orig_title_summary AS vec_orig_title_summary,
                      v.fact_count AS fact_count,
                      m.is_syndicated_copy AS is_syndicated_copy,
                      m.new_facts_json AS new_facts_json,
                      m.new_fact_count AS new_fact_count
               FROM shadow_clusters cl
               JOIN shadow_cluster_members m ON m.cluster_id = cl.id
               JOIN article_cards c ON c.article_id = m.article_id
               JOIN articles a ON a.id = m.article_id
               JOIN shadow_card_vectors v ON v.article_id = m.article_id
               WHERE cl.status = 'active'
                 AND cl.last_published_at >= ?
               ORDER BY cl.first_published_at ASC, cl.id ASC, a.published_at ASC, a.id ASC
               LIMIT ?`,
            )
            .bind(windowStartMs, pageSize)
        : db
            .prepare(
              `SELECT cl.id AS cluster_id,
                      cl.first_published_at AS first_published_at,
                      a.id AS article_id,
                      a.source_id AS source_id,
                      a.title AS original_title,
                      COALESCE(a.description, a.excerpt, '') AS summary,
                      a.published_at AS published_at,
                      a.fetched_at AS fetched_at,
                      c.card AS card,
                      v.embedding_model AS embedding_model,
                      v.vec_title_facts AS vec_title_facts,
                      v.vec_neutral_title AS vec_neutral_title,
                      v.vec_orig_title_summary AS vec_orig_title_summary,
                      v.fact_count AS fact_count,
                      m.is_syndicated_copy AS is_syndicated_copy,
                      m.new_facts_json AS new_facts_json,
                      m.new_fact_count AS new_fact_count
               FROM shadow_clusters cl
               JOIN shadow_cluster_members m ON m.cluster_id = cl.id
               JOIN article_cards c ON c.article_id = m.article_id
               JOIN articles a ON a.id = m.article_id
               JOIN shadow_card_vectors v ON v.article_id = m.article_id
               WHERE cl.status = 'active'
                 AND cl.last_published_at >= ?
                 AND (
                   cl.first_published_at > ?
                   OR (cl.first_published_at = ? AND cl.id > ?)
                   OR (cl.first_published_at = ? AND cl.id = ? AND a.published_at > ?)
                   OR (cl.first_published_at = ? AND cl.id = ? AND a.published_at = ? AND a.id > ?)
                 )
               ORDER BY cl.first_published_at ASC, cl.id ASC, a.published_at ASC, a.id ASC
               LIMIT ?`,
            )
            .bind(
              windowStartMs,
              cursorFirstPub,
              cursorFirstPub,
              cursorClusterId,
              cursorFirstPub,
              cursorClusterId,
              cursorArtPub,
              cursorFirstPub,
              cursorClusterId,
              cursorArtPub,
              cursorArtId,
              pageSize,
            );

    const { results } = await stmt.all<ActiveMemberRow>();
    if (results.length === 0) break;

    for (const r of results) {
      const card = parseShadowCard(r);
      const member: MemberVectorData = {
        card,
        features: extractFeatures(card),
        vectors: {
          article_id: r.article_id,
          embedding_model: r.embedding_model,
          vec_title_facts: toUint8Array(r.vec_title_facts),
          vec_neutral_title: toUint8Array(r.vec_neutral_title),
          vec_orig_title_summary: toUint8Array(r.vec_orig_title_summary),
          fact_vectors: EMPTY_BYTES,
          fact_count: r.fact_count,
        },
      };
      let cl = activeClusters.get(r.cluster_id);
      if (!cl) {
        cl = {
          id: r.cluster_id,
          first_published_at: r.first_published_at,
          members: [],
        };
        activeClusters.set(r.cluster_id, cl);
      }
      cl.members.push(member);
      memberMetaById.set(r.article_id, {
        is_syndicated_copy: r.is_syndicated_copy,
        new_facts_json: r.new_facts_json,
        new_fact_count: r.new_fact_count,
      });
    }

    if (results.length < pageSize) break;
    const last = results[results.length - 1];
    cursorFirstPub = last.first_published_at;
    cursorClusterId = last.cluster_id;
    cursorArtPub = last.published_at;
    cursorArtId = last.article_id;
  }

  return { activeClusters, memberMetaById };
}

/**
 * Periodically refresh rank_score for active clusters in the 24h window so
 * untouched singletons decay smoothly as H grows.
 */
async function refreshStaleClusterRanks(
  lease: ReturnType<typeof pipelineLease>,
  db: D1Database,
  nowMs: number,
  deadline: number,
): Promise<number> {
  if (Date.now() >= deadline - 1500) return 0;

  const { results: staleRows } = await db
    .prepare(
      `SELECT id, independent_outlet_count, last_new_fact_at
       FROM shadow_clusters
       WHERE status = 'active'
         AND last_published_at >= ?
         AND updated_at < ?
       ORDER BY updated_at ASC
       LIMIT ?`,
    )
    .bind(
      nowMs - ACTIVE_WINDOW_MS,
      nowMs - RANK_REFRESH_INTERVAL_MS,
      MAX_RANK_REFRESH_PER_RUN,
    )
    .all<StaleRankClusterRow>();

  if (staleRows.length === 0) return 0;

  const stmts = staleRows.map((cl) =>
    lease.sql(
      `UPDATE shadow_clusters
       SET cluster_ver = cluster_ver + 1, story_dirty = 1,
           rank_score = ?, updated_at = ?
       WHERE id = ? AND status = 'active'`,
      computeRankScore(cl.independent_outlet_count, cl.last_new_fact_at, nowMs),
      nowMs,
      cl.id,
    ),
  );
  await lease.write(stmts);
  return staleRows.length;
}

const LEGACY_SINGLETON_WHERE = `
  cl.status = 'active'
  AND cl.card_count = 1
  AND cl.id LIKE 'sc\\_%' ESCAPE '\\'
  AND m.assigned_by = 'singleton'
  AND NOT EXISTS (
    SELECT 1 FROM shadow_cluster_members m2
    WHERE m2.cluster_id = cl.id AND m2.article_id != m.article_id
  )
  AND NOT EXISTS (
    SELECT 1 FROM shadow_clusters other
    WHERE other.merged_into = cl.id
  )`;

export async function hasRemainingLegacySingletons(
  db: D1Database,
): Promise<boolean> {
  const row = await db
    .prepare(
      `SELECT 1
       FROM shadow_clusters cl
       JOIN shadow_cluster_members m ON m.cluster_id = cl.id
       WHERE ${LEGACY_SINGLETON_WHERE}
       LIMIT 1`,
    )
    .first();
  return row !== null;
}

// Physical deletion retires the snapshot and its jobs in the same lease
// batch. A recreated deterministic cluster ID must be able to start at v1.
function retireStories(lease: ReturnType<typeof pipelineLease>, ids: string[]) {
  const placeholders = ids.map(() => "?").join(",");
  return [
    lease.sql(`UPDATE shadow_clusters SET cluster_ver=cluster_ver+1, story_dirty=1
               WHERE id IN (${placeholders})`, ...ids),
    lease.sql(`DELETE FROM stories WHERE namespace='live' AND cluster_id IN (${placeholders})`, ...ids),
    lease.sql(`DELETE FROM stage_jobs WHERE namespace='live' AND stage=? AND subject_id IN (${placeholders})`,
      STORY_MATERIALIZE_STAGE, ...ids),
  ];
}

/**
 * Bounded, atomic, idempotent, lease-protected cleanup of legacy singleton clusters
 * created before the fixed version (cluster id prefix "sc_" instead of "sc2_").
 * Removes only shadow_cluster_members, shadow_clusters, and shadow_cluster_state so
 * existing shadow_card_vectors are reused and in-window cards are reassigned in
 * publication order. Never harms multi-card clusters or clusters referenced by
 * merged_into. Preserves shadow_judge_decisions for budget accounting.
 */
export async function cleanupLegacySingletons(
  lease: ReturnType<typeof pipelineLease>,
  db: D1Database,
  deadline: number,
): Promise<number> {
  if (Date.now() >= deadline - 1500) return 0;

  const { results: legacySingletons } = await db
    .prepare(
      `SELECT cl.id AS cluster_id, m.article_id AS article_id
       FROM shadow_clusters cl
       JOIN shadow_cluster_members m ON m.cluster_id = cl.id
       WHERE ${LEGACY_SINGLETON_WHERE}
       ORDER BY cl.last_published_at ASC, cl.id ASC
       LIMIT ?`,
    )
    .bind(MAX_LEGACY_CLEANUP)
    .all<{ cluster_id: string; article_id: string }>();

  if (legacySingletons.length === 0) return 0;

  let cleaned = 0;
  for (let i = 0; i < legacySingletons.length; i += MAX_RETENTION_ID_CHUNK) {
    if (Date.now() >= deadline - 1500) break;
    const chunk = legacySingletons.slice(i, i + MAX_RETENTION_ID_CHUNK);
    const clusterIds = chunk.map((r) => r.cluster_id);
    const articleIds = chunk.map((r) => r.article_id);
    const cPlaceholders = clusterIds.map(() => "?").join(",");
    const aPlaceholders = articleIds.map(() => "?").join(",");
    const res = await lease.write([
      ...retireStories(lease, clusterIds),
      lease.sql(
        `DELETE FROM shadow_cluster_members
         WHERE cluster_id IN (${cPlaceholders})`,
        ...clusterIds,
      ),
      lease.sql(
        `DELETE FROM shadow_clusters
         WHERE id IN (${cPlaceholders})
           AND status = 'active'
           AND card_count = 1`,
        ...clusterIds,
      ),
      lease.sql(
        `DELETE FROM shadow_cluster_state
         WHERE article_id IN (${aPlaceholders})
           AND status = 'assigned'`,
        ...articleIds,
      ),
    ]);
    cleaned += res.at(-2)?.meta.changes ?? 0;
  }

  return cleaned;
}

/**
 * Bounded, idempotent, lease-protected cleanup of active singleton clusters
 * whose cards are strictly outside the matching window (published_at < now - SHADOW_WINDOW_MS).
 * Preserves shadow_judge_decisions (judge accounting) and shadow_card_vectors.
 */
export async function cleanupOutOfWindowSingletons(
  lease: ReturnType<typeof pipelineLease>,
  db: D1Database,
  nowMs: number,
  deadline: number,
): Promise<number> {
  if (Date.now() >= deadline - 1500) return 0;

  const cutoff = nowMs - SHADOW_WINDOW_MS;
  const { results: staleSingletons } = await db
    .prepare(
      `SELECT cl.id AS cluster_id, m.article_id AS article_id
       FROM shadow_clusters cl
       JOIN shadow_cluster_members m ON m.cluster_id = cl.id
       JOIN articles a ON a.id = m.article_id
       WHERE cl.status = 'active'
         AND cl.card_count = 1
         AND cl.last_published_at < ?
         AND m.assigned_by = 'singleton'
         AND a.published_at < ?
         AND NOT EXISTS (
           SELECT 1 FROM shadow_cluster_members m2
           WHERE m2.cluster_id = cl.id AND m2.article_id != m.article_id
         )
         AND NOT EXISTS (
           SELECT 1 FROM shadow_clusters other
           WHERE other.merged_into = cl.id
         )
       ORDER BY cl.last_published_at ASC, cl.id ASC
       LIMIT ?`,
    )
    .bind(cutoff, cutoff, MAX_OUT_OF_WINDOW_CLEANUP)
    .all<{ cluster_id: string; article_id: string }>();

  if (staleSingletons.length === 0) return 0;

  let cleaned = 0;
  for (let i = 0; i < staleSingletons.length; i += MAX_RETENTION_ID_CHUNK) {
    if (Date.now() >= deadline - 1500) break;
    const chunk = staleSingletons.slice(i, i + MAX_RETENTION_ID_CHUNK);
    const clusterIds = chunk.map((r) => r.cluster_id);
    const articleIds = chunk.map((r) => r.article_id);
    const cPlaceholders = clusterIds.map(() => "?").join(",");
    const aPlaceholders = articleIds.map(() => "?").join(",");
    const res = await lease.write([
      ...retireStories(lease, clusterIds),
      lease.sql(
        `DELETE FROM shadow_cluster_members
         WHERE cluster_id IN (${cPlaceholders})`,
        ...clusterIds,
      ),
      lease.sql(
        `DELETE FROM shadow_clusters
         WHERE id IN (${cPlaceholders})
           AND status = 'active'
           AND card_count = 1`,
        ...clusterIds,
      ),
      lease.sql(
        `DELETE FROM shadow_cluster_state
         WHERE article_id IN (${aPlaceholders})
           AND status = 'assigned'`,
        ...articleIds,
      ),
    ]);
    cleaned += res.at(-2)?.meta.changes ?? 0;
  }

  return cleaned;
}

/**
 * Bounded, lease-protected cleanup of expired shadow rows:
 * - shadow_card_vectors older than 72h
 * - shadow_judge_decisions older than 7d
 * - shadow_cluster_state older than 7d
 * - shadow_clusters (+ members) older than 7d, clearing merged_into references first
 */
export async function runRetentionCleanup(
  lease: ReturnType<typeof pipelineLease>,
  db: D1Database,
  nowMs: number,
  deadline: number,
): Promise<number> {
  if (Date.now() >= deadline - 1500) return 0;

  const vecCutoff = nowMs - VECTOR_RETENTION_MS;
  const tableCutoff = nowMs - TABLE_RETENTION_MS;
  let deleted = 0;

  const stmts: D1PreparedStatement[] = [
    lease.sql(
      `DELETE FROM shadow_card_vectors
       WHERE article_id IN (
         SELECT article_id FROM shadow_card_vectors
         WHERE created_at < ?
         LIMIT ?
       )`,
      vecCutoff,
      MAX_RETENTION_BATCH,
    ),
    lease.sql(
      `DELETE FROM shadow_judge_decisions
       WHERE id IN (
         SELECT id FROM shadow_judge_decisions
         WHERE created_at < ?
         LIMIT ?
       )`,
      tableCutoff,
      MAX_RETENTION_BATCH,
    ),
    lease.sql(
      `DELETE FROM shadow_cluster_state
       WHERE article_id IN (
         SELECT article_id FROM shadow_cluster_state
         WHERE updated_at < ?
         LIMIT ?
       )`,
      tableCutoff,
      MAX_RETENTION_BATCH,
    ),
    lease.sql(
      `DELETE FROM shadow_ai_requests
       WHERE created_at <= ${sqliteNow} - ?`,
      3_600_000, // Keep reservations for hourly metrics.
    ),
    ...pruneAiRateStatements(db),
  ];

  const batchRes = await lease.write(stmts);
  for (const r of batchRes) deleted += r.meta.changes ?? 0;

  if (Date.now() >= deadline - 1500) return deleted;

  const { results: expiredClusters } = await db
    .prepare(
      `SELECT id FROM shadow_clusters
       WHERE last_published_at < ?
       LIMIT ?`,
    )
    .bind(tableCutoff, MAX_RETENTION_BATCH)
    .all<{ id: string }>();

  if (expiredClusters.length > 0) {
    const ids = expiredClusters.map((c) => c.id);
    for (let i = 0; i < ids.length; i += MAX_RETENTION_ID_CHUNK) {
      if (Date.now() >= deadline - 1500) break;
      const chunk = ids.slice(i, i + MAX_RETENTION_ID_CHUNK);
      const placeholders = chunk.map(() => "?").join(",");
      const clusterRes = await lease.write([
        ...retireStories(lease, chunk),
        // Clear any self-referencing merged_into pointers before deleting target clusters.
        lease.sql(
          `UPDATE shadow_clusters
           SET cluster_ver = cluster_ver + 1, story_dirty = 1,
               merged_into = NULL
           WHERE merged_into IN (${placeholders})`,
          ...chunk,
        ),
        lease.sql(
          `DELETE FROM shadow_cluster_members
           WHERE cluster_id IN (${placeholders})`,
          ...chunk,
        ),
        lease.sql(
          `DELETE FROM shadow_clusters
           WHERE id IN (${placeholders})`,
          ...chunk,
        ),
      ]);
      // Count deleted members + deleted clusters.
      deleted += (clusterRes.at(-2)?.meta.changes ?? 0) + (clusterRes.at(-1)?.meta.changes ?? 0);
    }
  }

  return deleted;
}

export interface ShadowClusterOptions {
  nowMs?: number;
  runConsolidation?: boolean;
  runRetention?: boolean;
  runLegacyCleanup?: boolean;
  activePageSize?: number;
  judgeBudget?: number;
  judgeModel?: string;
}

export async function shadowCluster(
  env: Env,
  options: ShadowClusterOptions = {},
): Promise<ShadowClusterSummary> {
  const summary: ShadowClusterSummary = {
    attempted: 0,
    embedded: 0,
    assigned: 0,
    merged_event: 0,
    merged_judge: 0,
    singletons: 0,
    judge_calls: 0,
    consolidated: 0,
    ranks_refreshed: 0,
    legacy_cleaned: 0,
    out_of_window_cleaned: 0,
    retention_deleted: 0,
    failed: 0,
  };

  if (!env.AI) {
    return { ...summary, skipped: "ai_unavailable" };
  }

  const lease = pipelineLease(env.DB, crypto.randomUUID(), SHADOW_LEASE_NAME);
  if (!(await lease.acquire())) {
    return { ...summary, skipped: "lease" };
  }

  const nowMs = options.nowMs ?? Date.now();
  const deadline = Date.now() + RUN_DEADLINE_MS;
  const judgeModel =
    options.judgeModel ?? env.CLUSTER_JUDGE_MODEL ?? DEFAULT_JUDGE_MODEL;
  const judgeBudget = parseJudgeBudget(
    options.judgeBudget ?? env.CLUSTER_JUDGE_BUDGET,
  );
  const aiLimitMode = resolveAiLimitMode(env.AI_LIMIT_MODE);
  const activePageSize = options.activePageSize ?? ACTIVE_MEMBER_PAGE_SIZE;

  try {
    // 0. Clean up legacy singletons (id prefix "sc_") BEFORE selecting pending cards
    // so in-window legacy cards immediately reuse their existing vectors and are
    // reassigned in normal publication order with "sc2_" cluster IDs.
    if (options.runLegacyCleanup !== false) {
      summary.legacy_cleaned = await cleanupLegacySingletons(
        lease,
        env.DB,
        deadline,
      );
      if (await hasRemainingLegacySingletons(env.DB)) {
        return summary;
      }
    }

    // 1. Load up to MAX_CARDS_PER_RUN pending visible ready cards in the 36h window,
    // ordered oldest-to-newest by published_at (tie-broken by article id) so online
    // assignment builds clusters in publication order.
    const { results: pendingRows } = await env.DB.prepare(
      `SELECT a.id AS article_id,
              a.source_id AS source_id,
              a.title AS original_title,
              COALESCE(a.description, a.excerpt, '') AS summary,
              a.published_at AS published_at,
              a.fetched_at AS fetched_at,
              c.card AS card,
              st.attempts AS attempts,
              CASE WHEN v.article_id IS NOT NULL THEN 1 ELSE 0 END AS has_vectors
       ${shadowWindow} AND ${shadowDue}
       ORDER BY a.published_at ASC, a.id ASC
       LIMIT ?`,
    )
      .bind(
        nowMs - SHADOW_WINDOW_MS,
        nowMs,
        MAX_RETRY_ATTEMPTS,
        MAX_CARDS_PER_RUN,
      )
      .all<PendingCardRow>();

    // Early exit on idle runs: do NOT load active vectors when there are no pending cards
    // and consolidation was not explicitly requested.
    if (pendingRows.length === 0 && options.runConsolidation !== true) {
      summary.out_of_window_cleaned = await cleanupOutOfWindowSingletons(
        lease,
        env.DB,
        nowMs,
        deadline,
      );
      summary.ranks_refreshed = await refreshStaleClusterRanks(
        lease,
        env.DB,
        nowMs,
        deadline,
      );
      if (options.runRetention !== false) {
        summary.retention_deleted = await runRetentionCleanup(
          lease,
          env.DB,
          nowMs,
          deadline,
        );
      }
      if (
        summary.legacy_cleaned === 0 &&
        summary.out_of_window_cleaned === 0 &&
        summary.ranks_refreshed === 0 &&
        summary.retention_deleted === 0
      ) {
        return { ...summary, skipped: "idle" };
      }
      return summary;
    }

    // 2. Load already-stored vectors in chunks <= 80 to stay under D1's 100 bound-param limit.
    const pendingCards = pendingRows.map((row) => ({
      row,
      card: parseShadowCard(row),
    }));
    const vectorsById = new Map<string, CardVectors>();

    const haveVecIds = pendingRows
      .filter((r) => r.has_vectors === 1)
      .map((r) => r.article_id);
    for (let i = 0; i < haveVecIds.length; i += 80) {
      const chunk = haveVecIds.slice(i, i + 80);
      const placeholders = chunk.map(() => "?").join(",");
      const { results: vecRows } = await env.DB.prepare(
        `SELECT article_id, embedding_model, vec_title_facts, vec_neutral_title,
                vec_orig_title_summary, fact_vectors, fact_count
         FROM shadow_card_vectors
         WHERE article_id IN (${placeholders})`,
      )
        .bind(...chunk)
        .all<VectorRow>();
      for (const vr of vecRows) {
        vectorsById.set(vr.article_id, parseVectorRow(vr));
      }
    }

    // 3. Load active clusters lazily once the first card is ready to be assigned,
    // and query the durable 24h LLM judge reservation count once.
    let activeClusters: Map<string, ActiveCluster> | null = null;
    let memberMetaById: Map<string, MemberPersistedMeta> | null = null;
    let judgeUsed24h = 0;

    const ensureAssignmentContext = async () => {
      if (activeClusters !== null && memberMetaById !== null) {
        return { activeClusters, memberMetaById };
      }
      const loaded = await loadActiveClustersPaged(
        env.DB,
        nowMs - ACTIVE_WINDOW_MS,
        activePageSize,
      );
      activeClusters = loaded.activeClusters;
      memberMetaById = loaded.memberMetaById;
      const budgetRow = await env.DB.prepare(
        `SELECT COUNT(*) AS count FROM shadow_judge_decisions WHERE created_at >= ?`,
      )
        .bind(nowMs - 24 * 3_600_000)
        .first<{ count: number }>();
      judgeUsed24h = budgetRow?.count ?? 0;
      return { activeClusters, memberMetaById };
    };

    // Track D1 batch assignment state across interleaved embed-and-assign groups.
    let pendingAssignStmts: D1PreparedStatement[] = [];
    let pendingAssignCards: {
      article_id: string;
      attempts: number;
      assignedBy: AssignedBy;
    }[] = [];
    let pendingMemberMeta: {
      article_id: string;
      meta: MemberPersistedMeta;
    }[] = [];

    const flushAssignBatch = async (): Promise<boolean> => {
      if (pendingAssignStmts.length === 0) return true;
      const stmts = pendingAssignStmts;
      const cards = pendingAssignCards;
      const metaUpdates = pendingMemberMeta;
      pendingAssignStmts = [];
      pendingAssignCards = [];
      pendingMemberMeta = [];
      try {
        await lease.write(stmts);
        if (memberMetaById) {
          for (const mu of metaUpdates) {
            memberMetaById.set(mu.article_id, mu.meta);
          }
        }
        for (const c of cards) {
          summary.assigned++;
          if (c.assignedBy === "event") summary.merged_event++;
          else if (c.assignedBy === "llm_judge") summary.merged_judge++;
          else summary.singletons++;
        }
        return true;
      } catch (err) {
        for (const c of cards) {
          summary.failed++;
          await recordFailure(lease, c.article_id, c.attempts, err, nowMs);
        }
        // Ambiguous D1 batch commit failure: abort immediately so stale in-memory
        // cluster state can never flow into further assignment, consolidation, or rank refresh.
        return false;
      }
    };

    let embedRequests = 0;
    let totalShadowAiRequests = 0;

    const assignCard = async (
      row: PendingCardRow,
      card: ShadowCard,
    ): Promise<boolean> => {
      if (Date.now() > deadline - 5000) return true;
      const vectors = vectorsById.get(card.article_id);
      if (!vectors) return true;

      const ctx = await ensureAssignmentContext();
      const clusters = ctx.activeClusters;
      const metaById = ctx.memberMetaById;

      summary.attempted++;
      try {
        const candidate: MemberVectorData = {
          card,
          features: extractFeatures(card),
          vectors,
        };

        let assignedClusterId: string | null = null;
        let assignedBy: AssignedBy = "singleton";
        let assignScore: number | null = null;

        if (card.content_type === "news" && clusters.size > 0) {
          const evals = [];
          let bestAuto: { id: string; score: number } | null = null;
          for (const cl of clusters.values()) {
            const ev = scoreCluster(candidate, cl.id, cl.members);
            evals.push(ev);
            if (
              !ev.vetoed &&
              ev.score >= DEFAULT_RULE_THRESHOLDS.autoMergeThreshold
            ) {
              if (!bestAuto || ev.score > bestAuto.score) {
                bestAuto = { id: ev.cluster_id, score: ev.score };
              }
            }
          }

          if (bestAuto) {
            assignedClusterId = bestAuto.id;
            assignedBy = "event";
            assignScore = bestAuto.score;
          } else {
            const gray = selectGrayBandCandidate(evals);
            if (gray) {
              const targetCluster = clusters.get(gray.cluster_id);
              const targetMember = targetCluster?.members.find(
                (m) => m.card.article_id === gray.best_article_id,
              );
              if (targetMember) {
                // Check for an already-recorded reservation BEFORE checking the 24h budget
                // so retries can reuse completed decisions even when budget is exhausted.
                const existing = await env.DB.prepare(
                  `SELECT same_event, reason FROM shadow_judge_decisions
                   WHERE article_id = ? AND candidate_article_id = ?`,
                )
                  .bind(card.article_id, gray.best_article_id)
                  .first<{ same_event: number; reason: string }>();

                // Reserve half of the daily judge budget for live cards (published within 6h)
                // so an initial backfill cannot exhaust the day's judge budget.
                const isLiveCard = nowMs - card.published_at <= LIVE_CARD_AGE_MS;
                const cardJudgeBudget = isLiveCard
                  ? judgeBudget
                  : Math.floor(judgeBudget * BACKLOG_JUDGE_BUDGET_SHARE);

                if (existing) {
                  if (existing.reason !== "pending" && existing.same_event === 1) {
                    assignedClusterId = gray.cluster_id;
                    assignedBy = "llm_judge";
                    assignScore = gray.score;
                  }
                } else if (
                  summary.judge_calls < MAX_JUDGE_CALLS_PER_RUN &&
                  totalShadowAiRequests < MAX_SHADOW_AI_REQUESTS_PER_RUN &&
                  judgeUsed24h < cardJudgeBudget &&
                  Date.now() < deadline - JUDGE_TIMEOUT_MS
                ) {
                  // Flush pending assignments before making a durable judge reservation so
                  // the target cluster is already committed in D1.
                  if (!(await flushAssignBatch())) {
                    return false;
                  }

                  // Durably reserve the judge budget slot AND check the unified rolling 60s
                  // AI rate limit BEFORE calling Workers AI so crashes, rollbacks, or retries
                  // can never exceed CLUSTER_JUDGE_BUDGET or the model's RPM cap.
                  const reserveNow = nowMs;
                  const judgeCapacity = buildAiCapacityClause({
                    model: judgeModel,
                    lane: "background",
                    mode: aiLimitMode,
                  });
                  const [reserveRes] = await lease.write([
                    lease.sql(
                      `INSERT INTO shadow_judge_decisions(
                         article_id, candidate_cluster_id, candidate_article_id,
                         pair_score, model, same_event, reason, created_at
                       )
                       SELECT ?, ?, ?, ?, ?, 0, 'pending', ?
                       WHERE ${judgeCapacity.sql}
                       ON CONFLICT(article_id, candidate_article_id) DO NOTHING`,
                      card.article_id,
                      gray.cluster_id,
                      gray.best_article_id,
                      gray.score,
                      judgeModel,
                      reserveNow,
                      ...judgeCapacity.params,
                    ),
                  ]);

                  if ((reserveRes?.meta.changes ?? 0) === 1) {
                    const aiSlotGranted = await reserveAiSlot(env.DB, {
                      model: judgeModel,
                      lane: "background",
                      mode: aiLimitMode,
                      lease,
                    });
                    if (!aiSlotGranted) {
                      // Rolling 60s AI budget was exhausted concurrently; remove the unused
                      // pending reservation so this pair can still be judged on a later run.
                      await lease.write([
                        lease.sql(
                          `DELETE FROM shadow_judge_decisions
                           WHERE article_id = ? AND candidate_article_id = ? AND reason = 'pending'`,
                          card.article_id,
                          gray.best_article_id,
                        ),
                      ]);
                    } else {
                      summary.judge_calls++;
                      totalShadowAiRequests++;
                      judgeUsed24h++;

                      const decision = await within(
                        deadline,
                        JUDGE_TIMEOUT_MS,
                        (signal) =>
                          callWorkersAiJudge(
                            env.AI!,
                            targetMember.card,
                            card,
                            judgeModel,
                            signal,
                          ),
                      ).catch((err) => ({
                        same_event: false,
                        reason: `timeout:${err instanceof Error ? err.message.slice(0, 80) : String(err)}`,
                        model: judgeModel,
                      }));

                      await lease.write([
                        lease.sql(
                          `UPDATE shadow_judge_decisions
                           SET model = ?, same_event = ?, reason = ?
                           WHERE article_id = ? AND candidate_article_id = ?`,
                          decision.model,
                          decision.same_event ? 1 : 0,
                          decision.reason,
                          card.article_id,
                          gray.best_article_id,
                        ),
                      ]);

                      if (decision.same_event) {
                        assignedClusterId = gray.cluster_id;
                        assignedBy = "llm_judge";
                        assignScore = gray.score;
                      }
                    }
                  } else {
                    // Either a concurrent reservation row appeared or the rolling 60s AI
                    // budget is exhausted: reuse a completed decision if present, else fail closed.
                    const raced = await env.DB.prepare(
                      `SELECT same_event, reason FROM shadow_judge_decisions
                       WHERE article_id = ? AND candidate_article_id = ?`,
                    )
                      .bind(card.article_id, gray.best_article_id)
                      .first<{ same_event: number; reason: string }>();
                    if (
                      raced &&
                      raced.reason !== "pending" &&
                      raced.same_event === 1
                    ) {
                      assignedClusterId = gray.cluster_id;
                      assignedBy = "llm_judge";
                      assignScore = gray.score;
                    }
                  }
                }
              }
            }
          }
        }

        const isNewCluster = assignedClusterId === null;
        const clusterId =
          assignedClusterId ?? `${SHADOW_CLUSTER_ID_PREFIX}${card.article_id.slice(0, 24)}`;
        const existingCluster = clusters.get(clusterId);
        const nextMembers = existingCluster
          ? [...existingCluster.members, candidate]
          : [candidate];

        // Avoid fact_vectors D1 reads for new singleton clusters: every fact is novel.
        const metrics = isNewCluster
          ? {
              lead_article_id: card.article_id,
              first_published_at: card.published_at,
              last_published_at: card.published_at,
              last_new_fact_at: card.published_at,
              card_count: 1,
              independent_outlet_count: 1,
              rank_score: computeRankScore(1, card.published_at, nowMs),
              members: [
                {
                  article_id: card.article_id,
                  is_syndicated_copy: false,
                  new_facts: card.facts.slice(0, candidate.vectors.fact_count),
                  new_fact_count: Math.min(
                    card.facts.length,
                    candidate.vectors.fact_count,
                  ),
                },
              ],
            }
          : await (async () => {
              await loadClusterFactVectors(env.DB, nextMembers);
              return computeClusterMetrics(nextMembers, nowMs);
            })();

        if (isNewCluster) {
          pendingAssignStmts.push(
            lease.sql(
              `INSERT INTO shadow_clusters(
                 id, status, merged_into, lead_article_id,
                 first_published_at, last_published_at, last_new_fact_at,
                 card_count, independent_outlet_count, rank_score,
                 created_at, updated_at, cluster_ver, story_dirty
               ) VALUES (?, 'active', NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1)`,
              clusterId,
              metrics.lead_article_id,
              metrics.first_published_at,
              metrics.last_published_at,
              metrics.last_new_fact_at,
              metrics.card_count,
              metrics.independent_outlet_count,
              metrics.rank_score,
              nowMs,
              nowMs,
            ),
          );
        } else {
          pendingAssignStmts.push(
            lease.sql(
              `UPDATE shadow_clusters
               SET cluster_ver = cluster_ver + 1, story_dirty = 1,
                   lead_article_id = ?,
                   first_published_at = ?,
                   last_published_at = ?,
                   last_new_fact_at = ?,
                   card_count = ?,
                   independent_outlet_count = ?,
                   rank_score = ?,
                   updated_at = ?
               WHERE id = ? AND status = 'active'`,
              metrics.lead_article_id,
              metrics.first_published_at,
              metrics.last_published_at,
              metrics.last_new_fact_at,
              metrics.card_count,
              metrics.independent_outlet_count,
              metrics.rank_score,
              nowMs,
              clusterId,
            ),
          );
        }

        const myMetric = metrics.members.find(
          (m) => m.article_id === card.article_id,
        )!;
        const myMeta: MemberPersistedMeta = {
          is_syndicated_copy: myMetric.is_syndicated_copy ? 1 : 0,
          new_facts_json: JSON.stringify(myMetric.new_facts),
          new_fact_count: myMetric.new_fact_count,
        };
        pendingAssignStmts.push(
          lease.sql(
            `INSERT INTO shadow_cluster_members(
               article_id, cluster_id, assigned_by, assign_score,
               is_syndicated_copy, new_facts_json, new_fact_count, assigned_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            card.article_id,
            clusterId,
            assignedBy,
            assignScore,
            myMeta.is_syndicated_copy,
            myMeta.new_facts_json,
            myMeta.new_fact_count,
            nowMs,
          ),
        );
        pendingMemberMeta.push({ article_id: card.article_id, meta: myMeta });

        // Update existing members' syndication & novelty flags only when they changed.
        if (!isNewCluster) {
          for (const mm of metrics.members) {
            if (mm.article_id === card.article_id) continue;
            const nextMeta: MemberPersistedMeta = {
              is_syndicated_copy: mm.is_syndicated_copy ? 1 : 0,
              new_facts_json: JSON.stringify(mm.new_facts),
              new_fact_count: mm.new_fact_count,
            };
            const prevMeta = metaById.get(mm.article_id);
            if (
              prevMeta &&
              prevMeta.is_syndicated_copy === nextMeta.is_syndicated_copy &&
              prevMeta.new_facts_json === nextMeta.new_facts_json &&
              prevMeta.new_fact_count === nextMeta.new_fact_count
            ) {
              continue;
            }
            pendingAssignStmts.push(
              lease.sql(
                `UPDATE shadow_cluster_members
                 SET is_syndicated_copy = ?,
                     new_facts_json = ?,
                     new_fact_count = ?
                 WHERE article_id = ? AND cluster_id = ?`,
                nextMeta.is_syndicated_copy,
                nextMeta.new_facts_json,
                nextMeta.new_fact_count,
                mm.article_id,
                clusterId,
              ),
            );
            pendingMemberMeta.push({ article_id: mm.article_id, meta: nextMeta });
          }
        }

        pendingAssignStmts.push(
          lease.sql(
            `INSERT INTO shadow_cluster_state(
               article_id, status, attempts, next_retry_at, last_error, updated_at
             ) VALUES (?, 'assigned', ?, 0, NULL, ?)
             ON CONFLICT(article_id) DO UPDATE SET
               status='assigned', next_retry_at=0, last_error=NULL, updated_at=excluded.updated_at`,
            card.article_id,
            row.attempts ?? 0,
            nowMs,
          ),
        );

        pendingAssignCards.push({
          article_id: card.article_id,
          attempts: row.attempts ?? 0,
          assignedBy,
        });

        // Tentatively update activeClusters for publication-order matching within this batch;
        // if flushAssignBatch() throws (ambiguous commit), we abort immediately so this
        // tentative view never flows further.
        clusters.set(clusterId, {
          id: clusterId,
          first_published_at: metrics.first_published_at,
          members: nextMembers,
        });
        metaById.set(card.article_id, myMeta);

        if (
          pendingAssignCards.length >= ASSIGN_BATCH_SIZE ||
          pendingAssignStmts.length >= ASSIGN_BATCH_MAX_STATEMENTS
        ) {
          if (!(await flushAssignBatch())) {
            return false;
          }
        }
      } catch (err) {
        if (!(await flushAssignBatch())) {
          return false;
        }
        summary.failed++;
        await recordFailure(
          lease,
          row.article_id,
          row.attempts ?? 0,
          err,
          nowMs,
        );
      }
      return true;
    };

    // 4. Interleave embedding and assignment in publication order: assign each
    // committed embed chunk immediately before embedding the next chunk so slow
    // embeddings still turn into committed assignments within the same run.
    type EmbedCardItem = {
      row: PendingCardRow;
      card: ShadowCard;
      texts: string[];
    };

    let idx = 0;
    while (idx < pendingCards.length) {
      if (Date.now() > deadline - 5000) break;

      // First assign any consecutive cards that already have vectors.
      while (
        idx < pendingCards.length &&
        vectorsById.has(pendingCards[idx].card.article_id)
      ) {
        const entry = pendingCards[idx];
        idx++;
        if (!(await assignCard(entry.row, entry.card))) {
          return summary;
        }
      }

      if (idx >= pendingCards.length) break;

      // Next, if embedding is still allowed, pack consecutive cards missing vectors
      // into a single embed chunk (<= MAX_EMBED_CHUNK texts), persist it, and
      // immediately assign those cards before starting the next embed call.
      // Stop at the first unprocessable card on deadline or budget deferral
      // so later cards with persisted vectors are not assigned out of publication order.
      if (
        Date.now() >= deadline - EMBED_MIN_REMAINING_MS ||
        embedRequests >= MAX_EMBED_REQUESTS_PER_RUN ||
        totalShadowAiRequests >= MAX_SHADOW_AI_REQUESTS_PER_RUN
      ) {
        break;
      }

      const chunkItems: EmbedCardItem[] = [];
      let currentTextCount = 0;
      while (
        idx < pendingCards.length &&
        !vectorsById.has(pendingCards[idx].card.article_id)
      ) {
        const { row, card } = pendingCards[idx];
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
        chunkItems.push({ row, card, texts });
        currentTextCount += texts.length;
        idx++;
      }

      if (chunkItems.length === 0) continue;

      const aiSlotGranted = await reserveAiSlot(env.DB, {
        model: EMBEDDING_MODEL,
        lane: "background",
        mode: aiLimitMode,
        lease,
      });
      if (!aiSlotGranted) {
        break;
      }

      const texts: string[] = [];
      const offsets: {
        item: EmbedCardItem;
        start: number;
        factCount: number;
      }[] = [];
      for (const item of chunkItems) {
        offsets.push({
          item,
          start: texts.length,
          factCount: item.card.facts.length,
        });
        texts.push(...item.texts);
      }

      // Recheck deadline after AI slot reservation so embedding never starts below the minimum budget.
      if (Date.now() >= deadline - EMBED_MIN_REMAINING_MS) {
        break;
      }

      try {
        embedRequests++;
        totalShadowAiRequests++;
        const embeddings = await embedTexts(env.AI, texts, deadline);
        const writeStmts: D1PreparedStatement[] = [];
        const chunkVectors: CardVectors[] = [];
        for (const off of offsets) {
          const id = off.item.card.article_id;
          const vecTf = quantizeInt8(embeddings[off.start]);
          const vecNt = quantizeInt8(embeddings[off.start + 1]);
          const vecOts = quantizeInt8(embeddings[off.start + 2]);
          const qFacts = [];
          for (let k = 0; k < off.factCount; k++) {
            qFacts.push(quantizeInt8(embeddings[off.start + 3 + k]));
          }
          const packedFacts = packFactVectors(qFacts, EMBEDDING_DIM);
          chunkVectors.push({
            article_id: id,
            embedding_model: EMBEDDING_MODEL,
            vec_title_facts: vecTf,
            vec_neutral_title: vecNt,
            vec_orig_title_summary: vecOts,
            fact_vectors: packedFacts,
            fact_count: off.factCount,
          });
          writeStmts.push(
            lease.sql(
              `INSERT INTO shadow_card_vectors(
                 article_id, embedding_model, vec_title_facts, vec_neutral_title,
                 vec_orig_title_summary, fact_vectors, fact_count, created_at
               ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
               ON CONFLICT(article_id) DO NOTHING`,
              id,
              EMBEDDING_MODEL,
              vecTf,
              vecNt,
              vecOts,
              packedFacts,
              off.factCount,
              nowMs,
            ),
            lease.sql(
              `INSERT INTO shadow_cluster_state(
                 article_id, status, attempts, next_retry_at, last_error, updated_at
               ) VALUES (?, 'embedded', 0, 0, NULL, ?)
               ON CONFLICT(article_id) DO UPDATE SET
                 status='embedded', next_retry_at=0, last_error=NULL, updated_at=excluded.updated_at
                 WHERE shadow_cluster_state.status != 'assigned'`,
              id,
              nowMs,
            ),
          );
        }
        await lease.write(writeStmts);
        // Only expose chunk vectors for assignment after their D1 commit succeeds.
        for (const cv of chunkVectors) {
          vectorsById.set(cv.article_id, cv);
        }
        summary.embedded += offsets.length;
      } catch (err) {
        const isDeadlineDeferral =
          err instanceof TimeBudgetExhausted ||
          (err instanceof ProviderTimeout && Date.now() >= deadline - 1000);
        if (isDeadlineDeferral) {
          // Run deadline interrupted embedding: defer without consuming retry attempts.
          break;
        }
        for (const item of chunkItems) {
          summary.failed++;
          await recordFailure(
            lease,
            item.row.article_id,
            item.row.attempts ?? 0,
            err,
            nowMs,
          );
        }
        // Stop at the failed chunk to avoid tripping rate limits and preserve
        // publication order; the failed cards are backoff-deferred via recordFailure().
        break;
      }

      // Immediately assign the newly embedded chunk in publication order before
      // starting the next embedding call.
      for (const item of chunkItems) {
        if (!(await assignCard(item.row, item.card))) {
          return summary;
        }
      }
      if (!(await flushAssignBatch())) {
        return summary;
      }
    }

    if (!(await flushAssignBatch())) {
      return summary;
    }

    // 5. Periodic exact average-linkage consolidation over active clusters in the 36h window.
    // Skip consolidation on idle runs where no new cards were assigned unless explicitly forced.
    const shouldConsolidate =
      options.runConsolidation === true ||
      (options.runConsolidation !== false && summary.assigned > 0);
    if (shouldConsolidate && Date.now() < deadline - 2000) {
      const { activeClusters: consolidationClusters, memberMetaById: consolidationMeta } =
        await ensureAssignmentContext();
      if (consolidationClusters.size > 1) {
        const merges = planConsolidationMerges(
          [...consolidationClusters.values()],
          DEFAULT_RULE_THRESHOLDS.autoMergeThreshold,
          DEFAULT_RULE_THRESHOLDS,
          {
            deadline: deadline - 2000,
            maxMerges: MAX_CONSOLIDATION_MERGES,
            maxClusters: MAX_CONSOLIDATION_CLUSTERS,
          },
        );
        for (const merge of merges) {
          if (Date.now() >= deadline - 2000) break;
          const target = consolidationClusters.get(merge.target_id);
          const source = consolidationClusters.get(merge.source_id);
          if (!target || !source) continue;

          const combinedMembers = [...target.members, ...source.members];
          await loadClusterFactVectors(env.DB, combinedMembers);
          const metrics = computeClusterMetrics(combinedMembers, nowMs);

          const stmts: D1PreparedStatement[] = [
            lease.sql(
              `UPDATE shadow_cluster_members
               SET cluster_id = ?, assigned_by = 'consolidation', assign_score = ?
               WHERE cluster_id = ?`,
              merge.target_id,
              merge.avg_score,
              merge.source_id,
            ),
            lease.sql(
              `UPDATE shadow_clusters
               SET cluster_ver = cluster_ver + 1, story_dirty = 1,
                   status = 'merged',
                   merged_into = ?,
                   card_count = 0,
                   independent_outlet_count = 0,
                   rank_score = 0,
                   updated_at = ?
               WHERE id = ? AND status = 'active'`,
              merge.target_id,
              nowMs,
              merge.source_id,
            ),
            lease.sql(
              `UPDATE shadow_clusters
               SET cluster_ver = cluster_ver + 1, story_dirty = 1,
                   lead_article_id = ?,
                   first_published_at = ?,
                   last_published_at = ?,
                   last_new_fact_at = ?,
                   card_count = ?,
                   independent_outlet_count = ?,
                   rank_score = ?,
                   updated_at = ?
               WHERE id = ? AND status = 'active'`,
              metrics.lead_article_id,
              metrics.first_published_at,
              metrics.last_published_at,
              metrics.last_new_fact_at,
              metrics.card_count,
              metrics.independent_outlet_count,
              metrics.rank_score,
              nowMs,
              merge.target_id,
            ),
          ];

          const changedMeta: { article_id: string; meta: MemberPersistedMeta }[] = [];
          for (const mm of metrics.members) {
            const nextMeta: MemberPersistedMeta = {
              is_syndicated_copy: mm.is_syndicated_copy ? 1 : 0,
              new_facts_json: JSON.stringify(mm.new_facts),
              new_fact_count: mm.new_fact_count,
            };
            const prevMeta = consolidationMeta.get(mm.article_id);
            if (
              prevMeta &&
              prevMeta.is_syndicated_copy === nextMeta.is_syndicated_copy &&
              prevMeta.new_facts_json === nextMeta.new_facts_json &&
              prevMeta.new_fact_count === nextMeta.new_fact_count
            ) {
              continue;
            }
            stmts.push(
              lease.sql(
                `UPDATE shadow_cluster_members
                 SET is_syndicated_copy = ?,
                     new_facts_json = ?,
                     new_fact_count = ?
                 WHERE article_id = ? AND cluster_id = ?`,
                nextMeta.is_syndicated_copy,
                nextMeta.new_facts_json,
                nextMeta.new_fact_count,
                mm.article_id,
                merge.target_id,
              ),
            );
            changedMeta.push({ article_id: mm.article_id, meta: nextMeta });
          }

          await lease.write(stmts);
          for (const cm of changedMeta) {
            consolidationMeta.set(cm.article_id, cm.meta);
          }
          target.members = combinedMembers;
          target.first_published_at = metrics.first_published_at;
          consolidationClusters.delete(merge.source_id);
          summary.consolidated++;
        }
      }
    }

    // 7. Automatically clean up out-of-window singleton clusters (preserving judge decisions).
    summary.out_of_window_cleaned = await cleanupOutOfWindowSingletons(
      lease,
      env.DB,
      nowMs,
      deadline,
    );

    // 8. Refresh stale rank_score values for untouched active clusters so they decay over time.
    summary.ranks_refreshed = await refreshStaleClusterRanks(
      lease,
      env.DB,
      nowMs,
      deadline,
    );

    // 9. Bounded, lease-protected retention cleanup.
    if (options.runRetention !== false) {
      summary.retention_deleted = await runRetentionCleanup(
        lease,
        env.DB,
        nowMs,
        deadline,
      );
    }

    return summary;
  } finally {
    await lease.release();
    try {
      await drainStoryMaterialization(env.DB, { deadlineMs: deadline - 3000 });
    } catch (error) {
      console.warn("Story drain failed", error);
    }
    await logStage(env.DB, "shadow", options.nowMs);
  }
}

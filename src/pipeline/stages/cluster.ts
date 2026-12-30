import {
  buildAiCapacityClause,
  pruneAiRateStatements,
  reserveAiSlot,
  resolveAiLimitMode,
} from "../ai-limiter";
import { within } from "../deadline";
import { pipelineLease, sqliteNow } from "../lease";
import {
  claimDueJobs,
  completeJobStatements,
  deferJob,
  enqueueStatements,
  failJob,
  guardrailStatement,
  isGuardrailError,
  skipJob,
  type JobKey,
  type NewJob,
  type StageJobRow,
} from "../ledger";
import {
  clusterTablesFor,
  STORY_ALGO_VERSION,
  STORY_MATERIALIZE_STAGE,
} from "../story-writer";
import {
  CLUSTER_ASSIGN_ALGO_VERSION,
  CLUSTER_ASSIGN_STAGE_NAME,
  EMBED_ALGO_VERSION,
  EMBED_STAGE,
  MAX_SHADOW_AI_REQUESTS_PER_RUN,
  recordShadowFailure,
} from "./embed";
import { planConsolidationMerges, type ActiveCluster } from "../../shadow-cluster/consolidate";
import { callWorkersAiJudge, selectGrayBandCandidate } from "../../shadow-cluster/judge";
import { computeClusterMetrics, computeRankScore } from "../../shadow-cluster/metrics";
import { SHADOW_WINDOW_MS } from "../../shadow-cluster/pending";
import { extractFeatures, scoreCluster } from "../../shadow-cluster/rules";
import {
  DEFAULT_JUDGE_BUDGET,
  DEFAULT_JUDGE_MODEL,
  DEFAULT_RULE_THRESHOLDS,
  type AssignedBy,
  type CardVectors,
  type ContentType,
  type DatePrecision,
  type MemberVectorData,
  type ShadowCard,
} from "../../shadow-cluster/types";
import { toUint8Array } from "../../shadow-cluster/vectors";
import type {
  StageContext,
  StageDefinition,
  StageDispatchSummary,
  StageOutcome,
} from "../registry";

export const CLUSTER_ASSIGN_STAGE = CLUSTER_ASSIGN_STAGE_NAME;
export const CLUSTER_ALGO_VERSION = CLUSTER_ASSIGN_ALGO_VERSION;
export const CLUSTER_LEASE_TTL_MS = 60_000;
export const CLUSTER_MAX_RETRIES = 3;
export const CLUSTER_BASE_BACKOFF_MS = 60_000;
export const CLUSTER_BATCH_SIZE = 50;
export const SHADOW_LEASE_NAME = "shadow_cluster";
/** Prefix for cluster IDs created by the fixed version; legacy rows use "sc_". */
export const SHADOW_CLUSTER_ID_PREFIX = "sc2_";
/** Aligned with SHADOW_WINDOW_MS so every selected card sees matching in-window candidates. */
export const ACTIVE_WINDOW_MS = SHADOW_WINDOW_MS;
export const LIVE_CARD_AGE_MS = 6 * 3_600_000;
export const BACKLOG_JUDGE_BUDGET_SHARE = 0.5;
export const VECTOR_RETENTION_MS = 72 * 3_600_000;
export const TABLE_RETENTION_MS = 7 * 24 * 3_600_000;
export const RANK_REFRESH_INTERVAL_MS = 15 * 60_000;
export const MAX_JUDGE_CALLS_PER_RUN = 3;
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
const JUDGE_TIMEOUT_MS = 12_000;
const EMPTY_BYTES = new Uint8Array(0);

interface AssignCardRow {
  article_id: string;
  source_id: string;
  original_title: string;
  summary: string | null;
  published_at: number;
  fetched_at: number;
  card: string;
  card_version: string;
  card_status: string;
  attempts: number | null;
  has_vectors: number;
  existing_cluster_id: string | null;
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
  cluster_ver: number;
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

export interface MemberPersistedMeta {
  is_syndicated_copy: number;
  new_facts_json: string;
  new_fact_count: number;
}

interface StaleRankClusterRow {
  id: string;
  cluster_ver: number;
  independent_outlet_count: number;
  last_new_fact_at: number;
}

export interface ClusterRunState {
  activeClusters: Map<string, ActiveCluster> | null;
  memberMetaById: Map<string, MemberPersistedMeta> | null;
  clusterVersions: Map<string, number> | null;
  judgeUsed24h: number;
  judgeCalls: number;
  totalAiRequests: number;
}

export interface ClusterDrainResult {
  seeded: number;
  claimed: number;
  done: number;
  deferred: number;
  failed: number;
  attempted: number;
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
  aborted: boolean;
  skipped?: "lease" | "ai_unavailable" | "idle" | "deadline";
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

function isEligibleCard(card: ShadowCard, status: string): boolean {
  return (
    status === "ready" &&
    card.content_type !== "evergreen" &&
    card.facts.length > 0
  );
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

function storyJobForCluster(
  namespace: string,
  clusterId: string,
  clusterVer: number,
  lastNewFactAt: number,
  independentOutletCount: number,
): NewJob {
  return {
    namespace,
    stage: STORY_MATERIALIZE_STAGE,
    subjectId: clusterId,
    inputRevision: String(clusterVer),
    algoVersion: STORY_ALGO_VERSION,
    sortKey: -lastNewFactAt,
    priority: independentOutletCount >= 2 ? 1 : 0,
  };
}

/**
 * Idempotently enqueue `cluster_assign` jobs for in-window (36h) ready,
 * non-evergreen, factual `article_cards` that already have `shadow_card_vectors`
 * and no membership row yet. Existing keys (including done/dlq/retrying) never
 * consume `limit`.
 */
export async function seedClusterJobs(
  db: D1Database,
  namespace = "live",
  nowMs = Date.now(),
  limit = CLUSTER_BATCH_SIZE,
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
       JOIN shadow_card_vectors v ON v.article_id = c.article_id
       LEFT JOIN ${members} m ON m.article_id = c.article_id ${scoped ? "AND m.namespace = ?" : ""}
       WHERE c.status = 'ready'
         AND COALESCE(json_extract(c.card, '$.content_type'), 'news') != 'evergreen'
         AND COALESCE(json_array_length(c.card, '$.facts'), 0) > 0
         AND a.published_at >= ?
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
      CLUSTER_ASSIGN_STAGE,
      CLUSTER_ALGO_VERSION,
      nowMs,
      nowMs,
      ...(scoped ? [namespace] : []),
      nowMs - SHADOW_WINDOW_MS,
      namespace,
      CLUSTER_ASSIGN_STAGE,
      CLUSTER_ALGO_VERSION,
      limit,
    )
    .run();
  return res.meta.changes ?? 0;
}

interface CardOrderRef {
  published_at: number;
  article_id: string;
}

function isAfterCardOrder(
  publishedAt: number,
  articleId: string,
  earlier: CardOrderRef,
): boolean {
  return (
    publishedAt > earlier.published_at ||
    (publishedAt === earlier.published_at && articleId > earlier.article_id)
  );
}

function blockingCardJoinsAndWhere(
  namespace: string,
  includeBeforeClause: boolean,
  cutoffExpr = "?",
): { fromAndWhere: string; params: (string | number)[] } {
  const { members, scoped } = clusterTablesFor(namespace);
  const beforeClause = includeBeforeClause
    ? `AND (a.published_at < ? OR (a.published_at = ? AND c.article_id < ?))`
    : "";
  return {
    fromAndWhere: `FROM article_cards c
       JOIN articles a ON a.id = c.article_id
       LEFT JOIN shadow_card_vectors v ON v.article_id = c.article_id
       LEFT JOIN ${members} m ON m.article_id = c.article_id ${scoped ? "AND m.namespace = ?" : ""}
       LEFT JOIN stage_jobs ej
         ON ej.namespace = ?
        AND ej.stage = ?
        AND ej.subject_id = c.article_id
        AND ej.input_revision = c.version
        AND ej.algo_version = ?
       LEFT JOIN stage_jobs cj
         ON cj.namespace = ?
        AND cj.stage = ?
        AND cj.subject_id = c.article_id
        AND cj.input_revision = c.version
        AND cj.algo_version = ?
       WHERE c.status = 'ready'
         AND COALESCE(json_extract(c.card, '$.content_type'), 'news') != 'evergreen'
         AND COALESCE(json_array_length(c.card, '$.facts'), 0) > 0
         AND a.published_at >= ${cutoffExpr}
         AND m.article_id IS NULL
         ${beforeClause}
         AND (
           (v.article_id IS NULL AND (ej.status IS NULL OR ej.status NOT IN ('dlq', 'done', 'skipped')))
           OR (v.article_id IS NOT NULL AND (cj.status IS NULL OR cj.status NOT IN ('dlq', 'done', 'skipped')))
         )`,
    params: [
      ...(scoped ? [namespace] : []),
      namespace,
      EMBED_STAGE,
      EMBED_ALGO_VERSION,
      namespace,
      CLUSTER_ASSIGN_STAGE,
      CLUSTER_ALGO_VERSION,
    ],
  };
}

/**
 * Find the earliest in-window eligible card that still has no vectors and
 * whose `embed` job is unseeded, `pending`, or `leased` regardless of
 * `attempts` or `next_retry_at`. Only terminal `dlq`, `done`, or `skipped`
 * jobs are excluded so retrying embeds never let later cards jump ahead.
 */
export async function findEarliestPendingEmbed(
  db: D1Database,
  namespace: string,
  nowMs: number,
): Promise<CardOrderRef | null> {
  const { members, scoped } = clusterTablesFor(namespace);
  return db
    .prepare(
      `SELECT a.published_at AS published_at, c.article_id AS article_id
       FROM article_cards c
       JOIN articles a ON a.id = c.article_id
       LEFT JOIN shadow_card_vectors v ON v.article_id = c.article_id
       LEFT JOIN ${members} m ON m.article_id = c.article_id ${scoped ? "AND m.namespace = ?" : ""}
       LEFT JOIN stage_jobs ej
         ON ej.namespace = ?
        AND ej.stage = ?
        AND ej.subject_id = c.article_id
        AND ej.input_revision = c.version
        AND ej.algo_version = ?
       WHERE c.status = 'ready'
         AND COALESCE(json_extract(c.card, '$.content_type'), 'news') != 'evergreen'
         AND COALESCE(json_array_length(c.card, '$.facts'), 0) > 0
         AND a.published_at >= ?
         AND v.article_id IS NULL
         AND m.article_id IS NULL
         AND (
           ej.status IS NULL
           OR ej.status NOT IN ('dlq', 'done', 'skipped')
         )
       ORDER BY a.published_at ASC, c.article_id ASC
       LIMIT 1`,
    )
    .bind(
      ...(scoped ? [namespace] : []),
      namespace,
      EMBED_STAGE,
      EMBED_ALGO_VERSION,
      nowMs - SHADOW_WINDOW_MS,
    )
    .first<CardOrderRef>();
}

/**
 * Find the earliest in-window eligible unassigned card (either unembedded
 * with an unseeded/pending/leased `embed` job, OR already embedded with an
 * unseeded/pending/leased `cluster_assign` job, including jobs leased outside
 * the current batch). Cards in `excludeArticleIds` (already queued earlier in
 * the same atomic transaction) are skipped without inflating bound parameters.
 */
export async function findEarliestBlockingCard(
  db: D1Database,
  namespace: string,
  nowMs: number,
  excludeArticleIds?: ReadonlySet<string>,
): Promise<CardOrderRef | null> {
  const { fromAndWhere, params } = blockingCardJoinsAndWhere(namespace, false);
  const excludeCount = excludeArticleIds?.size ?? 0;
  const { results } = await db
    .prepare(
      `SELECT a.published_at AS published_at, c.article_id AS article_id
       ${fromAndWhere}
       ORDER BY a.published_at ASC, c.article_id ASC
       LIMIT ?`,
    )
    .bind(...params, nowMs - SHADOW_WINDOW_MS, excludeCount + 1)
    .all<CardOrderRef>();
  for (const row of results) {
    if (!excludeArticleIds?.has(row.article_id)) {
      return row;
    }
  }
  return null;
}

function cardInWindowGuardStatement(
  db: D1Database,
  articleId: string,
  nowMs: number | undefined,
): D1PreparedStatement {
  const nowExpr = nowMs === undefined ? `(${sqliteNow})` : "?";
  return guardrailStatement(
    db,
    `SELECT 1 FROM articles
     WHERE id = ?
       AND published_at >= ${nowExpr} - ?`,
    articleId,
    ...(nowMs === undefined ? [] : [nowMs]),
    SHADOW_WINDOW_MS,
  );
}

function noBlockingCardBeforeStatement(
  db: D1Database,
  namespace: string,
  nowMs: number | undefined,
  publishedAt: number,
  articleId: string,
): D1PreparedStatement {
  const cutoffExpr = nowMs === undefined ? `(${sqliteNow}) - ?` : "?";
  const { fromAndWhere, params } = blockingCardJoinsAndWhere(
    namespace,
    true,
    cutoffExpr,
  );
  return db
    .prepare(
      `INSERT INTO guardrail(id, v)
       SELECT 1, NULL
       WHERE EXISTS (
         SELECT 1
         ${fromAndWhere}
         LIMIT 1
       )`,
    )
    .bind(
      ...params,
      nowMs === undefined ? SHADOW_WINDOW_MS : nowMs - SHADOW_WINDOW_MS,
      publishedAt,
      publishedAt,
      articleId,
    );
}

async function loadClusterFactVectors(
  db: D1Database,
  members: MemberVectorData[],
): Promise<void> {
  const missingIds = members
    .filter(
      (m) => m.vectors.fact_count > 0 && m.vectors.fact_vectors.byteLength === 0,
    )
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

async function loadActiveClustersPaged(
  db: D1Database,
  windowStartMs: number,
  pageSize: number,
): Promise<{
  activeClusters: Map<string, ActiveCluster>;
  memberMetaById: Map<string, MemberPersistedMeta>;
  clusterVersions: Map<string, number>;
}> {
  const activeClusters = new Map<string, ActiveCluster>();
  const memberMetaById = new Map<string, MemberPersistedMeta>();
  const clusterVersions = new Map<string, number>();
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
                      cl.cluster_ver AS cluster_ver,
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
                      cl.cluster_ver AS cluster_ver,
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
        clusterVersions.set(r.cluster_id, r.cluster_ver);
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

  return { activeClusters, memberMetaById, clusterVersions };
}

/**
 * Periodically refresh rank_score for active clusters in the 36h window so
 * untouched singletons decay smoothly as H grows.
 */
export async function refreshStaleClusterRanks(
  lease: ReturnType<typeof pipelineLease>,
  db: D1Database,
  nowMs: number,
  deadline: number,
): Promise<number> {
  if (Date.now() >= deadline - 1500) return 0;

  const { results: staleRows } = await db
    .prepare(
      `SELECT id, cluster_ver, independent_outlet_count, last_new_fact_at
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

  const stmts: D1PreparedStatement[] = [];
  const jobs: NewJob[] = [];
  for (const cl of staleRows) {
    stmts.push(
      lease.sql(
        `UPDATE shadow_clusters
         SET cluster_ver = cluster_ver + 1, story_dirty = 1,
             rank_score = ?, updated_at = ?
         WHERE id = ? AND status = 'active' AND cluster_ver = ?`,
        computeRankScore(cl.independent_outlet_count, cl.last_new_fact_at, nowMs),
        nowMs,
        cl.id,
        cl.cluster_ver,
      ),
    );
    jobs.push(
      storyJobForCluster(
        "live",
        cl.id,
        cl.cluster_ver + 1,
        cl.last_new_fact_at,
        cl.independent_outlet_count,
      ),
    );
  }
  stmts.push(...enqueueStatements(db, jobs, nowMs));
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
    lease.sql(
      `UPDATE shadow_clusters SET cluster_ver=cluster_ver+1, story_dirty=1
       WHERE id IN (${placeholders})`,
      ...ids,
    ),
    lease.sql(
      `DELETE FROM stories WHERE namespace='live' AND cluster_id IN (${placeholders})`,
      ...ids,
    ),
    lease.sql(
      `DELETE FROM stage_jobs WHERE namespace='live' AND stage=? AND subject_id IN (${placeholders})`,
      STORY_MATERIALIZE_STAGE,
      ...ids,
    ),
  ];
}

/**
 * Bounded, atomic, idempotent, lease-protected cleanup of legacy singleton clusters
 * created before the fixed version (cluster id prefix "sc_" instead of "sc2_").
 * Removes shadow_cluster_members, shadow_clusters, shadow_cluster_state, and prior
 * `cluster_assign` ledger rows so existing shadow_card_vectors are reused and
 * in-window cards are reassigned in publication order. Never harms multi-card
 * clusters or clusters referenced by merged_into. Preserves shadow_judge_decisions
 * for budget accounting.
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
        `DELETE FROM stage_jobs
         WHERE namespace='live' AND stage=? AND subject_id IN (${aPlaceholders})`,
        CLUSTER_ASSIGN_STAGE,
        ...articleIds,
      ),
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
      deleted +=
        (clusterRes.at(-2)?.meta.changes ?? 0) +
        (clusterRes.at(-1)?.meta.changes ?? 0);
    }
  }

  return deleted;
}

async function loadAssignRowsAndVectors(
  db: D1Database,
  articleIds: readonly string[],
): Promise<{
  rowsById: Map<string, AssignCardRow>;
  vectorsById: Map<string, CardVectors>;
}> {
  const rowsById = new Map<string, AssignCardRow>();
  const vectorsById = new Map<string, CardVectors>();
  for (let i = 0; i < articleIds.length; i += 80) {
    const chunk = articleIds.slice(i, i + 80);
    const placeholders = chunk.map(() => "?").join(",");
    const [{ results: cardRows }, { results: vecRows }] = await Promise.all([
      db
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
                  st.attempts AS attempts,
                  CASE WHEN v.article_id IS NOT NULL THEN 1 ELSE 0 END AS has_vectors,
                  m.cluster_id AS existing_cluster_id
           FROM article_cards c
           JOIN articles a ON a.id = c.article_id
           LEFT JOIN shadow_card_vectors v ON v.article_id = c.article_id
           LEFT JOIN shadow_cluster_state st ON st.article_id = c.article_id
           LEFT JOIN shadow_cluster_members m ON m.article_id = c.article_id
           WHERE c.article_id IN (${placeholders})`,
        )
        .bind(...chunk)
        .all<AssignCardRow>(),
      db
        .prepare(
          `SELECT article_id, embedding_model, vec_title_facts, vec_neutral_title,
                  vec_orig_title_summary, fact_vectors, fact_count
           FROM shadow_card_vectors
           WHERE article_id IN (${placeholders})`,
        )
        .bind(...chunk)
        .all<VectorRow>(),
    ]);
    for (const r of cardRows) rowsById.set(r.article_id, r);
    for (const vr of vecRows) vectorsById.set(vr.article_id, parseVectorRow(vr));
  }
  return { rowsById, vectorsById };
}

async function deferRemainingJobs(
  db: D1Database,
  jobs: readonly StageJobRow[],
  nowMs: number | undefined,
): Promise<number> {
  let count = 0;
  for (const job of jobs) {
    const ok = await deferJob(db, {
      key: keyFromRow(job),
      claimToken: job.claim_token!,
      nowMs,
      retryAfterMs: 0,
    });
    if (ok) count++;
  }
  return count;
}

export function createClusterRunState(): ClusterRunState {
  return {
    activeClusters: null,
    memberMetaById: null,
    clusterVersions: null,
    judgeUsed24h: 0,
    judgeCalls: 0,
    totalAiRequests: 0,
  };
}

export interface DrainClusterOptions {
  lease?: ReturnType<typeof pipelineLease>;
  state?: ClusterRunState;
  limit?: number;
  runConsolidation?: boolean;
  runRetention?: boolean;
  runLegacyCleanup?: boolean;
  activePageSize?: number;
  judgeBudget?: number;
  judgeModel?: string;
  skipSeed?: boolean;
  skipMaintenance?: boolean;
  skipAssign?: boolean;
  preClaimedJobs?: readonly StageJobRow[];
  vectorsOverride?: ReadonlyMap<string, CardVectors>;
}

/**
 * Drain due `cluster_assign` jobs in strict `(published_at ASC, article_id ASC)`
 * contiguous prefix order under the single-writer `SHADOW_LEASE_NAME` lease.
 * Stops before any earlier in-window eligible unassigned card whose `embed` or
 * `cluster_assign` job is unseeded, `pending` (regardless of retry backoff), or
 * `leased` outside the current batch, and stops and defers the suffix on any
 * assignment failure. Marks each `cluster_assign` job `done` inside the guarded
 * membership batch that verifies the ordering barrier, bumps `cluster_ver`,
 * sets `story_dirty = 1`, and enqueues `story_materialize`.
 */
export async function drainClusterJobs(
  ctx: StageContext,
  options: DrainClusterOptions = {},
): Promise<ClusterDrainResult> {
  const result: ClusterDrainResult = {
    seeded: 0,
    claimed: 0,
    done: 0,
    deferred: 0,
    failed: 0,
    attempted: 0,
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
    aborted: false,
  };

  if (ctx.namespace !== "live") {
    throw new Error(
      `cluster_assign currently supports namespace 'live', got '${ctx.namespace}'`,
    );
  }

  if (!ctx.env.AI) {
    result.skipped = "ai_unavailable";
    return result;
  }

  if (options.lease && options.lease.name !== SHADOW_LEASE_NAME) {
    throw new Error(
      `Expected lease '${SHADOW_LEASE_NAME}', got '${options.lease.name}'`,
    );
  }

  const ownsLease = !options.lease;
  const lease =
    options.lease ??
    pipelineLease(ctx.db, crypto.randomUUID(), SHADOW_LEASE_NAME);
  if (ownsLease && !(await lease.acquire())) {
    result.skipped = "lease";
    return result;
  }

  const currentNowMs = () => ctx.nowMs ?? Date.now();
  const limit = Math.min(
    Math.floor(options.limit ?? CLUSTER_BATCH_SIZE),
    CLUSTER_BATCH_SIZE,
  );
  const judgeModel =
    options.judgeModel ?? ctx.env.CLUSTER_JUDGE_MODEL ?? DEFAULT_JUDGE_MODEL;
  const judgeBudget = parseJudgeBudget(
    options.judgeBudget ?? ctx.env.CLUSTER_JUDGE_BUDGET,
  );
  const aiLimitMode = resolveAiLimitMode(ctx.env.AI_LIMIT_MODE);
  const activePageSize = options.activePageSize ?? ACTIVE_MEMBER_PAGE_SIZE;
  const state = options.state ?? createClusterRunState();

  const resetAssignmentContext = () => {
    state.activeClusters = null;
    state.memberMetaById = null;
    state.clusterVersions = null;
  };

  const ensureAssignmentContext = async () => {
    if (
      state.activeClusters !== null &&
      state.memberMetaById !== null &&
      state.clusterVersions !== null
    ) {
      return {
        activeClusters: state.activeClusters,
        memberMetaById: state.memberMetaById,
        clusterVersions: state.clusterVersions,
      };
    }
    const ctxNowMs = currentNowMs();
    const loaded = await loadActiveClustersPaged(
      ctx.db,
      ctxNowMs - ACTIVE_WINDOW_MS,
      activePageSize,
    );
    state.activeClusters = loaded.activeClusters;
    state.memberMetaById = loaded.memberMetaById;
    state.clusterVersions = loaded.clusterVersions;
    const budgetRow = await ctx.db
      .prepare(
        `SELECT COUNT(*) AS count FROM shadow_judge_decisions WHERE created_at >= ?`,
      )
      .bind(ctxNowMs - 24 * 3_600_000)
      .first<{ count: number }>();
    state.judgeUsed24h = budgetRow?.count ?? 0;
    return {
      activeClusters: state.activeClusters,
      memberMetaById: state.memberMetaById,
      clusterVersions: state.clusterVersions,
    };
  };

  try {
    // 0. Clean up legacy singletons (id prefix "sc_") BEFORE seeding/claiming
    // cluster_assign jobs so in-window legacy cards immediately reuse vectors.
    if (options.runLegacyCleanup !== false) {
      result.legacy_cleaned = await cleanupLegacySingletons(
        lease,
        ctx.db,
        ctx.deadlineMs,
      );
      if (await hasRemainingLegacySingletons(ctx.db)) {
        return result;
      }
    }

    if (!options.skipSeed && !options.preClaimedJobs && !options.skipAssign) {
      result.seeded = await seedClusterJobs(
        ctx.db,
        ctx.namespace,
        currentNowMs(),
        limit,
      );
    }

    const claimedJobs = options.skipAssign
      ? []
      : options.preClaimedJobs
        ? [...options.preClaimedJobs]
        : limit > 0 && Date.now() < ctx.deadlineMs
          ? await claimDueJobs(ctx.db, {
              namespace: ctx.namespace,
              stage: CLUSTER_ASSIGN_STAGE,
              limit,
              leaseTtlMs: CLUSTER_LEASE_TTL_MS,
              nowMs: ctx.nowMs,
            })
          : [];
    result.claimed = claimedJobs.length;

    // Idle exit: do NOT load active cluster vectors when nothing is pending
    // and consolidation was not explicitly requested.
    if (
      claimedJobs.length === 0 &&
      options.runConsolidation !== true &&
      !options.skipMaintenance
    ) {
      const maintNowMs = currentNowMs();
      result.out_of_window_cleaned = await cleanupOutOfWindowSingletons(
        lease,
        ctx.db,
        maintNowMs,
        ctx.deadlineMs,
      );
      result.ranks_refreshed = await refreshStaleClusterRanks(
        lease,
        ctx.db,
        maintNowMs,
        ctx.deadlineMs,
      );
      if (options.runRetention !== false) {
        result.retention_deleted = await runRetentionCleanup(
          lease,
          ctx.db,
          maintNowMs,
          ctx.deadlineMs,
        );
      }
      if (
        result.legacy_cleaned === 0 &&
        result.out_of_window_cleaned === 0 &&
        result.ranks_refreshed === 0 &&
        result.retention_deleted === 0
      ) {
        result.skipped = "idle";
      }
      return result;
    }

    if (claimedJobs.length > 0) {
      const { rowsById, vectorsById } = await loadAssignRowsAndVectors(
        ctx.db,
        claimedJobs.map((j) => j.subject_id),
      );
      if (options.vectorsOverride) {
        for (const [id, vec] of options.vectorsOverride) {
          vectorsById.set(id, vec);
        }
      }

      // Order by authoritative (published_at ASC, article_id ASC) so even
      // unsorted preClaimedJobs or stale sort_keys only process a contiguous prefix.
      claimedJobs.sort((a, b) => {
        const pubA = rowsById.get(a.subject_id)?.published_at ?? a.sort_key;
        const pubB = rowsById.get(b.subject_id)?.published_at ?? b.sort_key;
        if (pubA !== pubB) return pubA - pubB;
        return a.subject_id < b.subject_id
          ? -1
          : a.subject_id > b.subject_id
            ? 1
            : 0;
      });

      type PendingAssignCard = {
        job: StageJobRow;
        key: JobKey;
        article_id: string;
        published_at: number;
        attempts: number;
        assignedBy: AssignedBy;
      };
      type FlushBatchResult =
        | { status: "ok" }
        | { status: "expired"; survivors: PendingAssignCard[] }
        | { status: "failed" };

      const findExpiredArticleIds = async (
        cards: readonly PendingAssignCard[],
      ): Promise<Set<string>> => {
        const expired = new Set<string>();
        if (cards.length === 0) return expired;
        const jsCutoff = currentNowMs() - SHADOW_WINDOW_MS;
        for (const c of cards) {
          if (c.published_at < jsCutoff) {
            expired.add(c.article_id);
          }
        }
        if (ctx.nowMs === undefined) {
          const ids = cards.map((c) => c.article_id);
          const placeholders = ids.map(() => "?").join(",");
          const { results } = await ctx.db
            .prepare(
              `SELECT id FROM articles
               WHERE id IN (${placeholders})
                 AND published_at < (${sqliteNow}) - ?`,
            )
            .bind(...ids, SHADOW_WINDOW_MS)
            .all<{ id: string }>();
          for (const r of results) expired.add(r.id);
        }
        return expired;
      };

      let pendingAssignStmts: D1PreparedStatement[] = [];
      let pendingAssignCards: PendingAssignCard[] = [];
      const pendingAssignIds = new Set<string>();
      let pendingMemberMeta: Array<{
        article_id: string;
        meta: MemberPersistedMeta;
      }> = [];

      const handleExpiredBatch = async (
        cards: readonly PendingAssignCard[],
        expiredIds: ReadonlySet<string>,
      ): Promise<FlushBatchResult> => {
        // Discard rolled-back in-memory cluster state so survivors recompute from committed D1 rows.
        resetAssignmentContext();
        const survivors: PendingAssignCard[] = [];
        for (const c of cards) {
          if (expiredIds.has(c.article_id)) {
            await skipJob(ctx.db, {
              key: c.key,
              claimToken: c.job.claim_token!,
              nowMs: ctx.nowMs,
              outputRef: "expired",
            });
            continue;
          }
          survivors.push(c);
        }
        return { status: "expired", survivors };
      };

      const flushAssignBatch = async (): Promise<FlushBatchResult> => {
        if (pendingAssignStmts.length === 0) return { status: "ok" };
        const stmts = pendingAssignStmts;
        const cards = pendingAssignCards;
        const metaUpdates = pendingMemberMeta;
        pendingAssignStmts = [];
        pendingAssignCards = [];
        pendingAssignIds.clear();
        pendingMemberMeta = [];

        const preFlushCutoff = currentNowMs() - SHADOW_WINDOW_MS;
        const preFlushExpired = new Set<string>();
        for (const c of cards) {
          if (c.published_at < preFlushCutoff) {
            preFlushExpired.add(c.article_id);
          }
        }
        if (preFlushExpired.size > 0) {
          return handleExpiredBatch(cards, preFlushExpired);
        }

        try {
          await lease.write(stmts);
          if (state.memberMetaById) {
            for (const mu of metaUpdates) {
              state.memberMetaById.set(mu.article_id, mu.meta);
            }
          }
          for (const c of cards) {
            result.done++;
            result.assigned++;
            if (c.assignedBy === "event") result.merged_event++;
            else if (c.assignedBy === "llm_judge") result.merged_judge++;
            else result.singletons++;
          }
          return { status: "ok" };
        } catch (err) {
          if (isGuardrailError(err)) {
            const expiredIds = await findExpiredArticleIds(cards);
            if (expiredIds.size > 0) {
              return handleExpiredBatch(cards, expiredIds);
            }
            const latestCard = cards[cards.length - 1];
            const cardIdSet = new Set(cards.map((c) => c.article_id));
            const raceBlocker = await findEarliestBlockingCard(
              ctx.db,
              ctx.namespace,
              currentNowMs(),
              cardIdSet,
            );
            if (
              raceBlocker !== null &&
              isAfterCardOrder(
                latestCard.published_at,
                latestCard.article_id,
                raceBlocker,
              )
            ) {
              result.deferred += await deferRemainingJobs(
                ctx.db,
                cards.map((c) => c.job),
                ctx.nowMs,
              );
              result.aborted = true;
              return { status: "failed" };
            }
          }
          const failNowMs = currentNowMs();
          for (const c of cards) {
            result.failed++;
            await failJob(ctx.db, {
              key: c.key,
              claimToken: c.job.claim_token!,
              nowMs: ctx.nowMs,
              error: err instanceof Error ? err.message : String(err),
              maxRetries: CLUSTER_MAX_RETRIES,
              baseBackoffMs: CLUSTER_BASE_BACKOFF_MS,
            });
            await recordShadowFailure(
              ctx.db,
              c.article_id,
              c.attempts,
              err,
              failNowMs,
              lease,
            );
          }
          // Ambiguous D1 batch commit failure: abort immediately so stale in-memory
          // cluster state can never flow into further assignment, consolidation, or rank refresh.
          result.aborted = true;
          return { status: "failed" };
        }
      };

      const workQueue: StageJobRow[] = [...claimedJobs];
      let i = 0;
      while (i < workQueue.length || pendingAssignCards.length > 0) {
        if (i >= workQueue.length) {
          const flush = await flushAssignBatch();
          if (flush.status === "failed") {
            return result;
          }
          if (flush.status === "expired") {
            workQueue.splice(i, 0, ...flush.survivors.map((s) => s.job));
          }
          continue;
        }

        const job = workQueue[i];
        const jobKey = keyFromRow(job);

        if (Date.now() > ctx.deadlineMs - 5000) {
          const flush = await flushAssignBatch();
          if (flush.status === "failed") {
            result.deferred += await deferRemainingJobs(
              ctx.db,
              workQueue.slice(i),
              ctx.nowMs,
            );
            return result;
          }
          const remainingToDefer =
            flush.status === "expired"
              ? [...flush.survivors.map((s) => s.job), ...workQueue.slice(i)]
              : workQueue.slice(i);
          result.deferred += await deferRemainingJobs(
            ctx.db,
            remainingToDefer,
            ctx.nowMs,
          );
          result.skipped = "deadline";
          break;
        }

        const row = rowsById.get(job.subject_id);
        if (!row || row.card_version !== job.input_revision) {
          await skipJob(ctx.db, {
            key: jobKey,
            claimToken: job.claim_token!,
            nowMs: ctx.nowMs,
            outputRef: !row ? "missing" : "superseded",
          });
          i++;
          continue;
        }
        const cardNowMs = currentNowMs();
        if (row.published_at < cardNowMs - SHADOW_WINDOW_MS) {
          await skipJob(ctx.db, {
            key: jobKey,
            claimToken: job.claim_token!,
            nowMs: ctx.nowMs,
            outputRef: "expired",
          });
          i++;
          continue;
        }
        const card = parseShadowCard(row);
        if (!isEligibleCard(card, row.card_status)) {
          await skipJob(ctx.db, {
            key: jobKey,
            claimToken: job.claim_token!,
            nowMs: ctx.nowMs,
            outputRef: "ineligible",
          });
          i++;
          continue;
        }

        // Skip cleanly if another path already created a membership row.
        if (row.existing_cluster_id) {
          await skipJob(ctx.db, {
            key: jobKey,
            claimToken: job.claim_token!,
            nowMs: ctx.nowMs,
            outputRef: `already_assigned:${row.existing_cluster_id}`,
          });
          i++;
          continue;
        }

        // Strict (published_at ASC, article_id ASC) contiguous-prefix barrier:
        // never assign this card while an earlier in-window eligible unassigned
        // card is unembedded (any non-terminal embed status, regardless of retry
        // backoff) or already embedded but unassigned outside this batch (including
        // pending or leased cluster_assign jobs).
        const barrier = await findEarliestBlockingCard(
          ctx.db,
          ctx.namespace,
          currentNowMs(),
          pendingAssignIds,
        );
        const blockedByBarrier =
          barrier !== null &&
          isAfterCardOrder(row.published_at, row.article_id, barrier);
        if (blockedByBarrier) {
          const flush = await flushAssignBatch();
          if (flush.status === "failed") {
            result.deferred += await deferRemainingJobs(
              ctx.db,
              workQueue.slice(i),
              ctx.nowMs,
            );
            return result;
          }
          if (flush.status === "expired") {
            workQueue.splice(i, 0, ...flush.survivors.map((s) => s.job));
            continue;
          }
          result.deferred += await deferRemainingJobs(
            ctx.db,
            workQueue.slice(i),
            ctx.nowMs,
          );
          break;
        }

        const vectors = vectorsById.get(card.article_id);
        if (!vectors) {
          // Only skip as no_vectors if this card's own embed job is terminal;
          // if its embed is still unseeded/pending/leased, defer the suffix.
          if (barrier !== null && barrier.article_id === row.article_id) {
            const flush = await flushAssignBatch();
            if (flush.status === "failed") {
              result.deferred += await deferRemainingJobs(
                ctx.db,
                workQueue.slice(i),
                ctx.nowMs,
              );
              return result;
            }
            if (flush.status === "expired") {
              workQueue.splice(i, 0, ...flush.survivors.map((s) => s.job));
              continue;
            }
            result.deferred += await deferRemainingJobs(
              ctx.db,
              workQueue.slice(i),
              ctx.nowMs,
            );
            break;
          }
          await skipJob(ctx.db, {
            key: jobKey,
            claimToken: job.claim_token!,
            nowMs: ctx.nowMs,
            outputRef: "no_vectors",
          });
          i++;
          continue;
        }

        const assignCtx = await ensureAssignmentContext();
        const clusters = assignCtx.activeClusters;
        const metaById = assignCtx.memberMetaById;
        const versions = assignCtx.clusterVersions;

        result.attempted++;
        try {
          const candidate: MemberVectorData = {
            card,
            features: extractFeatures(card),
            vectors,
          };

          let assignedClusterId: string | null = null;
          let assignedBy: AssignedBy = "singleton";
          let assignScore: number | null = null;
          let expiredBeforeWrite = false;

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
                  const judgeNowMs = currentNowMs();
                  if (row.published_at < judgeNowMs - SHADOW_WINDOW_MS) {
                    await skipJob(ctx.db, {
                      key: jobKey,
                      claimToken: job.claim_token!,
                      nowMs: ctx.nowMs,
                      outputRef: "expired",
                    });
                    i++;
                    continue;
                  }

                  // Check for an already-recorded reservation BEFORE checking the 24h budget
                  // so retries can reuse completed decisions even when budget is exhausted.
                  const existing = await ctx.db
                    .prepare(
                      `SELECT same_event, reason FROM shadow_judge_decisions
                       WHERE article_id = ? AND candidate_article_id = ?`,
                    )
                    .bind(card.article_id, gray.best_article_id)
                    .first<{ same_event: number; reason: string }>();

                  // Reserve half of the daily judge budget for live cards (published within 6h)
                  // so an initial backfill cannot exhaust the day's judge budget.
                  const isLiveCard =
                    judgeNowMs - card.published_at <= LIVE_CARD_AGE_MS;
                  const cardJudgeBudget = isLiveCard
                    ? judgeBudget
                    : Math.floor(judgeBudget * BACKLOG_JUDGE_BUDGET_SHARE);

                  if (existing) {
                    if (
                      existing.reason !== "pending" &&
                      existing.same_event === 1
                    ) {
                      assignedClusterId = gray.cluster_id;
                      assignedBy = "llm_judge";
                      assignScore = gray.score;
                    }
                  } else if (
                    state.judgeCalls < MAX_JUDGE_CALLS_PER_RUN &&
                    state.totalAiRequests < MAX_SHADOW_AI_REQUESTS_PER_RUN &&
                    state.judgeUsed24h < cardJudgeBudget &&
                    Date.now() < ctx.deadlineMs - JUDGE_TIMEOUT_MS
                  ) {
                    // Flush pending assignments before making a durable judge reservation so
                    // the target cluster is already committed in D1.
                    const flush = await flushAssignBatch();
                    if (flush.status === "failed") {
                      result.deferred += await deferRemainingJobs(
                        ctx.db,
                        workQueue.slice(i),
                        ctx.nowMs,
                      );
                      return result;
                    }
                    if (flush.status === "expired") {
                      workQueue.splice(
                        i,
                        0,
                        ...flush.survivors.map((s) => s.job),
                      );
                      continue;
                    }

                    // Durably reserve the judge budget slot AND check the unified rolling 60s
                    // AI rate limit BEFORE calling Workers AI so crashes, rollbacks, or retries
                    // can never exceed CLUSTER_JUDGE_BUDGET or the model's RPM cap.
                    const reserveNow = currentNowMs();
                    if (row.published_at < reserveNow - SHADOW_WINDOW_MS) {
                      await skipJob(ctx.db, {
                        key: jobKey,
                        claimToken: job.claim_token!,
                        nowMs: ctx.nowMs,
                        outputRef: "expired",
                      });
                      i++;
                      continue;
                    }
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
                      const aiSlotGranted = await reserveAiSlot(ctx.db, {
                        model: judgeModel,
                        lane: "background",
                        mode: aiLimitMode,
                        lease,
                      });
                      if (!aiSlotGranted) {
                        await lease.write([
                          lease.sql(
                            `DELETE FROM shadow_judge_decisions
                             WHERE article_id = ? AND candidate_article_id = ? AND reason = 'pending'`,
                            card.article_id,
                            gray.best_article_id,
                          ),
                        ]);
                      } else if (
                        row.published_at <
                        currentNowMs() - SHADOW_WINDOW_MS
                      ) {
                        await lease.write([
                          lease.sql(
                            `DELETE FROM shadow_judge_decisions
                             WHERE article_id = ? AND candidate_article_id = ? AND reason = 'pending'`,
                            card.article_id,
                            gray.best_article_id,
                          ),
                        ]);
                        expiredBeforeWrite = true;
                      } else {
                        state.judgeCalls++;
                        result.judge_calls++;
                        state.totalAiRequests++;
                        state.judgeUsed24h++;

                        const decision = await within(
                          ctx.deadlineMs,
                          JUDGE_TIMEOUT_MS,
                          (signal) =>
                            callWorkersAiJudge(
                              ctx.env.AI!,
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
                      const raced = await ctx.db
                        .prepare(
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

          if (expiredBeforeWrite) {
            await skipJob(ctx.db, {
              key: jobKey,
              claimToken: job.claim_token!,
              nowMs: ctx.nowMs,
              outputRef: "expired",
            });
            i++;
            continue;
          }

          const isNewCluster = assignedClusterId === null;
          const clusterId =
            assignedClusterId ??
            `${SHADOW_CLUSTER_ID_PREFIX}${card.article_id.slice(0, 24)}`;
          const existingCluster = clusters.get(clusterId);
          const nextMembers = existingCluster
            ? [...existingCluster.members, candidate]
            : [candidate];

          const expectedVer = isNewCluster
            ? null
            : (versions.get(clusterId) ?? 0);
          const nextVer = expectedVer === null ? 1 : expectedVer + 1;

          // Avoid fact_vectors D1 reads for new singleton clusters: every fact is novel.
          if (!isNewCluster) {
            await loadClusterFactVectors(ctx.db, nextMembers);
          }
          const writeNowMs = currentNowMs();
          if (row.published_at < writeNowMs - SHADOW_WINDOW_MS) {
            await skipJob(ctx.db, {
              key: jobKey,
              claimToken: job.claim_token!,
              nowMs: ctx.nowMs,
              outputRef: "expired",
            });
            i++;
            continue;
          }

          const metrics = isNewCluster
            ? {
                lead_article_id: card.article_id,
                first_published_at: card.published_at,
                last_published_at: card.published_at,
                last_new_fact_at: card.published_at,
                card_count: 1,
                independent_outlet_count: 1,
                rank_score: computeRankScore(1, card.published_at, writeNowMs),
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
            : computeClusterMetrics(nextMembers, writeNowMs);

          // Guarded membership batch: claim fence + card 36h window fence +
          // ordering barrier fence + cluster_ver fence + membership write +
          // cluster_ver bump + story_dirty=1 + legacy state + cluster_assign
          // done (changes() = 1) + enqueue story_materialize.
          pendingAssignStmts.push(
            guardrailStatement(
              ctx.db,
              `SELECT 1 FROM stage_jobs
               WHERE namespace = ? AND stage = ? AND subject_id = ?
                 AND input_revision = ? AND algo_version = ?
                 AND status = 'leased' AND claim_token = ?
                 AND lease_until > ${ctx.nowMs === undefined ? `(${sqliteNow})` : "?"}`,
              jobKey.namespace,
              jobKey.stage,
              jobKey.subjectId,
              jobKey.inputRevision,
              jobKey.algoVersion,
              job.claim_token!,
              ...(ctx.nowMs === undefined ? [] : [ctx.nowMs]),
            ),
            cardInWindowGuardStatement(ctx.db, row.article_id, ctx.nowMs),
            noBlockingCardBeforeStatement(
              ctx.db,
              ctx.namespace,
              ctx.nowMs,
              row.published_at,
              row.article_id,
            ),
          );

          if (isNewCluster) {
            pendingAssignStmts.push(
              guardrailStatement(
                ctx.db,
                `SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM shadow_clusters WHERE id = ?)`,
                clusterId,
              ),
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
                writeNowMs,
                writeNowMs,
              ),
            );
          } else {
            pendingAssignStmts.push(
              guardrailStatement(
                ctx.db,
                `SELECT 1 FROM shadow_clusters WHERE id = ? AND status = 'active' AND cluster_ver = ?`,
                clusterId,
                expectedVer!,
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
                 WHERE id = ? AND status = 'active' AND cluster_ver = ?`,
                metrics.lead_article_id,
                metrics.first_published_at,
                metrics.last_published_at,
                metrics.last_new_fact_at,
                metrics.card_count,
                metrics.independent_outlet_count,
                metrics.rank_score,
                writeNowMs,
                clusterId,
                expectedVer!,
              ),
            );
          }

          pendingAssignStmts.push(
            guardrailStatement(
              ctx.db,
              `SELECT 1 FROM shadow_clusters WHERE id = ? AND status = 'active' AND cluster_ver = ? AND story_dirty = 1`,
              clusterId,
              nextVer,
            ),
          );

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
              writeNowMs,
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
              pendingMemberMeta.push({
                article_id: mm.article_id,
                meta: nextMeta,
              });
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
              writeNowMs,
            ),
            ...completeJobStatements(ctx.db, {
              key: jobKey,
              claimToken: job.claim_token!,
              nowMs: ctx.nowMs,
              outputRef: `cluster:${clusterId}:v${nextVer}`,
            }),
            ...enqueueStatements(
              ctx.db,
              [
                storyJobForCluster(
                  ctx.namespace,
                  clusterId,
                  nextVer,
                  metrics.last_new_fact_at,
                  metrics.independent_outlet_count,
                ),
              ],
              ctx.nowMs,
            ),
          );

          pendingAssignCards.push({
            job,
            key: jobKey,
            article_id: card.article_id,
            published_at: row.published_at,
            attempts: row.attempts ?? 0,
            assignedBy,
          });
          pendingAssignIds.add(card.article_id);

          clusters.set(clusterId, {
            id: clusterId,
            first_published_at: metrics.first_published_at,
            members: nextMembers,
          });
          versions.set(clusterId, nextVer);
          metaById.set(card.article_id, myMeta);

          i++;
          if (
            pendingAssignCards.length >= ASSIGN_BATCH_SIZE ||
            pendingAssignStmts.length >= ASSIGN_BATCH_MAX_STATEMENTS
          ) {
            const flush = await flushAssignBatch();
            if (flush.status === "failed") {
              result.deferred += await deferRemainingJobs(
                ctx.db,
                workQueue.slice(i),
                ctx.nowMs,
              );
              return result;
            }
            if (flush.status === "expired") {
              workQueue.splice(i, 0, ...flush.survivors.map((s) => s.job));
            }
          }
        } catch (err) {
          const flush = await flushAssignBatch();
          if (flush.status === "failed") {
            result.deferred += await deferRemainingJobs(
              ctx.db,
              workQueue.slice(i),
              ctx.nowMs,
            );
            return result;
          }
          if (flush.status === "expired") {
            workQueue.splice(i, 0, ...flush.survivors.map((s) => s.job));
            continue;
          }
          result.failed++;
          await failJob(ctx.db, {
            key: jobKey,
            claimToken: job.claim_token!,
            nowMs: ctx.nowMs,
            error: err instanceof Error ? err.message : String(err),
            maxRetries: CLUSTER_MAX_RETRIES,
            baseBackoffMs: CLUSTER_BASE_BACKOFF_MS,
          });
          await recordShadowFailure(
            ctx.db,
            row.article_id,
            row.attempts ?? 0,
            err,
            currentNowMs(),
            lease,
          );
          // Stop and defer the suffix so later cards never jump over a failed assignment.
          result.deferred += await deferRemainingJobs(
            ctx.db,
            workQueue.slice(i + 1),
            ctx.nowMs,
          );
          break;
        }
      }
    }

    // Periodic exact average-linkage consolidation over active clusters in the 36h window.
    const shouldConsolidate =
      options.runConsolidation === true ||
      (options.runConsolidation !== false && result.assigned > 0);
    if (shouldConsolidate && Date.now() < ctx.deadlineMs - 2000) {
      const {
        activeClusters: consolidationClusters,
        memberMetaById: consolidationMeta,
        clusterVersions: consolidationVersions,
      } = await ensureAssignmentContext();
      if (consolidationClusters.size > 1) {
        const merges = planConsolidationMerges(
          [...consolidationClusters.values()],
          DEFAULT_RULE_THRESHOLDS.autoMergeThreshold,
          DEFAULT_RULE_THRESHOLDS,
          {
            deadline: ctx.deadlineMs - 2000,
            maxMerges: MAX_CONSOLIDATION_MERGES,
            maxClusters: MAX_CONSOLIDATION_CLUSTERS,
          },
        );
        for (const merge of merges) {
          if (Date.now() >= ctx.deadlineMs - 2000) break;
          const target = consolidationClusters.get(merge.target_id);
          const source = consolidationClusters.get(merge.source_id);
          if (!target || !source) continue;

          const combinedMembers = [...target.members, ...source.members];
          await loadClusterFactVectors(ctx.db, combinedMembers);
          const consNowMs = currentNowMs();
          const metrics = computeClusterMetrics(combinedMembers, consNowMs);

          const sourceVer = consolidationVersions.get(merge.source_id) ?? 0;
          const targetVer = consolidationVersions.get(merge.target_id) ?? 0;
          const nextSourceVer = sourceVer + 1;
          const nextTargetVer = targetVer + 1;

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
              consNowMs,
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
              consNowMs,
              merge.target_id,
            ),
          ];

          const changedMeta: Array<{
            article_id: string;
            meta: MemberPersistedMeta;
          }> = [];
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

          stmts.push(
            ...enqueueStatements(
              ctx.db,
              [
                storyJobForCluster(
                  ctx.namespace,
                  merge.source_id,
                  nextSourceVer,
                  0,
                  0,
                ),
                storyJobForCluster(
                  ctx.namespace,
                  merge.target_id,
                  nextTargetVer,
                  metrics.last_new_fact_at,
                  metrics.independent_outlet_count,
                ),
              ],
              ctx.nowMs,
            ),
          );

          await lease.write(stmts);
          for (const cm of changedMeta) {
            consolidationMeta.set(cm.article_id, cm.meta);
          }
          consolidationVersions.set(merge.source_id, nextSourceVer);
          consolidationVersions.set(merge.target_id, nextTargetVer);
          target.members = combinedMembers;
          target.first_published_at = metrics.first_published_at;
          consolidationClusters.delete(merge.source_id);
          result.consolidated++;
        }
      }
    }

    if (!options.skipMaintenance) {
      const maintNowMs = currentNowMs();
      result.out_of_window_cleaned = await cleanupOutOfWindowSingletons(
        lease,
        ctx.db,
        maintNowMs,
        ctx.deadlineMs,
      );
      result.ranks_refreshed = await refreshStaleClusterRanks(
        lease,
        ctx.db,
        maintNowMs,
        ctx.deadlineMs,
      );
      if (options.runRetention !== false) {
        result.retention_deleted = await runRetentionCleanup(
          lease,
          ctx.db,
          maintNowMs,
          ctx.deadlineMs,
        );
      }
    }

    return result;
  } finally {
    if (ownsLease) {
      await lease.release();
    }
  }
}

async function runSingleClusterJob(
  job: StageJobRow,
  ctx: StageContext,
): Promise<StageOutcome> {
  await drainClusterJobs(ctx, {
    preClaimedJobs: [job],
    skipSeed: true,
    skipMaintenance: true,
    runConsolidation: false,
    runRetention: false,
    runLegacyCleanup: false,
  });
  return { status: "handled" };
}

export const clusterAssignStage: StageDefinition = {
  stage: CLUSTER_ASSIGN_STAGE,
  algoVersion: CLUSTER_ALGO_VERSION,
  leaseTtlMs: CLUSTER_LEASE_TTL_MS,
  maxRetries: CLUSTER_MAX_RETRIES,
  baseBackoffMs: CLUSTER_BASE_BACKOFF_MS,
  batchSize: CLUSTER_BATCH_SIZE,
  aiModel: DEFAULT_JUDGE_MODEL,
  aiLane: "background",
  seed: (ctx) =>
    seedClusterJobs(
      ctx.db,
      ctx.namespace,
      ctx.nowMs ?? Date.now(),
      CLUSTER_BATCH_SIZE,
    ),
  run: runSingleClusterJob,
  async drain(ctx): Promise<StageDispatchSummary> {
    const res = await drainClusterJobs(ctx);
    return {
      stage: CLUSTER_ASSIGN_STAGE,
      ...(res.skipped ? { skipped: res.skipped } : {}),
      seeded: res.seeded,
      claimed: res.claimed,
      done: res.done,
      deferred: res.deferred,
      failed: res.failed,
      details: {
        attempted: res.attempted,
        assigned: res.assigned,
        merged_event: res.merged_event,
        merged_judge: res.merged_judge,
        singletons: res.singletons,
        judge_calls: res.judge_calls,
        consolidated: res.consolidated,
        ranks_refreshed: res.ranks_refreshed,
        legacy_cleaned: res.legacy_cleaned,
        out_of_window_cleaned: res.out_of_window_cleaned,
        retention_deleted: res.retention_deleted,
      },
    };
  },
};

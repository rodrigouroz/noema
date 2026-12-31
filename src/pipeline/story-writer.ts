import { isServicio } from "../cards/servicio";
import { visible } from "../cards/visibility";
import { assemble, type Member, type Story } from "../cards/story";
import type { ArticleCard } from "../cards/card";
import { toUint8Array } from "../shadow-cluster/vectors";
import {
  completeJobStatements,
  enqueueStatements,
  guardrailStatement,
  isGuardrailError,
  jobClaimGuardStatement,
  skipJob,
  type JobKey,
  type NewJob,
} from "./ledger";

export const STORY_MATERIALIZE_STAGE = "story_materialize";
export const STORY_ALGO_VERSION = "story-v1";

export function clusterTablesFor(namespace: string): {
  clusters: "shadow_clusters" | "namespace_clusters";
  members: "shadow_cluster_members" | "namespace_cluster_members";
  scoped: boolean;
} {
  return namespace === "live"
    ? {
        clusters: "shadow_clusters",
        members: "shadow_cluster_members",
        scoped: false,
      }
    : {
        clusters: "namespace_clusters",
        members: "namespace_cluster_members",
        scoped: true,
      };
}

interface ClusterHeaderRow {
  id: string;
  status: "active" | "merged";
  cluster_ver: number;
  last_new_fact_at: number;
  independent_outlet_count: number;
  rank_score: number;
}

interface StoryMemberRow {
  id: string;
  published_at: number;
  outlet: string;
  source_url: string;
  card: string;
  is_syndicated_copy: number;
  new_fact_count: number;
  source_id: string;
  summary: string;
  fact_vectors: unknown;
  vec_orig_title_summary: unknown;
}

export interface StorySnapshot {
  namespace: string;
  clusterId: string;
  clusterVer: number;
  status: "live" | "deleted";
  payloadJson: string;
  visibleIds: string[];
  confirmedCount: number;
  independentOutlets: number;
  rankScore: number;
  updatedAt: number;
}

function parseArticleCard(row: StoryMemberRow): ArticleCard {
  return {
    content_type: "news",
    ...JSON.parse(row.card),
    id: row.id,
    published_at: row.published_at,
    outlet: row.outlet,
    source_url: row.source_url,
  };
}

/**
 * Phase A of the 2-phase story materializer: reads authoritative `cluster_ver`,
 * `status`, members, and vectors outside the write transaction.
 */
export async function readStorySnapshot(
  db: D1Database,
  namespace: string,
  clusterId: string,
  nowMs = Date.now(),
): Promise<StorySnapshot | null> {
  const tables = clusterTablesFor(namespace);
  const cluster = await db
    .prepare(
      tables.scoped
        ? `SELECT id, status, cluster_ver, last_new_fact_at, independent_outlet_count, rank_score
           FROM namespace_clusters
           WHERE namespace = ? AND id = ?`
        : `SELECT id, status, cluster_ver, last_new_fact_at, independent_outlet_count, rank_score
           FROM shadow_clusters
           WHERE id = ?`,
    )
    .bind(...(tables.scoped ? [namespace, clusterId] : [clusterId]))
    .first<ClusterHeaderRow>();

  if (!cluster) return null;

  if (cluster.status !== "active") {
    return {
      namespace,
      clusterId,
      clusterVer: cluster.cluster_ver,
      status: "deleted",
      payloadJson: "{}",
      visibleIds: [],
      confirmedCount: 0,
      independentOutlets: 0,
      rankScore: 0,
      updatedAt: nowMs,
    };
  }

  const { results } = await db
    .prepare(
      tables.scoped
        ? `SELECT a.title, f.id, f.published_at, f.outlet, f.source_url, f.card,
                  m.is_syndicated_copy, m.new_fact_count,
                  a.source_id, COALESCE(a.description, a.excerpt, '') AS summary,
                  v.fact_vectors, v.vec_orig_title_summary
           FROM namespace_cluster_members m
           JOIN factual_cards f ON f.id = m.article_id
           JOIN articles a ON a.id = f.id
           LEFT JOIN shadow_card_vectors v ON v.article_id = f.id
           WHERE m.namespace = ? AND m.cluster_id = ? AND ${visible}
           ORDER BY f.published_at, m.new_fact_count DESC, f.id`
        : `SELECT a.title, f.id, f.published_at, f.outlet, f.source_url, f.card,
                  m.is_syndicated_copy, m.new_fact_count,
                  a.source_id, COALESCE(a.description, a.excerpt, '') AS summary,
                  v.fact_vectors, v.vec_orig_title_summary
           FROM shadow_cluster_members m
           JOIN factual_cards f ON f.id = m.article_id
           JOIN articles a ON a.id = f.id
           LEFT JOIN shadow_card_vectors v ON v.article_id = f.id
           WHERE m.cluster_id = ? AND ${visible}
           ORDER BY f.published_at, m.new_fact_count DESC, f.id`,
    )
    .bind(...(tables.scoped ? [namespace, clusterId] : [clusterId]))
    .all<StoryMemberRow & { title: string }>();
  const rows = results.filter((r) => !isServicio(r.title));

  if (rows.length === 0) {
    return {
      namespace,
      clusterId,
      clusterVer: cluster.cluster_ver,
      status: "deleted",
      payloadJson: "{}",
      visibleIds: [],
      confirmedCount: 0,
      independentOutlets: 0,
      rankScore: 0,
      updatedAt: nowMs,
    };
  }

  const members: Member[] = rows.map((row) => ({
    note: parseArticleCard(row),
    copy: !!row.is_syndicated_copy,
    source: row.source_id,
    summary: row.summary,
    vectors: toUint8Array(row.fact_vectors ?? []),
    original: toUint8Array(row.vec_orig_title_summary ?? []),
  }));

  const withNew = rows.filter((r) => r.new_fact_count > 0);
  const withLastFact = rows.filter(
    (r) => r.published_at === cluster.last_new_fact_at,
  );
  const updated = withNew.length
    ? Math.max(...withNew.map((r) => r.published_at))
    : withLastFact.length
      ? Math.max(...withLastFact.map((r) => r.published_at))
      : Math.min(...rows.map((r) => r.published_at));

  const payload =
    members.length === 1
      ? members[0].note
      : assemble(clusterId, members, updated);
  const isStory = "kind" in payload && payload.kind === "story";

  return {
    namespace,
    clusterId,
    clusterVer: cluster.cluster_ver,
    status: "live",
    payloadJson: JSON.stringify(payload),
    visibleIds: rows.map((row) => row.id),
    confirmedCount: isStory ? payload.confirmed.length : 0,
    independentOutlets: isStory ? payload.outlets.length : 1,
    rankScore: cluster.rank_score,
    updatedAt: updated,
  };
}

function parseCanonicalRevision(raw: string): number | null {
  if (!/^(?:0|[1-9]\d*)$/.test(raw)) return null;
  const parsed = Number(raw);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

export interface CommitStoryOptions {
  job?: { key: JobKey; claimToken: string };
  nowMs?: number;
  emit?: readonly NewJob[];
}

export type MaterializeStoryResult =
  | { ok: true; status: "live" | "deleted"; clusterVer: number }
  | { ok: false; reason: "missing" | "stale" | "mismatch" | "superseded" };

/**
 * Phase B of the 2-phase story materializer: verifies that any supplied job key
 * matches this snapshot and writer, skips superseded jobs (`cluster_ver > rev`),
 * and otherwise runs one guarded D1 batch asserting `cluster_ver = snapshot.clusterVer`,
 * valid claim token, and `changes() = 1` on the terminal job transition.
 */
export async function commitStorySnapshot(
  db: D1Database,
  snapshot: StorySnapshot,
  options: CommitStoryOptions = {},
): Promise<Exclude<MaterializeStoryResult, { ok: false; reason: "missing" }>> {
  const tables = clusterTablesFor(snapshot.namespace);
  const clusterWhere = tables.scoped ? "namespace = ? AND id = ?" : "id = ?";
  const clusterKeyParams = tables.scoped
    ? [snapshot.namespace, snapshot.clusterId]
    : [snapshot.clusterId];

  let boundJobKey: JobKey | null = null;
  if (options.job) {
    const { key, claimToken } = options.job;
    if (
      key.namespace !== snapshot.namespace ||
      key.stage !== STORY_MATERIALIZE_STAGE ||
      key.subjectId !== snapshot.clusterId ||
      key.algoVersion !== STORY_ALGO_VERSION
    ) {
      return { ok: false, reason: "mismatch" };
    }
    const jobRevision = parseCanonicalRevision(key.inputRevision);
    if (jobRevision === null) {
      return { ok: false, reason: "mismatch" };
    }
    if (snapshot.clusterVer > jobRevision) {
      const skipped = await skipJob(db, {
        key,
        claimToken,
        nowMs: options.nowMs,
        outputRef: `superseded:story:${snapshot.namespace}:${snapshot.clusterId}:v${snapshot.clusterVer}`,
        extraGuards: [
          guardrailStatement(
            db,
            `SELECT 1 FROM ${tables.clusters} WHERE ${clusterWhere} AND cluster_ver > ?`,
            ...clusterKeyParams,
            jobRevision,
          ),
        ],
      });
      return skipped
        ? { ok: false, reason: "superseded" }
        : { ok: false, reason: "stale" };
    }
    if (key.inputRevision !== String(snapshot.clusterVer)) {
      return { ok: false, reason: "mismatch" };
    }
    boundJobKey = {
      namespace: snapshot.namespace,
      stage: STORY_MATERIALIZE_STAGE,
      subjectId: snapshot.clusterId,
      inputRevision: String(snapshot.clusterVer),
      algoVersion: STORY_ALGO_VERSION,
    };
  }

  const stmts: D1PreparedStatement[] = [
    guardrailStatement(
      db,
      `SELECT 1 FROM ${tables.clusters} WHERE ${clusterWhere} AND cluster_ver = ?`,
      ...clusterKeyParams,
      snapshot.clusterVer,
    ),
  ];

  if (options.job && boundJobKey) {
    stmts.push(
      jobClaimGuardStatement(
        db,
        boundJobKey,
        options.job.claimToken,
        options.nowMs,
      ),
    );
  }

  stmts.push(
    db
      .prepare(
        `INSERT INTO stories(
           namespace, cluster_id, cluster_ver, status, payload_json,
           confirmed_count, independent_outlets, rank_score, updated_at, visible_ids
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(namespace, cluster_id) DO UPDATE SET
           cluster_ver = excluded.cluster_ver,
           status = excluded.status,
           payload_json = excluded.payload_json,
           visible_ids = excluded.visible_ids,
           confirmed_count = excluded.confirmed_count,
           independent_outlets = excluded.independent_outlets,
           rank_score = excluded.rank_score,
           updated_at = excluded.updated_at
         WHERE excluded.cluster_ver >= stories.cluster_ver`,
      )
      .bind(
        snapshot.namespace,
        snapshot.clusterId,
        snapshot.clusterVer,
        snapshot.status,
        snapshot.payloadJson,
        snapshot.confirmedCount,
        snapshot.independentOutlets,
        snapshot.rankScore,
        snapshot.updatedAt,
        JSON.stringify(snapshot.visibleIds),
      ),
    db
      .prepare(
        `UPDATE ${tables.clusters}
         SET story_dirty = 0
         WHERE ${clusterWhere} AND cluster_ver = ?`,
      )
      .bind(...clusterKeyParams, snapshot.clusterVer),
  );

  if (options.job && boundJobKey) {
    stmts.push(
      ...completeJobStatements(db, {
        key: boundJobKey,
        claimToken: options.job.claimToken,
        outputRef: `story:${snapshot.namespace}:${snapshot.clusterId}:v${snapshot.clusterVer}`,
        nowMs: options.nowMs,
      }),
    );
  }

  stmts.push(...enqueueStatements(db, options.emit ?? [], options.nowMs));

  try {
    await db.batch(stmts);
    return {
      ok: true,
      status: snapshot.status,
      clusterVer: snapshot.clusterVer,
    };
  } catch (error) {
    if (isGuardrailError(error)) {
      return { ok: false, reason: "stale" };
    }
    throw error;
  }
}

export async function materializeStory(
  db: D1Database,
  options: CommitStoryOptions & { namespace: string; clusterId: string },
): Promise<MaterializeStoryResult> {
  if (options.job) {
    const { key, claimToken } = options.job;
    if (
      key.namespace !== options.namespace ||
      key.stage !== STORY_MATERIALIZE_STAGE ||
      key.subjectId !== options.clusterId ||
      key.algoVersion !== STORY_ALGO_VERSION
    ) {
      return { ok: false, reason: "mismatch" };
    }
    const jobRevision = parseCanonicalRevision(key.inputRevision);
    if (jobRevision === null) {
      return { ok: false, reason: "mismatch" };
    }
    // Fast-path superseded jobs before loading member cards and fact_vectors BLOBs.
    const tables = clusterTablesFor(options.namespace);
    const clusterWhere = tables.scoped ? "namespace = ? AND id = ?" : "id = ?";
    const clusterKeyParams = tables.scoped
      ? [options.namespace, options.clusterId]
      : [options.clusterId];
    const header = await db
      .prepare(
        `SELECT cluster_ver FROM ${tables.clusters} WHERE ${clusterWhere}`,
      )
      .bind(...clusterKeyParams)
      .first<{ cluster_ver: number }>();
    if (!header) return { ok: false, reason: "missing" };
    if (header.cluster_ver > jobRevision) {
      const skipped = await skipJob(db, {
        key,
        claimToken,
        nowMs: options.nowMs,
        outputRef: `superseded:story:${options.namespace}:${options.clusterId}:v${header.cluster_ver}`,
        extraGuards: [
          guardrailStatement(
            db,
            `SELECT 1 FROM ${tables.clusters} WHERE ${clusterWhere} AND cluster_ver > ?`,
            ...clusterKeyParams,
            jobRevision,
          ),
        ],
      });
      return skipped
        ? { ok: false, reason: "superseded" }
        : { ok: false, reason: "stale" };
    }
  }
  const snapshot = await readStorySnapshot(
    db,
    options.namespace,
    options.clusterId,
    options.nowMs,
  );
  if (!snapshot) return { ok: false, reason: "missing" };
  return commitStorySnapshot(db, snapshot, options);
}

export interface MaterializedStory<T = Story | ArticleCard> {
  namespace: string;
  clusterId: string;
  clusterVer: number;
  payload: T;
  confirmedCount: number;
  independentOutlets: number;
  rankScore: number;
  updatedAt: number;
}

/**
 * Safe reader for materialized stories: returns a story ONLY when the cluster
 * is active, clean (`story_dirty = 0`), and `stories.cluster_ver = cluster.cluster_ver`.
 * Returns `null` otherwise so callers fall back cleanly.
 */
export async function readMaterializedStory<T = Story | ArticleCard>(
  db: D1Database,
  namespace: string,
  clusterId: string,
): Promise<MaterializedStory<T> | null> {
  const tables = clusterTablesFor(namespace);
  const row = await db
    .prepare(
      tables.scoped
        ? `SELECT st.namespace, st.cluster_id, st.cluster_ver, st.payload_json,
                  st.confirmed_count, st.independent_outlets, st.rank_score, st.updated_at
           FROM stories st
           JOIN namespace_clusters cl
             ON cl.namespace = st.namespace AND cl.id = st.cluster_id
           WHERE st.namespace = ?
             AND st.cluster_id = ?
             AND st.status = 'live'
             AND cl.status = 'active'
             AND cl.story_dirty = 0
             AND st.cluster_ver = cl.cluster_ver`
        : `SELECT st.namespace, st.cluster_id, st.cluster_ver, st.payload_json,
                  st.confirmed_count, st.independent_outlets, st.rank_score, st.updated_at
           FROM stories st
           JOIN shadow_clusters cl
             ON cl.id = st.cluster_id
           WHERE st.namespace = ?
             AND st.cluster_id = ?
             AND st.status = 'live'
             AND cl.status = 'active'
             AND cl.story_dirty = 0
             AND st.cluster_ver = cl.cluster_ver`,
    )
    .bind(namespace, clusterId)
    .first<{
      namespace: string;
      cluster_id: string;
      cluster_ver: number;
      payload_json: string;
      confirmed_count: number;
      independent_outlets: number;
      rank_score: number;
      updated_at: number;
    }>();

  if (!row) return null;
  return {
    namespace: row.namespace,
    clusterId: row.cluster_id,
    clusterVer: row.cluster_ver,
    payload: JSON.parse(row.payload_json) as T,
    confirmedCount: row.confirmed_count,
    independentOutlets: row.independent_outlets,
    rankScore: row.rank_score,
    updatedAt: row.updated_at,
  };
}

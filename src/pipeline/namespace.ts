import { sqliteNow } from "./lease";
import { guardrailStatement, isGuardrailError } from "./ledger";

export type NamespaceStatus = "building" | "validated" | "active" | "retired";

export interface PipelineNamespaceRow {
  namespace: string;
  status: NamespaceStatus;
  input_watermark: number;
  built_count: number;
  checked_count: number;
  created_at: number;
  updated_at: number;
}

function nowClause(nowMs?: number): { expr: string; params: number[] } {
  return nowMs === undefined
    ? { expr: `(${sqliteNow})`, params: [] }
    : { expr: "?", params: [nowMs] };
}

export async function startNamespace(
  db: D1Database,
  namespace: string,
  watermark: number,
  nowMs?: number,
): Promise<boolean> {
  const now = nowClause(nowMs);
  const res = await db
    .prepare(
      `INSERT INTO pipeline_namespaces(
         namespace, status, input_watermark, built_count, checked_count,
         created_at, updated_at
       ) VALUES (?, 'building', ?, 0, 0, ${now.expr}, ${now.expr})
       ON CONFLICT(namespace) DO NOTHING`,
    )
    .bind(namespace, watermark, ...now.params, ...now.params)
    .run();
  return res.meta.changes === 1;
}

export interface PipelineLogHead {
  articleCount: number;
  headSeq: number;
}

export async function getLogHead(
  db: D1Database,
): Promise<PipelineLogHead | null> {
  const row = await db
    .prepare(
      "SELECT article_count, head_seq FROM pipeline_log_head WHERE id = 1",
    )
    .first<{ article_count: number; head_seq: number }>();
  if (!row) return null;
  return { articleCount: row.article_count, headSeq: row.head_seq };
}

export async function recordNamespaceProgress(
  db: D1Database,
  namespace: string,
  builtCount: number,
  checkedCount: number,
  nowMs?: number,
  inputWatermark?: number,
): Promise<boolean> {
  const now = nowClause(nowMs);
  const res = await db
    .prepare(
      `UPDATE pipeline_namespaces
       SET built_count = ?,
           checked_count = ?,
           input_watermark = COALESCE(?, input_watermark),
           updated_at = ${now.expr}
       WHERE namespace = ? AND status IN ('building', 'validated')`,
    )
    .bind(
      builtCount,
      checkedCount,
      inputWatermark ?? null,
      ...now.params,
      namespace,
    )
    .run();
  return res.meta.changes === 1;
}

/**
 * Atomically flip `targetNamespace` to `'active'` and retire the previous active
 * namespace in one guarded D1 batch. Fails and rolls back unless:
 * - `targetNamespace` is in `'building'` or `'validated'`
 * - `built_count = checked_count = expectedLogCount`
 * - `input_watermark = expectedWatermark`
 * - `built_count = checked_count = pipeline_log_head.article_count`
 * - `input_watermark = pipeline_log_head.head_seq` (authoritative durable log head)
 * - zero `pending`, `leased`, or `dlq` jobs exist for `targetNamespace`
 */
export async function flipNamespace(
  db: D1Database,
  targetNamespace: string,
  expectedLogCount: number,
  expectedWatermark: number,
  nowMs?: number,
): Promise<boolean> {
  const now = nowClause(nowMs);
  const stmts: D1PreparedStatement[] = [
    guardrailStatement(
      db,
      `SELECT 1
       FROM pipeline_namespaces n
       JOIN pipeline_log_head h ON h.id = 1
       WHERE n.namespace = ?
         AND n.status IN ('building', 'validated')
         AND n.built_count = ?
         AND n.checked_count = ?
         AND n.input_watermark = ?
         AND n.built_count = h.article_count
         AND n.checked_count = h.article_count
         AND n.input_watermark = h.head_seq`,
      targetNamespace,
      expectedLogCount,
      expectedLogCount,
      expectedWatermark,
    ),
    guardrailStatement(
      db,
      `SELECT 1 WHERE NOT EXISTS (
         SELECT 1 FROM stage_jobs
         WHERE namespace = ? AND status IN ('pending', 'leased', 'dlq')
       )`,
      targetNamespace,
    ),
    db
      .prepare(
        `UPDATE pipeline_namespaces
         SET status = 'retired', updated_at = ${now.expr}
         WHERE status = 'active' AND namespace != ?`,
      )
      .bind(...now.params, targetNamespace),
    db
      .prepare(
        `UPDATE pipeline_namespaces
         SET status = 'active', updated_at = ${now.expr}
         WHERE namespace = ?`,
      )
      .bind(...now.params, targetNamespace),
  ];

  try {
    await db.batch(stmts);
    return true;
  } catch (error) {
    if (isGuardrailError(error)) return false;
    throw error;
  }
}

export async function getActiveNamespace(
  db: D1Database,
): Promise<string | null> {
  const row = await db
    .prepare(
      "SELECT namespace FROM pipeline_namespaces WHERE status = 'active' LIMIT 1",
    )
    .first<{ namespace: string }>();
  return row?.namespace ?? null;
}

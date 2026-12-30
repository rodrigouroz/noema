import { sqliteNow } from "./lease";

export type JobStatus = "pending" | "leased" | "done" | "skipped" | "dlq";

export interface JobKey {
  namespace: string;
  stage: string;
  subjectId: string;
  inputRevision: string;
  algoVersion: string;
}

export interface NewJob extends JobKey {
  sortKey: number;
  priority?: number;
  nextRetryAt?: number;
}

export interface StageJobRow {
  namespace: string;
  stage: string;
  subject_id: string;
  input_revision: string;
  algo_version: string;
  status: JobStatus;
  sort_key: number;
  priority: number;
  attempts: number;
  next_retry_at: number;
  claim_token: string | null;
  lease_until: number;
  last_error: string | null;
  output_ref: string | null;
  created_at: number;
  updated_at: number;
}

type SqlParam = string | number | null | Uint8Array | ArrayBuffer;

const KEY_WHERE =
  "namespace = ? AND stage = ? AND subject_id = ? AND input_revision = ? AND algo_version = ?";

function keyParams(key: JobKey): string[] {
  return [
    key.namespace,
    key.stage,
    key.subjectId,
    key.inputRevision,
    key.algoVersion,
  ];
}

export function nowClause(nowMs?: number): { expr: string; params: number[] } {
  return nowMs === undefined
    ? { expr: `(${sqliteNow})`, params: [] }
    : { expr: "?", params: [nowMs] };
}

/**
 * Builds a transaction-aborting precondition guard backed by the 0-row `guardrail`
 * table. If `existsSql` yields zero rows, the NOT NULL violation on `guardrail.v`
 * rolls back the entire D1 `db.batch()`.
 */
export function guardrailStatement(
  db: D1Database,
  existsSql: string,
  ...params: SqlParam[]
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO guardrail(id, v) SELECT 1, NULL WHERE NOT EXISTS (${existsSql})`,
    )
    .bind(...params);
}

export function isGuardrailError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /NOT NULL constraint failed:\s*guardrail\.v/i.test(message);
}

/**
 * Aborts the enclosing D1 batch if the immediately preceding DML statement did
 * not modify exactly one row (for example, if a lease expired mid-batch).
 */
export function requireChangedRowStatement(
  db: D1Database,
): D1PreparedStatement {
  return db.prepare(
    "INSERT INTO guardrail(id, v) SELECT 1, NULL WHERE changes() != 1",
  );
}

export interface CompleteJobTransitionOptions {
  key: JobKey;
  claimToken: string;
  nowMs?: number;
  outputRef?: string | null;
}

/**
 * Builds the guarded `done` transition and immediately following `changes() = 1`
 * assertion so mid-batch lease expiry rolls back all writes and prevents emits.
 */
export function completeJobStatements(
  db: D1Database,
  options: CompleteJobTransitionOptions,
): D1PreparedStatement[] {
  const now = nowClause(options.nowMs);
  return [
    db
      .prepare(
        `UPDATE stage_jobs
         SET status = 'done',
             claim_token = NULL,
             lease_until = 0,
             last_error = NULL,
             output_ref = ?,
             updated_at = ${now.expr}
         WHERE ${KEY_WHERE}
           AND status = 'leased'
           AND claim_token = ?
           AND lease_until > ${now.expr}`,
      )
      .bind(
        options.outputRef ?? null,
        ...now.params,
        ...keyParams(options.key),
        options.claimToken,
        ...now.params,
      ),
    requireChangedRowStatement(db),
  ];
}

export function jobClaimGuardStatement(
  db: D1Database,
  key: JobKey,
  claimToken: string,
  nowMs?: number,
): D1PreparedStatement {
  const now = nowClause(nowMs);
  return guardrailStatement(
    db,
    `SELECT 1 FROM stage_jobs
     WHERE ${KEY_WHERE}
       AND status = 'leased'
       AND claim_token = ?
       AND lease_until > ${now.expr}`,
    ...keyParams(key),
    claimToken,
    ...now.params,
  );
}

export function enqueueStatements(
  db: D1Database,
  jobs: readonly NewJob[],
  nowMs?: number,
): D1PreparedStatement[] {
  const now = nowClause(nowMs);
  return jobs.map((job) =>
    db
      .prepare(
        `INSERT OR IGNORE INTO stage_jobs(
           namespace, stage, subject_id, input_revision, algo_version,
           status, sort_key, priority, attempts, next_retry_at,
           claim_token, lease_until, last_error, output_ref,
           created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, 0, ?, NULL, 0, NULL, NULL, ${now.expr}, ${now.expr})`,
      )
      .bind(
        ...keyParams(job),
        job.sortKey,
        job.priority ?? 0,
        job.nextRetryAt ?? 0,
        ...now.params,
        ...now.params,
      ),
  );
}

export async function enqueueJob(
  db: D1Database,
  job: NewJob,
  nowMs?: number,
): Promise<boolean> {
  const [stmt] = enqueueStatements(db, [job], nowMs);
  const res = await stmt.run();
  return res.meta.changes === 1;
}

export interface ClaimDueJobsOptions {
  namespace: string;
  stage: string;
  limit: number;
  leaseTtlMs: number;
  nowMs?: number;
}

/**
 * Atomically claim due `pending` jobs and expired `leased` jobs with a fresh
 * UUID `claim_token` per row. Safe under concurrent workers: each conditional
 * UPDATE succeeds for at most one claimant.
 */
export async function claimDueJobs(
  db: D1Database,
  options: ClaimDueJobsOptions,
): Promise<StageJobRow[]> {
  if (options.limit <= 0) return [];
  const now = nowClause(options.nowMs);
  const { results: candidates } = await db
    .prepare(
      `SELECT namespace, stage, subject_id, input_revision, algo_version
       FROM stage_jobs
       WHERE namespace = ?
         AND stage = ?
         AND ((status = 'pending' AND next_retry_at <= ${now.expr})
           OR (status = 'leased' AND lease_until <= ${now.expr}))
       ORDER BY priority DESC, sort_key ASC, subject_id ASC
       LIMIT ?`,
    )
    .bind(
      options.namespace,
      options.stage,
      ...now.params,
      ...now.params,
      options.limit,
    )
    .all<Pick<StageJobRow, "namespace" | "stage" | "subject_id" | "input_revision" | "algo_version">>();

  if (candidates.length === 0) return [];

  const updates = candidates.map((row) =>
    db
      .prepare(
        `UPDATE stage_jobs
         SET status = 'leased',
             claim_token = ?,
             lease_until = ${now.expr} + ?,
             updated_at = ${now.expr}
         WHERE ${KEY_WHERE}
           AND ((status = 'pending' AND next_retry_at <= ${now.expr})
             OR (status = 'leased' AND lease_until <= ${now.expr}))
         RETURNING *`,
      )
      .bind(
        crypto.randomUUID(),
        ...now.params,
        options.leaseTtlMs,
        ...now.params,
        row.namespace,
        row.stage,
        row.subject_id,
        row.input_revision,
        row.algo_version,
        ...now.params,
        ...now.params,
      ),
  );

  const results = await db.batch<StageJobRow>(updates);
  const claimed: StageJobRow[] = [];
  for (const res of results) {
    if ((res.meta.changes ?? 0) === 1 && res.results[0]) {
      claimed.push(res.results[0]);
    }
  }
  return claimed;
}

export interface CompleteJobOptions {
  key: JobKey;
  claimToken: string;
  nowMs?: number;
  outputRef?: string | null;
  extraGuards?: readonly D1PreparedStatement[];
  writes?: readonly D1PreparedStatement[];
  emit?: readonly NewJob[];
}

/**
 * Complete a leased job atomically alongside its domain writes and emitted child
 * jobs in one D1 batch. Rolls back everything on stale or expired claim.
 */
export async function completeJob(
  db: D1Database,
  options: CompleteJobOptions,
): Promise<boolean> {
  const stmts: D1PreparedStatement[] = [
    jobClaimGuardStatement(db, options.key, options.claimToken, options.nowMs),
    ...(options.extraGuards ?? []),
    ...(options.writes ?? []),
    ...completeJobStatements(db, {
      key: options.key,
      claimToken: options.claimToken,
      nowMs: options.nowMs,
      outputRef: options.outputRef,
    }),
    ...enqueueStatements(db, options.emit ?? [], options.nowMs),
  ];

  try {
    await db.batch(stmts);
    return true;
  } catch (error) {
    if (isGuardrailError(error)) return false;
    throw error;
  }
}

export interface SkipJobOptions {
  key: JobKey;
  claimToken: string;
  nowMs?: number;
  outputRef?: string | null;
  extraGuards?: readonly D1PreparedStatement[];
  writes?: readonly D1PreparedStatement[];
}

/**
 * Mark a leased job `skipped` atomically (for example, when a newer revision
 * superseded it or a card was invalid). Rolls back on stale/expired claim or
 * failed extra guards.
 */
export async function skipJob(
  db: D1Database,
  options: SkipJobOptions,
): Promise<boolean> {
  const now = nowClause(options.nowMs);
  const stmts: D1PreparedStatement[] = [
    jobClaimGuardStatement(db, options.key, options.claimToken, options.nowMs),
    ...(options.extraGuards ?? []),
    ...(options.writes ?? []),
    db
      .prepare(
        `UPDATE stage_jobs
         SET status = 'skipped',
             claim_token = NULL,
             lease_until = 0,
             last_error = NULL,
             output_ref = ?,
             updated_at = ${now.expr}
         WHERE ${KEY_WHERE}
           AND status = 'leased'
           AND claim_token = ?
           AND lease_until > ${now.expr}`,
      )
      .bind(
        options.outputRef ?? null,
        ...now.params,
        ...keyParams(options.key),
        options.claimToken,
        ...now.params,
      ),
    requireChangedRowStatement(db),
  ];

  try {
    await db.batch(stmts);
    return true;
  } catch (error) {
    if (isGuardrailError(error)) return false;
    throw error;
  }
}

export interface FailJobOptions {
  key: JobKey;
  claimToken: string;
  nowMs?: number;
  error: string;
  maxRetries?: number;
  baseBackoffMs?: number;
  backoffFactor?: 2 | 3;
  writes?: readonly D1PreparedStatement[];
}

/**
 * Record a guarded failure on a leased job atomically alongside any domain
 * writes: increments `attempts` and either transitions to `dlq` at `maxRetries`
 * or reschedules with exponential backoff. Rolls back on stale/expired claim
 * or failed write guards.
 */
export async function failJob(
  db: D1Database,
  options: FailJobOptions,
): Promise<boolean> {
  const maxRetries = options.maxRetries ?? 3;
  const baseBackoffMs = options.baseBackoffMs ?? 60_000;
  const backoffExpr =
    options.backoffFactor === 3
      ? "CASE attempts WHEN 0 THEN 1 WHEN 1 THEN 3 ELSE 9 END"
      : "(1 << MIN(attempts, 10))";
  const now = nowClause(options.nowMs);
  const stmts: D1PreparedStatement[] = [
    jobClaimGuardStatement(db, options.key, options.claimToken, options.nowMs),
    ...(options.writes ?? []),
    db
      .prepare(
        `UPDATE stage_jobs
         SET status = CASE WHEN attempts + 1 >= ? THEN 'dlq' ELSE 'pending' END,
             attempts = attempts + 1,
             next_retry_at = CASE
               WHEN attempts + 1 >= ? THEN 0
               ELSE ${now.expr} + ? * ${backoffExpr}
             END,
             claim_token = NULL,
             lease_until = 0,
             last_error = ?,
             updated_at = ${now.expr}
         WHERE ${KEY_WHERE}
           AND status = 'leased'
           AND claim_token = ?
           AND lease_until > ${now.expr}`,
      )
      .bind(
        maxRetries,
        maxRetries,
        ...now.params,
        baseBackoffMs,
        options.error.slice(0, 500),
        ...now.params,
        ...keyParams(options.key),
        options.claimToken,
        ...now.params,
      ),
    requireChangedRowStatement(db),
  ];

  try {
    await db.batch(stmts);
    return true;
  } catch (error) {
    if (isGuardrailError(error)) return false;
    throw error;
  }
}

export interface DeferJobOptions {
  key: JobKey;
  claimToken: string;
  nowMs?: number;
  retryAfterMs: number;
}

/**
 * Return a leased job to `pending` after `retryAfterMs` without incrementing
 * `attempts` (used for rate-limit or run-deadline deferrals).
 */
export async function deferJob(
  db: D1Database,
  options: DeferJobOptions,
): Promise<boolean> {
  const now = nowClause(options.nowMs);
  const stmts: D1PreparedStatement[] = [
    jobClaimGuardStatement(db, options.key, options.claimToken, options.nowMs),
    db
      .prepare(
        `UPDATE stage_jobs
         SET status = 'pending',
             next_retry_at = ${now.expr} + ?,
             claim_token = NULL,
             lease_until = 0,
             updated_at = ${now.expr}
         WHERE ${KEY_WHERE}
           AND status = 'leased'
           AND claim_token = ?
           AND lease_until > ${now.expr}`,
      )
      .bind(
        ...now.params,
        options.retryAfterMs,
        ...now.params,
        ...keyParams(options.key),
        options.claimToken,
        ...now.params,
      ),
    requireChangedRowStatement(db),
  ];

  try {
    await db.batch(stmts);
    return true;
  } catch (error) {
    if (isGuardrailError(error)) return false;
    throw error;
  }
}

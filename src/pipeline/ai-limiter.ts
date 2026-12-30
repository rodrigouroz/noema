import { pipelineLease, sqliteNow } from "./lease";

export type AiLane = "live" | "background";
export type AiLimitMode = "per_model" | "shared";

export const AI_RATE_LIMIT_WINDOW_MS = 60_000;
export const AI_RATE_PRUNE_AFTER_MS = 120_000;
export const AI_RATE_HISTORY_RETENTION_MS = 3_600_000;

export interface AiModelLimit {
  totalCap: number;
  bgCap: number;
}

export const PER_MODEL_AI_LIMITS: Readonly<Record<string, AiModelLimit>> = {
  // DeepSeek v4.1 Flash: 20 RPM paid-required cap; reserve all 18 slots for live card gen.
  "@cf/deepseek-ai/deepseek-v4.1-flash-1214": { totalCap: 18, bgCap: 0 },
  // bge-m3: 3,000 RPM default cap.
  "@cf/baai/bge-m3": { totalCap: 60, bgCap: 60 },
  // Llama 3.3 70B fp8-fast: 300 RPM default cap (280/24h daily budget still enforced separately).
  "@cf/meta/llama-3.3-70b-instruct-fp8-fast": { totalCap: 20, bgCap: 20 },
};

export const UNKNOWN_MODEL_AI_LIMIT: AiModelLimit = {
  totalCap: 10,
  bgCap: 5,
};

// Conservative fallback selectable via AI_LIMIT_MODE=shared (10 slots permanently reserved for live).
export const SHARED_AI_LIMIT: AiModelLimit = {
  totalCap: 20,
  bgCap: 10,
};

export function resolveAiLimitMode(raw?: string | null): AiLimitMode {
  return raw?.trim().toLowerCase() === "shared" ? "shared" : "per_model";
}

export function getAiLimit(
  model: string,
  mode: AiLimitMode = "per_model",
): AiModelLimit {
  if (mode === "shared") return SHARED_AI_LIMIT;
  return PER_MODEL_AI_LIMITS[model] ?? UNKNOWN_MODEL_AI_LIMIT;
}

function nowClause(nowMs?: number): { expr: string; params: number[] } {
  return nowMs === undefined
    ? { expr: `(${sqliteNow})`, params: [] }
    : { expr: "?", params: [nowMs] };
}

export interface AiCapacityOptions {
  model: string;
  lane: AiLane;
  mode?: AiLimitMode;
  nowMs?: number;
}

/**
 * Returns the SQL boolean predicate (and bound params) asserting that one slot
 * is available in `ai_rate_requests` for the given model, lane, and mode.
 */
export function buildAiCapacityClause(options: AiCapacityOptions): {
  sql: string;
  params: (string | number)[];
} {
  const mode = options.mode ?? "per_model";
  const limit = getAiLimit(options.model, mode);
  if (options.lane === "background" && limit.bgCap <= 0) {
    return { sql: "0 = 1", params: [] };
  }
  const now = nowClause(options.nowMs);
  if (mode === "shared") {
    const totalSql = `(SELECT COUNT(*) FROM ai_rate_requests WHERE created_at > ${now.expr} - ?) < ?`;
    const totalParams: (string | number)[] = [
      ...now.params,
      AI_RATE_LIMIT_WINDOW_MS,
      limit.totalCap,
    ];
    if (options.lane === "live") {
      return { sql: totalSql, params: totalParams };
    }
    const bgSql = `(SELECT COUNT(*) FROM ai_rate_requests WHERE lane = 'background' AND created_at > ${now.expr} - ?) < ?`;
    return {
      sql: `${totalSql} AND ${bgSql}`,
      params: [
        ...totalParams,
        ...now.params,
        AI_RATE_LIMIT_WINDOW_MS,
        limit.bgCap,
      ],
    };
  }

  const totalSql = `(SELECT COUNT(*) FROM ai_rate_requests WHERE model = ? AND created_at > ${now.expr} - ?) < ?`;
  const totalParams: (string | number)[] = [
    options.model,
    ...now.params,
    AI_RATE_LIMIT_WINDOW_MS,
    limit.totalCap,
  ];
  if (options.lane === "live") {
    return { sql: totalSql, params: totalParams };
  }
  const bgSql = `(SELECT COUNT(*) FROM ai_rate_requests WHERE model = ? AND lane = 'background' AND created_at > ${now.expr} - ?) < ?`;
  return {
    sql: `${totalSql} AND ${bgSql}`,
    params: [
      ...totalParams,
      options.model,
      ...now.params,
      AI_RATE_LIMIT_WINDOW_MS,
      limit.bgCap,
    ],
  };
}

export interface ReserveAiSlotOptions extends AiCapacityOptions {
  lease?: ReturnType<typeof pipelineLease>;
}

/**
 * Atomically reserve a rolling 60-second Workers AI slot in `ai_rate_requests`.
 * All cron, manual, legacy, and new AI invocations share this single admission gate.
 */
export async function reserveAiSlot(
  db: D1Database,
  options: ReserveAiSlotOptions,
): Promise<boolean> {
  const mode = options.mode ?? "per_model";
  const limit = getAiLimit(options.model, mode);
  if (options.lane === "background" && limit.bgCap <= 0) {
    return false;
  }
  const now = nowClause(options.nowMs);
  const capacity = buildAiCapacityClause(options);
  const stmt = db
    .prepare(
      `INSERT INTO ai_rate_requests(model, lane, created_at)
       SELECT ?, ?, ${now.expr}
       WHERE ${capacity.sql}`,
    )
    .bind(options.model, options.lane, ...now.params, ...capacity.params);

  if (options.lease) {
    const [res] = await options.lease.write([stmt]);
    return (res?.meta.changes ?? 0) === 1;
  }
  const res = await stmt.run();
  return res.meta.changes === 1;
}

export function pruneAiRateStatements(
  db: D1Database,
  nowMs?: number,
): D1PreparedStatement[] {
  const now = nowClause(nowMs);
  return [
    db
      .prepare(
        `DELETE FROM ai_rate_requests WHERE created_at < ${now.expr} - ?`,
      )
      .bind(...now.params, AI_RATE_PRUNE_AFTER_MS),
    db
      .prepare(
        `DELETE FROM ai_rate_history WHERE created_at <= ${now.expr} - ?`,
      )
      .bind(...now.params, AI_RATE_HISTORY_RETENTION_MS),
  ];
}

export async function pruneAiRateRequests(
  db: D1Database,
  nowMs?: number,
): Promise<void> {
  await db.batch(pruneAiRateStatements(db, nowMs));
}

export async function countRecentAiRequests(
  db: D1Database,
  options: {
    model?: string;
    lane?: AiLane;
    windowMs?: number;
    nowMs?: number;
  } = {},
): Promise<number> {
  const now = nowClause(options.nowMs);
  const clauses: string[] = [`created_at > ${now.expr} - ?`];
  const params: (string | number)[] = [
    ...now.params,
    options.windowMs ?? AI_RATE_LIMIT_WINDOW_MS,
  ];
  if (options.model !== undefined) {
    clauses.push("model = ?");
    params.push(options.model);
  }
  if (options.lane !== undefined) {
    clauses.push("lane = ?");
    params.push(options.lane);
  }
  const row = await db
    .prepare(
      `SELECT COUNT(*) AS count FROM ai_rate_requests WHERE ${clauses.join(" AND ")}`,
    )
    .bind(...params)
    .first<{ count: number }>();
  return row?.count ?? 0;
}

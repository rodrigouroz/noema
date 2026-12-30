import { model as CARD_MODEL } from "../cards/model";
import { EMBEDDING_MODEL } from "../shadow-cluster/types";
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

interface CountTerm {
  sql: string;
  params: (string | number)[];
}

function sumUnderCap(terms: readonly CountTerm[], cap: number): CountTerm {
  return {
    sql: `(${terms.map((t) => t.sql).join(" + ")}) < ?`,
    params: [...terms.flatMap((t) => t.params), cap],
  };
}

/**
 * Returns the SQL boolean predicate (and bound params) asserting that one slot
 * is available for the given model, lane, and mode across `ai_rate_requests` and
 * unexpired legacy `card_ai_requests` / `shadow_ai_requests` transition rows.
 *
 * Legacy `shadow_ai_requests` does not record `CLUSTER_JUDGE_MODEL`, so `judge`
 * rows are counted conservatively against every non-embedding model in `per_model`
 * mode and against both total and background caps in `shared` mode.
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
  const windowParams = (): (string | number)[] => [
    ...now.params,
    AI_RATE_LIMIT_WINDOW_MS,
  ];

  if (mode === "shared") {
    const total = sumUnderCap(
      [
        {
          sql: `(SELECT COUNT(*) FROM ai_rate_requests WHERE created_at > ${now.expr} - ?)`,
          params: windowParams(),
        },
        {
          sql: `(SELECT COUNT(*) FROM card_ai_requests WHERE created_at > ${now.expr} - ?)`,
          params: windowParams(),
        },
        {
          sql: `(SELECT COUNT(*) FROM shadow_ai_requests WHERE created_at > ${now.expr} - ?)`,
          params: windowParams(),
        },
      ],
      limit.totalCap,
    );
    if (options.lane === "live") {
      return total;
    }
    const bg = sumUnderCap(
      [
        {
          sql: `(SELECT COUNT(*) FROM ai_rate_requests WHERE lane = 'background' AND created_at > ${now.expr} - ?)`,
          params: windowParams(),
        },
        {
          sql: `(SELECT COUNT(*) FROM shadow_ai_requests WHERE created_at > ${now.expr} - ?)`,
          params: windowParams(),
        },
      ],
      limit.bgCap,
    );
    return {
      sql: `${total.sql} AND ${bg.sql}`,
      params: [...total.params, ...bg.params],
    };
  }

  const totalTerms: CountTerm[] = [
    {
      sql: `(SELECT COUNT(*) FROM ai_rate_requests WHERE model = ? AND created_at > ${now.expr} - ?)`,
      params: [options.model, ...windowParams()],
    },
  ];
  if (options.model === CARD_MODEL) {
    totalTerms.push({
      sql: `(SELECT COUNT(*) FROM card_ai_requests WHERE created_at > ${now.expr} - ?)`,
      params: windowParams(),
    });
  }
  if (options.model === EMBEDDING_MODEL) {
    totalTerms.push({
      sql: `(SELECT COUNT(*) FROM shadow_ai_requests WHERE kind = 'embed' AND created_at > ${now.expr} - ?)`,
      params: windowParams(),
    });
  } else {
    totalTerms.push({
      sql: `(SELECT COUNT(*) FROM shadow_ai_requests WHERE kind = 'judge' AND created_at > ${now.expr} - ?)`,
      params: windowParams(),
    });
  }
  const total = sumUnderCap(totalTerms, limit.totalCap);
  if (options.lane === "live") {
    return total;
  }

  const bgTerms: CountTerm[] = [
    {
      sql: `(SELECT COUNT(*) FROM ai_rate_requests WHERE model = ? AND lane = 'background' AND created_at > ${now.expr} - ?)`,
      params: [options.model, ...windowParams()],
    },
  ];
  if (options.model === EMBEDDING_MODEL) {
    bgTerms.push({
      sql: `(SELECT COUNT(*) FROM shadow_ai_requests WHERE kind = 'embed' AND created_at > ${now.expr} - ?)`,
      params: windowParams(),
    });
  } else {
    bgTerms.push({
      sql: `(SELECT COUNT(*) FROM shadow_ai_requests WHERE kind = 'judge' AND created_at > ${now.expr} - ?)`,
      params: windowParams(),
    });
  }
  const bg = sumUnderCap(bgTerms, limit.bgCap);
  return {
    sql: `${total.sql} AND ${bg.sql}`,
    params: [...total.params, ...bg.params],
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

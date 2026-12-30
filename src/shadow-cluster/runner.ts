import { drainStoryMaterialization } from "../pipeline/stages/stories";
import { logStage } from "../pipeline/metrics";
import {
  drainEmbedJobs,
  EMBED_MIN_REMAINING_MS,
  EMBED_TIMEOUT_MS,
  MAX_EMBED_CHUNK,
  MAX_EMBED_REQUESTS_PER_RUN,
  MAX_SHADOW_AI_REQUESTS_PER_RUN,
  seedEmbedJobs,
} from "../pipeline/stages/embed";
import {
  ACTIVE_MEMBER_PAGE_SIZE,
  ACTIVE_WINDOW_MS,
  ASSIGN_BATCH_MAX_STATEMENTS,
  ASSIGN_BATCH_SIZE,
  BACKLOG_JUDGE_BUDGET_SHARE,
  cleanupLegacySingletons,
  cleanupOutOfWindowSingletons,
  CLUSTER_BATCH_SIZE,
  createClusterRunState,
  drainClusterJobs,
  hasRemainingLegacySingletons,
  LIVE_CARD_AGE_MS,
  MAX_CONSOLIDATION_CLUSTERS,
  MAX_CONSOLIDATION_MERGES,
  MAX_JUDGE_CALLS_PER_RUN,
  MAX_LEGACY_CLEANUP,
  MAX_OUT_OF_WINDOW_CLEANUP,
  MAX_RANK_REFRESH_PER_RUN,
  MAX_RETENTION_BATCH,
  MAX_RETENTION_ID_CHUNK,
  parseJudgeBudget,
  RANK_REFRESH_INTERVAL_MS,
  refreshStaleClusterRanks,
  runRetentionCleanup,
  seedClusterJobs,
  SHADOW_CLUSTER_ID_PREFIX,
  SHADOW_LEASE_NAME,
  TABLE_RETENTION_MS,
  VECTOR_RETENTION_MS,
} from "../pipeline/stages/cluster";
import { SHADOW_WINDOW_MS, MAX_RETRY_ATTEMPTS } from "./pending";
import type { Env } from "../env";
import { pipelineLease, sqliteNow } from "../pipeline/lease";

export {
  ACTIVE_MEMBER_PAGE_SIZE,
  ACTIVE_WINDOW_MS,
  ASSIGN_BATCH_MAX_STATEMENTS,
  ASSIGN_BATCH_SIZE,
  BACKLOG_JUDGE_BUDGET_SHARE,
  cleanupLegacySingletons,
  cleanupOutOfWindowSingletons,
  EMBED_MIN_REMAINING_MS,
  EMBED_TIMEOUT_MS,
  hasRemainingLegacySingletons,
  LIVE_CARD_AGE_MS,
  MAX_CONSOLIDATION_CLUSTERS,
  MAX_CONSOLIDATION_MERGES,
  MAX_EMBED_CHUNK,
  MAX_EMBED_REQUESTS_PER_RUN,
  MAX_JUDGE_CALLS_PER_RUN,
  MAX_LEGACY_CLEANUP,
  MAX_OUT_OF_WINDOW_CLEANUP,
  MAX_RANK_REFRESH_PER_RUN,
  MAX_RETENTION_BATCH,
  MAX_RETENTION_ID_CHUNK,
  MAX_RETRY_ATTEMPTS,
  MAX_SHADOW_AI_REQUESTS_PER_RUN,
  parseJudgeBudget,
  RANK_REFRESH_INTERVAL_MS,
  runRetentionCleanup,
  SHADOW_CLUSTER_ID_PREFIX,
  SHADOW_LEASE_NAME,
  SHADOW_WINDOW_MS,
  TABLE_RETENTION_MS,
  VECTOR_RETENTION_MS,
};

export const MAX_CARDS_PER_RUN = CLUSTER_BATCH_SIZE;
/** Durable rolling 60-second Workers AI budget across all shadow invocations. */
export const SHADOW_AI_RATE_LIMIT_WINDOW_MS = 60_000;
export const MAX_SHADOW_AI_REQUESTS_PER_MINUTE = 10;
export const RUN_DEADLINE_MS = 45_000;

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

export interface ShadowClusterOptions {
  nowMs?: number;
  runConsolidation?: boolean;
  runRetention?: boolean;
  runLegacyCleanup?: boolean;
  activePageSize?: number;
  judgeBudget?: number;
  judgeModel?: string;
}

/**
 * Interleaved `embed` + `cluster_assign` runner backed by `stage_jobs` and the
 * single-writer `SHADOW_LEASE_NAME` lease. Preserved for backward compatibility
 * and tests requiring chunk-by-chunk embed-then-assign interleaving.
 */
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

  const dataNowMs = options.nowMs ?? Date.now();
  const deadline = Date.now() + RUN_DEADLINE_MS;
  const ctx = {
    env,
    db: env.DB,
    namespace: "live",
    nowMs: options.nowMs,
    deadlineMs: deadline,
  };

  try {
    // 0. Clean up legacy singletons (id prefix "sc_") BEFORE seeding jobs so
    // in-window legacy cards immediately reuse vectors and reassign in order.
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

    await seedEmbedJobs(env.DB, "live", dataNowMs, MAX_CARDS_PER_RUN);
    await seedClusterJobs(env.DB, "live", dataNowMs, MAX_CARDS_PER_RUN);

    const state = createClusterRunState();
    let embedRequestsUsed = 0;
    let embedStopped = false;
    let aborted = false;

    while (Date.now() < deadline - 5000) {
      const assignRes = await drainClusterJobs(ctx, {
        lease,
        state,
        limit: MAX_CARDS_PER_RUN,
        skipSeed: true,
        skipMaintenance: true,
        runConsolidation: false,
        runRetention: false,
        runLegacyCleanup: false,
        activePageSize: options.activePageSize,
        judgeBudget: options.judgeBudget,
        judgeModel: options.judgeModel,
      });
      summary.attempted += assignRes.attempted;
      summary.assigned += assignRes.assigned;
      summary.merged_event += assignRes.merged_event;
      summary.merged_judge += assignRes.merged_judge;
      summary.singletons += assignRes.singletons;
      summary.judge_calls += assignRes.judge_calls;
      summary.failed += assignRes.failed;
      if (assignRes.aborted) {
        aborted = true;
        break;
      }

      if (embedStopped) break;

      const embedRes = await drainEmbedJobs(ctx, {
        lease,
        limit: MAX_CARDS_PER_RUN,
        maxChunks: 1,
        maxEmbedRequests: MAX_EMBED_REQUESTS_PER_RUN,
        maxTotalAiRequests: MAX_SHADOW_AI_REQUESTS_PER_RUN,
        embedRequestsUsed,
        totalAiRequestsUsed: state.totalAiRequests,
        skipSeed: true,
      });
      summary.embedded += embedRes.embedded;
      summary.failed += embedRes.failed;
      embedRequestsUsed += embedRes.embedRequests;
      state.totalAiRequests += embedRes.totalAiRequests;

      if (embedRes.claimed === 0 || embedRes.stopped || embedRes.embedded === 0) {
        embedStopped = true;
        if (embedRes.done === 0) break;
      }
    }

    if (aborted) {
      return summary;
    }

    const shouldConsolidate =
      options.runConsolidation === true ||
      (options.runConsolidation !== false && summary.assigned > 0);
    if (shouldConsolidate && Date.now() < deadline - 2000) {
      const consRes = await drainClusterJobs(ctx, {
        lease,
        state,
        skipSeed: true,
        skipAssign: true,
        skipMaintenance: true,
        runConsolidation: true,
        runRetention: false,
        runLegacyCleanup: false,
        activePageSize: options.activePageSize,
        judgeBudget: options.judgeBudget,
        judgeModel: options.judgeModel,
      });
      summary.consolidated += consRes.consolidated;
    }

    summary.out_of_window_cleaned = await cleanupOutOfWindowSingletons(
      lease,
      env.DB,
      dataNowMs,
      deadline,
    );
    summary.ranks_refreshed = await refreshStaleClusterRanks(
      lease,
      env.DB,
      dataNowMs,
      deadline,
    );
    if (options.runRetention !== false) {
      summary.retention_deleted = await runRetentionCleanup(
        lease,
        env.DB,
        dataNowMs,
        deadline,
      );
    }

    if (
      summary.attempted === 0 &&
      summary.embedded === 0 &&
      summary.assigned === 0 &&
      summary.consolidated === 0 &&
      summary.legacy_cleaned === 0 &&
      summary.out_of_window_cleaned === 0 &&
      summary.ranks_refreshed === 0 &&
      summary.retention_deleted === 0 &&
      summary.failed === 0
    ) {
      return { ...summary, skipped: "idle" };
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

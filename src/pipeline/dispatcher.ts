import type { Env } from "../env";
import { claimDueJobs, completeJob, deferJob, failJob } from "./ledger";
import {
  jobKeyFromRow,
  stageRegistry,
  type StageContext,
  type StageDefinition,
  type StageDispatchSummary,
  type StageRegistry,
} from "./registry";

export type { StageDispatchSummary };

export const DEFAULT_DISPATCH_DEADLINE_MS = 45_000;

export interface DispatchStagesOptions {
  stages: readonly string[];
  namespace?: string;
  deadlineMs?: number;
  nowMs?: number;
  registry?: StageRegistry;
}

export interface DispatchResult {
  namespace: string;
  startedAt: number;
  deadlineMs: number;
  stages: StageDispatchSummary[];
  byStage: Record<string, StageDispatchSummary>;
}

async function runGenericStage(
  def: StageDefinition,
  ctx: StageContext,
): Promise<StageDispatchSummary> {
  const summary: StageDispatchSummary = {
    stage: def.stage,
    seeded: 0,
    claimed: 0,
    done: 0,
    deferred: 0,
    failed: 0,
  };
  if (def.seed) {
    summary.seeded = await def.seed(ctx);
  }
  if (Date.now() >= ctx.deadlineMs) {
    summary.skipped = "deadline";
    return summary;
  }
  const jobs = await claimDueJobs(ctx.db, {
    namespace: ctx.namespace,
    stage: def.stage,
    limit: def.batchSize,
    leaseTtlMs: def.leaseTtlMs,
    nowMs: ctx.nowMs,
  });
  summary.claimed = jobs.length;
  for (let i = 0; i < jobs.length; i++) {
    const row = jobs[i];
    const key = jobKeyFromRow(row);
    const claimToken = row.claim_token!;
    if (Date.now() >= ctx.deadlineMs) {
      summary.skipped = "deadline";
      for (const rest of jobs.slice(i)) {
        const deferred = await deferJob(ctx.db, {
          key: jobKeyFromRow(rest),
          claimToken: rest.claim_token!,
          nowMs: ctx.nowMs,
          retryAfterMs: 0,
        });
        if (deferred) summary.deferred++;
      }
      break;
    }
    try {
      const outcome = await def.run(row, ctx);
      if (outcome.status === "handled") {
        summary.done++;
      } else if (outcome.status === "done") {
        const ok = await completeJob(ctx.db, {
          key,
          claimToken,
          nowMs: ctx.nowMs,
          outputRef: outcome.outputRef,
          extraGuards: outcome.extraGuards,
          writes: outcome.writes,
          emit: outcome.emit,
        });
        if (ok) summary.done++;
        else summary.failed++;
      } else if (outcome.status === "defer") {
        const ok = await deferJob(ctx.db, {
          key,
          claimToken,
          nowMs: ctx.nowMs,
          retryAfterMs: outcome.retryAfterMs,
        });
        if (ok) summary.deferred++;
      } else {
        summary.failed++;
        await failJob(ctx.db, {
          key,
          claimToken,
          nowMs: ctx.nowMs,
          error: outcome.error,
          maxRetries: def.maxRetries,
          baseBackoffMs: def.baseBackoffMs,
        });
      }
    } catch (error) {
      summary.failed++;
      await failJob(ctx.db, {
        key,
        claimToken,
        nowMs: ctx.nowMs,
        error: error instanceof Error ? error.message : String(error),
        maxRetries: def.maxRetries,
        baseBackoffMs: def.baseBackoffMs,
      });
    }
  }
  return summary;
}

/**
 * Invoke registered pipeline stages in order within a single run deadline,
 * returning a structured per-stage summary.
 */
export async function dispatchStages(
  env: Env,
  options: DispatchStagesOptions,
): Promise<DispatchResult> {
  const namespace = options.namespace ?? "live";
  const startedAt = Date.now();
  const deadlineMs = options.deadlineMs ?? startedAt + DEFAULT_DISPATCH_DEADLINE_MS;
  const registry = options.registry ?? stageRegistry;
  const ctx: StageContext = {
    env,
    db: env.DB,
    namespace,
    nowMs: options.nowMs,
    deadlineMs,
  };

  const stages: StageDispatchSummary[] = [];
  const byStage: Record<string, StageDispatchSummary> = {};

  for (const name of options.stages) {
    const def = registry.get(name);
    if (!def) {
      throw new Error(`Unknown pipeline stage: ${name}`);
    }
    const summary: StageDispatchSummary =
      Date.now() >= deadlineMs
        ? {
            stage: name,
            skipped: "deadline",
            seeded: 0,
            claimed: 0,
            done: 0,
            deferred: 0,
            failed: 0,
          }
        : def.drain
          ? await def.drain(ctx)
          : await runGenericStage(def, ctx);
    stages.push(summary);
    byStage[name] = summary;
  }

  return { namespace, startedAt, deadlineMs, stages, byStage };
}

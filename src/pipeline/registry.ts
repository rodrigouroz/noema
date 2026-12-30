import { cardGenerateStage } from "./stages/cards";
import { clusterAssignStage } from "./stages/cluster";
import { embedStage } from "./stages/embed";
import { storyStage } from "./stages/stories";
import type { Env } from "../env";
import type { AiLane } from "./ai-limiter";
import type { JobKey, NewJob, StageJobRow } from "./ledger";

export interface StageContext {
  env: Env;
  db: D1Database;
  namespace: string;
  // Omit in production so ledger fences use the database clock at commit.
  nowMs?: number;
  deadlineMs: number;
}

export interface StageDispatchSummary {
  stage: string;
  skipped?: string;
  seeded: number;
  claimed: number;
  done: number;
  deferred: number;
  failed: number;
  details?: Record<string, unknown>;
}

export type StageOutcome =
  | { status: "handled" }
  | {
      status: "done";
      outputRef?: string;
      extraGuards?: readonly D1PreparedStatement[];
      writes?: readonly D1PreparedStatement[];
      emit?: readonly NewJob[];
    }
  | { status: "defer"; retryAfterMs: number }
  | { status: "fail"; error: string };

export interface StageDefinition {
  stage: string;
  algoVersion: string;
  leaseTtlMs: number;
  maxRetries: number;
  baseBackoffMs: number;
  batchSize: number;
  aiModel?: string;
  aiLane?: AiLane;
  seed?(ctx: StageContext): Promise<number>;
  run(job: StageJobRow, ctx: StageContext): Promise<StageOutcome>;
  drain?(ctx: StageContext): Promise<StageDispatchSummary>;
}

export type StageRegistry = ReadonlyMap<string, StageDefinition>;

export function createStageRegistry(
  definitions: readonly StageDefinition[],
): StageRegistry {
  const map = new Map<string, StageDefinition>();
  for (const def of definitions) {
    if (map.has(def.stage)) {
      throw new Error(`Duplicate stage registration: ${def.stage}`);
    }
    map.set(def.stage, def);
  }
  return map;
}

export function jobKeyFromRow(row: StageJobRow): JobKey {
  return {
    namespace: row.namespace,
    stage: row.stage,
    subjectId: row.subject_id,
    inputRevision: row.input_revision,
    algoVersion: row.algo_version,
  };
}

export { cardGenerateStage, embedStage, clusterAssignStage, storyStage };

export const stageRegistry = createStageRegistry([
  cardGenerateStage,
  embedStage,
  clusterAssignStage,
  storyStage,
]);

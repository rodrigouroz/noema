import {
  materializeStory,
  STORY_ALGO_VERSION,
  STORY_MATERIALIZE_STAGE,
} from "./story-writer";
import { skipJob } from "./ledger";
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
  run(job: StageJobRow, ctx: StageContext): Promise<StageOutcome>;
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

export const storyStage: StageDefinition = {
  stage: STORY_MATERIALIZE_STAGE,
  algoVersion: STORY_ALGO_VERSION,
  leaseTtlMs: 60_000,
  maxRetries: 3,
  baseBackoffMs: 60_000,
  batchSize: 40,
  async run(row, { db, namespace, nowMs }) {
    const job = { key: jobKeyFromRow(row), claimToken: row.claim_token! };
    const result = await materializeStory(db, {
      namespace,
      clusterId: row.subject_id,
      job,
      nowMs,
    });
    if (!result.ok) {
      if (result.reason === "missing") {
        await skipJob(db, { ...job, nowMs, outputRef: "missing" });
      } else if (result.reason === "mismatch") {
        return {
          status: "fail",
          error: "Story job revision or algorithm mismatch",
        };
      }
    }
    // Phase B owns completion, including supersession. A stale token cannot write.
    return { status: "handled" };
  },
};

export const stageRegistry = createStageRegistry([storyStage]);

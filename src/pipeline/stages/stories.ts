import { claimDueJobs, failJob, skipJob, type StageJobRow } from "../ledger";
import {
  clusterTablesFor,
  materializeStory,
  STORY_ALGO_VERSION,
  STORY_MATERIALIZE_STAGE,
} from "../story-writer";
import type {
  StageContext,
  StageDefinition,
  StageDispatchSummary,
} from "../registry";

function jobKeyFromRow(row: StageJobRow) {
  return {
    namespace: row.namespace,
    stage: row.stage,
    subjectId: row.subject_id,
    inputRevision: row.input_revision,
    algoVersion: row.algo_version,
  };
}

export const MAX_SUPERSEDED_SKIP_PER_RUN = 200;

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
  async drain(ctx: StageContext): Promise<StageDispatchSummary> {
    return drainStoryMaterializationWithSummary(ctx.db, {
      namespace: ctx.namespace,
      deadlineMs: ctx.deadlineMs,
      nowMs: ctx.nowMs,
    });
  },
};

export async function drainStoryMaterializationWithSummary(
  db: D1Database,
  {
    namespace = "live",
    limit = storyStage.batchSize,
    deadlineMs = Infinity,
    nowMs,
  }: {
    namespace?: string;
    limit?: number;
    deadlineMs?: number;
    nowMs?: number;
  } = {},
): Promise<StageDispatchSummary> {
  const summary: StageDispatchSummary = {
    stage: STORY_MATERIALIZE_STAGE,
    seeded: 0,
    claimed: 0,
    done: 0,
    deferred: 0,
    failed: 0,
  };
  limit = Math.min(Math.floor(limit), storyStage.batchSize);
  if (!(limit > 0)) return summary;
  if (Date.now() >= deadlineMs) {
    summary.skipped = "deadline";
    return summary;
  }

  // Select and enqueue atomically. Existing keys (including DLQ) must not
  // consume the backfill limit or reset a retry schedule.
  const { clusters, scoped } = clusterTablesFor(namespace);
  const { stage, algoVersion, leaseTtlMs, maxRetries, baseBackoffMs } =
    storyStage;
  const timestamp = nowMs ?? Date.now();
  const seedRes = await db
    .prepare(
      `
    INSERT OR IGNORE INTO stage_jobs(
      namespace,stage,subject_id,input_revision,algo_version,status,
      priority,sort_key,created_at,updated_at
    )
    SELECT ?,?,c.id,CAST(c.cluster_ver AS TEXT),?,'pending',
      c.independent_outlet_count >= 2,-c.last_new_fact_at,?,?
    FROM ${clusters} c
    WHERE c.story_dirty=1 ${scoped ? "AND c.namespace=?" : ""}
      AND NOT EXISTS (
        SELECT 1 FROM stage_jobs j WHERE j.namespace=? AND j.stage=?
          AND j.subject_id=c.id AND j.input_revision=CAST(c.cluster_ver AS TEXT)
          AND j.algo_version=?
      )
    ORDER BY (c.independent_outlet_count >= 2) DESC,c.last_new_fact_at DESC,c.id LIMIT ?
  `,
    )
    .bind(
      namespace,
      stage,
      algoVersion,
      timestamp,
      timestamp,
      ...(scoped ? [namespace] : []),
      namespace,
      stage,
      algoVersion,
      limit,
    )
    .run();
  summary.seeded = seedRes.meta.changes ?? 0;

  // Mark pending superseded revisions skipped in a bounded batch before claiming
  // so older revisions never consume claim/read capacity. Never touch leased jobs.
  if (Date.now() < deadlineMs) {
    const skippedRes = await db
      .prepare(
        `UPDATE stage_jobs
         SET status = 'skipped',
             claim_token = NULL,
             lease_until = 0,
             last_error = NULL,
             output_ref = 'superseded',
             updated_at = ?
         WHERE namespace = ?
           AND stage = ?
           AND algo_version = ?
           AND status = 'pending'
           AND rowid IN (
             SELECT j.rowid
             FROM stage_jobs j
             JOIN ${clusters} c
               ON ${scoped ? "c.namespace = j.namespace AND " : ""}c.id = j.subject_id
             WHERE j.namespace = ?
               AND j.stage = ?
               AND j.algo_version = ?
               AND j.status = 'pending'
               AND (j.input_revision = '0' OR (j.input_revision GLOB '[1-9]*' AND j.input_revision NOT GLOB '*[^0-9]*'))
               AND CAST(j.input_revision AS INTEGER) < c.cluster_ver
             LIMIT ?
           )`,
      )
      .bind(
        timestamp,
        namespace,
        stage,
        algoVersion,
        namespace,
        stage,
        algoVersion,
        MAX_SUPERSEDED_SKIP_PER_RUN,
      )
      .run();
    const skippedSuperseded = skippedRes.meta.changes ?? 0;
    if (skippedSuperseded > 0) {
      summary.details = { skipped_superseded: skippedSuperseded };
    }
  }

  // Claim only a small group at a time so a deadline leaves little work leased.
  while (limit > 0 && Date.now() < deadlineMs) {
    const jobs = await claimDueJobs(db, {
      namespace,
      stage,
      leaseTtlMs,
      nowMs,
      limit: Math.min(limit, 4),
    });
    if (!jobs.length) break;
    summary.claimed += jobs.length;
    limit -= jobs.length;
    for (const row of jobs) {
      if (Date.now() >= deadlineMs) {
        summary.skipped = "deadline";
        return summary;
      }
      try {
        const outcome = await storyStage.run(row, {
          db,
          env: { DB: db },
          namespace,
          deadlineMs,
          nowMs,
        });
        if (outcome.status === "fail") throw new Error(outcome.error);
        summary.done++;
      } catch (error) {
        summary.failed++;
        await failJob(db, {
          key: jobKeyFromRow(row),
          claimToken: row.claim_token!,
          nowMs,
          maxRetries,
          baseBackoffMs,
          error: String(error),
        });
      }
    }
  }
  return summary;
}

export async function drainStoryMaterialization(
  db: D1Database,
  options: {
    namespace?: string;
    limit?: number;
    deadlineMs?: number;
    nowMs?: number;
  } = {},
) {
  await drainStoryMaterializationWithSummary(db, options);
}

import { claimDueJobs, failJob } from "../ledger";
import { jobKeyFromRow, storyStage } from "../registry";
import { clusterTablesFor } from "../story-writer";

export async function drainStoryMaterialization(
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
) {
  limit = Math.min(Math.floor(limit), storyStage.batchSize);
  if (!(limit > 0) || Date.now() >= deadlineMs) return;

  // Select and enqueue atomically. Existing keys (including DLQ) must not
  // consume the backfill limit or reset a retry schedule.
  const { clusters, scoped } = clusterTablesFor(namespace);
  const { stage, algoVersion, leaseTtlMs, maxRetries, baseBackoffMs } =
    storyStage;
  const timestamp = nowMs ?? Date.now();
  await db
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
    limit -= jobs.length;
    for (const row of jobs) {
      if (Date.now() >= deadlineMs) return;
      try {
        const outcome = await storyStage.run(row, {
          db,
          env: { DB: db },
          namespace,
          deadlineMs,
          nowMs,
        });
        if (outcome.status === "fail") throw new Error(outcome.error);
      } catch (error) {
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
}

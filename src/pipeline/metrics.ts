import { STORY_MATERIALIZE_STAGE } from "./story-writer";
import { CARD_GENERATE_STAGE } from "./stages/cards";
import { EMBED_STAGE } from "./stages/embed";
import { CLUSTER_ASSIGN_STAGE } from "./stages/cluster";
import {
  cardDue,
  servicioIds,
  retryParams,
  MAX_CARD_RETRY_ATTEMPTS,
  CARD_STARTED_STALE_MS,
} from "../cards/store";
import {
  shadowWindow,
  shadowDue,
  MAX_RETRY_ATTEMPTS,
  SHADOW_WINDOW_MS,
} from "../shadow-cluster/pending";
import { EMBEDDING_MODEL } from "../shadow-cluster/types";
import { WINDOW } from "./cluster";

const hour = 3_600_000;

function cardMetrics(db: D1Database, now: number) {
  return db
    .prepare(
      `
    WITH cards AS (
      SELECT a.published_at,c.status,c.attempts,c.started_at,(${cardDue}) AS due
      FROM articles a LEFT JOIN article_cards c ON c.article_id=a.id
      WHERE a.published_at >= ?
    )
    SELECT count(*) FILTER (WHERE due) AS pending_count,
      max(0,coalesce(? - min(published_at) FILTER (WHERE due),0)) AS oldest_pending_age_ms,
      count(*) FILTER (WHERE status='started' AND started_at<=?) AS stuck_started_count,
      count(*) FILTER (WHERE status='failed' AND attempts<?) AS retrying_count,
      count(*) FILTER (WHERE status='failed' AND attempts>=?) AS exhausted_failed_count,
      count(*) FILTER (WHERE status='invalid') AS invalid_count,
      count(*) FILTER (WHERE status='ready') AS ready_count,
      (SELECT count(*) FROM card_ai_requests WHERE created_at>?) +
      (SELECT count(*) FROM ai_rate_requests WHERE lane='live' AND created_at>?) AS ai_calls_last_1m,
      (SELECT count(*) FROM card_ai_requests WHERE created_at>?) +
      (SELECT count(*) FROM card_ai_history WHERE created_at>?) +
      (SELECT count(*) FROM ai_rate_requests WHERE lane='live' AND created_at>?) +
      (SELECT count(*) FROM ai_rate_history WHERE lane='live' AND created_at>?) AS ai_calls_last_1h
    FROM cards`,
    )
    .bind(
      ...retryParams(now),
      now - WINDOW,
      now,
      now - CARD_STARTED_STALE_MS,
      MAX_CARD_RETRY_ATTEMPTS,
      MAX_CARD_RETRY_ATTEMPTS,
      now - 60000,
      now - 60000,
      now - hour,
      now - hour,
      now - hour,
      now - hour,
    )
    .first();
}

async function shadowMetrics(db: D1Database, now: number) {
  // Persisted vectors allow assignment retries even after embedding attempts run out.
  return db
    .prepare(
      `
    WITH cards AS (
      SELECT a.published_at,st.status,v.article_id IS NOT NULL AS embedded,
        m.article_id IS NOT NULL AS assigned,(${shadowDue}) AS due,
        (st.attempts>=? AND v.article_id IS NULL) AS exhausted
      ${shadowWindow}
      AND a.id NOT IN (SELECT value FROM json_each(?))
    )
    SELECT count(*) FILTER (WHERE due) AS pending_count,
      max(0,coalesce(? - min(published_at) FILTER (WHERE due),0)) AS oldest_pending_age_ms,
      count(*) FILTER (WHERE embedded) AS embedded_count,
      count(*) FILTER (WHERE assigned) AS assigned_count,
      count(*) FILTER (WHERE status='failed' AND NOT exhausted) AS retrying_count,
      count(*) FILTER (WHERE status='failed' AND exhausted) AS exhausted_failed_count,
      (SELECT count(*) FROM shadow_ai_requests WHERE kind='embed' AND created_at>?) +
      (SELECT count(*) FROM ai_rate_requests WHERE lane='background' AND model=? AND created_at>?) AS ai_embed_calls_last_1m,
      (SELECT count(*) FROM shadow_ai_requests WHERE kind='judge' AND created_at>?) +
      (SELECT count(*) FROM ai_rate_requests WHERE lane='background' AND model!=? AND created_at>?) AS ai_judge_calls_last_1m,
      (SELECT count(*) FROM shadow_ai_requests WHERE created_at>?) +
      (SELECT count(*) FROM ai_rate_requests WHERE lane='background' AND created_at>?) +
      (SELECT count(*) FROM ai_rate_history WHERE lane='background' AND created_at>?) AS ai_calls_last_1h,
      (SELECT count(*) FROM shadow_judge_decisions WHERE created_at>=?) AS judge_used_24h
    FROM cards`,
    )
    .bind(
      now,
      MAX_RETRY_ATTEMPTS,
      MAX_RETRY_ATTEMPTS,
      now - SHADOW_WINDOW_MS,
      await servicioIds(db, now - SHADOW_WINDOW_MS),
      now,
      now - 60000,
      EMBEDDING_MODEL,
      now - 60000,
      now - 60000,
      EMBEDDING_MODEL,
      now - 60000,
      now - hour,
      now - hour,
      now - hour,
      now - 24 * hour,
    )
    .first();
}

const TRACKED_STAGE_JOBS = [
  CARD_GENERATE_STAGE,
  EMBED_STAGE,
  CLUSTER_ASSIGN_STAGE,
  STORY_MATERIALIZE_STAGE,
] as const;

async function stageJobMetrics(db: D1Database, now: number) {
  const placeholders = TRACKED_STAGE_JOBS.map(() => "?").join(",");
  const { results } = await db
    .prepare(
      `
      SELECT stage,
        count(*) FILTER (WHERE status='pending') AS pending,
        count(*) FILTER (WHERE status='leased') AS leased,
        count(*) FILTER (WHERE status='done') AS done,
        count(*) FILTER (WHERE status='dlq') AS dlq,
        max(0,coalesce(? - min(created_at) FILTER (WHERE status='pending'),0)) AS oldest_pending_age_ms
      FROM stage_jobs
      WHERE namespace='live' AND stage IN (${placeholders})
      GROUP BY stage
    `,
    )
    .bind(now, ...TRACKED_STAGE_JOBS)
    .all<{
      stage: string;
      pending: number;
      leased: number;
      done: number;
      dlq: number;
      oldest_pending_age_ms: number;
    }>();
  const byStage = new Map(results.map((row) => [row.stage, row]));
  const pick = (stage: string) => {
    const row = byStage.get(stage);
    return {
      pending: row?.pending ?? 0,
      leased: row?.leased ?? 0,
      done: row?.done ?? 0,
      dlq: row?.dlq ?? 0,
      oldest_pending_age_ms: row?.oldest_pending_age_ms ?? 0,
    };
  };
  return {
    [CARD_GENERATE_STAGE]: pick(CARD_GENERATE_STAGE),
    [EMBED_STAGE]: pick(EMBED_STAGE),
    [CLUSTER_ASSIGN_STAGE]: pick(CLUSTER_ASSIGN_STAGE),
    [STORY_MATERIALIZE_STAGE]: pick(STORY_MATERIALIZE_STAGE),
  };
}

export async function pipelineMetrics(db: D1Database, now = Date.now()) {
  const [card, shadow, stories, stage_jobs] = await Promise.all([
    cardMetrics(db, now),
    shadowMetrics(db, now),
    db
      .prepare(
        `
      SELECT count(*) FILTER (WHERE status='pending') AS pending_jobs,
        count(*) FILTER (WHERE status='dlq') AS dlq_jobs,
        (SELECT count(*) FROM shadow_clusters WHERE story_dirty=1) AS dirty_clusters,
        (SELECT count(*) FROM stories WHERE namespace='live' AND status='live') AS materialized_live
      FROM stage_jobs WHERE namespace='live' AND stage=?
    `,
      )
      .bind(STORY_MATERIALIZE_STAGE)
      .first(),
    stageJobMetrics(db, now),
  ]);
  return { card, shadow, stories, stage_jobs };
}

export async function logStage(
  db: D1Database,
  stage: "card" | "shadow",
  now = Date.now(),
) {
  try {
    const metrics = await (stage === "card" ? cardMetrics : shadowMetrics)(
      db,
      now,
    );
    console.log(
      JSON.stringify({ event: "pipeline_metrics", stage, ...metrics }),
    );
  } catch (error) {
    console.warn("Pipeline metrics unavailable", stage, error);
  }
}

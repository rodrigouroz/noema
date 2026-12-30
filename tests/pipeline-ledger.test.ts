import { shadowCluster } from "../src/shadow-cluster/runner";
import { computeRankScore } from "../src/shadow-cluster/metrics";
import {
  RANK_REFRESH_INTERVAL_MS,
  refreshStaleClusterRanks,
  SHADOW_LEASE_NAME,
} from "../src/pipeline/stages/cluster";
import * as stories from "../src/pipeline/stages/stories";
import { cardStore } from "../src/cards/store";
import { readFileSync } from "node:fs";
import { getPlatformProxy } from "wrangler";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { upgradeSchema } from "./migrations";
import {
  AI_RATE_LIMIT_WINDOW_MS,
  PER_MODEL_AI_LIMITS,
  SHARED_AI_LIMIT,
  UNKNOWN_MODEL_AI_LIMIT,
  countRecentAiRequests,
  pruneAiRateRequests,
  reserveAiSlot,
  resolveAiLimitMode,
} from "../src/pipeline/ai-limiter";
import {
  claimDueJobs,
  completeJob,
  deferJob,
  enqueueJob,
  failJob,
  requireChangedRowStatement,
  skipJob,
  type JobKey,
} from "../src/pipeline/ledger";
import {
  commitMembershipChange,
  membershipLeaseName,
} from "../src/pipeline/membership-writer";
import {
  commitStorySnapshot,
  materializeStory,
  readMaterializedStory,
  readStorySnapshot,
  STORY_ALGO_VERSION,
  STORY_MATERIALIZE_STAGE,
} from "../src/pipeline/story-writer";
import {
  flipNamespace,
  getActiveNamespace,
  getLogHead,
  recordNamespaceProgress,
  startNamespace,
} from "../src/pipeline/namespace";
import { createStageRegistry, jobKeyFromRow } from "../src/pipeline/registry";
import { pipelineLease } from "../src/pipeline/lease";
import { pipelineMetrics } from "../src/pipeline/metrics";
import { EMBEDDING_MODEL, DEFAULT_JUDGE_MODEL, EMBEDDING_DIM } from "../src/shadow-cluster/types";
import { model as CARD_MODEL } from "../src/cards/model";
import { packFactVectors, quantizeInt8 } from "../src/shadow-cluster/vectors";

let DB: D1Database;
let dispose: () => Promise<void>;

const BASE_NOW = 1_700_000_000_000;

function sampleCard(headline: string, fact: string) {
  return JSON.stringify({
    content_type: "news",
    neutral_headline: headline,
    facts: [fact],
    attributions: [],
    entities: ["Argentina"],
    category: "Economía",
    scope: "argentina",
    canonical_event_date: null,
    date_precision: "unknown",
  });
}

async function seedArticleAndCard(
  id: string,
  sourceId: string,
  publishedAt: number,
  headline: string,
  fact: string,
) {
  const vec = quantizeInt8(
    Array.from({ length: EMBEDDING_DIM }, (_, i) => (i === 0 ? 1 : 0)),
  );
  const packed = packFactVectors([vec], EMBEDDING_DIM);
  await DB.batch([
    DB.prepare(
      "INSERT INTO articles(id,source_id,url,normalized_url,url_hash,title,description,published_at,fetched_at) VALUES(?,?,?,?,?,?,?,?,?)",
    ).bind(
      id,
      sourceId,
      `https://${sourceId}.example/${id}`,
      `https://${sourceId}.example/${id}`,
      `h-${id}`,
      headline,
      `Resumen ${id}`,
      publishedAt,
      publishedAt,
    ),
    DB.prepare(
      "INSERT INTO article_cards(article_id,version,status,card) VALUES(?,'v4','ready',?)",
    ).bind(id, sampleCard(headline, fact)),
    DB.prepare(
      "INSERT INTO shadow_card_vectors VALUES(?,?,?,?,?,?,1,?)",
    ).bind(id, EMBEDDING_MODEL, vec, vec, vec, packed, publishedAt),
  ]);
}

beforeAll(async () => {
  const proxy = await getPlatformProxy<{ DB: D1Database }>({
    persist: false,
    configPath: "wrangler.phase1.toml",
  });
  DB = proxy.env.DB;
  dispose = proxy.dispose;
  for (const sql of readFileSync("migrations/0001_init.sql", "utf8")
    .trim()
    .split(/;\n(?=CREATE)/)) {
    await DB.prepare(sql).run();
  }
  await upgradeSchema(DB);
  await DB.batch([
    DB.prepare(
      "INSERT INTO sources(id,name,domain,feed_urls_json,poll_interval_minutes,paywall_excerpt_only,enabled) VALUES('s1','Medio Uno','uno.example','[]',60,0,1)",
    ),
    DB.prepare(
      "INSERT INTO sources(id,name,domain,feed_urls_json,poll_interval_minutes,paywall_excerpt_only,enabled) VALUES('s2','Medio Dos','dos.example','[]',60,0,1)",
    ),
  ]);
});

afterAll(async () => dispose());

beforeEach(async () => {
  await DB.batch([
    DB.prepare("DELETE FROM stage_jobs"),
    DB.prepare("DELETE FROM stories"),
    DB.prepare("DELETE FROM namespace_cluster_members"),
    DB.prepare("DELETE FROM namespace_clusters"),
    DB.prepare("DELETE FROM shadow_cluster_members"),
    DB.prepare("DELETE FROM shadow_clusters"),
    DB.prepare("DELETE FROM shadow_card_vectors"),
    DB.prepare("DELETE FROM article_cards"),
    DB.prepare("DELETE FROM articles"),
    DB.prepare("DELETE FROM ai_rate_requests"),
    DB.prepare("DELETE FROM ai_rate_history"),
    DB.prepare("DELETE FROM card_ai_requests"),
    DB.prepare("DELETE FROM card_ai_history"),
    DB.prepare("DELETE FROM shadow_ai_requests"),
    DB.prepare("DELETE FROM pipeline_leases"),
    DB.prepare("DELETE FROM pipeline_namespaces"),
    DB.prepare(
      "UPDATE pipeline_log_head SET article_count = 0, head_seq = 0 WHERE id = 1",
    ),
    DB.prepare(
      "INSERT INTO pipeline_namespaces(namespace, status, input_watermark, built_count, checked_count, created_at, updated_at) VALUES('live', 'active', 0, 0, 0, 0, 0)",
    ),
  ]);
});

describe("stage_jobs ledger and guardrail", () => {
  it("allows distinct input_revision keys, deduplicates identical keys, and orders by priority then sort_key", async () => {
    const rev1 = {
      namespace: "live",
      stage: "story_materialize",
      subjectId: "c1",
      inputRevision: "1",
      algoVersion: "story-v1",
      sortKey: 200,
      priority: 0,
    };
    const rev2 = { ...rev1, inputRevision: "2", sortKey: 100, priority: 0 };
    const high = { ...rev1, subjectId: "c2", sortKey: 500, priority: 5 };

    expect(await enqueueJob(DB, rev1, BASE_NOW)).toBe(true);
    expect(await enqueueJob(DB, rev1, BASE_NOW)).toBe(false);
    expect(await enqueueJob(DB, rev2, BASE_NOW)).toBe(true);
    expect(await enqueueJob(DB, high, BASE_NOW)).toBe(true);

    const claimed = await claimDueJobs(DB, {
      namespace: "live",
      stage: "story_materialize",
      limit: 10,
      leaseTtlMs: 30_000,
      nowMs: BASE_NOW,
    });
    expect(claimed.map((r) => `${r.subject_id}@${r.input_revision}`)).toEqual([
      "c2@1",
      "c1@2",
      "c1@1",
    ]);
    expect(new Set(claimed.map((r) => r.claim_token)).size).toBe(3);
  });

  it("rolls back completeJob writes and emitted child jobs on stale token or expired lease", async () => {
    const job = {
      namespace: "live",
      stage: "embed",
      subjectId: "a1",
      inputRevision: "1",
      algoVersion: "v1",
      sortKey: 10,
    };
    await enqueueJob(DB, job, BASE_NOW);
    const [first] = await claimDueJobs(DB, {
      namespace: "live",
      stage: "embed",
      limit: 1,
      leaseTtlMs: 5_000,
      nowMs: BASE_NOW,
    });
    const key: JobKey = jobKeyFromRow(first);
    const childJob = {
      namespace: "live",
      stage: "assign",
      subjectId: "a1",
      inputRevision: "1",
      algoVersion: "v1",
      sortKey: 10,
    };

    // Expired lease must roll back side-effect write and emitted child job.
    expect(
      await completeJob(DB, {
        key,
        claimToken: first.claim_token!,
        nowMs: BASE_NOW + 5_000,
        writes: [
          DB.prepare(
            "INSERT INTO pipeline_namespaces(namespace,status,created_at,updated_at) VALUES('should-rollback','building',0,0)",
          ),
        ],
        emit: [childJob],
      }),
    ).toBe(false);
    expect(
      await DB.prepare(
        "SELECT 1 FROM pipeline_namespaces WHERE namespace='should-rollback'",
      ).first(),
    ).toBeNull();
    expect(
      await DB.prepare(
        "SELECT 1 FROM stage_jobs WHERE stage='assign' AND subject_id='a1'",
      ).first(),
    ).toBeNull();

    // Reclaim expired lease with fresh token; stale token must also roll back everything.
    const [second] = await claimDueJobs(DB, {
      namespace: "live",
      stage: "embed",
      limit: 1,
      leaseTtlMs: 5_000,
      nowMs: BASE_NOW + 5_000,
    });
    expect(second.claim_token).not.toBe(first.claim_token);

    expect(
      await completeJob(DB, {
        key,
        claimToken: first.claim_token!,
        nowMs: BASE_NOW + 5_100,
        writes: [
          DB.prepare(
            "INSERT INTO pipeline_namespaces(namespace,status,created_at,updated_at) VALUES('should-rollback-2','building',0,0)",
          ),
        ],
        emit: [childJob],
      }),
    ).toBe(false);
    expect(
      await DB.prepare(
        "SELECT 1 FROM pipeline_namespaces WHERE namespace='should-rollback-2'",
      ).first(),
    ).toBeNull();
    expect(
      await DB.prepare(
        "SELECT 1 FROM stage_jobs WHERE stage='assign' AND subject_id='a1'",
      ).first(),
    ).toBeNull();

    // Active token commits atomically with writes and emitted child job.
    expect(
      await completeJob(DB, {
        key,
        claimToken: second.claim_token!,
        nowMs: BASE_NOW + 5_100,
        outputRef: "vec:a1",
        writes: [
          DB.prepare(
            "INSERT INTO pipeline_namespaces(namespace,status,created_at,updated_at) VALUES('committed','building',0,0)",
          ),
        ],
        emit: [childJob],
      }),
    ).toBe(true);
    expect(
      await DB.prepare(
        "SELECT 1 FROM pipeline_namespaces WHERE namespace='committed'",
      ).first(),
    ).not.toBeNull();
    expect(
      await DB.prepare(
        "SELECT status, output_ref FROM stage_jobs WHERE stage='embed' AND subject_id='a1'",
      ).first(),
    ).toEqual({ status: "done", output_ref: "vec:a1" });
    expect(
      await DB.prepare(
        "SELECT status FROM stage_jobs WHERE stage='assign' AND subject_id='a1'",
      ).first(),
    ).toEqual({ status: "pending" });
    expect(
      await DB.prepare("SELECT COUNT(*) AS n FROM guardrail").first("n"),
    ).toBe(0);
  });

  it("defers without incrementing attempts, and fails with exponential backoff to DLQ", async () => {
    const job = {
      namespace: "live",
      stage: "card_gen",
      subjectId: "x1",
      inputRevision: "1",
      algoVersion: "v1",
      sortKey: 1,
    };
    await enqueueJob(DB, job, BASE_NOW);
    const key: JobKey = {
      namespace: "live",
      stage: "card_gen",
      subjectId: "x1",
      inputRevision: "1",
      algoVersion: "v1",
    };

    const [c0] = await claimDueJobs(DB, {
      namespace: "live",
      stage: "card_gen",
      limit: 1,
      leaseTtlMs: 10_000,
      nowMs: BASE_NOW,
    });
    expect(
      await deferJob(DB, {
        key,
        claimToken: "wrong-token",
        nowMs: BASE_NOW,
        retryAfterMs: 2_000,
      }),
    ).toBe(false);
    expect(
      await deferJob(DB, {
        key,
        claimToken: c0.claim_token!,
        nowMs: BASE_NOW,
        retryAfterMs: 2_000,
      }),
    ).toBe(true);
    expect(
      await DB.prepare(
        "SELECT status, attempts, next_retry_at, claim_token FROM stage_jobs WHERE subject_id='x1'",
      ).first(),
    ).toEqual({
      status: "pending",
      attempts: 0,
      next_retry_at: BASE_NOW + 2_000,
      claim_token: null,
    });

    // Not due yet before retryAfterMs elapses.
    expect(
      await claimDueJobs(DB, {
        namespace: "live",
        stage: "card_gen",
        limit: 1,
        leaseTtlMs: 10_000,
        nowMs: BASE_NOW + 1_999,
      }),
    ).toHaveLength(0);

    // Three failures: +10s, +20s, then DLQ.
    let now = BASE_NOW + 2_000;
    const expectedDelays = [10_000, 20_000];
    for (let i = 0; i < 3; i++) {
      const [claimed] = await claimDueJobs(DB, {
        namespace: "live",
        stage: "card_gen",
        limit: 1,
        leaseTtlMs: 10_000,
        nowMs: now,
      });
      expect(claimed).toBeDefined();
      expect(
        await failJob(DB, {
          key,
          claimToken: "bad-token",
          nowMs: now,
          error: "ignored",
          maxRetries: 3,
          baseBackoffMs: 10_000,
        }),
      ).toBe(false);
      expect(
        await failJob(DB, {
          key,
          claimToken: claimed.claim_token!,
          nowMs: now,
          error: `boom-${i}`,
          maxRetries: 3,
          baseBackoffMs: 10_000,
        }),
      ).toBe(true);

      if (i < 2) {
        const expectedNext = now + expectedDelays[i];
        expect(
          await DB.prepare(
            "SELECT status, attempts, next_retry_at, last_error FROM stage_jobs WHERE subject_id='x1'",
          ).first(),
        ).toEqual({
          status: "pending",
          attempts: i + 1,
          next_retry_at: expectedNext,
          last_error: `boom-${i}`,
        });
        now = expectedNext;
      } else {
        expect(
          await DB.prepare(
            "SELECT status, attempts, next_retry_at, last_error FROM stage_jobs WHERE subject_id='x1'",
          ).first(),
        ).toEqual({
          status: "dlq",
          attempts: 3,
          next_retry_at: 0,
          last_error: "boom-2",
        });
      }
    }
  });

  it("commits failJob writes atomically and rolls back stage_jobs when a write guard fails", async () => {
    const key = {
      namespace: "live",
      stage: "card_gen",
      subjectId: "x-writes",
      inputRevision: "1",
      algoVersion: "v1",
    };
    await enqueueJob(DB, { ...key, sortKey: 1 }, BASE_NOW);
    const [claimed] = await claimDueJobs(DB, {
      namespace: "live",
      stage: "card_gen",
      limit: 1,
      leaseTtlMs: 10_000,
      nowMs: BASE_NOW,
    });
    expect(
      await failJob(DB, {
        key,
        claimToken: claimed.claim_token!,
        nowMs: BASE_NOW,
        error: "guard-fail",
        writes: [
          DB.prepare(
            "UPDATE pipeline_namespaces SET built_count = built_count + 1 WHERE namespace = 'missing'",
          ),
          requireChangedRowStatement(DB),
        ],
      }),
    ).toBe(false);
    expect(
      await DB.prepare(
        "SELECT status, attempts, next_retry_at, claim_token, last_error FROM stage_jobs WHERE subject_id='x-writes'",
      ).first(),
    ).toEqual({
      status: "leased",
      attempts: 0,
      next_retry_at: 0,
      claim_token: claimed.claim_token,
      last_error: null,
    });
    expect(
      await failJob(DB, {
        key,
        claimToken: claimed.claim_token!,
        nowMs: BASE_NOW,
        error: "guard-ok",
        writes: [
          DB.prepare(
            "UPDATE pipeline_namespaces SET built_count = built_count + 1 WHERE namespace = 'live'",
          ),
          requireChangedRowStatement(DB),
        ],
      }),
    ).toBe(true);
    expect(
      await DB.prepare(
        "SELECT built_count FROM pipeline_namespaces WHERE namespace = 'live'",
      ).first("built_count"),
    ).toBe(1);
    expect(
      await DB.prepare(
        "SELECT status, attempts, last_error FROM stage_jobs WHERE subject_id='x-writes'",
      ).first(),
    ).toEqual({
      status: "pending",
      attempts: 1,
      last_error: "guard-ok",
    });
  });

  it("rolls back completeJob, failJob, deferJob, and commitStorySnapshot when the lease expires mid-batch", async () => {
    const busyWriteSql =
      "WITH RECURSIVE t(n) AS (VALUES(0) UNION ALL SELECT n+1 FROM t WHERE n<800000) UPDATE pipeline_namespaces SET built_count=(SELECT max(n) FROM t) WHERE namespace='live'";

    // Helper proxy that injects a slow SQLite write immediately before the terminal
    // UPDATE stage_jobs statement so SQLite's wall clock crosses lease_until mid-batch.
    const withSlowWriteBeforeJobUpdate = (base: D1Database): D1Database =>
      new Proxy(base, {
        get(target, prop) {
          if (prop === "batch") {
            return async (stmts: D1PreparedStatement[]) => {
              const idx = stmts.findIndex((s) => {
                const raw = (s as unknown as { statement?: string }).statement;
                return typeof raw === "string" && raw.includes("UPDATE stage_jobs");
              });
              const insertAt = idx >= 0 ? idx : Math.max(0, stmts.length - 1);
              const next = [...stmts];
              next.splice(insertAt, 0, target.prepare(busyWriteSql));
              return target.batch(next);
            };
          }
          const value = Reflect.get(target, prop);
          return typeof value === "function" ? value.bind(target) : value;
        },
      });

    // 1. Direct completeJob reproduction without mocking time.
    await enqueueJob(
      DB,
      {
        namespace: "live",
        stage: "embed",
        subjectId: "mid-parent",
        inputRevision: "1",
        algoVersion: "v1",
        sortKey: 1,
      },
    );
    const [parent] = await claimDueJobs(DB, {
      namespace: "live",
      stage: "embed",
      limit: 1,
      leaseTtlMs: 30,
    });
    expect(
      await completeJob(DB, {
        key: jobKeyFromRow(parent),
        claimToken: parent.claim_token!,
        writes: [DB.prepare(busyWriteSql)],
        emit: [
          {
            namespace: "live",
            stage: "assign",
            subjectId: "mid-child",
            inputRevision: "1",
            algoVersion: "v1",
            sortKey: 2,
          },
        ],
      }),
    ).toBe(false);
    expect(
      await DB.prepare(
        "SELECT built_count FROM pipeline_namespaces WHERE namespace='live'",
      ).first("built_count"),
    ).toBe(0);
    expect(
      await DB.prepare(
        "SELECT 1 FROM stage_jobs WHERE subject_id='mid-child'",
      ).first(),
    ).toBeNull();
    expect(
      await DB.prepare(
        "SELECT status FROM stage_jobs WHERE subject_id='mid-parent'",
      ).first("status"),
    ).toBe("leased");

    // 2. Mid-batch expiry on failJob and deferJob must return false and roll back.
    const slowDb = withSlowWriteBeforeJobUpdate(DB);
    const [failTarget] = await claimDueJobs(DB, {
      namespace: "live",
      stage: "embed",
      limit: 1,
      leaseTtlMs: 30,
    });
    expect(
      await failJob(slowDb, {
        key: jobKeyFromRow(failTarget),
        claimToken: failTarget.claim_token!,
        error: "late-fail",
      }),
    ).toBe(false);
    expect(
      await DB.prepare(
        "SELECT status, attempts, last_error FROM stage_jobs WHERE subject_id='mid-parent'",
      ).first(),
    ).toEqual({ status: "leased", attempts: 0, last_error: null });
    expect(
      await DB.prepare(
        "SELECT built_count FROM pipeline_namespaces WHERE namespace='live'",
      ).first("built_count"),
    ).toBe(0);

    const [deferTarget] = await claimDueJobs(DB, {
      namespace: "live",
      stage: "embed",
      limit: 1,
      leaseTtlMs: 30,
    });
    expect(
      await deferJob(slowDb, {
        key: jobKeyFromRow(deferTarget),
        claimToken: deferTarget.claim_token!,
        retryAfterMs: 5_000,
      }),
    ).toBe(false);
    expect(
      await DB.prepare(
        "SELECT status, next_retry_at FROM stage_jobs WHERE subject_id='mid-parent'",
      ).first(),
    ).toEqual({ status: "leased", next_retry_at: 0 });

    // 3. Mid-batch expiry in story-writer must roll back stories, story_dirty, job, and emit.
    await seedArticleAndCard("mw1", "s1", BASE_NOW, "Mid batch story", "Hecho mid");
    await commitMembershipChange(DB, {
      namespace: "live",
      clusters: [{ clusterId: "c-mid", isNew: true }],
      nowMs: BASE_NOW,
      writes: () => [
        DB.prepare(
          "INSERT INTO shadow_clusters(id,status,lead_article_id,first_published_at,last_published_at,last_new_fact_at,card_count,independent_outlet_count,rank_score,created_at,updated_at) VALUES('c-mid','active','mw1',?,?,?,1,1,1.0,?,?)",
        ).bind(BASE_NOW, BASE_NOW, BASE_NOW, BASE_NOW, BASE_NOW),
        DB.prepare(
          "INSERT INTO shadow_cluster_members(article_id,cluster_id,assigned_by,is_syndicated_copy,new_facts_json,new_fact_count,assigned_at) VALUES('mw1','c-mid','singleton',0,'[]',1,?)",
        ).bind(BASE_NOW),
      ],
    });
    const snap = await readStorySnapshot(DB, "live", "c-mid", BASE_NOW);
    const [storyJob] = await claimDueJobs(DB, {
      namespace: "live",
      stage: STORY_MATERIALIZE_STAGE,
      limit: 1,
      leaseTtlMs: 30,
    });
    expect(
      await commitStorySnapshot(slowDb, snap!, {
        job: { key: jobKeyFromRow(storyJob), claimToken: storyJob.claim_token! },
        emit: [
          {
            namespace: "live",
            stage: "notify",
            subjectId: "c-mid",
            inputRevision: "1",
            algoVersion: "v1",
            sortKey: 1,
          },
        ],
      }),
    ).toEqual({ ok: false, reason: "stale" });
    expect(
      await DB.prepare("SELECT * FROM stories WHERE cluster_id='c-mid'").first(),
    ).toBeNull();
    expect(
      await DB.prepare(
        "SELECT story_dirty FROM shadow_clusters WHERE id='c-mid'",
      ).first("story_dirty"),
    ).toBe(1);
    expect(
      await DB.prepare(
        "SELECT status FROM stage_jobs WHERE stage=? AND subject_id='c-mid'",
      )
        .bind(STORY_MATERIALIZE_STAGE)
        .first("status"),
    ).toBe("leased");
    expect(
      await DB.prepare(
        "SELECT 1 FROM stage_jobs WHERE stage='notify' AND subject_id='c-mid'",
      ).first(),
    ).toBeNull();
    expect(
      await DB.prepare(
        "SELECT built_count FROM pipeline_namespaces WHERE namespace='live'",
      ).first("built_count"),
    ).toBe(0);
    expect(
      await DB.prepare("SELECT COUNT(*) AS n FROM guardrail").first("n"),
    ).toBe(0);

    // 4. skipJob respects claim token guard.
    expect(
      await skipJob(DB, {
        key: jobKeyFromRow(storyJob),
        claimToken: "wrong-token",
        outputRef: "superseded",
      }),
    ).toBe(false);
    const [reclaimed] = await claimDueJobs(DB, {
      namespace: "live",
      stage: STORY_MATERIALIZE_STAGE,
      limit: 1,
      leaseTtlMs: 30_000,
    });
    expect(
      await skipJob(DB, {
        key: jobKeyFromRow(reclaimed),
        claimToken: reclaimed.claim_token!,
        outputRef: "superseded:test",
      }),
    ).toBe(true);
    expect(
      await DB.prepare(
        "SELECT status, claim_token, lease_until, output_ref FROM stage_jobs WHERE stage=? AND subject_id='c-mid'",
      )
        .bind(STORY_MATERIALIZE_STAGE)
        .first(),
    ).toEqual({
      status: "skipped",
      claim_token: null,
      lease_until: 0,
      output_ref: "superseded:test",
    });
  });
});

describe("unified ai-limiter and metrics", () => {
  it("enforces per-model rolling 60s limits with independent budgets and live-only DeepSeek", async () => {
    expect(resolveAiLimitMode(undefined)).toBe("per_model");
    expect(resolveAiLimitMode("shared")).toBe("shared");
    expect(PER_MODEL_AI_LIMITS[CARD_MODEL]).toEqual({ totalCap: 18, bgCap: 0 });
    expect(PER_MODEL_AI_LIMITS[EMBEDDING_MODEL]).toEqual({
      totalCap: 60,
      bgCap: 60,
    });
    expect(PER_MODEL_AI_LIMITS[DEFAULT_JUDGE_MODEL]).toEqual({
      totalCap: 20,
      bgCap: 20,
    });
    expect(UNKNOWN_MODEL_AI_LIMIT).toEqual({ totalCap: 10, bgCap: 5 });

    // Background is completely blocked from DeepSeek in per_model mode.
    expect(
      await reserveAiSlot(DB, {
        model: CARD_MODEL,
        lane: "background",
        nowMs: BASE_NOW,
      }),
    ).toBe(false);

    // Exhaust bge-m3 (60 bg slots) and llama (20 bg slots).
    for (let i = 0; i < 60; i++) {
      expect(
        await reserveAiSlot(DB, {
          model: EMBEDDING_MODEL,
          lane: "background",
          nowMs: BASE_NOW + i,
        }),
      ).toBe(true);
    }
    expect(
      await reserveAiSlot(DB, {
        model: EMBEDDING_MODEL,
        lane: "background",
        nowMs: BASE_NOW + 60,
      }),
    ).toBe(false);

    for (let i = 0; i < 20; i++) {
      expect(
        await reserveAiSlot(DB, {
          model: DEFAULT_JUDGE_MODEL,
          lane: "background",
          nowMs: BASE_NOW,
        }),
      ).toBe(true);
    }
    expect(
      await reserveAiSlot(DB, {
        model: DEFAULT_JUDGE_MODEL,
        lane: "background",
        nowMs: BASE_NOW,
      }),
    ).toBe(false);

    // DeepSeek still has all 18 live slots even with bge-m3 and llama saturated.
    for (let i = 0; i < 18; i++) {
      expect(
        await reserveAiSlot(DB, {
          model: CARD_MODEL,
          lane: "live",
          nowMs: BASE_NOW,
        }),
      ).toBe(true);
    }
    expect(
      await reserveAiSlot(DB, {
        model: CARD_MODEL,
        lane: "live",
        nowMs: BASE_NOW,
      }),
    ).toBe(false);

    // Rolling 60s expiry (created_at > now - 60_000) frees the slot at t + 60,000 ms.
    expect(
      await reserveAiSlot(DB, {
        model: EMBEDDING_MODEL,
        lane: "background",
        nowMs: BASE_NOW + AI_RATE_LIMIT_WINDOW_MS - 1,
      }),
    ).toBe(false);
    expect(
      await reserveAiSlot(DB, {
        model: EMBEDDING_MODEL,
        lane: "background",
        nowMs: BASE_NOW + AI_RATE_LIMIT_WINDOW_MS,
      }),
    ).toBe(true);

    // Unknown model fallback: 5 bg cap, 10 total cap (5 reserved for live).
    for (let i = 0; i < 5; i++) {
      expect(
        await reserveAiSlot(DB, {
          model: "@cf/unknown/model",
          lane: "background",
          nowMs: BASE_NOW,
        }),
      ).toBe(true);
    }
    expect(
      await reserveAiSlot(DB, {
        model: "@cf/unknown/model",
        lane: "background",
        nowMs: BASE_NOW,
      }),
    ).toBe(false);
    for (let i = 0; i < 5; i++) {
      expect(
        await reserveAiSlot(DB, {
          model: "@cf/unknown/model",
          lane: "live",
          nowMs: BASE_NOW,
        }),
      ).toBe(true);
    }
    expect(
      await reserveAiSlot(DB, {
        model: "@cf/unknown/model",
        lane: "live",
        nowMs: BASE_NOW,
      }),
    ).toBe(false);
  });

  it("enforces shared fallback mode keeping 10 slots permanently reserved for live", async () => {
    expect(SHARED_AI_LIMIT).toEqual({ totalCap: 20, bgCap: 10 });
    for (let i = 0; i < 10; i++) {
      expect(
        await reserveAiSlot(DB, {
          model: i % 2 === 0 ? EMBEDDING_MODEL : DEFAULT_JUDGE_MODEL,
          lane: "background",
          mode: "shared",
          nowMs: BASE_NOW,
        }),
      ).toBe(true);
    }
    // Background capped at 10 across all models combined.
    expect(
      await reserveAiSlot(DB, {
        model: EMBEDDING_MODEL,
        lane: "background",
        mode: "shared",
        nowMs: BASE_NOW,
      }),
    ).toBe(false);
    // Live still gets all 10 reserved slots across the shared budget.
    for (let i = 0; i < 10; i++) {
      expect(
        await reserveAiSlot(DB, {
          model: CARD_MODEL,
          lane: "live",
          mode: "shared",
          nowMs: BASE_NOW,
        }),
      ).toBe(true);
    }
    expect(
      await reserveAiSlot(DB, {
        model: CARD_MODEL,
        lane: "live",
        mode: "shared",
        nowMs: BASE_NOW,
      }),
    ).toBe(false);
    expect(
      await countRecentAiRequests(DB, { nowMs: BASE_NOW }),
    ).toBe(20);
  });

  it("archives pruned ai_rate_requests into ai_rate_history and aggregates metrics with legacy tables", async () => {
    await reserveAiSlot(DB, {
      model: CARD_MODEL,
      lane: "live",
      nowMs: BASE_NOW - 180_000,
    });
    await reserveAiSlot(DB, {
      model: CARD_MODEL,
      lane: "live",
      nowMs: BASE_NOW,
    });
    await reserveAiSlot(DB, {
      model: EMBEDDING_MODEL,
      lane: "background",
      nowMs: BASE_NOW - 180_000,
    });
    await reserveAiSlot(DB, {
      model: EMBEDDING_MODEL,
      lane: "background",
      nowMs: BASE_NOW,
    });
    await reserveAiSlot(DB, {
      model: DEFAULT_JUDGE_MODEL,
      lane: "background",
      nowMs: BASE_NOW,
    });
    await DB.batch([
      DB.prepare("INSERT INTO card_ai_requests(created_at) VALUES(?)").bind(
        BASE_NOW,
      ),
      DB.prepare(
        "INSERT INTO shadow_ai_requests(kind,created_at) VALUES('embed',?)",
      ).bind(BASE_NOW),
    ]);

    await pruneAiRateRequests(DB, BASE_NOW);
    expect(
      await DB.prepare("SELECT COUNT(*) AS n FROM ai_rate_history").first("n"),
    ).toBe(2);

    const metrics = await pipelineMetrics(DB, BASE_NOW);
    expect(metrics.card).toMatchObject({
      ai_calls_last_1m: 2,
      ai_calls_last_1h: 3,
    });
    expect(metrics.shadow).toMatchObject({
      ai_embed_calls_last_1m: 2,
      ai_judge_calls_last_1m: 1,
      ai_calls_last_1h: 4,
    });
  });

  it("counts unexpired legacy card and shadow rows toward admission in per_model mode without double-counting metrics", async () => {
    // 10 unexpired card_ai_requests + 2 expired rows leave 8 DeepSeek slots out of 18.
    const seedCard: D1PreparedStatement[] = [];
    for (let i = 0; i < 10; i++) {
      seedCard.push(
        DB.prepare("INSERT INTO card_ai_requests(created_at) VALUES(?)").bind(
          BASE_NOW - 1_000,
        ),
      );
    }
    seedCard.push(
      DB.prepare("INSERT INTO card_ai_requests(created_at) VALUES(?)").bind(
        BASE_NOW - AI_RATE_LIMIT_WINDOW_MS,
      ),
    );
    await DB.batch(seedCard);

    for (let i = 0; i < 8; i++) {
      expect(
        await reserveAiSlot(DB, {
          model: CARD_MODEL,
          lane: "live",
          nowMs: BASE_NOW,
        }),
      ).toBe(true);
    }
    expect(
      await reserveAiSlot(DB, {
        model: CARD_MODEL,
        lane: "live",
        nowMs: BASE_NOW,
      }),
    ).toBe(false);

    // 5 unexpired legacy embed rows leave 55 bge-m3 slots out of 60.
    const seedEmbed: D1PreparedStatement[] = [];
    for (let i = 0; i < 5; i++) {
      seedEmbed.push(
        DB.prepare(
          "INSERT INTO shadow_ai_requests(kind,created_at) VALUES('embed',?)",
        ).bind(BASE_NOW - 1_000),
      );
    }
    seedEmbed.push(
      DB.prepare(
        "INSERT INTO shadow_ai_requests(kind,created_at) VALUES('embed',?)",
      ).bind(BASE_NOW - AI_RATE_LIMIT_WINDOW_MS),
    );
    await DB.batch(seedEmbed);

    for (let i = 0; i < 55; i++) {
      expect(
        await reserveAiSlot(DB, {
          model: EMBEDDING_MODEL,
          lane: "background",
          nowMs: BASE_NOW,
        }),
      ).toBe(true);
    }
    expect(
      await reserveAiSlot(DB, {
        model: EMBEDDING_MODEL,
        lane: "background",
        nowMs: BASE_NOW,
      }),
    ).toBe(false);

    // 4 unexpired legacy judge rows leave 16 llama slots out of 20 and 1 unknown-model bg slot out of 5.
    const seedJudge: D1PreparedStatement[] = [];
    for (let i = 0; i < 4; i++) {
      seedJudge.push(
        DB.prepare(
          "INSERT INTO shadow_ai_requests(kind,created_at) VALUES('judge',?)",
        ).bind(BASE_NOW - 1_000),
      );
    }
    await DB.batch(seedJudge);

    for (let i = 0; i < 16; i++) {
      expect(
        await reserveAiSlot(DB, {
          model: DEFAULT_JUDGE_MODEL,
          lane: "background",
          nowMs: BASE_NOW,
        }),
      ).toBe(true);
    }
    expect(
      await reserveAiSlot(DB, {
        model: DEFAULT_JUDGE_MODEL,
        lane: "background",
        nowMs: BASE_NOW,
      }),
    ).toBe(false);

    expect(
      await reserveAiSlot(DB, {
        model: "@cf/custom/judge",
        lane: "background",
        nowMs: BASE_NOW,
      }),
    ).toBe(true);
    expect(
      await reserveAiSlot(DB, {
        model: "@cf/custom/judge",
        lane: "background",
        nowMs: BASE_NOW,
      }),
    ).toBe(false);

    // Verify metrics count each legacy and new reservation exactly once.
    // The 60s-old rows are excluded from 1m admission/counts but remain inside 1h.
    const metrics = await pipelineMetrics(DB, BASE_NOW);
    expect(metrics.card).toMatchObject({
      ai_calls_last_1m: 18,
      ai_calls_last_1h: 19,
    });
    expect(metrics.shadow).toMatchObject({
      ai_embed_calls_last_1m: 60,
      ai_judge_calls_last_1m: 21,
      ai_calls_last_1h: 82,
    });

    // Clear new DeepSeek rows and verify conservative judge accounting against CARD_MODEL too.
    await DB.prepare("DELETE FROM ai_rate_requests WHERE model = ?")
      .bind(CARD_MODEL)
      .run();
    // 10 card_ai_requests + 4 legacy judge rows = 14 used -> 4 DeepSeek slots left.
    for (let i = 0; i < 4; i++) {
      expect(
        await reserveAiSlot(DB, {
          model: CARD_MODEL,
          lane: "live",
          nowMs: BASE_NOW,
        }),
      ).toBe(true);
    }
    expect(
      await reserveAiSlot(DB, {
        model: CARD_MODEL,
        lane: "live",
        nowMs: BASE_NOW,
      }),
    ).toBe(false);
  });

  it("counts unexpired legacy card and shadow rows toward admission in shared mode without double-counting metrics", async () => {
    await DB.batch([
      // 3 unexpired live legacy card rows + 1 expired row.
      DB.prepare("INSERT INTO card_ai_requests(created_at) VALUES(?)").bind(
        BASE_NOW - 1_000,
      ),
      DB.prepare("INSERT INTO card_ai_requests(created_at) VALUES(?)").bind(
        BASE_NOW - 1_000,
      ),
      DB.prepare("INSERT INTO card_ai_requests(created_at) VALUES(?)").bind(
        BASE_NOW - 1_000,
      ),
      DB.prepare("INSERT INTO card_ai_requests(created_at) VALUES(?)").bind(
        BASE_NOW - AI_RATE_LIMIT_WINDOW_MS,
      ),
      // 4 unexpired embed + 2 unexpired judge = 6 legacy background rows + 1 expired row.
      DB.prepare(
        "INSERT INTO shadow_ai_requests(kind,created_at) VALUES('embed',?)",
      ).bind(BASE_NOW - 1_000),
      DB.prepare(
        "INSERT INTO shadow_ai_requests(kind,created_at) VALUES('embed',?)",
      ).bind(BASE_NOW - 1_000),
      DB.prepare(
        "INSERT INTO shadow_ai_requests(kind,created_at) VALUES('embed',?)",
      ).bind(BASE_NOW - 1_000),
      DB.prepare(
        "INSERT INTO shadow_ai_requests(kind,created_at) VALUES('embed',?)",
      ).bind(BASE_NOW - 1_000),
      DB.prepare(
        "INSERT INTO shadow_ai_requests(kind,created_at) VALUES('judge',?)",
      ).bind(BASE_NOW - 1_000),
      DB.prepare(
        "INSERT INTO shadow_ai_requests(kind,created_at) VALUES('judge',?)",
      ).bind(BASE_NOW - 1_000),
      DB.prepare(
        "INSERT INTO shadow_ai_requests(kind,created_at) VALUES('judge',?)",
      ).bind(BASE_NOW - AI_RATE_LIMIT_WINDOW_MS),
    ]);

    // 6 legacy background rows leave exactly 4 background slots out of bgCap=10.
    for (let i = 0; i < 4; i++) {
      expect(
        await reserveAiSlot(DB, {
          model: EMBEDDING_MODEL,
          lane: "background",
          mode: "shared",
          nowMs: BASE_NOW,
        }),
      ).toBe(true);
    }
    expect(
      await reserveAiSlot(DB, {
        model: DEFAULT_JUDGE_MODEL,
        lane: "background",
        mode: "shared",
        nowMs: BASE_NOW,
      }),
    ).toBe(false);

    // 3 legacy live + 10 total background = 13 used -> exactly 7 live slots left out of totalCap=20.
    for (let i = 0; i < 7; i++) {
      expect(
        await reserveAiSlot(DB, {
          model: CARD_MODEL,
          lane: "live",
          mode: "shared",
          nowMs: BASE_NOW,
        }),
      ).toBe(true);
    }
    expect(
      await reserveAiSlot(DB, {
        model: CARD_MODEL,
        lane: "live",
        mode: "shared",
        nowMs: BASE_NOW,
      }),
    ).toBe(false);

    const metrics = await pipelineMetrics(DB, BASE_NOW);
    expect(metrics.card).toMatchObject({
      ai_calls_last_1m: 10,
      ai_calls_last_1h: 11,
    });
    expect(metrics.shadow).toMatchObject({
      ai_embed_calls_last_1m: 8,
      ai_judge_calls_last_1m: 2,
      ai_calls_last_1h: 11,
    });
  });
});

describe("membership-writer and 2-phase story-writer", () => {
  it("guards membership writes with namespace lease, bumps cluster_ver, sets story_dirty, and enqueues story_materialize", async () => {
    await seedArticleAndCard("a1", "s1", BASE_NOW - 10_000, "Titular uno", "Hecho uno");
    await seedArticleAndCard("a2", "s2", BASE_NOW - 5_000, "Titular dos", "Hecho dos");

    const heldLease = pipelineLease(
      DB,
      "other-owner",
      membershipLeaseName("live"),
    );
    expect(await heldLease.acquire()).toBe(true);
    try {
      const blocked = await commitMembershipChange(DB, {
        namespace: "live",
        clusters: [{ clusterId: "c1", isNew: true }],
        nowMs: BASE_NOW,
        writes: () => [
          DB.prepare(
            "INSERT INTO shadow_clusters(id,status,lead_article_id,first_published_at,last_published_at,last_new_fact_at,card_count,independent_outlet_count,rank_score,created_at,updated_at) VALUES('c1','active','a1',?,?,?,1,1,1.0,?,?)",
          ).bind(BASE_NOW - 10_000, BASE_NOW - 10_000, BASE_NOW - 10_000, BASE_NOW, BASE_NOW),
        ],
      });
      expect(blocked).toEqual({ ok: false, reason: "lease" });
    } finally {
      await heldLease.release();
    }

    // Create singleton cluster c1 via membership writer (cluster_ver = 1, story_dirty = 1).
    const created = await commitMembershipChange(DB, {
      namespace: "live",
      clusters: [{ clusterId: "c1", isNew: true, sortKey: BASE_NOW - 10_000 }],
      nowMs: BASE_NOW,
      writes: () => [
        DB.prepare(
          "INSERT INTO shadow_clusters(id,status,lead_article_id,first_published_at,last_published_at,last_new_fact_at,card_count,independent_outlet_count,rank_score,created_at,updated_at) VALUES('c1','active','a1',?,?,?,1,1,1.0,?,?)",
        ).bind(BASE_NOW - 10_000, BASE_NOW - 10_000, BASE_NOW - 10_000, BASE_NOW, BASE_NOW),
        DB.prepare(
          "INSERT INTO shadow_cluster_members(article_id,cluster_id,assigned_by,is_syndicated_copy,new_facts_json,new_fact_count,assigned_at) VALUES('a1','c1','singleton',0,'[]',1,?)",
        ).bind(BASE_NOW),
      ],
    });
    expect(created.ok).toBe(true);
    if (created.ok) expect(created.versions.get("c1")).toBe(1);
    expect(
      await DB.prepare(
        "SELECT cluster_ver, story_dirty FROM shadow_clusters WHERE id='c1'",
      ).first(),
    ).toEqual({ cluster_ver: 1, story_dirty: 1 });
    expect(
      await DB.prepare(
        "SELECT namespace, stage, subject_id, input_revision, algo_version, status FROM stage_jobs",
      ).first(),
    ).toEqual({
      namespace: "live",
      stage: STORY_MATERIALIZE_STAGE,
      subject_id: "c1",
      input_revision: "1",
      algo_version: STORY_ALGO_VERSION,
      status: "pending",
    });

    // Safe reader returns null while dirty.
    expect(await readMaterializedStory(DB, "live", "c1")).toBeNull();

    // Phase A reads snapshot v1; concurrent membership change bumps cluster_ver to 2.
    const [jobV1] = await claimDueJobs(DB, {
      namespace: "live",
      stage: STORY_MATERIALIZE_STAGE,
      limit: 1,
      leaseTtlMs: 30_000,
      nowMs: BASE_NOW,
    });
    const staleSnap = await readStorySnapshot(DB, "live", "c1", BASE_NOW);
    expect(staleSnap?.clusterVer).toBe(1);

    const updated = await commitMembershipChange(DB, {
      namespace: "live",
      clusters: [{ clusterId: "c1", sortKey: BASE_NOW - 5_000 }],
      nowMs: BASE_NOW + 1_000,
      writes: () => [
        DB.prepare(
          "UPDATE shadow_clusters SET last_published_at=?, last_new_fact_at=?, card_count=2, independent_outlet_count=2 WHERE id='c1'",
        ).bind(BASE_NOW - 5_000, BASE_NOW - 5_000),
        DB.prepare(
          "INSERT INTO shadow_cluster_members(article_id,cluster_id,assigned_by,is_syndicated_copy,new_facts_json,new_fact_count,assigned_at) VALUES('a2','c1','event',0,'[]',1,?)",
        ).bind(BASE_NOW + 1_000),
      ],
    });
    expect(updated.ok).toBe(true);
    if (updated.ok) expect(updated.versions.get("c1")).toBe(2);

    // Phase B with stale v1 snapshot must be rejected by guardrail without writing stories or clearing story_dirty.
    const staleCommit = await commitStorySnapshot(DB, staleSnap!, {
      job: { key: jobKeyFromRow(jobV1), claimToken: jobV1.claim_token! },
      nowMs: BASE_NOW + 1_100,
    });
    expect(staleCommit).toEqual({ ok: false, reason: "stale" });
    expect(
      await DB.prepare("SELECT * FROM stories WHERE cluster_id='c1'").first(),
    ).toBeNull();
    expect(
      await DB.prepare(
        "SELECT story_dirty, cluster_ver FROM shadow_clusters WHERE id='c1'",
      ).first(),
    ).toEqual({ story_dirty: 1, cluster_ver: 2 });
    expect(
      await DB.prepare(
        "SELECT status FROM stage_jobs WHERE subject_id='c1' AND input_revision='1'",
      ).first("status"),
    ).toBe("leased");

    // Materialize v2 cleanly and verify readMaterializedStory serves the 2-outlet story.
    const claimed = await claimDueJobs(DB, {
      namespace: "live",
      stage: STORY_MATERIALIZE_STAGE,
      limit: 5,
      leaseTtlMs: 30_000,
      nowMs: BASE_NOW + 1_200,
    });
    const jobV2 = claimed.find((j) => j.input_revision === "2")!;
    const matV2 = await materializeStory(DB, {
      namespace: "live",
      clusterId: "c1",
      job: { key: jobKeyFromRow(jobV2), claimToken: jobV2.claim_token! },
      nowMs: BASE_NOW + 1_200,
    });
    expect(matV2).toEqual({ ok: true, status: "live", clusterVer: 2 });

    const served = await readMaterializedStory(DB, "live", "c1");
    expect(served).not.toBeNull();
    expect(served?.clusterVer).toBe(2);
    expect(served?.independentOutlets).toBe(2);

    // Marking story_dirty = 1 or bumping cluster_ver forces readMaterializedStory to return null.
    await DB.prepare(
      "UPDATE shadow_clusters SET story_dirty=1 WHERE id='c1'",
    ).run();
    expect(await readMaterializedStory(DB, "live", "c1")).toBeNull();
    await DB.prepare(
      "UPDATE shadow_clusters SET story_dirty=0, cluster_ver=3 WHERE id='c1'",
    ).run();
    expect(await readMaterializedStory(DB, "live", "c1")).toBeNull();

    // Merging cluster transitions materialized story to status='deleted'.
    await DB.prepare(
      "UPDATE shadow_clusters SET status='merged', story_dirty=1 WHERE id='c1'",
    ).run();
    const deletedRes = await materializeStory(DB, {
      namespace: "live",
      clusterId: "c1",
      nowMs: BASE_NOW + 2_000,
    });
    expect(deletedRes).toEqual({ ok: true, status: "deleted", clusterVer: 3 });
    expect(await readMaterializedStory(DB, "live", "c1")).toBeNull();
    expect(
      await DB.prepare("SELECT status FROM stories WHERE cluster_id='c1'").first(
        "status",
      ),
    ).toBe("deleted");
  });

  it("isolates replay namespaces in namespace_clusters without touching shadow_clusters", async () => {
    await seedArticleAndCard("r1", "s1", BASE_NOW, "Nota replay", "Hecho replay");
    const res = await commitMembershipChange(DB, {
      namespace: "replay-v2",
      clusters: [{ clusterId: "rc1", isNew: true }],
      nowMs: BASE_NOW,
      writes: () => [
        DB.prepare(
          "INSERT INTO namespace_clusters(namespace,id,status,lead_article_id,first_published_at,last_published_at,last_new_fact_at,card_count,independent_outlet_count,rank_score,created_at,updated_at) VALUES('replay-v2','rc1','active','r1',?,?,?,1,1,1.0,?,?)",
        ).bind(BASE_NOW, BASE_NOW, BASE_NOW, BASE_NOW, BASE_NOW),
        DB.prepare(
          "INSERT INTO namespace_cluster_members(namespace,article_id,cluster_id,assigned_by,is_syndicated_copy,new_facts_json,new_fact_count,assigned_at) VALUES('replay-v2','r1','rc1','singleton',0,'[]',1,?)",
        ).bind(BASE_NOW),
      ],
    });
    expect(res.ok).toBe(true);
    expect(
      await DB.prepare("SELECT COUNT(*) AS n FROM shadow_clusters").first("n"),
    ).toBe(0);
    expect(
      await materializeStory(DB, {
        namespace: "replay-v2",
        clusterId: "rc1",
        nowMs: BASE_NOW,
      }),
    ).toEqual({ ok: true, status: "live", clusterVer: 1 });
    expect((await readMaterializedStory(DB, "replay-v2", "rc1"))?.clusterId).toBe(
      "rc1",
    );
    expect(await readMaterializedStory(DB, "live", "rc1")).toBeNull();
  });

  it("rejects wrong-subject/key job bindings and explicitly skips jobs superseded before Phase A", async () => {
    await seedArticleAndCard("sa1", "s1", BASE_NOW - 10_000, "Historia A", "Hecho A");
    await seedArticleAndCard("sb1", "s2", BASE_NOW - 9_000, "Historia B", "Hecho B");
    await seedArticleAndCard("sa2", "s2", BASE_NOW - 8_000, "Historia A2", "Hecho A2");

    await commitMembershipChange(DB, {
      namespace: "live",
      clusters: [{ clusterId: "A", isNew: true }],
      nowMs: BASE_NOW,
      writes: () => [
        DB.prepare(
          "INSERT INTO shadow_clusters(id,status,lead_article_id,first_published_at,last_published_at,last_new_fact_at,card_count,independent_outlet_count,rank_score,created_at,updated_at) VALUES('A','active','sa1',?,?,?,1,1,1.0,?,?)",
        ).bind(BASE_NOW - 10_000, BASE_NOW - 10_000, BASE_NOW - 10_000, BASE_NOW, BASE_NOW),
        DB.prepare(
          "INSERT INTO shadow_cluster_members(article_id,cluster_id,assigned_by,is_syndicated_copy,new_facts_json,new_fact_count,assigned_at) VALUES('sa1','A','singleton',0,'[]',1,?)",
        ).bind(BASE_NOW),
      ],
    });
    await commitMembershipChange(DB, {
      namespace: "live",
      clusters: [{ clusterId: "B", isNew: true }],
      nowMs: BASE_NOW + 100,
      writes: () => [
        DB.prepare(
          "INSERT INTO shadow_clusters(id,status,lead_article_id,first_published_at,last_published_at,last_new_fact_at,card_count,independent_outlet_count,rank_score,created_at,updated_at) VALUES('B','active','sb1',?,?,?,1,1,1.0,?,?)",
        ).bind(BASE_NOW - 9_000, BASE_NOW - 9_000, BASE_NOW - 9_000, BASE_NOW, BASE_NOW),
        DB.prepare(
          "INSERT INTO shadow_cluster_members(article_id,cluster_id,assigned_by,is_syndicated_copy,new_facts_json,new_fact_count,assigned_at) VALUES('sb1','B','singleton',0,'[]',1,?)",
        ).bind(BASE_NOW),
      ],
    });

    const claimedJobs = await claimDueJobs(DB, {
      namespace: "live",
      stage: STORY_MATERIALIZE_STAGE,
      limit: 5,
      leaseTtlMs: 30_000,
      nowMs: BASE_NOW + 200,
    });
    const jobA1 = claimedJobs.find(
      (j) => j.subject_id === "A" && j.input_revision === "1",
    )!;
    const snapB = await readStorySnapshot(DB, "live", "B", BASE_NOW + 200);

    // Claim for A@1 must NOT commit snapshot for B@1.
    expect(
      await commitStorySnapshot(DB, snapB!, {
        job: { key: jobKeyFromRow(jobA1), claimToken: jobA1.claim_token! },
        nowMs: BASE_NOW + 200,
      }),
    ).toEqual({ ok: false, reason: "mismatch" });
    expect(
      await DB.prepare("SELECT * FROM stories WHERE cluster_id='B'").first(),
    ).toBeNull();
    expect(
      await DB.prepare(
        "SELECT status, output_ref FROM stage_jobs WHERE subject_id='A' AND input_revision='1'",
      ).first(),
    ).toEqual({ status: "leased", output_ref: null });

    // Wrong stage, namespace, algoVersion, or future/non-canonical inputRevision must also fail closed.
    const snapA1 = await readStorySnapshot(DB, "live", "A", BASE_NOW + 200);
    for (const badKey of [
      { ...jobKeyFromRow(jobA1), namespace: "other" },
      { ...jobKeyFromRow(jobA1), stage: "embed" },
      { ...jobKeyFromRow(jobA1), algoVersion: "story-v0" },
      { ...jobKeyFromRow(jobA1), inputRevision: "99" },
      { ...jobKeyFromRow(jobA1), inputRevision: "01" },
    ]) {
      expect(
        await commitStorySnapshot(DB, snapA1!, {
          job: { key: badKey, claimToken: jobA1.claim_token! },
          nowMs: BASE_NOW + 200,
        }),
      ).toEqual({ ok: false, reason: "mismatch" });
    }

    // Advance A to v2 BEFORE Phase A runs under the v1 claim -> v1 job becomes 'skipped'.
    await commitMembershipChange(DB, {
      namespace: "live",
      clusters: [{ clusterId: "A" }],
      nowMs: BASE_NOW + 300,
      writes: () => [
        DB.prepare(
          "UPDATE shadow_clusters SET card_count=2, independent_outlet_count=2 WHERE id='A'",
        ),
        DB.prepare(
          "INSERT INTO shadow_cluster_members(article_id,cluster_id,assigned_by,is_syndicated_copy,new_facts_json,new_fact_count,assigned_at) VALUES('sa2','A','event',0,'[]',1,?)",
        ).bind(BASE_NOW + 300),
      ],
    });

    expect(
      await materializeStory(DB, {
        namespace: "live",
        clusterId: "A",
        job: { key: jobKeyFromRow(jobA1), claimToken: jobA1.claim_token! },
        nowMs: BASE_NOW + 400,
      }),
    ).toEqual({ ok: false, reason: "superseded" });
    expect(
      await DB.prepare("SELECT * FROM stories WHERE cluster_id='A'").first(),
    ).toBeNull();
    expect(
      await DB.prepare(
        "SELECT story_dirty, cluster_ver FROM shadow_clusters WHERE id='A'",
      ).first(),
    ).toEqual({ story_dirty: 1, cluster_ver: 2 });
    expect(
      await DB.prepare(
        "SELECT status, claim_token, lease_until, output_ref FROM stage_jobs WHERE subject_id='A' AND input_revision='1'",
      ).first(),
    ).toEqual({
      status: "skipped",
      claim_token: null,
      lease_until: 0,
      output_ref: "superseded:story:live:A:v2",
    });

    // The v2 job can now materialize cleanly.
    const [jobA2] = await claimDueJobs(DB, {
      namespace: "live",
      stage: STORY_MATERIALIZE_STAGE,
      limit: 5,
      leaseTtlMs: 30_000,
      nowMs: BASE_NOW + 500,
    });
    expect(jobA2.subject_id).toBe("A");
    expect(jobA2.input_revision).toBe("2");
    expect(
      await materializeStory(DB, {
        namespace: "live",
        clusterId: "A",
        job: { key: jobKeyFromRow(jobA2), claimToken: jobA2.claim_token! },
        nowMs: BASE_NOW + 500,
      }),
    ).toEqual({ ok: true, status: "live", clusterVer: 2 });
  });
});

describe("namespace flip guard and stage registry", () => {
  it("compares flip against the authoritative durable log head and blocks stale arguments after late arrivals", async () => {
    for (let i = 1; i <= 5; i++) {
      await DB.prepare(
        "INSERT INTO articles(id,source_id,url,normalized_url,url_hash,title,published_at,fetched_at) VALUES(?,'s1',?,?,?,?,?,?)",
      )
        .bind(
          `art-${i}`,
          `https://uno.example/art-${i}`,
          `https://uno.example/art-${i}`,
          `h-art-${i}`,
          `Nota ${i}`,
          BASE_NOW + i,
          BASE_NOW + i,
        )
        .run();
    }
    // Duplicate URL (ON CONFLICT DO NOTHING) must not advance the log head.
    await DB.prepare(
      "INSERT INTO articles(id,source_id,url,normalized_url,url_hash,title,published_at,fetched_at) VALUES('art-dup','s1','https://uno.example/art-1','https://uno.example/art-1','h-art-1','Dup',?,?) ON CONFLICT(url_hash) DO NOTHING",
    )
      .bind(BASE_NOW + 1, BASE_NOW + 1)
      .run();

    expect(await getLogHead(DB)).toEqual({ articleCount: 5, headSeq: 5 });
    expect(await getActiveNamespace(DB)).toBe("live");
    expect(await startNamespace(DB, "v2", 5, BASE_NOW)).toBe(true);
    expect(await startNamespace(DB, "v2", 99, BASE_NOW)).toBe(false);

    // Partial progress rejected.
    await recordNamespaceProgress(DB, "v2", 5, 4, BASE_NOW + 10);
    expect(await flipNamespace(DB, "v2", 5, 5, BASE_NOW + 20)).toBe(false);
    expect(await getActiveNamespace(DB)).toBe("live");

    // Matching counts and watermark, pending job blocks flip.
    await recordNamespaceProgress(DB, "v2", 5, 5, BASE_NOW + 30);
    await enqueueJob(
      DB,
      {
        namespace: "v2",
        stage: "story_materialize",
        subjectId: "c1",
        inputRevision: "1",
        algoVersion: "story-v1",
        sortKey: 1,
      },
      BASE_NOW + 40,
    );
    expect(await flipNamespace(DB, "v2", 5, 5, BASE_NOW + 50)).toBe(false);
    expect(await getActiveNamespace(DB)).toBe("live");

    // Complete job so target queue has zero unresolved rows (only 'done').
    const [job] = await claimDueJobs(DB, {
      namespace: "v2",
      stage: "story_materialize",
      limit: 1,
      leaseTtlMs: 30_000,
      nowMs: BASE_NOW + 60,
    });
    expect(
      await completeJob(DB, {
        key: jobKeyFromRow(job),
        claimToken: job.claim_token!,
        nowMs: BASE_NOW + 70,
      }),
    ).toBe(true);

    // Capture caller arguments before a late 6th article arrives with NO target stage_jobs created.
    const captured = await getLogHead(DB);
    expect(captured).toEqual({ articleCount: 5, headSeq: 5 });

    await DB.prepare(
      "INSERT INTO articles(id,source_id,url,normalized_url,url_hash,title,published_at,fetched_at) VALUES('art-6','s1','https://uno.example/art-6','https://uno.example/art-6','h-art-6','Nota 6',?,?)",
    )
      .bind(BASE_NOW + 80, BASE_NOW + 80)
      .run();

    expect(
      await flipNamespace(
        DB,
        "v2",
        captured!.articleCount,
        captured!.headSeq,
        BASE_NOW + 90,
      ),
    ).toBe(false);
    expect(await getActiveNamespace(DB)).toBe("live");

    // Catch up to 6, then insert+delete a 7th article (ABA: article_count stays 6 while head_seq advances to 8).
    await recordNamespaceProgress(DB, "v2", 6, 6, BASE_NOW + 100, 6);
    await DB.prepare(
      "INSERT INTO articles(id,source_id,url,normalized_url,url_hash,title,published_at,fetched_at) VALUES('art-7','s1','https://uno.example/art-7','https://uno.example/art-7','h-art-7','Nota 7',?,?)",
    )
      .bind(BASE_NOW + 105, BASE_NOW + 105)
      .run();
    await DB.prepare("DELETE FROM articles WHERE id='art-7'").run();
    expect(await getLogHead(DB)).toEqual({ articleCount: 6, headSeq: 8 });
    expect(await flipNamespace(DB, "v2", 6, 6, BASE_NOW + 110)).toBe(false);
    expect(await getActiveNamespace(DB)).toBe("live");

    // Watermark mismatch rejected.
    await recordNamespaceProgress(DB, "v2", 6, 6, BASE_NOW + 115, 8);
    expect(await flipNamespace(DB, "v2", 6, 7, BASE_NOW + 120)).toBe(false);
    expect(await getActiveNamespace(DB)).toBe("live");

    // Once built, checked, and watermark all match the durable log head -> flip succeeds atomically.
    expect(await flipNamespace(DB, "v2", 6, 8, BASE_NOW + 130)).toBe(true);
    expect(await getActiveNamespace(DB)).toBe("v2");
    expect(
      await DB.prepare(
        "SELECT status FROM pipeline_namespaces WHERE namespace='live'",
      ).first("status"),
    ).toBe("retired");
  });

  it("registers stages uniquely in StageRegistry", () => {
    const def = {
      stage: "story_materialize",
      algoVersion: "story-v1",
      leaseTtlMs: 30_000,
      maxRetries: 3,
      baseBackoffMs: 60_000,
      batchSize: 10,
      run: async () => ({ status: "done" as const }),
    };
    const registry = createStageRegistry([def]);
    expect(registry.get("story_materialize")).toBe(def);
    expect(() => createStageRegistry([def, def])).toThrow(/Duplicate stage/);
  });
});

describe("live story migration", () => {
  it("respects deadlines, retries failed materialization and isolates the DLQ", async () => {
    await seedArticleAndCard("bad", "s1", BASE_NOW, "Titular", "Hecho");
    await DB.batch([
      DB.prepare(`INSERT INTO shadow_clusters(id,status,lead_article_id,first_published_at,last_published_at,last_new_fact_at,rank_score,created_at,updated_at)
        VALUES('broken','active','bad',0,0,0,1,0,0)`),
      DB.prepare(`INSERT INTO shadow_cluster_members(article_id,cluster_id,assigned_by,assigned_at)
        VALUES('bad','broken','singleton',0)`),
    ]);
    await stories.drainStoryMaterialization(DB, { deadlineMs: Date.now() - 1 });
    expect(
      await DB.prepare("SELECT count(*) AS n FROM stage_jobs").first("n"),
    ).toBe(0);
    await DB.prepare(
      `CREATE TRIGGER reject_snapshot BEFORE INSERT ON stories
      BEGIN SELECT RAISE(ABORT, 'snapshot failure'); END`,
    ).run();
    try {
      for (const elapsed of [0, 1, 60_000, 180_000, 500_000]) {
        await stories.drainStoryMaterialization(DB, {
          nowMs: BASE_NOW + elapsed,
        });
        if (elapsed === 1) {
          expect(
            await DB.prepare("SELECT attempts,status FROM stage_jobs").first(),
          ).toEqual({ attempts: 1, status: "pending" });
        }
      }
      expect((await pipelineMetrics(DB)).stories).toEqual({
        pending_jobs: 0,
        dirty_clusters: 1,
        materialized_live: 0,
        dlq_jobs: 1,
      });
    } finally {
      await DB.prepare("DROP TRIGGER reject_snapshot").run();
    }
  });

  it("versions shadow assignments and catches up dirty revisions on idle ticks", async () => {
    const now = Date.now();
    const env = { DB, AI: {} as Ai };
    const state = () =>
      DB.prepare(
        "SELECT cluster_ver, story_dirty, card_count FROM shadow_clusters",
      ).first();
    const seed = (id: string, source: string, at: number) =>
      seedArticleAndCard(
        id,
        source,
        at,
        "El Congreso aprobó el presupuesto",
        "El Congreso aprobó el presupuesto nacional.",
      );
    await seed("first", "s1", now - 2000);
    expect(await shadowCluster(env)).toMatchObject({ assigned: 1 });
    expect(await state()).toEqual({
      cluster_ver: 1,
      story_dirty: 0,
      card_count: 1,
    });
    await seed("second", "s2", now - 1000);
    // Simulate running out of time after the guarded assignment batch.
    vi.spyOn(stories, "drainStoryMaterialization").mockResolvedValueOnce(
      undefined,
    );
    expect(await shadowCluster(env)).toMatchObject({ assigned: 1 });
    expect(await state()).toEqual({
      cluster_ver: 2,
      story_dirty: 1,
      card_count: 2,
    });
    await shadowCluster(env);
    expect(await state()).toEqual({
      cluster_ver: 2,
      story_dirty: 0,
      card_count: 2,
    });
    expect(
      (
        await DB.prepare(
          "SELECT input_revision,status FROM stage_jobs WHERE stage='story_materialize' ORDER BY input_revision",
        ).all()
      ).results,
    ).toEqual([
      { input_revision: "1", status: "done" },
      { input_revision: "2", status: "done" },
    ]);
  });

  it("uses the assembled primary category for timestamp ties and novelty fallbacks", async () => {
    await seedArticleAndCard("a", "s1", BASE_NOW, "Primero", "Hecho uno");
    await seedArticleAndCard("b", "s2", BASE_NOW, "Segundo", "Hecho dos");
    await DB.batch([
      DB.prepare("UPDATE article_cards SET card=json_set(card,'$.category','Política') WHERE article_id='b'"),
      DB.prepare(`INSERT INTO shadow_clusters(id,status,lead_article_id,first_published_at,last_published_at,last_new_fact_at,card_count,independent_outlet_count,rank_score,created_at,updated_at)
        VALUES('tie','active','a',0,?,?,2,2,1,0,0)`).bind(BASE_NOW, BASE_NOW),
      DB.prepare(`INSERT INTO shadow_cluster_members(article_id,cluster_id,assigned_by,new_fact_count,assigned_at)
        VALUES ('a','tie','singleton',1,0),('b','tie','event',2,0)`),
    ]);
    const check = async (id: string, category: string) => {
      const store = cardStore(DB);
      const { cards } = await store.page({ limit: 1 });
      expect(cards[0]).toMatchObject({ kind: "story", primary: { id, category } });
      expect((await store.page({ limit: 1, categories: [category] })).cards).toEqual(cards);
      const other = category === "Política" ? "Economía" : "Política";
      expect((await store.page({ limit: 1, categories: [other] })).total).toBe(0);
    };
    await check("b", "Política");
    await DB.prepare("UPDATE shadow_cluster_members SET new_fact_count=1").run();
    await check("a", "Economía");
    await DB.prepare("UPDATE shadow_cluster_members SET new_fact_count=0").run();
    await DB.prepare("UPDATE articles SET published_at=published_at-1 WHERE id='a'").run();
    await check("b", "Política");
    await DB.prepare("UPDATE shadow_clusters SET last_new_fact_at=0").run();
    await check("a", "Economía");
  });

  it("backfills multi-outlet stories first and fences page hits by revision, timestamp and visible members", async () => {
    await seedArticleAndCard("one", "s1", BASE_NOW - 1, "Primero", "Hecho uno");
    await seedArticleAndCard("two", "s2", BASE_NOW, "Segundo", "Hecho dos");
    await seedArticleAndCard("three", "s1", BASE_NOW + 1, "Otro", "Hecho tres");
    await DB.batch([
      DB.prepare(
        `INSERT INTO shadow_clusters(id,status,lead_article_id,first_published_at,last_published_at,last_new_fact_at,card_count,independent_outlet_count,rank_score,created_at,updated_at)
        VALUES('pair','active','one',0,?,?,2,2,1,0,0),('solo','active','three',0,?,?,1,1,1,0,0)`,
      ).bind(BASE_NOW, BASE_NOW, BASE_NOW + 1, BASE_NOW + 1),
      DB.prepare(`INSERT INTO shadow_cluster_members(article_id,cluster_id,assigned_by,new_fact_count,assigned_at)
        VALUES ('one','pair','singleton',1,0),('two','pair','event',1,0),('three','solo','singleton',1,0)`),
    ]);
    // The searchable member is older and has a different category from the primary.
    await DB.prepare(
      "UPDATE article_cards SET card=json_set(card,'$.category','Política') WHERE article_id='one'",
    ).run();
    const page = (category = "Economía") =>
      cardStore(DB).page({ limit: 1, categories: [category], q: "primero" });
    expect((await page("Política")).total).toBe(0);
    const baseline = await page();
    expect(baseline.cards[0]).toMatchObject({ kind: "story" });
    await stories.drainStoryMaterialization(DB, { limit: 1 });
    expect(await readMaterializedStory(DB, "live", "pair")).toBeTruthy();
    expect((await page("Política")).total).toBe(0);
    // Only the primary timestamp lies inside this rolling window.
    const clock = vi.spyOn(Date, "now").mockReturnValue(BASE_NOW + 6 * 3600000);
    try {
      const recent = await cardStore(DB).page({
        limit: 1, categories: ["Economía"], periodo: "6h", q: "primero",
      });
      expect(recent.cards).toEqual(baseline.cards);
    } finally {
      clock.mockRestore();
    }
    expect(await page()).toEqual(baseline);
    expect((await pipelineMetrics(DB)).stories).toEqual({
      pending_jobs: 0,
      dirty_clusters: 1,
      materialized_live: 1,
      dlq_jobs: 0,
    });
    await DB.prepare("DELETE FROM shadow_card_vectors").run();
    // The snapshot retains vector-backed corroboration after vector retention.
    expect(await page()).toEqual(baseline);
    await DB.prepare("UPDATE shadow_clusters SET story_dirty=1").run();
    const fallback = await page();
    expect(fallback.cards[0]).toMatchObject({ kind: "story", confirmed: [] });
    expect(fallback).not.toEqual(baseline);
    await DB.prepare(
      "UPDATE shadow_clusters SET story_dirty=0,cluster_ver=1 WHERE id='pair'",
    ).run();
    expect(await page()).toEqual(fallback);
    await DB.prepare(
      "UPDATE stories SET cluster_ver=1, updated_at=updated_at-1",
    ).run();
    expect(await page()).toEqual(fallback);
    await DB.prepare("UPDATE stories SET updated_at=updated_at+1").run();
    await DB.prepare(
      "UPDATE article_cards SET card=json_set(card,'$.facts',json('[]')) WHERE article_id='one'",
    ).run();
    const filtered = await cardStore(DB).page({ limit: 1, q: "segundo" });
    expect(filtered.cards[0]).toMatchObject({ id: "two" });
    expect(
      JSON.parse((await readStorySnapshot(DB, "live", "pair"))!.payloadJson),
    ).toEqual(filtered.cards[0]);
  });

  it("refreshes stale rank_score without bumping cluster_ver, dirtying stories, or enqueuing jobs", async () => {
    const now = BASE_NOW + 6 * 3_600_000;
    const lastNewFactAt = now - 2 * 3_600_000;
    const staleUpdatedAt = now - RANK_REFRESH_INTERVAL_MS - 1_000;
    await seedArticleAndCard("rk1", "s1", lastNewFactAt, "Titular rank", "Hecho rank");
    await DB.batch([
      DB.prepare(
        `INSERT INTO shadow_clusters(id,status,lead_article_id,first_published_at,last_published_at,last_new_fact_at,card_count,independent_outlet_count,rank_score,cluster_ver,story_dirty,created_at,updated_at)
         VALUES('rk-cluster','active','rk1',?,?,?,1,1,9.9,3,0,?,?)`,
      ).bind(lastNewFactAt, lastNewFactAt, lastNewFactAt, lastNewFactAt, staleUpdatedAt),
      DB.prepare(
        `INSERT INTO shadow_cluster_members(article_id,cluster_id,assigned_by,new_fact_count,assigned_at)
         VALUES('rk1','rk-cluster','singleton',1,?)`,
      ).bind(lastNewFactAt),
      DB.prepare(
        `INSERT INTO stories(namespace,cluster_id,cluster_ver,status,payload_json,confirmed_count,independent_outlets,rank_score,updated_at)
         VALUES('live','rk-cluster',3,'live',?,0,1,9.9,?)`,
      ).bind(sampleCard("Titular rank", "Hecho rank"), lastNewFactAt),
    ]);

    const lease = pipelineLease(DB, "rank-worker", SHADOW_LEASE_NAME);
    expect(await lease.acquire()).toBe(true);
    try {
      const refreshed = await refreshStaleClusterRanks(
        lease,
        DB,
        now,
        Date.now() + 10_000,
      );
      expect(refreshed).toBe(1);
    } finally {
      await lease.release();
    }

    const expectedRank = computeRankScore(1, lastNewFactAt, now);
    const row = await DB.prepare(
      "SELECT rank_score, updated_at, cluster_ver, story_dirty FROM shadow_clusters WHERE id='rk-cluster'",
    ).first<{
      rank_score: number;
      updated_at: number;
      cluster_ver: number;
      story_dirty: number;
    }>();
    expect(row).not.toBeNull();
    expect(row!.rank_score).toBeCloseTo(expectedRank, 6);
    expect(row!.rank_score).toBeLessThan(9.9);
    expect(row!.updated_at).toBe(now);
    expect(row!.cluster_ver).toBe(3);
    expect(row!.story_dirty).toBe(0);
    expect(
      await DB.prepare(
        "SELECT count(*) AS n FROM stage_jobs WHERE stage=?",
      )
        .bind(STORY_MATERIALIZE_STAGE)
        .first("n"),
    ).toBe(0);
    const served = await readMaterializedStory(DB, "live", "rk-cluster");
    expect(served?.clusterVer).toBe(3);
  });

  it("skips pending superseded story jobs without touching leased or malformed jobs and still materializes current revision", async () => {
    const now = BASE_NOW;
    await seedArticleAndCard("sup1", "s1", now, "Titular vigente", "Hecho vigente");
    await seedArticleAndCard("sup2", "s2", now, "Titular raro", "Hecho raro");
    await DB.batch([
      DB.prepare(
        `INSERT INTO shadow_clusters(id,status,lead_article_id,first_published_at,last_published_at,last_new_fact_at,card_count,independent_outlet_count,rank_score,cluster_ver,story_dirty,created_at,updated_at)
         VALUES('sup-c','active','sup1',?,?,?,1,1,1.0,4,1,?,?),
               ('sup-bad','active','sup2',?,?,?,1,1,1.0,2,0,?,?)`,
      ).bind(now, now, now, now, now, now, now, now, now, now),
      DB.prepare(
        `INSERT INTO shadow_cluster_members(article_id,cluster_id,assigned_by,new_fact_count,assigned_at)
         VALUES('sup1','sup-c','singleton',1,?),
               ('sup2','sup-bad','singleton',1,?)`,
      ).bind(now, now),
      // Pending due superseded revision, pending retrying superseded revision,
      // leased superseded revision (must never be touched), and current revision.
      DB.prepare(
        `INSERT INTO stage_jobs(namespace,stage,subject_id,input_revision,algo_version,status,sort_key,priority,attempts,next_retry_at,claim_token,lease_until,last_error,created_at,updated_at)
         VALUES('live',?,'sup-c','1',?,'pending',?,0,1,?,NULL,0,'prev err',?,?),
               ('live',?,'sup-c','2',?,'pending',?,0,0,0,NULL,0,NULL,?,?),
               ('live',?,'sup-c','3',?,'leased',?,0,0,0,'tok-3',?,NULL,?,?),
               ('live',?,'sup-c','4',?,'pending',?,0,0,0,NULL,0,NULL,?,?),
               ('live',?,'sup-bad','abc',?,'pending',?,0,0,0,NULL,0,NULL,?,?)`,
      ).bind(
        STORY_MATERIALIZE_STAGE, STORY_ALGO_VERSION, -now, now + 60_000, now, now,
        STORY_MATERIALIZE_STAGE, STORY_ALGO_VERSION, -now, now, now,
        STORY_MATERIALIZE_STAGE, STORY_ALGO_VERSION, -now, now + 60_000, now, now,
        STORY_MATERIALIZE_STAGE, STORY_ALGO_VERSION, -now, now, now,
        STORY_MATERIALIZE_STAGE, STORY_ALGO_VERSION, -now, now, now,
      ),
    ]);

    const summary = await stories.drainStoryMaterializationWithSummary(DB, {
      nowMs: now,
    });
    expect(summary).toMatchObject({
      stage: STORY_MATERIALIZE_STAGE,
      seeded: 0,
      claimed: 2,
      done: 1,
      failed: 1,
      details: { skipped_superseded: 2 },
    });

    const jobs = (
      await DB.prepare(
        `SELECT subject_id, input_revision, status, output_ref, claim_token, last_error
         FROM stage_jobs
         WHERE stage=?
         ORDER BY subject_id, input_revision`,
      )
        .bind(STORY_MATERIALIZE_STAGE)
        .all()
    ).results;
    expect(jobs).toEqual([
      {
        subject_id: "sup-bad",
        input_revision: "abc",
        status: "pending",
        output_ref: null,
        claim_token: null,
        last_error: "Error: Story job revision or algorithm mismatch",
      },
      {
        subject_id: "sup-c",
        input_revision: "1",
        status: "skipped",
        output_ref: "superseded",
        claim_token: null,
        last_error: null,
      },
      {
        subject_id: "sup-c",
        input_revision: "2",
        status: "skipped",
        output_ref: "superseded",
        claim_token: null,
        last_error: null,
      },
      {
        subject_id: "sup-c",
        input_revision: "3",
        status: "leased",
        output_ref: null,
        claim_token: "tok-3",
        last_error: null,
      },
      {
        subject_id: "sup-c",
        input_revision: "4",
        status: "done",
        output_ref: "story:live:sup-c:v4",
        claim_token: null,
        last_error: null,
      },
    ]);

    expect(
      await DB.prepare(
        "SELECT cluster_ver, story_dirty FROM shadow_clusters WHERE id='sup-c'",
      ).first(),
    ).toEqual({ cluster_ver: 4, story_dirty: 0 });
    expect((await readMaterializedStory(DB, "live", "sup-c"))?.clusterVer).toBe(4);
  });

  it("clears superseded pending story backlog in bounded batches across ticks", async () => {
    const now = BASE_NOW;
    const totalSuperseded = stories.MAX_SUPERSEDED_SKIP_PER_RUN + 5;
    await seedArticleAndCard("bk1", "s1", now, "Titular backlog", "Hecho backlog");
    await DB.batch([
      DB.prepare(
        `INSERT INTO shadow_clusters(id,status,lead_article_id,first_published_at,last_published_at,last_new_fact_at,card_count,independent_outlet_count,rank_score,cluster_ver,story_dirty,created_at,updated_at)
         VALUES('bk-c','active','bk1',?,?,?,1,1,1.0,?,1,?,?)`,
      ).bind(now, now, now, totalSuperseded + 1, now, now),
      DB.prepare(
        `INSERT INTO shadow_cluster_members(article_id,cluster_id,assigned_by,new_fact_count,assigned_at)
         VALUES('bk1','bk-c','singleton',1,?)`,
      ).bind(now),
    ]);
    const insertStmts: D1PreparedStatement[] = [];
    for (let rev = 1; rev <= totalSuperseded; rev++) {
      insertStmts.push(
        DB.prepare(
          `INSERT INTO stage_jobs(namespace,stage,subject_id,input_revision,algo_version,status,sort_key,priority,attempts,next_retry_at,created_at,updated_at)
           VALUES('live',?,'bk-c',?,?,'pending',?,0,0,?,?,?)`,
        ).bind(
          STORY_MATERIALIZE_STAGE,
          String(rev),
          STORY_ALGO_VERSION,
          -now,
          now + 60_000,
          now,
          now,
        ),
      );
    }
    insertStmts.push(
      DB.prepare(
        `INSERT INTO stage_jobs(namespace,stage,subject_id,input_revision,algo_version,status,sort_key,priority,attempts,next_retry_at,created_at,updated_at)
         VALUES('live',?,'bk-c',?,?,'pending',?,0,0,0,?,?)`,
      ).bind(
        STORY_MATERIALIZE_STAGE,
        String(totalSuperseded + 1),
        STORY_ALGO_VERSION,
        -now,
        now,
        now,
      ),
    );
    await DB.batch(insertStmts);

    const tick1 = await stories.drainStoryMaterializationWithSummary(DB, { nowMs: now });
    expect(tick1.details).toEqual({
      skipped_superseded: stories.MAX_SUPERSEDED_SKIP_PER_RUN,
    });
    expect(
      await DB.prepare(
        "SELECT count(*) AS n FROM stage_jobs WHERE stage=? AND status='skipped' AND output_ref='superseded'",
      )
        .bind(STORY_MATERIALIZE_STAGE)
        .first("n"),
    ).toBe(stories.MAX_SUPERSEDED_SKIP_PER_RUN);
    expect(
      await DB.prepare(
        "SELECT count(*) AS n FROM stage_jobs WHERE stage=? AND status='pending'",
      )
        .bind(STORY_MATERIALIZE_STAGE)
        .first("n"),
    ).toBe(5);
    expect((await readMaterializedStory(DB, "live", "bk-c"))?.clusterVer).toBe(
      totalSuperseded + 1,
    );

    const tick2 = await stories.drainStoryMaterializationWithSummary(DB, { nowMs: now });
    expect(tick2.details).toEqual({ skipped_superseded: 5 });
    expect(
      await DB.prepare(
        "SELECT count(*) AS n FROM stage_jobs WHERE stage=?",
      )
        .bind(STORY_MATERIALIZE_STAGE)
        .first("n"),
    ).toBe(totalSuperseded + 1);
    expect(
      await DB.prepare(
        "SELECT count(*) AS n FROM stage_jobs WHERE stage=? AND status='skipped' AND output_ref='superseded'",
      )
        .bind(STORY_MATERIALIZE_STAGE)
        .first("n"),
    ).toBe(totalSuperseded);
    expect(
      await DB.prepare(
        "SELECT count(*) AS n FROM stage_jobs WHERE stage=? AND status='pending'",
      )
        .bind(STORY_MATERIALIZE_STAGE)
        .first("n"),
    ).toBe(0);
  });
});

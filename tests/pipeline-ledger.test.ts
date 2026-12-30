import { readFileSync } from "node:fs";
import { getPlatformProxy } from "wrangler";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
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
});

describe("namespace flip guard and stage registry", () => {
  it("rejects partial, stale-watermark, and unresolved-job flips, and atomically flips when complete", async () => {
    expect(await getActiveNamespace(DB)).toBe("live");
    expect(await startNamespace(DB, "v2", 100, BASE_NOW)).toBe(true);
    expect(await startNamespace(DB, "v2", 200, BASE_NOW)).toBe(false);

    // Partial progress rejected.
    await recordNamespaceProgress(DB, "v2", 5, 4, BASE_NOW + 10);
    expect(await flipNamespace(DB, "v2", 5, 100, BASE_NOW + 20)).toBe(false);
    expect(await getActiveNamespace(DB)).toBe("live");

    // Late arrival (expectedLogCount = 6 > built = checked = 5) rejected.
    await recordNamespaceProgress(DB, "v2", 5, 5, BASE_NOW + 30);
    expect(await flipNamespace(DB, "v2", 6, 100, BASE_NOW + 40)).toBe(false);
    expect(await getActiveNamespace(DB)).toBe("live");

    // Watermark mismatch rejected.
    expect(await flipNamespace(DB, "v2", 5, 101, BASE_NOW + 50)).toBe(false);
    expect(await getActiveNamespace(DB)).toBe("live");

    // Pending job for target namespace blocks flip.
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
      BASE_NOW + 60,
    );
    expect(await flipNamespace(DB, "v2", 5, 100, BASE_NOW + 70)).toBe(false);
    expect(await getActiveNamespace(DB)).toBe("live");

    // Mark job done -> flip succeeds atomically and retires previous active namespace.
    const [job] = await claimDueJobs(DB, {
      namespace: "v2",
      stage: "story_materialize",
      limit: 1,
      leaseTtlMs: 30_000,
      nowMs: BASE_NOW + 80,
    });
    expect(
      await completeJob(DB, {
        key: jobKeyFromRow(job),
        claimToken: job.claim_token!,
        nowMs: BASE_NOW + 90,
      }),
    ).toBe(true);

    expect(await flipNamespace(DB, "v2", 5, 100, BASE_NOW + 100)).toBe(true);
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

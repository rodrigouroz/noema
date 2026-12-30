import { readFileSync } from "node:fs";
import { getPlatformProxy } from "wrangler";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { upgradeSchema } from "./migrations";
import worker from "../src/cards/worker";
import { dispatchStages } from "../src/pipeline/dispatcher";
import { pipelineLease } from "../src/pipeline/lease";
import { pipelineMetrics } from "../src/pipeline/metrics";
import { stageRegistry } from "../src/pipeline/registry";
import {
  CLUSTER_ALGO_VERSION,
  CLUSTER_ASSIGN_STAGE,
  seedClusterJobs,
  SHADOW_CLUSTER_ID_PREFIX,
  SHADOW_LEASE_NAME,
} from "../src/pipeline/stages/cluster";
import {
  EMBED_ALGO_VERSION,
  EMBED_STAGE,
  seedEmbedJobs,
} from "../src/pipeline/stages/embed";
import {
  readMaterializedStory,
  STORY_ALGO_VERSION,
  STORY_MATERIALIZE_STAGE,
} from "../src/pipeline/story-writer";
import { SHADOW_WINDOW_MS } from "../src/shadow-cluster/pending";
import { EMBEDDING_DIM, EMBEDDING_MODEL } from "../src/shadow-cluster/types";
import { packFactVectors, quantizeInt8 } from "../src/shadow-cluster/vectors";

let DB: D1Database;
let dispose: () => Promise<void>;

const PIPELINE_STAGES = [
  EMBED_STAGE,
  CLUSTER_ASSIGN_STAGE,
  STORY_MATERIALIZE_STAGE,
] as const;

function makeUnitVec(seed: number): number[] {
  const vec = new Array<number>(EMBEDDING_DIM).fill(0);
  vec[seed % EMBEDDING_DIM] = 1;
  return vec;
}

function makeCardJson(
  headline: string,
  facts: string[],
  contentType: "news" | "evergreen" = "news",
) {
  return JSON.stringify({
    content_type: contentType,
    neutral_headline: headline,
    facts,
    attributions: [],
    entities: ["Argentina"],
    category: "Economía",
    scope: "argentina",
    canonical_event_date: null,
    date_precision: "unknown",
  });
}

async function seedCard(options: {
  id: string;
  sourceId: string;
  publishedAt: number;
  headline: string;
  facts: string[];
  version?: string;
  status?: "ready" | "failed";
  contentType?: "news" | "evergreen";
  withVector?: number;
}) {
  const version = options.version ?? "v4";
  const status = options.status ?? "ready";
  const stmts: D1PreparedStatement[] = [
    DB.prepare(
      "INSERT INTO articles(id,source_id,url,normalized_url,url_hash,title,description,published_at,fetched_at) VALUES(?,?,?,?,?,?,?,?,?)",
    ).bind(
      options.id,
      options.sourceId,
      `https://${options.sourceId}.example/${options.id}`,
      `https://${options.sourceId}.example/${options.id}`,
      `h-${options.id}`,
      options.headline,
      `Resumen ${options.id}`,
      options.publishedAt,
      options.publishedAt,
    ),
    DB.prepare(
      "INSERT INTO article_cards(article_id,version,status,card) VALUES(?,?,?,?)",
    ).bind(
      options.id,
      version,
      status,
      status === "ready"
        ? makeCardJson(options.headline, options.facts, options.contentType)
        : null,
    ),
  ];
  if (options.withVector !== undefined) {
    const q = quantizeInt8(makeUnitVec(options.withVector));
    const packed = packFactVectors(
      options.facts.map(() => q),
      EMBEDDING_DIM,
    );
    stmts.push(
      DB.prepare(
        "INSERT INTO shadow_card_vectors VALUES(?,?,?,?,?,?,?,?)",
      ).bind(
        options.id,
        EMBEDDING_MODEL,
        q,
        q,
        q,
        packed,
        options.facts.length,
        options.publishedAt,
      ),
    );
  }
  await DB.batch(stmts);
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
    DB.prepare("DELETE FROM shadow_cluster_members"),
    DB.prepare("DELETE FROM shadow_clusters"),
    DB.prepare("DELETE FROM shadow_cluster_state"),
    DB.prepare("DELETE FROM shadow_card_vectors"),
    DB.prepare("DELETE FROM shadow_judge_decisions"),
    DB.prepare("DELETE FROM shadow_ai_requests"),
    DB.prepare("DELETE FROM ai_rate_requests"),
    DB.prepare("DELETE FROM ai_rate_history"),
    DB.prepare("DELETE FROM pipeline_leases"),
    DB.prepare("DELETE FROM article_cards"),
    DB.prepare("DELETE FROM articles"),
  ]);
});

describe("unified stage dispatcher and embed/cluster migration", () => {
  it("registers embed, cluster_assign, and story_materialize in stageRegistry", () => {
    expect([...stageRegistry.keys()]).toEqual([
      EMBED_STAGE,
      CLUSTER_ASSIGN_STAGE,
      STORY_MATERIALIZE_STAGE,
    ]);
    expect(stageRegistry.get(EMBED_STAGE)?.algoVersion).toBe(EMBED_ALGO_VERSION);
    expect(stageRegistry.get(CLUSTER_ASSIGN_STAGE)?.algoVersion).toBe(
      CLUSTER_ALGO_VERSION,
    );
    expect(stageRegistry.get(STORY_MATERIALIZE_STAGE)?.algoVersion).toBe(
      STORY_ALGO_VERSION,
    );
  });

  it("chains embed -> cluster_assign -> story_materialize end-to-end via stage_jobs", async () => {
    const now = Date.now();
    await seedCard({
      id: "chain-1",
      sourceId: "s1",
      publishedAt: now - 20_000,
      headline: "El Gobierno anunció una nueva medida cambiaria",
      facts: ["El Gobierno anunció una nueva medida cambiaria."],
    });
    await seedCard({
      id: "chain-2",
      sourceId: "s2",
      publishedAt: now - 10_000,
      headline: "El Gobierno anunció una nueva medida cambiaria hoy",
      facts: [
        "El equipo económico oficializó nuevas disposiciones en el mercado de cambios esta tarde.",
      ],
    });

    const sharedVec = makeUnitVec(10);
    const distinctOrigVec = makeUnitVec(11);
    const mockAI = {
      async run(model: string, input: { text?: string[] }) {
        if (model === EMBEDDING_MODEL) {
          // Give chain-2's orig_title_summary (slot 6 of the 8-text chunk) a
          // distinct vector so s2 is counted as an independent outlet rather
          // than a syndicated wire copy while event vectors still auto-merge.
          return {
            data: (input.text ?? []).map((_, idx) =>
              idx === 6 ? distinctOrigVec : sharedVec,
            ),
          };
        }
        return {
          response: JSON.stringify({ same_event: false, reason: "mock" }),
        };
      },
    } as unknown as Ai;

    const result = await dispatchStages(
      { DB, AI: mockAI },
      { stages: PIPELINE_STAGES, nowMs: now },
    );

    expect(result.namespace).toBe("live");
    expect(result.byStage[EMBED_STAGE]).toMatchObject({
      stage: EMBED_STAGE,
      seeded: 2,
      claimed: 2,
      done: 2,
      deferred: 0,
      failed: 0,
      details: { embedded: 2, embed_requests: 1, total_ai_requests: 1 },
    });
    expect(result.byStage[CLUSTER_ASSIGN_STAGE]).toMatchObject({
      stage: CLUSTER_ASSIGN_STAGE,
      // Both cluster_assign jobs were emitted directly by embed completion.
      seeded: 0,
      claimed: 2,
      done: 2,
      deferred: 0,
      failed: 0,
      details: {
        assigned: 2,
        merged_event: 1,
        singletons: 1,
      },
    });
    expect(result.byStage[STORY_MATERIALIZE_STAGE]).toMatchObject({
      stage: STORY_MATERIALIZE_STAGE,
      // Emitted directly by the guarded membership batch.
      seeded: 0,
      done: 2,
      failed: 0,
    });

    const cluster = await DB.prepare(
      "SELECT id, card_count, independent_outlet_count, cluster_ver, story_dirty FROM shadow_clusters WHERE status='active'",
    ).first<{
      id: string;
      card_count: number;
      independent_outlet_count: number;
      cluster_ver: number;
      story_dirty: number;
    }>();
    expect(cluster).toMatchObject({
      card_count: 2,
      independent_outlet_count: 2,
      cluster_ver: 2,
      story_dirty: 0,
    });
    expect(cluster!.id.startsWith(SHADOW_CLUSTER_ID_PREFIX)).toBe(true);

    const story = await readMaterializedStory(DB, "live", cluster!.id);
    expect(story).not.toBeNull();
    expect(story!.clusterVer).toBe(2);
    expect(story!.independentOutlets).toBe(2);

    const jobs = (
      await DB.prepare(
        "SELECT stage, subject_id, input_revision, algo_version, status FROM stage_jobs ORDER BY stage, subject_id, input_revision",
      ).all<{
        stage: string;
        subject_id: string;
        input_revision: string;
        algo_version: string;
        status: string;
      }>()
    ).results;
    expect(jobs).toEqual([
      {
        stage: CLUSTER_ASSIGN_STAGE,
        subject_id: "chain-1",
        input_revision: "v4",
        algo_version: CLUSTER_ALGO_VERSION,
        status: "done",
      },
      {
        stage: CLUSTER_ASSIGN_STAGE,
        subject_id: "chain-2",
        input_revision: "v4",
        algo_version: CLUSTER_ALGO_VERSION,
        status: "done",
      },
      {
        stage: EMBED_STAGE,
        subject_id: "chain-1",
        input_revision: "v4",
        algo_version: EMBED_ALGO_VERSION,
        status: "done",
      },
      {
        stage: EMBED_STAGE,
        subject_id: "chain-2",
        input_revision: "v4",
        algo_version: EMBED_ALGO_VERSION,
        status: "done",
      },
      {
        stage: STORY_MATERIALIZE_STAGE,
        subject_id: cluster!.id,
        input_revision: "1",
        algo_version: STORY_ALGO_VERSION,
        status: "skipped",
      },
      {
        stage: STORY_MATERIALIZE_STAGE,
        subject_id: cluster!.id,
        input_revision: "2",
        algo_version: STORY_ALGO_VERSION,
        status: "done",
      },
    ]);

    const metrics = await pipelineMetrics(DB, now);
    expect(metrics.stage_jobs).toEqual({
      [EMBED_STAGE]: {
        pending: 0,
        leased: 0,
        done: 2,
        dlq: 0,
        oldest_pending_age_ms: 0,
      },
      [CLUSTER_ASSIGN_STAGE]: {
        pending: 0,
        leased: 0,
        done: 2,
        dlq: 0,
        oldest_pending_age_ms: 0,
      },
      [STORY_MATERIALIZE_STAGE]: {
        pending: 0,
        leased: 0,
        done: 1,
        dlq: 0,
        oldest_pending_age_ms: 0,
      },
    });
  });

  it("enforces idempotent seeding eligibility and keys by (namespace, stage, article_id, card.version, algo_version)", async () => {
    const now = Date.now();
    await seedCard({
      id: "elig-embed",
      sourceId: "s1",
      publishedAt: now - 5_000,
      headline: "Elegible embed",
      facts: ["Hecho válido."],
      version: "v5",
    });
    await seedCard({
      id: "elig-cluster",
      sourceId: "s2",
      publishedAt: now - 4_000,
      headline: "Elegible cluster",
      facts: ["Hecho válido."],
      version: "v5",
      withVector: 3,
    });
    await seedCard({
      id: "skip-evergreen",
      sourceId: "s1",
      publishedAt: now - 3_000,
      headline: "Guía evergreen",
      facts: ["Hecho evergreen."],
      contentType: "evergreen",
    });
    await seedCard({
      id: "skip-empty-facts",
      sourceId: "s1",
      publishedAt: now - 2_000,
      headline: "Sin hechos",
      facts: [],
    });
    await seedCard({
      id: "skip-failed-card",
      sourceId: "s1",
      publishedAt: now - 1_000,
      headline: "Fallida",
      facts: ["Hecho."],
      status: "failed",
    });
    await seedCard({
      id: "skip-expired",
      sourceId: "s1",
      publishedAt: now - SHADOW_WINDOW_MS - 1_000,
      headline: "Fuera de ventana",
      facts: ["Hecho viejo."],
    });

    expect(await seedEmbedJobs(DB, "live", now, 50)).toBe(1);
    expect(await seedEmbedJobs(DB, "live", now, 50)).toBe(0);
    expect(await seedClusterJobs(DB, "live", now, 50)).toBe(1);
    expect(await seedClusterJobs(DB, "live", now, 50)).toBe(0);

    const rows = (
      await DB.prepare(
        "SELECT namespace, stage, subject_id, input_revision, algo_version, sort_key, status FROM stage_jobs ORDER BY stage",
      ).all()
    ).results;
    expect(rows).toEqual([
      {
        namespace: "live",
        stage: CLUSTER_ASSIGN_STAGE,
        subject_id: "elig-cluster",
        input_revision: "v5",
        algo_version: CLUSTER_ALGO_VERSION,
        sort_key: now - 4_000,
        status: "pending",
      },
      {
        namespace: "live",
        stage: EMBED_STAGE,
        subject_id: "elig-embed",
        input_revision: "v5",
        algo_version: EMBED_ALGO_VERSION,
        sort_key: now - 5_000,
        status: "pending",
      },
    ]);
  });

  it("enforces strict sort_key ASC barrier until earlier card finishes embedding or enters DLQ", async () => {
    const now = Date.now();
    await seedCard({
      id: "bar-1",
      sourceId: "s1",
      publishedAt: now - 30_000,
      headline: "Primera sin vector",
      facts: ["Hecho primero."],
    });
    await seedCard({
      id: "bar-2",
      sourceId: "s2",
      publishedAt: now - 10_000,
      headline: "Segunda con vector",
      facts: ["Hecho segundo."],
      withVector: 17,
    });

    await seedEmbedJobs(DB, "live", now, 50);
    await seedClusterJobs(DB, "live", now, 50);

    const noopAI = {
      async run() {
        throw new Error("unexpected AI call");
      },
    } as unknown as Ai;

    // While bar-1's embed job is pending, cluster_assign must defer bar-2.
    const blocked = await dispatchStages(
      { DB, AI: noopAI },
      { stages: [CLUSTER_ASSIGN_STAGE], nowMs: now },
    );
    expect(blocked.byStage[CLUSTER_ASSIGN_STAGE]).toMatchObject({
      done: 0,
      deferred: 1,
      details: { assigned: 0 },
    });
    expect(
      await DB.prepare(
        "SELECT 1 FROM shadow_cluster_members WHERE article_id='bar-2'",
      ).first(),
    ).toBeNull();
    expect(
      await DB.prepare(
        "SELECT status, attempts FROM stage_jobs WHERE stage=? AND subject_id='bar-2'",
      )
        .bind(CLUSTER_ASSIGN_STAGE)
        .first(),
    ).toEqual({ status: "pending", attempts: 0 });

    // Moving bar-1's embed job to leased still blocks bar-2.
    await DB.prepare(
      "UPDATE stage_jobs SET status='leased', claim_token='tok-1', lease_until=? WHERE stage=? AND subject_id='bar-1'",
    )
      .bind(now + 60_000, EMBED_STAGE)
      .run();
    const blockedLeased = await dispatchStages(
      { DB, AI: noopAI },
      { stages: [CLUSTER_ASSIGN_STAGE], nowMs: now },
    );
    expect(blockedLeased.byStage[CLUSTER_ASSIGN_STAGE].deferred).toBe(1);
    expect(
      await DB.prepare(
        "SELECT 1 FROM shadow_cluster_members WHERE article_id='bar-2'",
      ).first(),
    ).toBeNull();

    // Backing-off failed attempt (attempts > 0, next_retry_at > now) unblocks bar-2,
    // while rate-limit deferral (attempts = 0, even with future next_retry_at) still blocks.
    await DB.prepare(
      "UPDATE stage_jobs SET status='pending', claim_token=NULL, lease_until=0, attempts=0, next_retry_at=? WHERE stage=? AND subject_id='bar-1'",
    )
      .bind(now + 10_000, EMBED_STAGE)
      .run();
    const blockedDeferred = await dispatchStages(
      { DB, AI: noopAI },
      { stages: [CLUSTER_ASSIGN_STAGE], nowMs: now },
    );
    expect(blockedDeferred.byStage[CLUSTER_ASSIGN_STAGE].deferred).toBe(1);
    expect(
      await DB.prepare(
        "SELECT 1 FROM shadow_cluster_members WHERE article_id='bar-2'",
      ).first(),
    ).toBeNull();

    // Once bar-1's embed job transitions to DLQ, bar-2 unblocks instead of wedging.
    await DB.prepare(
      "UPDATE stage_jobs SET status='dlq', claim_token=NULL, lease_until=0, attempts=3 WHERE stage=? AND subject_id='bar-1'",
    )
      .bind(EMBED_STAGE)
      .run();
    const unblocked = await dispatchStages(
      { DB, AI: noopAI },
      { stages: [CLUSTER_ASSIGN_STAGE], nowMs: now },
    );
    expect(unblocked.byStage[CLUSTER_ASSIGN_STAGE]).toMatchObject({
      done: 1,
      deferred: 0,
      details: { assigned: 1 },
    });
    expect(
      await DB.prepare(
        "SELECT 1 FROM shadow_cluster_members WHERE article_id='bar-2'",
      ).first(),
    ).not.toBeNull();
  });

  it("calls deferJob on embed rate-limit denial leaving attempts = 0, and fails to DLQ after 3 errors", async () => {
    const now = Date.now();
    await seedCard({
      id: "rl-embed",
      sourceId: "s1",
      publishedAt: now - 10_000,
      headline: "Limitada por RPM",
      facts: ["Hecho rate limit."],
    });

    // Saturate rolling 60s bge-m3 budget (60 background slots).
    const stmts: D1PreparedStatement[] = [];
    for (let i = 0; i < 60; i++) {
      stmts.push(
        DB.prepare(
          "INSERT INTO ai_rate_requests(model, lane, created_at) VALUES(?, 'background', ?)",
        ).bind(EMBEDDING_MODEL, now - 1_000 - i * 10),
      );
    }
    await DB.batch(stmts);

    let aiCalls = 0;
    const failingAI = {
      async run() {
        aiCalls++;
        throw new Error("bge-m3 503");
      },
    } as unknown as Ai;

    const deferredRun = await dispatchStages(
      { DB, AI: failingAI },
      { stages: [EMBED_STAGE], nowMs: now },
    );
    expect(aiCalls).toBe(0);
    expect(deferredRun.byStage[EMBED_STAGE]).toMatchObject({
      skipped: "rate_limit",
      seeded: 1,
      claimed: 1,
      done: 0,
      deferred: 1,
      failed: 0,
    });
    expect(
      await DB.prepare(
        "SELECT status, attempts, claim_token FROM stage_jobs WHERE stage=? AND subject_id='rl-embed'",
      )
        .bind(EMBED_STAGE)
        .first(),
    ).toEqual({ status: "pending", attempts: 0, claim_token: null });

    const metrics = await pipelineMetrics(DB, now + 5_000);
    expect(metrics.stage_jobs[EMBED_STAGE]).toEqual({
      pending: 1,
      leased: 0,
      done: 0,
      dlq: 0,
      oldest_pending_age_ms: 5_000,
    });

    // Free capacity and verify 3 AI failures move the embed job to DLQ.
    await DB.prepare("DELETE FROM ai_rate_requests").run();
    const t1 = now;
    await dispatchStages({ DB, AI: failingAI }, { stages: [EMBED_STAGE], nowMs: t1 });
    expect(
      await DB.prepare(
        "SELECT status, attempts FROM stage_jobs WHERE stage=? AND subject_id='rl-embed'",
      )
        .bind(EMBED_STAGE)
        .first(),
    ).toEqual({ status: "pending", attempts: 1 });

    await dispatchStages(
      { DB, AI: failingAI },
      { stages: [EMBED_STAGE], nowMs: t1 + 60_000 },
    );
    expect(
      await DB.prepare(
        "SELECT status, attempts FROM stage_jobs WHERE stage=? AND subject_id='rl-embed'",
      )
        .bind(EMBED_STAGE)
        .first(),
    ).toEqual({ status: "pending", attempts: 2 });

    await dispatchStages(
      { DB, AI: failingAI },
      { stages: [EMBED_STAGE], nowMs: t1 + 180_000 },
    );
    expect(
      await DB.prepare(
        "SELECT status, attempts FROM stage_jobs WHERE stage=? AND subject_id='rl-embed'",
      )
        .bind(EMBED_STAGE)
        .first(),
    ).toEqual({ status: "dlq", attempts: 3 });

    const dlqMetrics = await pipelineMetrics(DB, t1 + 180_000);
    expect(dlqMetrics.stage_jobs[EMBED_STAGE]).toEqual({
      pending: 0,
      leased: 0,
      done: 0,
      dlq: 1,
      oldest_pending_age_ms: 0,
    });
  });

  it("serializes cluster_assign via SHADOW_LEASE_NAME and re-queues cleaned legacy sc_ singletons", async () => {
    const now = Date.now();
    await seedCard({
      id: "lease-card",
      sourceId: "s1",
      publishedAt: now - 15_000,
      headline: "Tarjeta bajo lease",
      facts: ["Hecho lease."],
      withVector: 21,
    });
    await DB.batch([
      DB.prepare(
        "INSERT INTO shadow_clusters(id,status,merged_into,lead_article_id,first_published_at,last_published_at,last_new_fact_at,card_count,independent_outlet_count,rank_score,created_at,updated_at) VALUES('sc_legacy1','active',NULL,'lease-card',?,?,?,1,1,1,?,?)",
      ).bind(now - 15_000, now - 15_000, now - 15_000, now - 15_000, now - 15_000),
      DB.prepare(
        "INSERT INTO shadow_cluster_members VALUES('lease-card','sc_legacy1','singleton',NULL,0,'[]',1,?)",
      ).bind(now - 15_000),
      DB.prepare(
        "INSERT INTO shadow_cluster_state VALUES('lease-card','assigned',0,0,NULL,?)",
      ).bind(now - 15_000),
      DB.prepare(
        "INSERT INTO stage_jobs(namespace,stage,subject_id,input_revision,algo_version,status,sort_key,created_at,updated_at) VALUES('live',?, 'lease-card','v4',?,'done',?,?,?)",
      ).bind(CLUSTER_ASSIGN_STAGE, CLUSTER_ALGO_VERSION, now - 15_000, now - 15_000, now - 15_000),
    ]);

    const held = pipelineLease(DB, "other-worker", SHADOW_LEASE_NAME);
    expect(await held.acquire()).toBe(true);
    try {
      const skipped = await dispatchStages(
        { DB, AI: {} as Ai },
        { stages: [CLUSTER_ASSIGN_STAGE], nowMs: now },
      );
      expect(skipped.byStage[CLUSTER_ASSIGN_STAGE].skipped).toBe("lease");
    } finally {
      await held.release();
    }

    const res = await dispatchStages(
      { DB, AI: {} as Ai },
      { stages: [CLUSTER_ASSIGN_STAGE, STORY_MATERIALIZE_STAGE], nowMs: now },
    );
    expect(res.byStage[CLUSTER_ASSIGN_STAGE]).toMatchObject({
      seeded: 1,
      done: 1,
      details: { legacy_cleaned: 1, assigned: 1 },
    });
    const mem = await DB.prepare(
      "SELECT cluster_id FROM shadow_cluster_members WHERE article_id='lease-card'",
    ).first<{ cluster_id: string }>();
    expect(mem?.cluster_id.startsWith(SHADOW_CLUSTER_ID_PREFIX)).toBe(true);
  });

  it("routes cron triggers 1-59/3, 2-59/3 and POST /api/shadow-cluster through dispatchStages", async () => {
    const now = Date.now();
    await seedCard({
      id: "cron-1",
      sourceId: "s1",
      publishedAt: now - 10_000,
      headline: "Cron card 1",
      facts: ["Hecho cron 1."],
    });
    const vec = makeUnitVec(44);
    const mockAI = {
      async run(_model: string, input: { text?: string[] }) {
        return { data: (input.text ?? []).map(() => vec) };
      },
    } as unknown as Ai;

    await worker.scheduled(
      { cron: "1-59/3 * * * *" } as ScheduledController,
      { DB, AI: mockAI },
    );
    expect(
      await DB.prepare(
        "SELECT status FROM stage_jobs WHERE stage=? AND subject_id='cron-1'",
      )
        .bind(EMBED_STAGE)
        .first("status"),
    ).toBe("done");
    expect(
      await DB.prepare(
        "SELECT status FROM stage_jobs WHERE stage=? AND subject_id='cron-1'",
      )
        .bind(CLUSTER_ASSIGN_STAGE)
        .first("status"),
    ).toBe("done");
    expect(
      await DB.prepare(
        "SELECT story_dirty FROM shadow_clusters WHERE lead_article_id='cron-1'",
      ).first("story_dirty"),
    ).toBe(0);

    await seedCard({
      id: "cron-2",
      sourceId: "s2",
      publishedAt: now - 5_000,
      headline: "Cron card 2",
      facts: ["Hecho cron 2."],
    });
    const postRes = await worker.fetch(
      new Request("https://noema.rodrigouroz.com/api/shadow-cluster", {
        method: "POST",
        headers: { Authorization: "Bearer tok" },
      }),
      { DB, AI: mockAI, REFRESH_TOKEN: "tok" },
    );
    expect(postRes.status).toBe(200);
    const body = (await postRes.json()) as {
      namespace: string;
      byStage: Record<string, { done: number }>;
    };
    expect(body.namespace).toBe("live");
    expect(body.byStage[EMBED_STAGE].done).toBe(1);
    expect(body.byStage[CLUSTER_ASSIGN_STAGE].done).toBe(1);
    expect(body.byStage[STORY_MATERIALIZE_STAGE].done).toBe(1);

    const metricsRes = await worker.fetch(
      new Request("https://noema.rodrigouroz.com/api/ops/metrics", {
        headers: { Authorization: "Bearer tok" },
      }),
      { DB, REFRESH_TOKEN: "tok" },
    );
    expect(metricsRes.status).toBe(200);
    const metricsJson = (await metricsRes.json()) as {
      card: unknown;
      shadow: unknown;
      stories: unknown;
      stage_jobs: Record<string, { done: number; pending: number; dlq: number }>;
    };
    expect(metricsJson.card).toBeTruthy();
    expect(metricsJson.shadow).toBeTruthy();
    expect(metricsJson.stories).toBeTruthy();
    expect(metricsJson.stage_jobs[EMBED_STAGE].done).toBe(2);
    expect(metricsJson.stage_jobs[CLUSTER_ASSIGN_STAGE].done).toBe(2);
  });
});

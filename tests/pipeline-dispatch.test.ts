import { datosHoy } from "../src/cards/datos";
import { readFileSync } from "node:fs";
import { getPlatformProxy } from "wrangler";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { upgradeSchema } from "./migrations";
import worker, { refresh } from "../src/cards/worker";
import { model as CARD_MODEL, version as CARD_VERSION } from "../src/cards/model";
import {
  servicioIds,
  CARD_RETRY_BASE_MS,
  CARD_STARTED_STALE_MS,
  MAX_CARD_RETRY_ATTEMPTS,
} from "../src/cards/store";
import { reserveAiSlot } from "../src/pipeline/ai-limiter";
import { WINDOW } from "../src/pipeline/cluster";
import { dispatchStages } from "../src/pipeline/dispatcher";
import { pollFeeds } from "../src/pipeline/feeds";
import { pipelineLease } from "../src/pipeline/lease";
import { claimDueJobs } from "../src/pipeline/ledger";
import { pipelineMetrics } from "../src/pipeline/metrics";
import { embedStage, stageRegistry } from "../src/pipeline/registry";
import {
  CARD_GENERATE_STAGE,
  drainCardJobs,
  seedCardJobs,
} from "../src/pipeline/stages/cards";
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
import { SOURCES } from "../src/sources/catalog";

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
    DB.prepare("DELETE FROM card_ai_requests"),
    DB.prepare("DELETE FROM card_ai_history"),
    DB.prepare("DELETE FROM feed_state"),
    DB.prepare("DELETE FROM pipeline_leases"),
    DB.prepare("DELETE FROM article_cards"),
    DB.prepare("DELETE FROM articles"),
  ]);
});

describe("unified stage dispatcher and embed/cluster migration", () => {
  it("registers card_generate, embed, cluster_assign, and story_materialize in stageRegistry", () => {
    expect([...stageRegistry.keys()]).toEqual([
      CARD_GENERATE_STAGE,
      EMBED_STAGE,
      CLUSTER_ASSIGN_STAGE,
      STORY_MATERIALIZE_STAGE,
    ]);
    expect(stageRegistry.get(CARD_GENERATE_STAGE)?.algoVersion).toBe(
      CARD_VERSION,
    );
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
      // Emitted directly by the guarded membership batch; v1 is skipped before claiming.
      seeded: 0,
      claimed: 1,
      done: 1,
      failed: 0,
      details: { skipped_superseded: 1 },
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
      [CARD_GENERATE_STAGE]: {
        pending: 0,
        leased: 0,
        done: 0,
        dlq: 0,
        oldest_pending_age_ms: 0,
      },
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

  it("only shows recent, explicit values from servicio reports on the ART day", async () => {
    const now = Date.parse("2026-12-31T04:00:00Z");
    const seed = (id: string, offset: number, headline: string, fact: string) =>
      seedCard({
        id,
        sourceId: "s1",
        publishedAt: now + offset,
        headline,
        facts: [fact],
      });
    await seed("yesterday", -3600001, "Pronóstico AMBA", "Máxima de 29 grados");
    await seed(
      "future",
      1000,
      "Alerta amarilla por viento en Salta",
      "Viento fuerte",
    );
    await seed(
      "bid",
      -1000,
      "Dólar hoy",
      "El dólar oficial opera a $1600 para la compra.",
    );
    await seed(
      "news",
      -2000,
      "Análisis del dólar hoy",
      "El dólar oficial opera a $1700.",
    );
    await seed("other", -3000, "Clima en Salta", "Máxima de 31 grados");
    const read = async () => datosHoy(DB, await servicioIds(DB), now);
    expect(await read()).toEqual([]);
    await seed("older", -4000, "Dólar hoy", "El dólar oficial opera a $1650.");
    await seed(
      "latest",
      -500,
      "Dólar hoy",
      "El dólar blue cotiza a $1.735,50.",
    );
    expect(await read()).toMatchObject([
      { tipo: "dolar", valor: "blue $1.735,5", id: "latest" },
    ]);
  });

  it("skips servicio before embedding or assigning legacy vectors without blocking news", async () => {
    const now = Date.now();
    for (const [i, headline] of [
      "Dólar hoy",
      "Pronóstico AMBA",
      "Abrió el hospital",
    ].entries()) {
      await seedCard({
        id: `item-${i}`,
        sourceId: "s1",
        publishedAt: now - 3000 + i,
        headline,
        facts: ["Hecho."],
        withVector: i || undefined,
      });
    }
    const AI = {
      async run() {
        throw new Error("unexpected AI call");
      },
    } as unknown as Ai;
    await dispatchStages(
      { DB, AI },
      { stages: [EMBED_STAGE, CLUSTER_ASSIGN_STAGE], nowMs: now },
    );
    expect(
      (await DB.prepare("SELECT article_id FROM shadow_cluster_members").all())
        .results,
    ).toEqual([{ article_id: "item-2" }]);
    expect(
      (
        await DB.prepare(
          "SELECT subject_id FROM stage_jobs WHERE status='skipped' AND output_ref='ineligible' ORDER BY subject_id",
        ).all()
      ).results,
    ).toEqual([{ subject_id: "item-0" }, { subject_id: "item-1" }]);
    expect(await seedEmbedJobs(DB, "live", now)).toBe(0);
    expect(await seedClusterJobs(DB, "live", now)).toBe(0);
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

    // Rate-limit deferral (attempts = 0, even with future next_retry_at) still blocks.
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
      new Request("https://noema.ar/api/ops/metrics", {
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

  it("keeps a retrying embed failure in the strict barrier until the earlier card recovers", async () => {
    const now = Date.now();
    await seedCard({
      id: "retry-a",
      sourceId: "s1",
      publishedAt: now - 30_000,
      headline: "El Gobierno anunció medidas fiscales",
      facts: ["El Gobierno anunció nuevas medidas fiscales."],
    });
    await seedCard({
      id: "retry-b",
      sourceId: "s2",
      publishedAt: now - 10_000,
      headline: "El Gobierno anunció medidas fiscales hoy",
      facts: ["El equipo económico confirmó medidas fiscales esta tarde."],
      withVector: 12,
    });

    const failingAI = {
      async run() {
        throw new Error("bge-m3 transient 503");
      },
    } as unknown as Ai;

    // First embed attempt fails: attempts=1, next_retry_at=now+60_000.
    const embedFail = await dispatchStages(
      { DB, AI: failingAI },
      { stages: [EMBED_STAGE], nowMs: now },
    );
    expect(embedFail.byStage[EMBED_STAGE]).toMatchObject({
      seeded: 1,
      failed: 1,
      done: 0,
    });
    const embedRow = await DB.prepare(
      "SELECT status, attempts, next_retry_at FROM stage_jobs WHERE stage=? AND subject_id='retry-a'",
    )
      .bind(EMBED_STAGE)
      .first<{ status: string; attempts: number; next_retry_at: number }>();
    expect(embedRow?.status).toBe("pending");
    expect(embedRow?.attempts).toBe(1);
    expect(embedRow!.next_retry_at).toBeGreaterThan(now);

    // Card B (pre-embedded) must NOT assign while card A is backing off.
    const blocked = await dispatchStages(
      { DB, AI: failingAI },
      { stages: [CLUSTER_ASSIGN_STAGE, STORY_MATERIALIZE_STAGE], nowMs: now },
    );
    expect(blocked.byStage[CLUSTER_ASSIGN_STAGE]).toMatchObject({
      seeded: 1,
      claimed: 1,
      done: 0,
      deferred: 1,
      details: { assigned: 0 },
    });
    expect(
      await DB.prepare(
        "SELECT 1 FROM shadow_cluster_members WHERE article_id='retry-b'",
      ).first(),
    ).toBeNull();
    expect(
      await DB.prepare("SELECT COUNT(*) AS n FROM stories").first("n"),
    ).toBe(0);
    expect(
      await DB.prepare(
        "SELECT status, attempts FROM stage_jobs WHERE stage=? AND subject_id='retry-b'",
      )
        .bind(CLUSTER_ASSIGN_STAGE)
        .first(),
    ).toEqual({ status: "pending", attempts: 0 });

    // Once card A recovers at next_retry_at, A assigns first and B follows.
    const vec = makeUnitVec(12);
    const workingAI = {
      async run(_model: string, input: { text?: string[] }) {
        return { data: (input.text ?? []).map(() => vec) };
      },
    } as unknown as Ai;
    const recovered = await dispatchStages(
      { DB, AI: workingAI },
      { stages: PIPELINE_STAGES, nowMs: embedRow!.next_retry_at },
    );
    expect(recovered.byStage[EMBED_STAGE].done).toBe(1);
    expect(recovered.byStage[CLUSTER_ASSIGN_STAGE]).toMatchObject({
      done: 2,
      deferred: 0,
      details: { assigned: 2 },
    });
    const memA = await DB.prepare(
      "SELECT cluster_id, assigned_by FROM shadow_cluster_members WHERE article_id='retry-a'",
    ).first<{ cluster_id: string; assigned_by: string }>();
    const memB = await DB.prepare(
      "SELECT cluster_id, assigned_by FROM shadow_cluster_members WHERE article_id='retry-b'",
    ).first<{ cluster_id: string; assigned_by: string }>();
    expect(memA).toEqual({
      cluster_id: `${SHADOW_CLUSTER_ID_PREFIX}retry-a`,
      assigned_by: "singleton",
    });
    expect(memB).toEqual({
      cluster_id: `${SHADOW_CLUSTER_ID_PREFIX}retry-a`,
      assigned_by: "event",
    });
  });

  it("defers a later assignment when an earlier embed completes between claim and barrier read", async () => {
    const now = Date.now();
    await seedCard({
      id: "gap-a",
      sourceId: "s1",
      publishedAt: now - 30_000,
      headline: "Subió la tasa de referencia",
      facts: ["El banco central subió la tasa de referencia."],
    });
    await seedCard({
      id: "gap-b",
      sourceId: "s2",
      publishedAt: now - 10_000,
      headline: "Subió la tasa de referencia hoy",
      facts: ["La autoridad monetaria elevó la tasa de referencia."],
      withVector: 25,
    });

    await seedEmbedJobs(DB, "live", now, 50);
    await seedClusterJobs(DB, "live", now, 50);

    const vec = makeUnitVec(25);
    const mockAI = {
      async run(_model: string, input: { text?: string[] }) {
        return { data: (input.text ?? []).map(() => vec) };
      },
    } as unknown as Ai;

    let injected = false;
    const racingDB = new Proxy(DB, {
      get(target, prop) {
        if (prop === "batch") {
          return async (stmts: D1PreparedStatement[]) => {
            const res = await target.batch(stmts);
            const firstRow = res[0]?.results?.[0] as
              | { stage?: string; subject_id?: string }
              | undefined;
            if (
              !injected &&
              firstRow?.stage === CLUSTER_ASSIGN_STAGE &&
              firstRow.subject_id === "gap-b"
            ) {
              injected = true;
              // Finish gap-a's embed (vector + done + child cluster_assign)
              // right after gap-b is claimed and before the barrier query runs.
              await dispatchStages(
                { DB: target, AI: mockAI },
                { stages: [EMBED_STAGE], nowMs: now },
              );
            }
            return res;
          };
        }
        const value = target[prop as keyof D1Database];
        return typeof value === "function" ? value.bind(target) : value;
      },
    });

    const first = await dispatchStages(
      { DB: racingDB, AI: mockAI },
      { stages: [CLUSTER_ASSIGN_STAGE, STORY_MATERIALIZE_STAGE], nowMs: now },
    );
    expect(injected).toBe(true);
    expect(first.byStage[CLUSTER_ASSIGN_STAGE]).toMatchObject({
      done: 0,
      deferred: 1,
      failed: 0,
      details: { assigned: 0 },
    });
    expect(
      await DB.prepare(
        "SELECT 1 FROM shadow_cluster_members WHERE article_id IN ('gap-a', 'gap-b')",
      ).first(),
    ).toBeNull();
    expect(
      await DB.prepare("SELECT COUNT(*) AS n FROM stories").first("n"),
    ).toBe(0);
    expect(
      await DB.prepare(
        "SELECT status, attempts FROM stage_jobs WHERE stage=? AND subject_id='gap-a'",
      )
        .bind(CLUSTER_ASSIGN_STAGE)
        .first(),
    ).toEqual({ status: "pending", attempts: 0 });
    expect(
      await DB.prepare(
        "SELECT status, attempts FROM stage_jobs WHERE stage=? AND subject_id='gap-b'",
      )
        .bind(CLUSTER_ASSIGN_STAGE)
        .first(),
    ).toEqual({ status: "pending", attempts: 0 });

    const second = await dispatchStages(
      { DB, AI: mockAI },
      { stages: [CLUSTER_ASSIGN_STAGE, STORY_MATERIALIZE_STAGE], nowMs: now },
    );
    expect(second.byStage[CLUSTER_ASSIGN_STAGE].done).toBe(2);
    expect(
      await DB.prepare(
        "SELECT cluster_id, assigned_by FROM shadow_cluster_members WHERE article_id='gap-a'",
      ).first(),
    ).toEqual({
      cluster_id: `${SHADOW_CLUSTER_ID_PREFIX}gap-a`,
      assigned_by: "singleton",
    });
    expect(
      await DB.prepare(
        "SELECT cluster_id, assigned_by FROM shadow_cluster_members WHERE article_id='gap-b'",
      ).first(),
    ).toEqual({
      cluster_id: `${SHADOW_CLUSTER_ID_PREFIX}gap-a`,
      assigned_by: "event",
    });
  });

  it("aborts and defers without failing if an earlier card arrives between barrier read and commit", async () => {
    const now = Date.now();
    await seedCard({
      id: "sql-b",
      sourceId: "s2",
      publishedAt: now - 10_000,
      headline: "Tarjeta posterior",
      facts: ["Hecho posterior."],
      withVector: 31,
    });
    await seedClusterJobs(DB, "live", now, 50);

    let injected = false;
    const racingDB = new Proxy(DB, {
      get(target, prop) {
        if (prop === "batch") {
          return async (stmts: D1PreparedStatement[]) => {
            if (!injected && stmts.length >= 6) {
              injected = true;
              // Simulate a delayed earlier card becoming embedded and pending
              // after the JS barrier check and immediately before lease.write.
              await seedCard({
                id: "sql-a",
                sourceId: "s1",
                publishedAt: now - 30_000,
                headline: "Tarjeta anterior",
                facts: ["Hecho anterior."],
                withVector: 31,
              });
              await seedClusterJobs(target, "live", now, 50);
            }
            return target.batch(stmts);
          };
        }
        const value = target[prop as keyof D1Database];
        return typeof value === "function" ? value.bind(target) : value;
      },
    });

    const noopAI = {
      async run() {
        throw new Error("unexpected AI call");
      },
    } as unknown as Ai;

    const first = await dispatchStages(
      { DB: racingDB, AI: noopAI },
      { stages: [CLUSTER_ASSIGN_STAGE, STORY_MATERIALIZE_STAGE], nowMs: now },
    );
    expect(injected).toBe(true);
    expect(first.byStage[CLUSTER_ASSIGN_STAGE]).toMatchObject({
      done: 0,
      deferred: 1,
      failed: 0,
    });
    expect(
      await DB.prepare(
        "SELECT 1 FROM shadow_cluster_members WHERE article_id='sql-b'",
      ).first(),
    ).toBeNull();
    expect(
      await DB.prepare(
        "SELECT status, attempts FROM stage_jobs WHERE stage=? AND subject_id='sql-b'",
      )
        .bind(CLUSTER_ASSIGN_STAGE)
        .first(),
    ).toEqual({ status: "pending", attempts: 0 });

    const second = await dispatchStages(
      { DB, AI: noopAI },
      { stages: [CLUSTER_ASSIGN_STAGE, STORY_MATERIALIZE_STAGE], nowMs: now },
    );
    expect(second.byStage[CLUSTER_ASSIGN_STAGE].done).toBe(2);
    expect(
      await DB.prepare(
        "SELECT cluster_id, assigned_by FROM shadow_cluster_members WHERE article_id='sql-a'",
      ).first(),
    ).toEqual({
      cluster_id: `${SHADOW_CLUSTER_ID_PREFIX}sql-a`,
      assigned_by: "singleton",
    });
  });

  it("defers a later assignment while an earlier embedded card's cluster_assign is leased outside the batch", async () => {
    const now = Date.now();
    await seedCard({
      id: "leased-a",
      sourceId: "s1",
      publishedAt: now - 30_000,
      headline: "Primera con lease activo",
      facts: ["Hecho primero."],
      withVector: 19,
    });
    await seedCard({
      id: "leased-b",
      sourceId: "s2",
      publishedAt: now - 10_000,
      headline: "Segunda pendiente",
      facts: ["Hecho segundo."],
      withVector: 19,
    });

    await seedClusterJobs(DB, "live", now, 50);
    await DB.prepare(
      "UPDATE stage_jobs SET status='leased', claim_token='stale-tok', lease_until=? WHERE stage=? AND subject_id='leased-a'",
    )
      .bind(now + 60_000, CLUSTER_ASSIGN_STAGE)
      .run();

    const noopAI = {
      async run() {
        throw new Error("unexpected AI call");
      },
    } as unknown as Ai;

    const blocked = await dispatchStages(
      { DB, AI: noopAI },
      { stages: [CLUSTER_ASSIGN_STAGE, STORY_MATERIALIZE_STAGE], nowMs: now },
    );
    expect(blocked.byStage[CLUSTER_ASSIGN_STAGE]).toMatchObject({
      claimed: 1,
      done: 0,
      deferred: 1,
      details: { assigned: 0 },
    });
    expect(
      await DB.prepare(
        "SELECT 1 FROM shadow_cluster_members WHERE article_id IN ('leased-a', 'leased-b')",
      ).first(),
    ).toBeNull();
    expect(
      await DB.prepare(
        "SELECT status, claim_token FROM stage_jobs WHERE stage=? AND subject_id='leased-a'",
      )
        .bind(CLUSTER_ASSIGN_STAGE)
        .first(),
    ).toEqual({ status: "leased", claim_token: "stale-tok" });
    expect(
      await DB.prepare(
        "SELECT status, attempts FROM stage_jobs WHERE stage=? AND subject_id='leased-b'",
      )
        .bind(CLUSTER_ASSIGN_STAGE)
        .first(),
    ).toEqual({ status: "pending", attempts: 0 });

    // After leased-a's job lease expires, both reclaim/assign in strict order.
    const recovered = await dispatchStages(
      { DB, AI: noopAI },
      {
        stages: [CLUSTER_ASSIGN_STAGE, STORY_MATERIALIZE_STAGE],
        nowMs: now + 60_000,
      },
    );
    expect(recovered.byStage[CLUSTER_ASSIGN_STAGE]).toMatchObject({
      claimed: 2,
      done: 2,
      deferred: 0,
      details: { assigned: 2 },
    });
    expect(
      await DB.prepare(
        "SELECT cluster_id, assigned_by FROM shadow_cluster_members WHERE article_id='leased-a'",
      ).first(),
    ).toEqual({
      cluster_id: `${SHADOW_CLUSTER_ID_PREFIX}leased-a`,
      assigned_by: "singleton",
    });
    expect(
      await DB.prepare(
        "SELECT cluster_id, assigned_by FROM shadow_cluster_members WHERE article_id='leased-b'",
      ).first(),
    ).toEqual({
      cluster_id: `${SHADOW_CLUSTER_ID_PREFIX}leased-a`,
      assigned_by: "event",
    });
  });

  it("stops and defers the suffix on a retryable assignment failure", async () => {
    const now = Date.now();
    await seedCard({
      id: "sfx-base",
      sourceId: "s1",
      publishedAt: now - 40_000,
      headline: "Evento base publicado",
      facts: ["Hecho base."],
      withVector: 29,
    });
    const noopAI = {
      async run() {
        throw new Error("unexpected AI call");
      },
    } as unknown as Ai;
    await dispatchStages(
      { DB, AI: noopAI },
      { stages: [CLUSTER_ASSIGN_STAGE, STORY_MATERIALIZE_STAGE], nowMs: now },
    );

    await seedCard({
      id: "sfx-a",
      sourceId: "s2",
      publishedAt: now - 30_000,
      headline: "Evento base actualización A",
      facts: ["Hecho base A."],
      withVector: 29,
    });
    await seedCard({
      id: "sfx-b",
      sourceId: "s1",
      publishedAt: now - 20_000,
      headline: "Evento base actualización B",
      facts: ["Hecho base B."],
      withVector: 29,
    });
    await seedCard({
      id: "sfx-c",
      sourceId: "s2",
      publishedAt: now - 10_000,
      headline: "Evento base actualización C",
      facts: ["Hecho base C."],
      withVector: 29,
    });

    // Throw once during loadClusterFactVectors for sfx-a (inside per-card try/catch).
    let injected = false;
    const flakyDB = new Proxy(DB, {
      get(target, prop) {
        if (prop === "prepare") {
          return (sql: string) => {
            const stmt = target.prepare(sql);
            if (
              !injected &&
              sql.includes("SELECT article_id, fact_vectors, fact_count")
            ) {
              return new Proxy(stmt, {
                get(sTarget, sProp) {
                  if (sProp === "bind") {
                    return (...args: unknown[]) => {
                      const bound = sTarget.bind(...args);
                      return new Proxy(bound, {
                        get(bTarget, bProp) {
                          if (bProp === "all") {
                            return async () => {
                              injected = true;
                              throw new Error("transient fact_vectors failure");
                            };
                          }
                          const v = bTarget[bProp as keyof D1PreparedStatement];
                          return typeof v === "function" ? v.bind(bTarget) : v;
                        },
                      });
                    };
                  }
                  const v = sTarget[sProp as keyof D1PreparedStatement];
                  return typeof v === "function" ? v.bind(sTarget) : v;
                },
              });
            }
            return stmt;
          };
        }
        const value = target[prop as keyof D1Database];
        return typeof value === "function" ? value.bind(target) : value;
      },
    });

    const first = await dispatchStages(
      { DB: flakyDB, AI: noopAI },
      { stages: [CLUSTER_ASSIGN_STAGE], nowMs: now },
    );
    expect(injected).toBe(true);
    expect(first.byStage[CLUSTER_ASSIGN_STAGE]).toMatchObject({
      claimed: 3,
      done: 0,
      failed: 1,
      deferred: 2,
      details: { assigned: 0 },
    });
    expect(
      await DB.prepare(
        "SELECT 1 FROM shadow_cluster_members WHERE article_id IN ('sfx-a', 'sfx-b', 'sfx-c')",
      ).first(),
    ).toBeNull();
    expect(
      await DB.prepare(
        "SELECT status, attempts FROM stage_jobs WHERE stage=? AND subject_id='sfx-a'",
      )
        .bind(CLUSTER_ASSIGN_STAGE)
        .first(),
    ).toEqual({ status: "pending", attempts: 1 });
    expect(
      await DB.prepare(
        "SELECT subject_id, status, attempts, claim_token FROM stage_jobs WHERE stage=? AND subject_id IN ('sfx-b', 'sfx-c') ORDER BY subject_id",
      )
        .bind(CLUSTER_ASSIGN_STAGE)
        .all(),
    ).toMatchObject({
      results: [
        { subject_id: "sfx-b", status: "pending", attempts: 0, claim_token: null },
        { subject_id: "sfx-c", status: "pending", attempts: 0, claim_token: null },
      ],
    });

    // After backoff expires, all three assign cleanly in order.
    const second = await dispatchStages(
      { DB, AI: noopAI },
      { stages: [CLUSTER_ASSIGN_STAGE], nowMs: now + 60_000 },
    );
    expect(second.byStage[CLUSTER_ASSIGN_STAGE]).toMatchObject({
      done: 3,
      deferred: 0,
      failed: 0,
      details: { assigned: 3 },
    });
  });

  it("skips queued embed and cluster_assign jobs that aged past the 36h window before AI or membership writes", async () => {
    const seededAt = Date.now();
    await seedCard({
      id: "win-old",
      sourceId: "s1",
      publishedAt: seededAt - 20_000,
      headline: "Anuncio que vence antes de procesarse",
      facts: ["Hecho vencido."],
    });
    await seedCard({
      id: "win-new",
      sourceId: "s2",
      publishedAt: seededAt - 10_000,
      headline: "Anuncio que sigue dentro de ventana",
      facts: ["Hecho vigente."],
    });
    await seedCard({
      id: "win-vec-expired",
      sourceId: "s1",
      publishedAt: seededAt - 20_000,
      headline: "Tarjeta vieja pre-vectorizada con embed pendiente",
      facts: ["Hecho viejo con vector."],
      withVector: 41,
    });
    await seedCard({
      id: "win-assign-expired",
      sourceId: "s2",
      publishedAt: seededAt - 20_000,
      headline: "Tarjeta vieja con cluster_assign pendiente",
      facts: ["Hecho viejo sin asignar."],
      withVector: 42,
    });
    await seedCard({
      id: "win-pack-tail-expired",
      sourceId: "s1",
      publishedAt: seededAt - 20_000,
      headline: "Tarjeta vieja con sort_key posterior para probar el empaquetado",
      facts: ["Hecho viejo en cola del chunk."],
    });

    await seedEmbedJobs(DB, "live", seededAt, 50);
    await seedClusterJobs(DB, "live", seededAt, 50);
    // Insert an embed job for an already-vectorized card that will be expired at consumption time.
    await DB.prepare(
      "INSERT INTO stage_jobs(namespace,stage,subject_id,input_revision,algo_version,status,sort_key,created_at,updated_at) VALUES('live',?,'win-vec-expired','v4',?,'pending',?,?,?)",
    )
      .bind(EMBED_STAGE, EMBED_ALGO_VERSION, seededAt - 20_000, seededAt, seededAt)
      .run();
    // Place win-pack-tail-expired after win-new in sort_key order so the chunk-packing
    // loop itself sees the expired card right after packing win-new.
    await DB.prepare(
      "UPDATE stage_jobs SET sort_key=? WHERE stage=? AND subject_id='win-pack-tail-expired'",
    )
      .bind(seededAt - 5_000, EMBED_STAGE)
      .run();

    const embeddedTexts: string[] = [];
    const vec = makeUnitVec(40);
    const mockAI = {
      async run(model: string, input: { text?: string[] }) {
        if (model === EMBEDDING_MODEL) {
          embeddedTexts.push(...(input.text ?? []));
          return { data: (input.text ?? []).map(() => vec) };
        }
        return { response: '{"same_event": false, "reason": "mock"}' };
      },
    } as unknown as Ai;

    // 5 seconds past the 36h cutoff for seededAt - 20_000; 5 seconds inside for seededAt - 10_000.
    const consumeAt = seededAt + SHADOW_WINDOW_MS - 15_000;
    const res = await dispatchStages(
      { DB, AI: mockAI },
      { stages: PIPELINE_STAGES, nowMs: consumeAt },
    );

    expect(res.byStage[EMBED_STAGE]).toMatchObject({
      done: 1,
      failed: 0,
      details: { embedded: 1, embed_requests: 1 },
    });
    expect(res.byStage[CLUSTER_ASSIGN_STAGE]).toMatchObject({
      done: 1,
      failed: 0,
      details: { assigned: 1, singletons: 1 },
    });
    // Only win-new's 4 texts (title+facts, neutral title, orig+summary, 1 fact) hit bge-m3.
    expect(embeddedTexts).toHaveLength(4);
    expect(embeddedTexts.join(" ")).toContain("vigente");
    expect(embeddedTexts.join(" ")).not.toContain("vencido");
    expect(embeddedTexts.join(" ")).not.toContain("cola del chunk");

    expect(
      await DB.prepare(
        "SELECT subject_id, status, output_ref FROM stage_jobs WHERE stage=? ORDER BY subject_id",
      )
        .bind(EMBED_STAGE)
        .all(),
    ).toMatchObject({
      results: [
        { subject_id: "win-new", status: "done" },
        { subject_id: "win-old", status: "skipped", output_ref: "expired" },
        { subject_id: "win-pack-tail-expired", status: "skipped", output_ref: "expired" },
        { subject_id: "win-vec-expired", status: "skipped", output_ref: "expired" },
      ],
    });
    expect(
      await DB.prepare(
        "SELECT subject_id, status, output_ref FROM stage_jobs WHERE stage=? ORDER BY subject_id",
      )
        .bind(CLUSTER_ASSIGN_STAGE)
        .all(),
    ).toMatchObject({
      results: [
        { subject_id: "win-assign-expired", status: "skipped", output_ref: "expired" },
        { subject_id: "win-new", status: "done" },
        { subject_id: "win-vec-expired", status: "skipped", output_ref: "expired" },
      ],
    });
    expect(
      await DB.prepare(
        "SELECT 1 FROM shadow_card_vectors WHERE article_id IN ('win-old', 'win-pack-tail-expired')",
      ).first(),
    ).toBeNull();
    expect(
      await DB.prepare(
        "SELECT article_id FROM shadow_cluster_members ORDER BY article_id",
      ).all(),
    ).toMatchObject({
      results: [{ article_id: "win-new" }],
    });
    expect(
      await DB.prepare(
        "SELECT id, card_count, independent_outlet_count FROM shadow_clusters WHERE status='active'",
      ).all(),
    ).toMatchObject({
      results: [
        {
          id: `${SHADOW_CLUSTER_ID_PREFIX}win-new`,
          card_count: 1,
          independent_outlet_count: 1,
        },
      ],
    });
  });

  it("recomputes 36h cutoff after claim and before judge work while preserving exact 36h eligibility", async () => {
    const baseNow = Date.now();
    let clockNow = baseNow;
    const nowSpy = vi.spyOn(Date, "now").mockImplementation(() => clockNow);
    try {
      await seedCard({
        id: "claim-exp",
        sourceId: "s1",
        publishedAt: baseNow - SHADOW_WINDOW_MS + 500,
        headline: "Anuncio que cruza 36h durante claim",
        facts: ["Hecho que expira al reclamar."],
        withVector: 51,
      });
      await seedCard({
        id: "claim-exact",
        sourceId: "s2",
        publishedAt: baseNow - SHADOW_WINDOW_MS + 1_000,
        headline: "Anuncio justo en el borde exacto de 36h",
        facts: ["Hecho en el límite exacto."],
        withVector: 52,
      });
      await seedClusterJobs(DB, "live", baseNow, 50);

      let advanced = false;
      const claimDelayDB = new Proxy(DB, {
        get(target, prop) {
          if (prop === "batch") {
            return async (stmts: D1PreparedStatement[]) => {
              const res = await target.batch(stmts);
              const firstRow = res[0]?.results?.[0] as
                | { stage?: string }
                | undefined;
              if (!advanced && firstRow?.stage === CLUSTER_ASSIGN_STAGE) {
                advanced = true;
                clockNow = baseNow + 1_000;
              }
              return res;
            };
          }
          const value = target[prop as keyof D1Database];
          return typeof value === "function" ? value.bind(target) : value;
        },
      });

      const noopAI = {
        async run() {
          throw new Error("unexpected AI call");
        },
      } as unknown as Ai;

      const claimRes = await dispatchStages(
        { DB: claimDelayDB, AI: noopAI },
        {
          stages: [CLUSTER_ASSIGN_STAGE],
          deadlineMs: baseNow + 120_000,
        },
      );
      expect(advanced).toBe(true);
      expect(claimRes.byStage[CLUSTER_ASSIGN_STAGE]).toMatchObject({
        done: 1,
        failed: 0,
        details: { assigned: 1, singletons: 1 },
      });
      expect(
        await DB.prepare(
          "SELECT subject_id, status, output_ref FROM stage_jobs WHERE stage=? ORDER BY subject_id",
        )
          .bind(CLUSTER_ASSIGN_STAGE)
          .all(),
      ).toMatchObject({
        results: [
          {
            subject_id: "claim-exact",
            status: "done",
            output_ref: `cluster:${SHADOW_CLUSTER_ID_PREFIX}claim-exact:v1`,
          },
          {
            subject_id: "claim-exp",
            status: "skipped",
            output_ref: "expired",
          },
        ],
      });
      expect(
        await DB.prepare(
          "SELECT article_id FROM shadow_cluster_members ORDER BY article_id",
        ).all(),
      ).toMatchObject({
        results: [{ article_id: "claim-exact" }],
      });

      // Gray-band judge path: expire once before reservation and once after AI slot reservation.
      clockNow = baseNow;
      await seedCard({
        id: "judge-base",
        sourceId: "s1",
        publishedAt: baseNow - SHADOW_WINDOW_MS + 5_000,
        headline: "Licitación pública del ministerio de transporte",
        facts: ["Se abrió una licitación pública ferroviaria."],
        withVector: 0,
      });
      await dispatchStages(
        { DB, AI: noopAI },
        { stages: [CLUSTER_ASSIGN_STAGE], deadlineMs: baseNow + 120_000 },
      );

      const vecTf = new Array<number>(EMBEDDING_DIM).fill(0);
      vecTf[0] = 0.8;
      vecTf[1] = 0.6;
      const vecNt = new Array<number>(EMBEDDING_DIM).fill(0);
      vecNt[0] = 0.75;
      vecNt[1] = Math.sqrt(1 - 0.75 * 0.75);
      const qTf = quantizeInt8(vecTf);
      const qNt = quantizeInt8(vecNt);
      const seedGrayCard = async (id: string, publishedAt: number) => {
        await seedCard({
          id,
          sourceId: "s2",
          publishedAt,
          headline: "Nueva obra ferroviaria en revisión presupuestaria",
          facts: ["Revisan partidas para obras ferroviarias."],
        });
        await DB.prepare(
          "INSERT INTO shadow_card_vectors VALUES(?,?,?,?,?,?,?,?)",
        )
          .bind(
            id,
            EMBEDDING_MODEL,
            qTf,
            qNt,
            qTf,
            packFactVectors([qTf], EMBEDDING_DIM),
            1,
            publishedAt,
          )
          .run();
      };

      await seedGrayCard("judge-pre-res", baseNow - SHADOW_WINDOW_MS + 500);
      await seedClusterJobs(DB, "live", baseNow, 50);

      let judgeCalls = 0;
      const judgeAI = {
        async run() {
          judgeCalls++;
          return { response: '{"same_event": true, "reason": "same"}' };
        },
      } as unknown as Ai;

      let advancedPreReserve = false;
      const preReserveDB = new Proxy(DB, {
        get(target, prop) {
          if (prop === "prepare") {
            return (sql: string) => {
              const stmt = target.prepare(sql);
              if (
                !advancedPreReserve &&
                sql.includes("SELECT same_event, reason FROM shadow_judge_decisions")
              ) {
                return new Proxy(stmt, {
                  get(sTarget, sProp) {
                    if (sProp === "bind") {
                      return (...args: unknown[]) => {
                        const bound = sTarget.bind(...args);
                        return new Proxy(bound, {
                          get(bTarget, bProp) {
                            if (bProp === "first") {
                              return async () => {
                                advancedPreReserve = true;
                                clockNow = baseNow + 1_000;
                                return bTarget.first();
                              };
                            }
                            const v = bTarget[bProp as keyof D1PreparedStatement];
                            return typeof v === "function" ? v.bind(bTarget) : v;
                          },
                        });
                      };
                    }
                    const v = sTarget[sProp as keyof D1PreparedStatement];
                    return typeof v === "function" ? v.bind(sTarget) : v;
                  },
                });
              }
              return stmt;
            };
          }
          const value = target[prop as keyof D1Database];
          return typeof value === "function" ? value.bind(target) : value;
        },
      });

      await dispatchStages(
        { DB: preReserveDB, AI: judgeAI },
        { stages: [CLUSTER_ASSIGN_STAGE], deadlineMs: baseNow + 120_000 },
      );
      expect(advancedPreReserve).toBe(true);
      expect(judgeCalls).toBe(0);
      expect(
        await DB.prepare(
          "SELECT status, output_ref FROM stage_jobs WHERE stage=? AND subject_id='judge-pre-res'",
        )
          .bind(CLUSTER_ASSIGN_STAGE)
          .first(),
      ).toEqual({ status: "skipped", output_ref: "expired" });
      expect(
        await DB.prepare(
          "SELECT 1 FROM shadow_judge_decisions WHERE article_id='judge-pre-res'",
        ).first(),
      ).toBeNull();
      expect(
        await DB.prepare(
          "SELECT 1 FROM shadow_cluster_members WHERE article_id='judge-pre-res'",
        ).first(),
      ).toBeNull();

      clockNow = baseNow;
      await seedGrayCard("judge-post-slot", baseNow - SHADOW_WINDOW_MS + 500);
      await seedClusterJobs(DB, "live", baseNow, 50);

      let advancedPostSlot = false;
      const postSlotDB = new Proxy(DB, {
        get(target, prop) {
          if (prop === "batch") {
            return async (stmts: D1PreparedStatement[]) => {
              const res = await target.batch(stmts);
              if (!advancedPostSlot) {
                const countRow = await target
                  .prepare("SELECT COUNT(*) AS n FROM ai_rate_requests")
                  .first<{ n: number }>();
                if ((countRow?.n ?? 0) > 0) {
                  advancedPostSlot = true;
                  clockNow = baseNow + 1_000;
                }
              }
              return res;
            };
          }
          if (prop === "prepare") {
            return (sql: string) => {
              const stmt = target.prepare(sql);
              if (!advancedPostSlot && sql.includes("INSERT INTO ai_rate_requests")) {
                return new Proxy(stmt, {
                  get(sTarget, sProp) {
                    if (sProp === "bind") {
                      return (...args: unknown[]) => {
                        const bound = sTarget.bind(...args);
                        return new Proxy(bound, {
                          get(bTarget, bProp) {
                            if (bProp === "run") {
                              return async () => {
                                const r = await bTarget.run();
                                advancedPostSlot = true;
                                clockNow = baseNow + 1_000;
                                return r;
                              };
                            }
                            const v = bTarget[bProp as keyof D1PreparedStatement];
                            return typeof v === "function" ? v.bind(bTarget) : v;
                          },
                        });
                      };
                    }
                    const v = sTarget[sProp as keyof D1PreparedStatement];
                    return typeof v === "function" ? v.bind(sTarget) : v;
                  },
                });
              }
              return stmt;
            };
          }
          const value = target[prop as keyof D1Database];
          return typeof value === "function" ? value.bind(target) : value;
        },
      });

      await dispatchStages(
        { DB: postSlotDB, AI: judgeAI },
        { stages: [CLUSTER_ASSIGN_STAGE], deadlineMs: baseNow + 120_000 },
      );
      expect(advancedPostSlot).toBe(true);
      expect(judgeCalls).toBe(0);
      expect(
        await DB.prepare(
          "SELECT status, output_ref FROM stage_jobs WHERE stage=? AND subject_id='judge-post-slot'",
        )
          .bind(CLUSTER_ASSIGN_STAGE)
          .first(),
      ).toEqual({ status: "skipped", output_ref: "expired" });
      expect(
        await DB.prepare(
          "SELECT 1 FROM shadow_judge_decisions WHERE article_id='judge-post-slot'",
        ).first(),
      ).toBeNull();
      expect(
        await DB.prepare(
          "SELECT 1 FROM shadow_cluster_members WHERE article_id='judge-post-slot'",
        ).first(),
      ).toBeNull();
    } finally {
      nowSpy.mockRestore();
    }
  });

  it("rolls back a queued membership batch crossing 36h, skips expired cards, and recomputes later assignments without them", async () => {
    const baseNow = Date.now();
    await seedCard({
      id: "bat-a",
      sourceId: "s1",
      publishedAt: baseNow - SHADOW_WINDOW_MS + 5_000,
      headline: "El Gobierno anunció un paquete fiscal",
      facts: ["Se anunció un paquete fiscal."],
      withVector: 55,
    });
    await seedCard({
      id: "bat-b",
      sourceId: "s2",
      publishedAt: baseNow - 10_000,
      headline: "El Gobierno anunció un paquete fiscal hoy",
      facts: ["Confirmaron el paquete fiscal esta tarde."],
      withVector: 55,
    });
    await seedClusterJobs(DB, "live", baseNow, 50);

    let expiredBeforeCommit = false;
    const expireAtCommitDB = (targetId: string) =>
      new Proxy(DB, {
        get(target, prop) {
          if (prop === "batch") {
            return async (stmts: D1PreparedStatement[]) => {
              // Trigger on the membership write batch (pipeline lease guard + per-card fences + writes).
              if (!expiredBeforeCommit && stmts.length >= 12) {
                expiredBeforeCommit = true;
                await target
                  .prepare("UPDATE articles SET published_at = ? WHERE id = ?")
                  .bind(baseNow - SHADOW_WINDOW_MS - 5_000, targetId)
                  .run();
              }
              return target.batch(stmts);
            };
          }
          const value = target[prop as keyof D1Database];
          return typeof value === "function" ? value.bind(target) : value;
        },
      });

    const noopAI = {
      async run() {
        throw new Error("unexpected AI call");
      },
    } as unknown as Ai;

    const first = await dispatchStages(
      { DB: expireAtCommitDB("bat-a"), AI: noopAI },
      { stages: [CLUSTER_ASSIGN_STAGE, STORY_MATERIALIZE_STAGE] },
    );
    expect(expiredBeforeCommit).toBe(true);
    expect(first.byStage[CLUSTER_ASSIGN_STAGE]).toMatchObject({
      done: 1,
      failed: 0,
      details: { assigned: 1, singletons: 1, merged_event: 0 },
    });
    expect(
      await DB.prepare(
        "SELECT subject_id, status, output_ref FROM stage_jobs WHERE stage=? ORDER BY subject_id",
      )
        .bind(CLUSTER_ASSIGN_STAGE)
        .all(),
    ).toMatchObject({
      results: [
        { subject_id: "bat-a", status: "skipped", output_ref: "expired" },
        {
          subject_id: "bat-b",
          status: "done",
          output_ref: `cluster:${SHADOW_CLUSTER_ID_PREFIX}bat-b:v1`,
        },
      ],
    });
    expect(
      await DB.prepare(
        "SELECT id, card_count, independent_outlet_count, cluster_ver, lead_article_id FROM shadow_clusters WHERE status='active'",
      ).all(),
    ).toMatchObject({
      results: [
        {
          id: `${SHADOW_CLUSTER_ID_PREFIX}bat-b`,
          card_count: 1,
          independent_outlet_count: 1,
          cluster_ver: 1,
          lead_article_id: "bat-b",
        },
      ],
    });
    expect(
      await DB.prepare(
        "SELECT article_id, cluster_id, assigned_by FROM shadow_cluster_members ORDER BY article_id",
      ).all(),
    ).toMatchObject({
      results: [
        {
          article_id: "bat-b",
          cluster_id: `${SHADOW_CLUSTER_ID_PREFIX}bat-b`,
          assigned_by: "singleton",
        },
      ],
    });

    // Existing cluster rollback: v1 + queued [exp, fresh] rolls back v2/v3 and recomputes v2 without exp.
    await seedCard({
      id: "ext-base",
      sourceId: "s1",
      publishedAt: baseNow - 60_000,
      headline: "Subió el boleto de colectivos",
      facts: ["Aumentó el boleto de colectivos."],
      withVector: 56,
    });
    await dispatchStages(
      { DB, AI: noopAI },
      { stages: [CLUSTER_ASSIGN_STAGE, STORY_MATERIALIZE_STAGE] },
    );
    await seedCard({
      id: "ext-exp",
      sourceId: "s2",
      publishedAt: baseNow - SHADOW_WINDOW_MS + 5_000,
      headline: "Subió el boleto de colectivos esta mañana",
      facts: ["El aumento del boleto rige desde hoy."],
      withVector: 56,
    });
    await seedCard({
      id: "ext-fresh",
      sourceId: "s2",
      publishedAt: baseNow - 5_000,
      headline: "Subió el boleto de colectivos en el área metropolitana",
      facts: ["Confirmaron suba del boleto urbano."],
      withVector: 56,
    });
    await seedClusterJobs(DB, "live", baseNow, 50);

    expiredBeforeCommit = false;
    await dispatchStages(
      { DB: expireAtCommitDB("ext-exp"), AI: noopAI },
      { stages: [CLUSTER_ASSIGN_STAGE, STORY_MATERIALIZE_STAGE] },
    );
    expect(expiredBeforeCommit).toBe(true);
    expect(
      await DB.prepare(
        "SELECT id, card_count, cluster_ver FROM shadow_clusters WHERE id=?",
      )
        .bind(`${SHADOW_CLUSTER_ID_PREFIX}ext-base`)
        .first(),
    ).toEqual({
      id: `${SHADOW_CLUSTER_ID_PREFIX}ext-base`,
      card_count: 2,
      cluster_ver: 2,
    });
    expect(
      await DB.prepare(
        "SELECT article_id FROM shadow_cluster_members WHERE cluster_id=? ORDER BY article_id",
      )
        .bind(`${SHADOW_CLUSTER_ID_PREFIX}ext-base`)
        .all(),
    ).toMatchObject({
      results: [{ article_id: "ext-base" }, { article_id: "ext-fresh" }],
    });
    expect(
      await DB.prepare(
        "SELECT status, output_ref FROM stage_jobs WHERE stage=? AND subject_id='ext-exp'",
      )
        .bind(CLUSTER_ASSIGN_STAGE)
        .first(),
    ).toEqual({ status: "skipped", output_ref: "expired" });
  });

  it("rechecks the 36h cutoff after embed AI slot reservation in mixed, all-expired, and single-job paths", async () => {
    const baseNow = Date.now();
    let clockNow = baseNow;
    const nowSpy = vi.spyOn(Date, "now").mockImplementation(() => clockNow);
    const makeReservationAdvancingDB = (onAdvance: () => void) => {
      let fired = false;
      const proxy = new Proxy(DB, {
        get(target, prop) {
          if (prop === "prepare") {
            return (sql: string) => {
              const stmt = target.prepare(sql);
              if (!fired && sql.includes("INSERT INTO ai_rate_requests")) {
                return new Proxy(stmt, {
                  get(sTarget, sProp) {
                    if (sProp === "bind") {
                      return (...args: unknown[]) => {
                        const bound = sTarget.bind(...args);
                        return new Proxy(bound, {
                          get(bTarget, bProp) {
                            if (bProp === "run") {
                              return async () => {
                                const r = await bTarget.run();
                                fired = true;
                                onAdvance();
                                return r;
                              };
                            }
                            const v = bTarget[bProp as keyof D1PreparedStatement];
                            return typeof v === "function" ? v.bind(bTarget) : v;
                          },
                        });
                      };
                    }
                    const v = sTarget[sProp as keyof D1PreparedStatement];
                    return typeof v === "function" ? v.bind(sTarget) : v;
                  },
                });
              }
              return stmt;
            };
          }
          if (prop === "batch") {
            return async (stmts: D1PreparedStatement[]) => {
              const res = await target.batch(stmts);
              if (!fired) {
                const countRow = await target
                  .prepare("SELECT COUNT(*) AS n FROM ai_rate_requests")
                  .first<{ n: number }>();
                if ((countRow?.n ?? 0) > 0) {
                  fired = true;
                  onAdvance();
                }
              }
              return res;
            };
          }
          const value = target[prop as keyof D1Database];
          return typeof value === "function" ? value.bind(target) : value;
        },
      });
      return { proxy, didFire: () => fired };
    };

    try {
      // 1. Mixed chunk: expired card is omitted, exact-36h card and fresh card survive with correct offsets.
      await seedCard({
        id: "res-exp",
        sourceId: "s1",
        publishedAt: baseNow - SHADOW_WINDOW_MS + 500,
        headline: "Titular vencido durante reserva",
        facts: ["Hecho vencido en reserva."],
      });
      await seedCard({
        id: "res-exact",
        sourceId: "s2",
        publishedAt: baseNow - SHADOW_WINDOW_MS + 1_000,
        headline: "Titular en borde exacto 36h",
        facts: ["Hecho exacto 36h."],
      });
      await seedCard({
        id: "res-fresh",
        sourceId: "s1",
        publishedAt: baseNow - 10_000,
        headline: "Titular vigente tras reserva",
        facts: ["Hecho vigente tras reserva."],
      });
      await seedEmbedJobs(DB, "live", baseNow, 50);

      const seenTexts: string[][] = [];
      const exactVec = makeUnitVec(7);
      const freshVec = makeUnitVec(19);
      const mockAI = {
        async run(model: string, input: { text?: string[] }) {
          if (model === EMBEDDING_MODEL) {
            const texts = input.text ?? [];
            seenTexts.push(texts);
            return {
              data: texts.map((t) =>
                t.includes("exacto") ? exactVec : freshVec,
              ),
            };
          }
          throw new Error("unexpected AI model");
        },
      } as unknown as Ai;

      const mixed = makeReservationAdvancingDB(() => {
        clockNow = baseNow + 1_000;
      });
      const mixedRes = await dispatchStages(
        { DB: mixed.proxy, AI: mockAI },
        { stages: [EMBED_STAGE], deadlineMs: baseNow + 120_000 },
      );
      expect(mixed.didFire()).toBe(true);
      expect(seenTexts).toHaveLength(1);
      expect(seenTexts[0]).toHaveLength(8);
      expect(seenTexts[0].join(" ")).not.toContain("vencido");
      expect(seenTexts[0].join(" ")).toContain("exacto");
      expect(seenTexts[0].join(" ")).toContain("vigente");
      expect(mixedRes.byStage[EMBED_STAGE]).toMatchObject({
        done: 2,
        failed: 0,
        details: { embedded: 2, embed_requests: 1, total_ai_requests: 1 },
      });
      expect(
        await DB.prepare(
          "SELECT subject_id, status, output_ref FROM stage_jobs WHERE stage=? ORDER BY subject_id",
        )
          .bind(EMBED_STAGE)
          .all(),
      ).toMatchObject({
        results: [
          { subject_id: "res-exact", status: "done", output_ref: "vec:res-exact" },
          { subject_id: "res-exp", status: "skipped", output_ref: "expired" },
          { subject_id: "res-fresh", status: "done", output_ref: "vec:res-fresh" },
        ],
      });
      const storedExact = await DB.prepare(
        "SELECT vec_title_facts FROM shadow_card_vectors WHERE article_id='res-exact'",
      ).first<{ vec_title_facts: number[] }>();
      const storedFresh = await DB.prepare(
        "SELECT vec_title_facts FROM shadow_card_vectors WHERE article_id='res-fresh'",
      ).first<{ vec_title_facts: number[] }>();
      expect(Buffer.from(storedExact!.vec_title_facts)).toEqual(
        Buffer.from(quantizeInt8(exactVec)),
      );
      expect(Buffer.from(storedFresh!.vec_title_facts)).toEqual(
        Buffer.from(quantizeInt8(freshVec)),
      );
      expect(
        await DB.prepare(
          "SELECT 1 FROM shadow_card_vectors WHERE article_id='res-exp'",
        ).first(),
      ).toBeNull();
      expect(
        await DB.prepare(
          "SELECT subject_id FROM stage_jobs WHERE stage=? ORDER BY subject_id",
        )
          .bind(CLUSTER_ASSIGN_STAGE)
          .all(),
      ).toMatchObject({
        results: [{ subject_id: "res-exact" }, { subject_id: "res-fresh" }],
      });

      // 2. All-expired chunk: AI call is omitted completely.
      await DB.batch([
        DB.prepare("DELETE FROM stage_jobs"),
        DB.prepare("DELETE FROM shadow_card_vectors"),
        DB.prepare("DELETE FROM shadow_cluster_state"),
        DB.prepare("DELETE FROM ai_rate_requests"),
        DB.prepare("DELETE FROM articles"),
        DB.prepare("DELETE FROM article_cards"),
      ]);
      clockNow = baseNow;
      seenTexts.length = 0;
      await seedCard({
        id: "res-all-exp",
        sourceId: "s1",
        publishedAt: baseNow - SHADOW_WINDOW_MS + 500,
        headline: "Unica tarjeta vencida en reserva",
        facts: ["Hecho único vencido."],
      });
      await seedEmbedJobs(DB, "live", baseNow, 50);

      const allExp = makeReservationAdvancingDB(() => {
        clockNow = baseNow + 1_000;
      });
      const allExpRes = await dispatchStages(
        { DB: allExp.proxy, AI: mockAI },
        { stages: [EMBED_STAGE], deadlineMs: baseNow + 120_000 },
      );
      expect(allExp.didFire()).toBe(true);
      expect(seenTexts).toHaveLength(0);
      expect(allExpRes.byStage[EMBED_STAGE]).toMatchObject({
        done: 0,
        failed: 0,
        details: { embedded: 0, embed_requests: 0, total_ai_requests: 0 },
      });
      expect(
        await DB.prepare(
          "SELECT status, output_ref FROM stage_jobs WHERE stage=? AND subject_id='res-all-exp'",
        )
          .bind(EMBED_STAGE)
          .first(),
      ).toEqual({ status: "skipped", output_ref: "expired" });

      // 3. Single-job path (embedStage.run): expired skips without AI; exact 36h succeeds.
      await DB.batch([
        DB.prepare("DELETE FROM stage_jobs"),
        DB.prepare("DELETE FROM shadow_card_vectors"),
        DB.prepare("DELETE FROM shadow_cluster_state"),
        DB.prepare("DELETE FROM ai_rate_requests"),
        DB.prepare("DELETE FROM articles"),
        DB.prepare("DELETE FROM article_cards"),
      ]);
      clockNow = baseNow;
      seenTexts.length = 0;
      await seedCard({
        id: "single-exp",
        sourceId: "s1",
        publishedAt: baseNow - SHADOW_WINDOW_MS + 500,
        headline: "Single vencida en reserva",
        facts: ["Hecho single vencido."],
      });
      await seedEmbedJobs(DB, "live", baseNow, 50);
      const [singleExpJob] = await claimDueJobs(DB, {
        namespace: "live",
        stage: EMBED_STAGE,
        limit: 1,
        leaseTtlMs: 60_000,
      });
      const singleExpGuard = makeReservationAdvancingDB(() => {
        clockNow = baseNow + 1_000;
      });
      const singleExpOutcome = await embedStage.run(singleExpJob, {
        env: { DB: singleExpGuard.proxy, AI: mockAI },
        db: singleExpGuard.proxy,
        namespace: "live",
        deadlineMs: baseNow + 120_000,
      });
      expect(singleExpGuard.didFire()).toBe(true);
      expect(singleExpOutcome).toEqual({ status: "handled" });
      expect(seenTexts).toHaveLength(0);
      expect(
        await DB.prepare(
          "SELECT status, output_ref FROM stage_jobs WHERE stage=? AND subject_id='single-exp'",
        )
          .bind(EMBED_STAGE)
          .first(),
      ).toEqual({ status: "skipped", output_ref: "expired" });

      clockNow = baseNow;
      await seedCard({
        id: "single-exact",
        sourceId: "s2",
        publishedAt: baseNow - SHADOW_WINDOW_MS + 1_000,
        headline: "Single exacto 36h en reserva",
        facts: ["Hecho single exacto."],
      });
      await seedEmbedJobs(DB, "live", baseNow, 50);
      const [singleExactJob] = await claimDueJobs(DB, {
        namespace: "live",
        stage: EMBED_STAGE,
        limit: 1,
        leaseTtlMs: 60_000,
      });
      const singleExactGuard = makeReservationAdvancingDB(() => {
        clockNow = baseNow + 1_000;
      });
      const singleExactOutcome = await embedStage.run(singleExactJob, {
        env: { DB: singleExactGuard.proxy, AI: mockAI },
        db: singleExactGuard.proxy,
        namespace: "live",
        deadlineMs: baseNow + 120_000,
      });
      expect(singleExactGuard.didFire()).toBe(true);
      expect(seenTexts).toHaveLength(1);
      expect(singleExactOutcome).toMatchObject({
        status: "done",
        outputRef: "vec:single-exact",
      });
    } finally {
      nowSpy.mockRestore();
    }
  });
});

describe("card_generate stage migration and unified cron routing", () => {
  async function insertArticle(id: string, publishedAt: number, title = `Nota ${id}`) {
    await DB.prepare(
      "INSERT INTO articles(id,source_id,url,normalized_url,url_hash,title,description,published_at,fetched_at) VALUES(?,'s1',?,?,?,?,?,?,?)",
    )
      .bind(
        id,
        `https://uno.example/${id}`,
        `https://uno.example/${id}`,
        `h-${id}`,
        title,
        `Resumen ${id}`,
        publishedAt,
        publishedAt + 1_000,
      )
      .run();
  }

  function validCardResponse(headline: string) {
    return JSON.stringify({
      neutral_headline: headline,
      facts: [`Hecho principal de ${headline}.`],
      attributions: [],
      entities: ["Argentina"],
      category: "Economía",
      scope: "argentina",
      canonical_event_date: null,
      date_precision: "unknown",
    });
  }

  function makeCardAi(
    reply: (messages: { content: string }[]) => unknown | Promise<unknown>,
  ) {
    const vec = makeUnitVec(17);
    return {
      run: vi.fn(
        async (
          modelName: string,
          input: { messages?: { content: string }[]; text?: string[] },
        ) => {
          if (modelName === EMBEDDING_MODEL) {
            return { data: (input.text ?? []).map(() => vec) };
          }
          return reply(input.messages ?? []);
        },
      ),
    };
  }

  it("enqueues card_generate jobs from pollFeeds atomically without double-counting stats.kept", async () => {
    const now = Date.now();
    const targetFeed = SOURCES[0].feedUrls[0];
    const rssItem = (id: string) =>
      `<item><title>Titular ${id}</title><link>https://www.clarin.com/${id}</link><description>Descripcion ${id}.</description><pubDate>${new Date(now - 60_000).toUTCString()}</pubDate></item>`;
    vi.stubGlobal("fetch", async (url: string) =>
      new Response(
        `<rss><channel>${url === targetFeed ? rssItem("n1") + rssItem("n2") + rssItem("n1") : ""}</channel></rss>`,
      ),
    );
    const lease = pipelineLease(DB, "poll-seed-test");
    expect(await lease.acquire()).toBe(true);
    const stats = { ok: 0, failed: 0, fetched: 0, kept: 0 };
    try {
      await pollFeeds(lease, () => true, stats, [], "AR");
    } finally {
      await lease.release();
    }
    expect(stats.fetched).toBe(3);
    expect(stats.kept).toBe(2);
    const jobs = (
      await DB.prepare(
        "SELECT namespace, stage, input_revision, algo_version, status, sort_key, attempts FROM stage_jobs WHERE stage=? ORDER BY subject_id",
      )
        .bind(CARD_GENERATE_STAGE)
        .all<{
          namespace: string;
          stage: string;
          input_revision: string;
          algo_version: string;
          status: string;
          sort_key: number;
          attempts: number;
        }>()
    ).results;
    expect(jobs).toHaveLength(2);
    for (const j of jobs) {
      expect(j).toMatchObject({
        namespace: "live",
        stage: CARD_GENERATE_STAGE,
        input_revision: CARD_VERSION,
        algo_version: CARD_VERSION,
        status: "pending",
        attempts: 0,
      });
      expect(j.sort_key).toBeLessThan(0);
    }

    // Re-polling the same feed with an already-ready card must not create duplicates or bump stats.kept.
    const articleId = (
      await DB.prepare("SELECT id FROM articles ORDER BY id LIMIT 1").first<{
        id: string;
      }>()
    )!.id;
    await DB.prepare("DELETE FROM stage_jobs WHERE subject_id=?").bind(articleId).run();
    await DB.prepare(
      "INSERT INTO article_cards(article_id,version,status,card) VALUES(?,?,'ready',?)",
    )
      .bind(articleId, CARD_VERSION, validCardResponse("Ya lista"))
      .run();
    const lease2 = pipelineLease(DB, "poll-seed-test-2");
    expect(await lease2.acquire()).toBe(true);
    const stats2 = { ok: 0, failed: 0, fetched: 0, kept: 0 };
    try {
      await pollFeeds(lease2, () => true, stats2, [], "AR");
    } finally {
      await lease2.release();
    }
    expect(stats2.kept).toBe(0);
    expect(
      await DB.prepare(
        "SELECT count(*) AS n FROM stage_jobs WHERE stage=? AND subject_id=?",
      )
        .bind(CARD_GENERATE_STAGE, articleId)
        .first("n"),
    ).toBe(0);
  });

  it("backfill-seeds only eligible in-window articles newest-first without consuming limit on existing jobs", async () => {
    const now = Date.now();
    await insertArticle("new-uncarded", now - 10_000);
    await insertArticle("due-failed", now - 20_000);
    await insertArticle("stale-started", now - 30_000);
    await insertArticle("old-uncarded", now - 40_000);
    await insertArticle("already-seeded", now - 5_000);
    await insertArticle("expired", now - WINDOW - 1);
    await insertArticle("ready", now - 1_000);
    await insertArticle("invalid", now - 2_000);
    await insertArticle("exhausted", now - 3_000);
    await insertArticle("future-retry", now - 4_000);
    await insertArticle("fresh-started", now - 6_000);

    await DB.batch([
      DB.prepare(
        "INSERT INTO stage_jobs(namespace,stage,subject_id,input_revision,algo_version,status,sort_key,created_at,updated_at) VALUES('live',?,'already-seeded',?,?,'pending',?,?,?)",
      ).bind(CARD_GENERATE_STAGE, CARD_VERSION, CARD_VERSION, -(now - 5_000), now, now),
      DB.prepare(
        "INSERT INTO article_cards(article_id,version,status,attempts,next_retry_at) VALUES('due-failed',?,'failed',1,?)",
      ).bind(CARD_VERSION, now),
      DB.prepare(
        "INSERT INTO article_cards(article_id,version,status,started_at) VALUES('stale-started',?,'started',?)",
      ).bind(CARD_VERSION, now - CARD_STARTED_STALE_MS),
      DB.prepare(
        "INSERT INTO article_cards(article_id,version,status,card) VALUES('ready',?,'ready',?)",
      ).bind(CARD_VERSION, validCardResponse("Lista")),
      DB.prepare(
        "INSERT INTO article_cards(article_id,version,status) VALUES('invalid',?,'invalid')",
      ).bind(CARD_VERSION),
      DB.prepare(
        "INSERT INTO article_cards(article_id,version,status,attempts,next_retry_at) VALUES('exhausted',?,'failed',?,0)",
      ).bind(CARD_VERSION, MAX_CARD_RETRY_ATTEMPTS),
      DB.prepare(
        "INSERT INTO article_cards(article_id,version,status,attempts,next_retry_at) VALUES('future-retry',?,'failed',1,?)",
      ).bind(CARD_VERSION, now + 10_000),
      DB.prepare(
        "INSERT INTO article_cards(article_id,version,status,started_at) VALUES('fresh-started',?,'started',?)",
      ).bind(CARD_VERSION, now - CARD_STARTED_STALE_MS + 1_000),
    ]);

    expect(await seedCardJobs(DB, "live", now, 3)).toBe(3);
    const seeded = (
      await DB.prepare(
        "SELECT subject_id, sort_key FROM stage_jobs WHERE stage=? ORDER BY sort_key ASC, subject_id ASC",
      )
        .bind(CARD_GENERATE_STAGE)
        .all<{ subject_id: string; sort_key: number }>()
    ).results;
    expect(seeded.map((r) => r.subject_id)).toEqual([
      "already-seeded",
      "new-uncarded",
      "due-failed",
      "stale-started",
    ]);

    expect(await seedCardJobs(DB, "live", now, 3)).toBe(1);
    expect(
      await DB.prepare(
        "SELECT subject_id FROM stage_jobs WHERE stage=? AND subject_id='old-uncarded'",
      )
        .bind(CARD_GENERATE_STAGE)
        .first("subject_id"),
    ).toBe("old-uncarded");
    expect(await seedCardJobs(DB, "live", now, 10)).toBe(0);
  });

  it("atomically commits valid cards and emits embed jobs, and skips invalid cards without emitting or retrying", async () => {
    const now = Date.now();
    await insertArticle("c-valid", now - 10_000, "Nota valida");
    await insertArticle("c-invalid", now - 20_000, "Nota invalida");

    const ai = makeCardAi((messages) => ({
      response: messages[1].content.includes("invalida")
        ? "{}"
        : validCardResponse("Ficha valida"),
    }));
    const first = await drainCardJobs({
      env: { DB, AI: ai as unknown as Ai },
      db: DB,
      namespace: "live",
      nowMs: now,
      deadlineMs: Date.now() + 60_000,
    });
    expect(first).toMatchObject({
      stage: CARD_GENERATE_STAGE,
      seeded: 2,
      claimed: 2,
      done: 1,
      deferred: 0,
      failed: 0,
      details: {
        attempted: 2,
        ready: 1,
        invalid: 1,
        failed: 0,
        skippedExpired: 0,
        rateLimited: 0,
      },
    });
    expect(
      await DB.prepare(
        "SELECT status, claim_token, last_error FROM article_cards WHERE article_id='c-valid'",
      ).first(),
    ).toEqual({ status: "ready", claim_token: null, last_error: null });
    expect(
      await DB.prepare(
        "SELECT status, output_ref, attempts FROM stage_jobs WHERE stage=? AND subject_id='c-valid'",
      )
        .bind(CARD_GENERATE_STAGE)
        .first(),
    ).toEqual({ status: "done", output_ref: "card:c-valid", attempts: 0 });
    expect(
      await DB.prepare(
        "SELECT namespace, stage, subject_id, input_revision, algo_version, sort_key, status FROM stage_jobs WHERE stage=?",
      )
        .bind(EMBED_STAGE)
        .all()
        .then((r) => r.results),
    ).toEqual([
      {
        namespace: "live",
        stage: EMBED_STAGE,
        subject_id: "c-valid",
        input_revision: CARD_VERSION,
        algo_version: EMBED_ALGO_VERSION,
        sort_key: now - 10_000,
        status: "pending",
      },
    ]);

    expect(
      await DB.prepare(
        "SELECT status, card, claim_token FROM article_cards WHERE article_id='c-invalid'",
      ).first(),
    ).toEqual({ status: "invalid", card: null, claim_token: null });
    expect(
      await DB.prepare(
        "SELECT status, output_ref, attempts FROM stage_jobs WHERE stage=? AND subject_id='c-invalid'",
      )
        .bind(CARD_GENERATE_STAGE)
        .first(),
    ).toEqual({ status: "skipped", output_ref: "invalid", attempts: 0 });

    // Re-running later must never retry the invalid card or emit an embed job for it.
    const second = await drainCardJobs({
      env: { DB, AI: ai as unknown as Ai },
      db: DB,
      namespace: "live",
      nowMs: now + 60 * 60_000,
      deadlineMs: Date.now() + 60_000,
    });
    expect(second).toMatchObject({ seeded: 0, claimed: 0 });
    expect(ai.run).toHaveBeenCalledTimes(2);
  });

  it("rolls back ready/invalid card writes and embed emission if the stage_jobs lease is lost mid-flight", async () => {
    const now = Date.now();
    await insertArticle("c-stale-valid", now - 5_000, "Nota stale valida");
    await insertArticle("c-stale-invalid", now - 10_000, "Nota stale invalida");

    const ai = makeCardAi(async (messages) => {
      const id = messages[1].content.includes("invalida")
        ? "c-stale-invalid"
        : "c-stale-valid";
      await DB.prepare(
        "UPDATE stage_jobs SET claim_token='new-owner' WHERE stage=? AND subject_id=?",
      )
        .bind(CARD_GENERATE_STAGE, id)
        .run();
      return {
        response: id === "c-stale-invalid" ? "{}" : validCardResponse("Late"),
      };
    });

    const summary = await drainCardJobs({
      env: { DB, AI: ai as unknown as Ai },
      db: DB,
      namespace: "live",
      nowMs: now,
      deadlineMs: Date.now() + 60_000,
    });
    expect(summary).toMatchObject({
      claimed: 2,
      done: 0,
      details: { attempted: 2, ready: 0, invalid: 0 },
    });
    expect(
      await DB.prepare(
        "SELECT count(*) AS n FROM article_cards WHERE status IN ('ready','invalid')",
      ).first("n"),
    ).toBe(0);
    expect(
      await DB.prepare(
        "SELECT count(*) AS n FROM stage_jobs WHERE stage=?",
      )
        .bind(EMBED_STAGE)
        .first("n"),
    ).toBe(0);
    expect(
      (
        await DB.prepare(
          "SELECT status, claim_token FROM stage_jobs WHERE stage=? ORDER BY subject_id",
        )
          .bind(CARD_GENERATE_STAGE)
          .all()
      ).results,
    ).toEqual([
      { status: "leased", claim_token: "new-owner" },
      { status: "leased", claim_token: "new-owner" },
    ]);
  });

  it("retries transient AI errors with 5m/15m/45m backoff and transitions to DLQ at 3 attempts", async () => {
    const baseNow = Date.now();
    await insertArticle("c-err", baseNow - 10_000);
    const ai = makeCardAi(() => {
      throw new Error("boom-" + "x".repeat(250));
    });

    const step1 = await drainCardJobs({
      env: { DB, AI: ai as unknown as Ai },
      db: DB,
      namespace: "live",
      nowMs: baseNow,
      deadlineMs: Date.now() + 60_000,
    });
    expect(step1).toMatchObject({ failed: 1, details: { attempted: 1, failed: 1 } });
    const t1 = baseNow + 5 * 60_000;
    expect(
      await DB.prepare(
        "SELECT status, attempts, next_retry_at FROM stage_jobs WHERE stage=? AND subject_id='c-err'",
      )
        .bind(CARD_GENERATE_STAGE)
        .first(),
    ).toEqual({ status: "pending", attempts: 1, next_retry_at: t1 });
    expect(
      await DB.prepare(
        "SELECT status, attempts, next_retry_at, claim_token, last_error FROM article_cards WHERE article_id='c-err'",
      ).first(),
    ).toEqual({
      status: "failed",
      attempts: 1,
      next_retry_at: t1,
      claim_token: null,
      last_error: ("boom-" + "x".repeat(250)).slice(0, 200),
    });

    // Not due yet at t1 - 1.
    expect(
      await drainCardJobs({
        env: { DB, AI: ai as unknown as Ai },
        db: DB,
        namespace: "live",
        nowMs: t1 - 1,
        deadlineMs: Date.now() + 60_000,
      }),
    ).toMatchObject({ claimed: 0 });

    const step2 = await drainCardJobs({
      env: { DB, AI: ai as unknown as Ai },
      db: DB,
      namespace: "live",
      nowMs: t1,
      deadlineMs: Date.now() + 60_000,
    });
    expect(step2).toMatchObject({ failed: 1, details: { attempted: 1, failed: 1 } });
    const t2 = t1 + 15 * 60_000;
    expect(
      await DB.prepare(
        "SELECT status, attempts, next_retry_at FROM stage_jobs WHERE stage=? AND subject_id='c-err'",
      )
        .bind(CARD_GENERATE_STAGE)
        .first(),
    ).toEqual({ status: "pending", attempts: 2, next_retry_at: t2 });
    expect(
      await DB.prepare(
        "SELECT status, attempts, next_retry_at FROM article_cards WHERE article_id='c-err'",
      ).first(),
    ).toEqual({ status: "failed", attempts: 2, next_retry_at: t2 });

    const step3 = await drainCardJobs({
      env: { DB, AI: ai as unknown as Ai },
      db: DB,
      namespace: "live",
      nowMs: t2,
      deadlineMs: Date.now() + 60_000,
    });
    expect(step3).toMatchObject({ failed: 1, details: { attempted: 1, failed: 1 } });
    const t3 = t2 + 45 * 60_000;
    expect(
      await DB.prepare(
        "SELECT status, attempts, next_retry_at FROM stage_jobs WHERE stage=? AND subject_id='c-err'",
      )
        .bind(CARD_GENERATE_STAGE)
        .first(),
    ).toEqual({ status: "dlq", attempts: 3, next_retry_at: 0 });
    expect(
      await DB.prepare(
        "SELECT status, attempts, next_retry_at FROM article_cards WHERE article_id='c-err'",
      ).first(),
    ).toEqual({ status: "failed", attempts: 3, next_retry_at: t3 });
    expect(CARD_RETRY_BASE_MS).toBe(5 * 60_000);
    expect(ai.run).toHaveBeenCalledTimes(3);

    // Exhausted DLQ job is never claimed again even far past t3.
    expect(
      await drainCardJobs({
        env: { DB, AI: ai as unknown as Ai },
        db: DB,
        namespace: "live",
        nowMs: t3 + 60_000,
        deadlineMs: Date.now() + 60_000,
      }),
    ).toMatchObject({ seeded: 0, claimed: 0 });
    expect(ai.run).toHaveBeenCalledTimes(3);
  });

  it("commits transient card failure atomically with stage_jobs and rolls back on mismatched article_cards claim", async () => {
    const baseNow = Date.now();
    const errMsg = "transient-" + "z".repeat(250);
    await insertArticle("c-atomic-ok", baseNow - 10_000, "Nota falla atomica");
    const okAi = makeCardAi(() => {
      throw new Error(errMsg);
    });

    const okSummary = await drainCardJobs({
      env: { DB, AI: okAi as unknown as Ai },
      db: DB,
      namespace: "live",
      nowMs: baseNow,
      deadlineMs: Date.now() + 60_000,
    });
    expect(okSummary).toMatchObject({
      claimed: 1,
      done: 0,
      failed: 1,
      details: { attempted: 1, failed: 1 },
    });
    const expectedRetryAt = baseNow + 5 * 60_000;
    expect(
      await DB.prepare(
        "SELECT status, attempts, next_retry_at, claim_token, lease_until, last_error, updated_at FROM stage_jobs WHERE stage=? AND subject_id='c-atomic-ok'",
      )
        .bind(CARD_GENERATE_STAGE)
        .first(),
    ).toEqual({
      status: "pending",
      attempts: 1,
      next_retry_at: expectedRetryAt,
      claim_token: null,
      lease_until: 0,
      last_error: errMsg.slice(0, 500),
      updated_at: baseNow,
    });
    expect(
      await DB.prepare(
        "SELECT status, attempts, next_retry_at, claim_token, last_error, updated_at FROM article_cards WHERE article_id='c-atomic-ok'",
      ).first(),
    ).toEqual({
      status: "failed",
      attempts: 1,
      next_retry_at: expectedRetryAt,
      claim_token: null,
      last_error: errMsg.slice(0, 200),
      updated_at: baseNow,
    });

    // Mutate article_cards.claim_token mid-flight before throwing: failJob must
    // abort the whole batch, leaving stage_jobs leased and unchanged.
    await insertArticle(
      "c-atomic-mismatch",
      baseNow - 5_000,
      "Nota claim distinto",
    );
    let preFailureJob: Record<string, unknown> | null = null;
    const mismatchAi = makeCardAi(async () => {
      preFailureJob = await DB.prepare(
        "SELECT status, attempts, next_retry_at, claim_token, lease_until, last_error, updated_at FROM stage_jobs WHERE stage=? AND subject_id='c-atomic-mismatch'",
      )
        .bind(CARD_GENERATE_STAGE)
        .first();
      await DB.prepare(
        "UPDATE article_cards SET claim_token='other-card-claim' WHERE article_id='c-atomic-mismatch'",
      ).run();
      throw new Error("should-roll-back");
    });

    const mismatchSummary = await drainCardJobs({
      env: { DB, AI: mismatchAi as unknown as Ai },
      db: DB,
      namespace: "live",
      nowMs: baseNow,
      deadlineMs: Date.now() + 60_000,
    });
    expect(mismatchSummary).toMatchObject({
      claimed: 1,
      done: 0,
      failed: 0,
      details: { attempted: 1, failed: 0 },
    });
    expect(preFailureJob).toMatchObject({
      status: "leased",
      attempts: 0,
      next_retry_at: 0,
      last_error: null,
    });
    expect(
      await DB.prepare(
        "SELECT status, attempts, next_retry_at, claim_token, lease_until, last_error, updated_at FROM stage_jobs WHERE stage=? AND subject_id='c-atomic-mismatch'",
      )
        .bind(CARD_GENERATE_STAGE)
        .first(),
    ).toEqual(preFailureJob);
    expect(
      await DB.prepare(
        "SELECT status, attempts, next_retry_at, claim_token, last_error FROM article_cards WHERE article_id='c-atomic-mismatch'",
      ).first(),
    ).toEqual({
      status: "started",
      attempts: 0,
      next_retry_at: 0,
      claim_token: "other-card-claim",
      last_error: null,
    });
  });

  it("defers claimed card jobs on AI rate-limit denial with no attempt increment", async () => {
    const now = Date.now();
    await insertArticle("rl-1", now - 10_000);
    await insertArticle("rl-2", now - 20_000);
    for (let i = 0; i < 18; i++) {
      expect(
        await reserveAiSlot(DB, { model: CARD_MODEL, lane: "live", nowMs: now }),
      ).toBe(true);
    }
    const ai = makeCardAi(() => ({ response: validCardResponse("Should not run") }));
    const summary = await drainCardJobs({
      env: { DB, AI: ai as unknown as Ai },
      db: DB,
      namespace: "live",
      nowMs: now,
      deadlineMs: Date.now() + 60_000,
    });
    expect(summary).toMatchObject({
      skipped: "rate_limit",
      claimed: 2,
      done: 0,
      deferred: 2,
      failed: 0,
      details: { attempted: 0, rateLimited: 1 },
    });
    expect(ai.run).not.toHaveBeenCalled();
    expect(
      await DB.prepare("SELECT count(*) AS n FROM article_cards").first("n"),
    ).toBe(0);
    expect(
      (
        await DB.prepare(
          "SELECT subject_id, status, attempts, next_retry_at FROM stage_jobs WHERE stage=? ORDER BY subject_id",
        )
          .bind(CARD_GENERATE_STAGE)
          .all()
      ).results,
    ).toEqual([
      {
        subject_id: "rl-1",
        status: "pending",
        attempts: 0,
        next_retry_at: now + 60_000,
      },
      {
        subject_id: "rl-2",
        status: "pending",
        attempts: 0,
        next_retry_at: now,
      },
    ]);
  });

  it("skips expired cards after claim and after reserveAiSlot while preserving exact WINDOW boundary", async () => {
    const baseNow = Date.now();
    let clockNow = baseNow;
    const nowSpy = vi.spyOn(Date, "now").mockImplementation(() => clockNow);
    try {
      await insertArticle("exp-pre", baseNow - WINDOW - 1);
      await insertArticle("exp-post-slot", baseNow - WINDOW + 1_000);
      // Force-seed exp-pre so it enters claimDueJobs despite being expired.
      await DB.prepare(
        "INSERT INTO stage_jobs(namespace,stage,subject_id,input_revision,algo_version,status,sort_key,created_at,updated_at) VALUES('live',?,'exp-pre',?,?,'pending',?,?,?)",
      )
        .bind(
          CARD_GENERATE_STAGE,
          CARD_VERSION,
          CARD_VERSION,
          -(baseNow - WINDOW - 1),
          baseNow,
          baseNow,
        )
        .run();
      await seedCardJobs(DB, "live", baseNow, 10);

      let slotInserts = 0;
      const advancingDb = new Proxy(DB, {
        get(target, prop, receiver) {
          if (prop === "prepare") {
            return (sql: string) => {
              const stmt = target.prepare(sql);
              if (!sql.includes("INSERT INTO ai_rate_requests")) return stmt;
              return new Proxy(stmt, {
                get(sTarget, sProp, sReceiver) {
                  if (sProp === "bind") {
                    return (...args: unknown[]) => {
                      const bound = sTarget.bind(...args);
                      return new Proxy(bound, {
                        get(bTarget, bProp, bReceiver) {
                          if (bProp === "run") {
                            return async () => {
                              const res = await bTarget.run();
                              slotInserts++;
                              if (slotInserts === 1) {
                                // Advance 2s: exp-post-slot becomes < now - WINDOW after reserveAiSlot.
                                clockNow = baseNow + 2_000;
                              }
                              return res;
                            };
                          }
                          const val = Reflect.get(bTarget, bProp, bReceiver);
                          return typeof val === "function"
                            ? val.bind(bTarget)
                            : val;
                        },
                      });
                    };
                  }
                  const val = Reflect.get(sTarget, sProp, sReceiver);
                  return typeof val === "function" ? val.bind(sTarget) : val;
                },
              });
            };
          }
          const val = Reflect.get(target, prop, receiver);
          return typeof val === "function" ? val.bind(target) : val;
        },
      });

      const ai = makeCardAi(() => ({
        response: validCardResponse("Exact boundary ok"),
      }));
      const expiredSummary = await drainCardJobs({
        env: { DB: advancingDb, AI: ai as unknown as Ai },
        db: advancingDb,
        namespace: "live",
        deadlineMs: baseNow + 120_000,
      });
      expect(slotInserts).toBe(1);
      expect(expiredSummary).toMatchObject({
        claimed: 2,
        done: 0,
        details: { attempted: 0, ready: 0, skippedExpired: 2 },
      });
      expect(ai.run).not.toHaveBeenCalled();

      // Verify exact published_at === now - WINDOW boundary is NOT expired (`<`).
      await insertArticle("exact-window", clockNow - WINDOW);
      const exactSummary = await drainCardJobs({
        env: { DB, AI: ai as unknown as Ai },
        db: DB,
        namespace: "live",
        deadlineMs: clockNow + 120_000,
      });
      expect(exactSummary).toMatchObject({
        seeded: 1,
        claimed: 1,
        done: 1,
        details: { attempted: 1, ready: 1, skippedExpired: 0 },
      });
      expect(ai.run).toHaveBeenCalledTimes(1);
      expect(
        (
          await DB.prepare(
            "SELECT subject_id, status, output_ref FROM stage_jobs WHERE stage=? ORDER BY subject_id",
          )
            .bind(CARD_GENERATE_STAGE)
            .all()
        ).results,
      ).toEqual([
        { subject_id: "exact-window", status: "done", output_ref: "card:exact-window" },
        { subject_id: "exp-post-slot", status: "skipped", output_ref: "expired" },
        { subject_id: "exp-pre", status: "skipped", output_ref: "expired" },
      ]);
    } finally {
      nowSpy.mockRestore();
    }
  });

  it("releases pipelineLease before AI generation in refresh() and routes all 3 crons through all 4 stages", async () => {
    const now = Date.now();
    vi.stubGlobal("fetch", async () => new Response("<rss><channel></channel></rss>"));

    // 1. */3 * * * * -> refresh(): pipelineLease must be released before AI runs.
    await insertArticle("sched-refresh", now - 10_000, "Nota refresh");
    let leaseDuringAi: unknown = "unset";
    const refreshAi = makeCardAi(async () => {
      leaseDuringAi = await DB.prepare(
        "SELECT owner_id FROM pipeline_leases WHERE name='pipeline'",
      ).first("owner_id");
      return { response: validCardResponse("Refresh card") };
    });
    await worker.scheduled(
      { cron: "*/3 * * * *" } as ScheduledController,
      { DB, AI: refreshAi as unknown as Ai },
    );
    expect(leaseDuringAi).toBeNull();
    expect(
      await DB.prepare(
        "SELECT status FROM stage_jobs WHERE stage=? AND subject_id='sched-refresh'",
      )
        .bind(CARD_GENERATE_STAGE)
        .first("status"),
    ).toBe("done");
    expect(
      await DB.prepare(
        "SELECT status FROM stage_jobs WHERE stage=? AND subject_id='sched-refresh'",
      )
        .bind(EMBED_STAGE)
        .first("status"),
    ).toBe("done");
    expect(
      await DB.prepare(
        "SELECT status FROM stage_jobs WHERE stage=? AND subject_id='sched-refresh'",
      )
        .bind(CLUSTER_ASSIGN_STAGE)
        .first("status"),
    ).toBe("done");

    // 2. 1-59/3 * * * * and 2-59/3 * * * * both run all 4 stages including card_generate.
    for (const [idx, cron] of [
      "1-59/3 * * * *",
      "2-59/3 * * * *",
    ].entries()) {
      const id = `sched-shadow-${idx}`;
      await insertArticle(id, now - 5_000 + idx * 1000, `Nota ${id}`);
      const ai = makeCardAi(() => ({
        response: validCardResponse(`Shadow card ${idx}`),
      }));
      await worker.scheduled(
        { cron } as ScheduledController,
        { DB, AI: ai as unknown as Ai },
      );
      expect(
        await DB.prepare(
          "SELECT status FROM stage_jobs WHERE stage=? AND subject_id=?",
        )
          .bind(CARD_GENERATE_STAGE, id)
          .first("status"),
      ).toBe("done");
      expect(
        await DB.prepare(
          "SELECT status FROM stage_jobs WHERE stage=? AND subject_id=?",
        )
          .bind(CLUSTER_ASSIGN_STAGE, id)
          .first("status"),
      ).toBe("done");
    }

    // 3. POST /api/shadow-cluster keeps dispatching only the 3 post-card stages.
    await insertArticle("post-shadow-only", now - 1_000, "No generar card");
    const postAi = makeCardAi(() => ({
      response: validCardResponse("Should not run"),
    }));
    const postRes = await worker.fetch(
      new Request("https://noema.rodrigouroz.com/api/shadow-cluster", {
        method: "POST",
        headers: { Authorization: "Bearer tok" },
      }),
      { DB, AI: postAi as unknown as Ai, REFRESH_TOKEN: "tok" },
    );
    expect(postRes.status).toBe(200);
    const body = (await postRes.json()) as { byStage: Record<string, unknown> };
    expect(Object.keys(body.byStage)).toEqual([
      EMBED_STAGE,
      CLUSTER_ASSIGN_STAGE,
      STORY_MATERIALIZE_STAGE,
    ]);
    expect(postAi.run).not.toHaveBeenCalled();

    // 4. Direct refresh() returns backward-compatible counts plus dispatch summary
    // (and picks up both post-shadow-only and direct-refresh).
    await insertArticle("direct-refresh", now - 500, "Direct refresh");
    const directAi = makeCardAi(() => ({
      response: validCardResponse("Direct card"),
    }));
    const directRes = await refresh({ DB, AI: directAi as unknown as Ai });
    expect(directRes).toMatchObject({
      fetched: 0,
      attempted: 2,
      ready: 2,
      invalid: 0,
      failed: 0,
      dispatch: expect.objectContaining({
        byStage: expect.objectContaining({
          [CARD_GENERATE_STAGE]: expect.objectContaining({ done: 2 }),
          [EMBED_STAGE]: expect.objectContaining({ done: 2 }),
          [CLUSTER_ASSIGN_STAGE]: expect.objectContaining({ done: 2 }),
        }),
      }),
    });
  });
});

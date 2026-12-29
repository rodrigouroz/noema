import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getPlatformProxy } from "wrangler";
import worker from "../src/cards/worker";
import { pipelineLease } from "../src/pipeline/lease";
import {
  averageLinkageScore,
  planConsolidationMerges,
  type ActiveCluster,
} from "../src/shadow-cluster/consolidate";
import {
  parseJudgeResponse,
  selectGrayBandCandidate,
} from "../src/shadow-cluster/judge";
import {
  computeClusterMetrics,
  computeRankScore,
  isSyndicated,
} from "../src/shadow-cluster/metrics";
import {
  adjustPair,
  cleanText,
  extractFeatures,
  scoreCluster,
  scorePair,
} from "../src/shadow-cluster/rules";
import { shadowCluster } from "../src/shadow-cluster/runner";
import {
  EMBEDDING_DIM,
  EMBEDDING_MODEL,
  QUANTIZED_VEC_BYTES,
  type MemberVectorData,
  type ShadowCard,
} from "../src/shadow-cluster/types";
import {
  dequantizeInt8,
  dotQuantized,
  l2Normalize,
  packFactVectors,
  quantizeInt8,
  unpackFactVectors,
} from "../src/shadow-cluster/vectors";
import { upgradeSchema } from "./migrations";

function makeDeterministicVec(seed: number, dim = EMBEDDING_DIM): Float32Array {
  const arr = new Float32Array(dim);
  let x = seed >>> 0;
  for (let i = 0; i < dim; i++) {
    x = (1664525 * x + 1013904223) >>> 0;
    arr[i] = (x / 0xffffffff) * 2 - 1;
  }
  return l2Normalize(arr);
}

function makePerturbedVec(
  base: Float32Array,
  seed: number,
  noiseWeight: number,
): Float32Array {
  const noise = makeDeterministicVec(seed, base.length);
  const out = new Float32Array(base.length);
  for (let i = 0; i < base.length; i++) {
    out[i] = base[i] + noise[i] * noiseWeight;
  }
  return l2Normalize(out);
}

function cosineF32(a: Float32Array, b: Float32Array): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}

function makeCard(overrides: Partial<ShadowCard> = {}): ShadowCard {
  return {
    article_id: "card-1",
    source_id: "clarin",
    published_at: Date.parse("2026-12-29T15:00:00-03:00"),
    fetched_at: Date.parse("2026-12-29T15:05:00-03:00"),
    content_type: "news",
    neutral_headline: "El juez inhibió los bienes de Manuel Adorni",
    original_title: "Inhibieron los bienes de Adorni",
    summary:
      "La Justicia federal ordenó la inhibición general de bienes de Manuel Adorni en el marco de la investigación judicial.",
    facts: [
      "El juez federal ordenó la inhibición general de bienes de Manuel Adorni.",
      "La medida incluye prohibición de salida del país.",
    ],
    entities: ["manuel adorni", "juez federal"],
    category: "Judiciales",
    scope: "argentina",
    canonical_event_date: "2026-12-29",
    date_precision: "day",
    ...overrides,
  };
}

function makeMember(
  card: ShadowCard,
  tf: Float32Array,
  nt: Float32Array = tf,
  ots: Float32Array = tf,
  facts: Float32Array[] = [],
): MemberVectorData {
  const qFacts = facts.map((v) => quantizeInt8(v));
  return {
    card,
    features: extractFeatures(card),
    vectors: {
      article_id: card.article_id,
      embedding_model: EMBEDDING_MODEL,
      vec_title_facts: quantizeInt8(tf),
      vec_neutral_title: quantizeInt8(nt),
      vec_orig_title_summary: quantizeInt8(ots),
      fact_vectors: packFactVectors(qFacts, tf.length),
      fact_count: qFacts.length,
    },
  };
}

describe("Int8 quantization", () => {
  it("packs 1024-dim vectors into exactly 1028 bytes with cosine error < 0.001", () => {
    const a = makeDeterministicVec(101);
    const b = makePerturbedVec(a, 202, 0.45);
    const qa = quantizeInt8(a);
    const qb = quantizeInt8(b);

    expect(qa.byteLength).toBe(QUANTIZED_VEC_BYTES);
    expect(qb.byteLength).toBe(1028);

    const exact = cosineF32(a, b);
    const approx = dotQuantized(qa, qb);
    expect(Math.abs(exact - approx)).toBeLessThan(0.001);

    const da = dequantizeInt8(qa);
    expect(Math.abs(cosineF32(a, da) - 1)).toBeLessThan(0.001);
  });

  it("round-trips packed fact vectors with zero-copy views", () => {
    const v1 = quantizeInt8(makeDeterministicVec(1));
    const v2 = quantizeInt8(makeDeterministicVec(2));
    const blob = packFactVectors([v1, v2], EMBEDDING_DIM);
    expect(blob.byteLength).toBe(2 * QUANTIZED_VEC_BYTES);

    const unpacked = unpackFactVectors(blob, 2);
    expect(unpacked).toHaveLength(2);
    expect(dotQuantized(unpacked[0], v1)).toBeCloseTo(1, 3);
    expect(dotQuantized(unpacked[1], v2)).toBeCloseTo(1, 3);
  });
});

describe("event rules & hard vetoes", () => {
  it("folds Spanish accents cleanly", () => {
    expect(cleanText("Economía, Córdoba y Última Acción")).toBe(
      "economia, cordoba y ultima accion",
    );
  });

  it("vetoes live vs non-live mismatch", () => {
    const a = makeCard({ original_title: "En vivo: últimas noticias del día" });
    const b = makeCard({ original_title: "Inhibieron los bienes de Adorni" });
    expect(adjustPair(a, b, extractFeatures(a), extractFeatures(b))).toBe(-1);
  });

  it("vetoes weather alerts without shared non-generic place entity", () => {
    const a = makeCard({
      neutral_headline: "Alerta del SMN por tormentas fuertes en Mendoza",
      entities: ["smn", "servicio meteorologico nacional", "mendoza"],
    });
    const b = makeCard({
      neutral_headline: "Alerta del SMN por tormentas fuertes en Córdoba",
      entities: ["smn", "servicio meteorologico nacional", "cordoba"],
    });
    expect(adjustPair(a, b, extractFeatures(a), extractFeatures(b))).toBe(-1);
  });

  it("vetoes FX dollar rate reports across different days or subtypes", () => {
    const blue = makeCard({
      neutral_headline: "El dólar blue cotiza a $1200",
      published_day: "2026-12-29",
    });
    const mep = makeCard({
      neutral_headline: "El dólar MEP cotiza a $1180",
      published_day: "2026-12-29",
    });
    const blueYesterday = makeCard({
      neutral_headline: "El dólar blue cotiza a $1190",
      published_day: "2026-12-28",
    });
    expect(adjustPair(blue, mep, extractFeatures(blue), extractFeatures(mep))).toBe(-1);
    expect(
      adjustPair(
        blue,
        blueYesterday,
        extractFeatures(blue),
        extractFeatures(blueYesterday),
      ),
    ).toBe(-1);
  });

  it("vetoes BCRA daily reserve/purchase reports across different days or event dates", () => {
    const day1 = makeCard({
      neutral_headline: "El BCRA anotó su segunda jornada sin compras de reservas",
      published_day: "2026-12-28",
      canonical_event_date: "2026-12-28",
      date_precision: "day",
    });
    const day2 = makeCard({
      neutral_headline: "El BCRA anotó su tercera jornada sin compras de reservas",
      published_day: "2026-12-29",
      canonical_event_date: "2026-12-29",
      date_precision: "day",
    });
    expect(adjustPair(day1, day2, extractFeatures(day1), extractFeatures(day2))).toBe(-1);
  });

  it("always keeps opinion articles as singletons", () => {
    const vec = makeDeterministicVec(42);
    const news = makeMember(makeCard({ article_id: "n1", content_type: "news" }), vec);
    const opinion = makeMember(
      makeCard({ article_id: "o1", content_type: "opinion" }),
      vec,
    );
    expect(scorePair(news, opinion).score).toBe(-1);
    expect(scoreCluster(opinion, "c1", [news]).vetoed).toBe(true);
  });
});

describe("gray-band LLM judge", () => {
  it("selects only non-vetoed candidates inside gray band with size < 30", () => {
    const candidate = selectGrayBandCandidate([
      {
        cluster_id: "vetoed",
        score: 0.7,
        vetoed: true,
        best_article_id: "v1",
        best_pair_score: 0.7,
        best_neutral_sim: 0.9,
        best_title_facts_sim: 0.9,
        size: 2,
      },
      {
        cluster_id: "too_big",
        score: 0.71,
        vetoed: false,
        best_article_id: "b1",
        best_pair_score: 0.71,
        best_neutral_sim: 0.9,
        best_title_facts_sim: 0.9,
        size: 30,
      },
      {
        cluster_id: "low_nt",
        score: 0.7,
        vetoed: false,
        best_article_id: "l1",
        best_pair_score: 0.7,
        best_neutral_sim: 0.5,
        best_title_facts_sim: 0.9,
        size: 2,
      },
      {
        cluster_id: "ok",
        score: 0.68,
        vetoed: false,
        best_article_id: "ok1",
        best_pair_score: 0.68,
        best_neutral_sim: 0.7,
        best_title_facts_sim: 0.8,
        size: 3,
      },
    ]);
    expect(candidate?.cluster_id).toBe("ok");
  });

  it("parses valid JSON and fails closed on malformed responses", () => {
    expect(parseJudgeResponse('{"same_event": true, "reason": "mismo hecho"}')).toEqual({
      same_event: true,
      reason: "mismo hecho",
    });
    expect(parseJudgeResponse('{"same_event": false, "reason": "distinto"}')).toEqual({
      same_event: false,
      reason: "distinto",
    });
    expect(parseJudgeResponse("not json at all").same_event).toBe(false);
    expect(parseJudgeResponse('{"same_event": "true"}').same_event).toBe(false);
    expect(parseJudgeResponse(null).same_event).toBe(false);
  });
});

describe("average-linkage consolidation", () => {
  it("merges split clusters of the same event without losing members", () => {
    const base = makeDeterministicVec(77);
    const m1 = makeMember(makeCard({ article_id: "a1", source_id: "clarin" }), base);
    const m2 = makeMember(
      makeCard({ article_id: "a2", source_id: "infobae" }),
      makePerturbedVec(base, 78, 0.12),
    );
    const c1: ActiveCluster = { id: "c1", first_published_at: m1.card.published_at, members: [m1] };
    const c2: ActiveCluster = { id: "c2", first_published_at: m2.card.published_at, members: [m2] };

    const merges = planConsolidationMerges([c1, c2]);
    expect(merges).toHaveLength(1);
    expect(merges[0].target_id).toBe("c1");
    expect(merges[0].source_id).toBe("c2");
    expect(merges[0].member_ids).toEqual(["a2"]);
  });

  it("refuses to chain-merge when any cross-cluster pair is vetoed", () => {
    const base = makeDeterministicVec(88);
    const m1 = makeMember(
      makeCard({
        article_id: "m1",
        neutral_headline: "El dólar blue cotiza a $1200",
        published_day: "2026-12-28",
      }),
      base,
    );
    const m2 = makeMember(
      makeCard({
        article_id: "m2",
        neutral_headline: "El dólar blue cotiza a $1210",
        published_day: "2026-12-29",
      }),
      base,
    );
    const c1: ActiveCluster = { id: "c1", first_published_at: 1, members: [m1] };
    const c2: ActiveCluster = { id: "c2", first_published_at: 2, members: [m2] };
    expect(averageLinkageScore(c1, c2)).toBe(-1);
    expect(planConsolidationMerges([c1, c2])).toHaveLength(0);
  });
});

describe("corroboration, syndication, novelty, and ranking", () => {
  it("collapses syndicated copies and counts novel facts across later cards", () => {
    const vecOts = makeDeterministicVec(50);
    const f1 = makeDeterministicVec(51);
    const f2 = makeDeterministicVec(52);

    const a = makeMember(
      makeCard({
        article_id: "a",
        source_id: "na",
        published_at: Date.parse("2026-12-29T10:00:00-03:00"),
        facts: ["Hecho uno"],
      }),
      vecOts,
      vecOts,
      vecOts,
      [f1],
    );
    const bSynd = makeMember(
      makeCard({
        article_id: "b",
        source_id: "perfil",
        published_at: Date.parse("2026-12-29T11:00:00-03:00"),
        facts: ["Hecho uno repetido"],
      }),
      vecOts,
      vecOts,
      makePerturbedVec(vecOts, 53, 0.2), // high sim with NA -> syndicated
      [f1],
    );
    const cIndep = makeMember(
      makeCard({
        article_id: "c",
        source_id: "lanacion",
        published_at: Date.parse("2026-12-29T12:00:00-03:00"),
        summary:
          "Otra redacción independiente describe los alcances de la resolución judicial con testimonios propios y cronología detallada.",
        facts: ["Hecho uno", "Hecho dos completamente nuevo"],
      }),
      vecOts,
      vecOts,
      makeDeterministicVec(999), // independent reporting
      [f1, f2],
    );

    expect(isSyndicated(a, bSynd)).toBe(true);
    expect(isSyndicated(a, cIndep)).toBe(false);

    const nowMs = Date.parse("2026-12-29T12:00:00-03:00");
    const metrics = computeClusterMetrics([cIndep, bSynd, a], nowMs);
    expect(metrics.card_count).toBe(3);
    expect(metrics.independent_outlet_count).toBe(2); // {a, b} collapsed + {c}
    expect(metrics.lead_article_id).toBe("a");
    expect(metrics.last_new_fact_at).toBe(cIndep.card.published_at);
    expect(metrics.members[0].new_fact_count).toBe(1);
    expect(metrics.members[1].is_syndicated_copy).toBe(true);
    expect(metrics.members[1].new_fact_count).toBe(0);
    expect(metrics.members[2].is_syndicated_copy).toBe(false);
    expect(metrics.members[2].new_facts).toEqual(["Hecho dos completamente nuevo"]);
    expect(metrics.rank_score).toBeCloseTo(computeRankScore(2, cIndep.card.published_at, nowMs), 6);
  });
});

describe("D1 integration, lease isolation, and byte-identical feed", () => {
  let dispose: () => Promise<void>;
  let DB: D1Database;

  beforeAll(async () => {
    const proxy = await getPlatformProxy<{ DB: D1Database }>({
      persist: false,
      configPath: "wrangler.phase1.toml",
    });
    DB = proxy.env.DB;
    dispose = () => proxy.dispose();

    for (const statement of readFileSync("migrations/0001_init.sql", "utf8")
      .trim()
      .split(/;\n(?=CREATE)/)) {
      await DB.prepare(statement).run();
    }
    await upgradeSchema(DB);
    await DB.batch([
      DB.prepare(
        "INSERT INTO sources(id,name,domain,feed_urls_json,poll_interval_minutes,paywall_excerpt_only,enabled) VALUES('clarin','Clarín','clarin.com','[]',60,0,1)",
      ),
      DB.prepare(
        "INSERT INTO sources(id,name,domain,feed_urls_json,poll_interval_minutes,paywall_excerpt_only,enabled) VALUES('infobae','Infobae','infobae.com','[]',60,0,1)",
      ),
    ]);

    const now = Date.now();
    const card1 = {
      content_type: "news",
      neutral_headline: "El juez inhibió los bienes de Manuel Adorni",
      facts: ["El juez federal ordenó la inhibición general de bienes de Manuel Adorni."],
      attributions: [],
      entities: ["manuel adorni", "juez federal"],
      category: "Judiciales",
      scope: "argentina",
      canonical_event_date: "2026-12-29",
      date_precision: "day",
    };
    const card2 = {
      content_type: "news",
      neutral_headline: "La Justicia inhibió los bienes de Manuel Adorni",
      facts: ["La Justicia federal inhibió los bienes de Manuel Adorni y prohibió salir del país."],
      attributions: [],
      entities: ["manuel adorni", "juez federal"],
      category: "Judiciales",
      scope: "argentina",
      canonical_event_date: "2026-12-29",
      date_precision: "day",
    };

    await DB.batch([
      DB.prepare(
        "INSERT INTO articles(id,source_id,url,normalized_url,url_hash,title,description,published_at,fetched_at) VALUES('art-1','clarin','https://clarin.com/1','https://clarin.com/1','h1','Inhibieron bienes de Adorni','Resumen uno',?,?)",
      ).bind(now - 60_000, now - 60_000),
      DB.prepare(
        "INSERT INTO article_cards(article_id,version,status,card) VALUES('art-1','v4','ready',?)",
      ).bind(JSON.stringify(card1)),
      DB.prepare(
        "INSERT INTO articles(id,source_id,url,normalized_url,url_hash,title,description,published_at,fetched_at) VALUES('art-2','infobae','https://infobae.com/2','https://infobae.com/2','h2','Ordenan inhibición de Adorni','Resumen dos distinto y más extenso sobre la causa',?,?)",
      ).bind(now - 30_000, now - 30_000),
      DB.prepare(
        "INSERT INTO article_cards(article_id,version,status,card) VALUES('art-2','v4','ready',?)",
      ).bind(JSON.stringify(card2)),
    ]);
  }, 15_000);

  afterAll(async () => {
    await dispose();
  });

  it("keeps pipeline and shadow_cluster leases completely independent", async () => {
    const pipeline = pipelineLease(DB, "run-pipe", "pipeline");
    const shadow = pipelineLease(DB, "run-shadow", "shadow_cluster");
    expect(await pipeline.acquire()).toBe(true);
    expect(await shadow.acquire()).toBe(true);
    expect(await pipelineLease(DB, "run-shadow-2", "shadow_cluster").acquire()).toBe(false);
    await pipeline.release();
    await shadow.release();
  });

  it("runs shadow clustering without changing HTML or /api/cards JSON by a single byte", async () => {
    const env = { DB };
    const htmlBefore = await (
      await worker.fetch(new Request("https://noema.rodrigouroz.com/"), env)
    ).text();
    const jsonBefore = await (
      await worker.fetch(new Request("https://noema.rodrigouroz.com/api/cards"), env)
    ).text();

    const sharedVec = Array.from(makeDeterministicVec(321));
    const mockAI = {
      async run(model: string, input: { text?: string[] }) {
        if (model === EMBEDDING_MODEL) {
          return { data: (input.text ?? []).map(() => sharedVec) };
        }
        return { response: JSON.stringify({ same_event: false, reason: "mock" }) };
      },
    } as unknown as Ai;

    const result = await shadowCluster({ DB, AI: mockAI });
    expect(result.assigned).toBe(2);
    expect(result.merged_event).toBe(1);
    expect(result.singletons).toBe(1);
    expect(result.failed).toBe(0);

    // Check D1 shadow tables populated
    const { results: clusters } = await DB.prepare(
      "SELECT id, status, card_count, independent_outlet_count FROM shadow_clusters WHERE status='active'",
    ).all<{ id: string; status: string; card_count: number; independent_outlet_count: number }>();
    expect(clusters).toHaveLength(1);
    expect(clusters[0].card_count).toBe(2);
    expect(clusters[0].independent_outlet_count).toBe(1);

    // Re-running is completely idempotent
    const second = await shadowCluster({ DB, AI: mockAI });
    expect(second.assigned).toBe(0);
    expect(second.attempted).toBe(0);

    // Feed HTML and JSON must be BYTE-IDENTICAL
    const htmlAfter = await (
      await worker.fetch(new Request("https://noema.rodrigouroz.com/"), env)
    ).text();
    const jsonAfter = await (
      await worker.fetch(new Request("https://noema.rodrigouroz.com/api/cards"), env)
    ).text();
    expect(htmlAfter).toBe(htmlBefore);
    expect(jsonAfter).toBe(jsonBefore);
  });

  it("authenticates POST /api/shadow-cluster identically to /api/refresh", async () => {
    const r404 = await worker.fetch(
      new Request("https://noema.rodrigouroz.com/api/shadow-cluster", { method: "POST" }),
      { DB },
    );
    expect(r404.status).toBe(404);

    const r401 = await worker.fetch(
      new Request("https://noema.rodrigouroz.com/api/shadow-cluster", { method: "POST" }),
      { DB, REFRESH_TOKEN: "secret" },
    );
    expect(r401.status).toBe(401);

    const r200 = await worker.fetch(
      new Request("https://noema.rodrigouroz.com/api/shadow-cluster", {
        method: "POST",
        headers: { Authorization: "Bearer secret" },
      }),
      { DB, REFRESH_TOKEN: "secret" },
    );
    expect(r200.status).toBe(200);
    expect(await r200.json()).toMatchObject({ skipped: "ai_unavailable" });
  });

  it("records exponential backoff failures in shadow_cluster_state on AI errors", async () => {
    const now = Date.now();
    await DB.batch([
      DB.prepare(
        "INSERT INTO articles(id,source_id,url,normalized_url,url_hash,title,description,published_at,fetched_at) VALUES('art-fail','clarin','https://clarin.com/fail','https://clarin.com/fail','hfail','Nota error','Resumen',?,?)",
      ).bind(now - 10_000, now - 10_000),
      DB.prepare(
        "INSERT INTO article_cards(article_id,version,status,card) VALUES('art-fail','v4','ready',?)",
      ).bind(
        JSON.stringify({
          content_type: "news",
          neutral_headline: "Nota que falla",
          facts: ["Un hecho de prueba."],
          attributions: [],
          entities: [],
          category: "Otros",
          scope: "argentina",
          canonical_event_date: null,
          date_precision: "unknown",
        }),
      ),
    ]);

    const failingAI = {
      async run() {
        throw new Error("Workers AI 503");
      },
    } as unknown as Ai;

    const res = await shadowCluster({ DB, AI: failingAI }, { nowMs: now });
    expect(res.failed).toBe(1);

    const state = await DB.prepare(
      "SELECT status, attempts, next_retry_at, last_error FROM shadow_cluster_state WHERE article_id='art-fail'",
    ).first<{ status: string; attempts: number; next_retry_at: number; last_error: string }>();
    expect(state?.status).toBe("failed");
    expect(state?.attempts).toBe(1);
    expect(state?.next_retry_at).toBe(now + 60_000);
    expect(state?.last_error).toContain("503");

    // Immediate retry should skip due to backoff
    const skip = await shadowCluster({ DB, AI: failingAI }, { nowMs: now + 10_000 });
    expect(skip.failed).toBe(0);
    expect(skip.attempted).toBe(0);
  });
});

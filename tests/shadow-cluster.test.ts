import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { getPlatformProxy } from "wrangler";
import worker, {
  CARD_REFRESH_CRONS,
  SHADOW_CLUSTER_CRONS,
} from "../src/cards/worker";
import { pipelineLease } from "../src/pipeline/lease";
import {
  averageLinkageScore,
  planConsolidationMerges,
  type ActiveCluster,
} from "../src/shadow-cluster/consolidate";
import {
  callWorkersAiJudge,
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
  formatPublishedDay,
  scoreCluster,
  scorePair,
} from "../src/shadow-cluster/rules";
import {
  ACTIVE_WINDOW_MS,
  BACKLOG_JUDGE_BUDGET_SHARE,
  cleanupLegacySingletons,
  cleanupOutOfWindowSingletons,
  countRecentShadowAiRequests,
  EMBED_MIN_REMAINING_MS,
  isPipelineLeaseActive,
  LIVE_CARD_AGE_MS,
  MAX_CARDS_PER_RUN,
  MAX_EMBED_CHUNK,
  MAX_EMBED_REQUESTS_PER_RUN,
  MAX_JUDGE_CALLS_PER_RUN,
  MAX_LEGACY_CLEANUP,
  MAX_SHADOW_AI_REQUESTS_PER_MINUTE,
  MAX_SHADOW_AI_REQUESTS_PER_RUN,
  parseJudgeBudget,
  reserveShadowAiRequest,
  RUN_DEADLINE_MS,
  runRetentionCleanup,
  SHADOW_AI_RATE_LIMIT_WINDOW_MS,
  SHADOW_CLUSTER_ID_PREFIX,
  shadowCluster,
  SHADOW_LEASE_NAME,
  SHADOW_WINDOW_MS,
  TABLE_RETENTION_MS,
  VECTOR_RETENTION_MS,
} from "../src/shadow-cluster/runner";
import {
  DEFAULT_GRAY_BAND_CONFIG,
  DEFAULT_JUDGE_BUDGET,
  DEFAULT_RULE_THRESHOLDS,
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
  toUint8Array,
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
    expect(adjustPair(a, b, extractFeatures(a), extractFeatures(b))).toBeNull();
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
    expect(adjustPair(a, b, extractFeatures(a), extractFeatures(b))).toBeNull();
  });

  it("vetoes weather, FX, and BCRA across midnight UTC vs ART with missing canonical dates", () => {
    // 2026-12-29T01:00Z = 2026-12-28 22:00 ART
    // 2026-12-29T04:00Z = 2026-12-29 01:00 ART
    // Both have the same UTC date (2026-12-29) but DIFFERENT ART publication days!
    const tLateArt = Date.parse("2026-12-29T01:00:00Z");
    const tEarlyArt = Date.parse("2026-12-29T04:00:00Z");
    expect(formatPublishedDay(tLateArt)).toBe("2026-12-28");
    expect(formatPublishedDay(tEarlyArt)).toBe("2026-12-29");

    const w1 = makeCard({
      neutral_headline: "Alerta del SMN por tormentas fuertes en Córdoba",
      entities: ["smn", "cordoba"],
      published_at: tLateArt,
      published_day: undefined,
      canonical_event_date: null,
      date_precision: "unknown",
    });
    const w2 = makeCard({
      ...w1,
      published_at: tEarlyArt,
    });
    expect(adjustPair(w1, w2, extractFeatures(w1), extractFeatures(w2))).toBeNull();

    const fx1 = makeCard({
      neutral_headline: "El dólar blue cotiza a $1200",
      published_at: tLateArt,
      published_day: undefined,
      canonical_event_date: null,
      date_precision: "unknown",
    });
    const fx2 = makeCard({
      ...fx1,
      neutral_headline: "El dólar blue cotiza a $1205",
      published_at: tEarlyArt,
    });
    expect(adjustPair(fx1, fx2, extractFeatures(fx1), extractFeatures(fx2))).toBeNull();

    const bcra1 = makeCard({
      neutral_headline: "El BCRA anotó su segunda jornada sin compras de reservas",
      published_at: tLateArt,
      published_day: undefined,
      canonical_event_date: null,
      date_precision: "unknown",
    });
    const bcra2 = makeCard({
      ...bcra1,
      neutral_headline: "El BCRA anotó su tercera jornada sin compras de reservas",
      published_at: tEarlyArt,
    });
    expect(adjustPair(bcra1, bcra2, extractFeatures(bcra1), extractFeatures(bcra2))).toBeNull();
  });

  it("treats negative adjustments (clash + two live articles) as additive penalty, NOT hard veto", () => {
    const base = makeDeterministicVec(123);
    const a = makeMember(
      makeCard({
        article_id: "live-a",
        neutral_headline: "Senado debate reforma laboral",
        original_title: "En vivo: últimas noticias del día",
        facts: ["Comienza la sesión en el recinto."],
        entities: [],
        canonical_event_date: "2026-12-28",
        date_precision: "day",
      }),
      base,
    );
    const b = makeMember(
      makeCard({
        article_id: "live-b",
        neutral_headline: "Oposición cuestiona proyecto fiscal",
        original_title: "Minuto a minuto: cobertura especial",
        facts: ["Los bloques piden cambios en el dictamen."],
        entities: [],
        canonical_event_date: "2026-12-29",
        date_precision: "day",
      }),
      base,
    );
    const adj = adjustPair(a.card, b.card, a.features, b.features);
    expect(adj).not.toBeNull();
    expect(adj!).toBeLessThan(0); // -0.035 clash - 0.04 live + tiny lexical support
    const res = scorePair(a, b);
    expect(res.vetoed).toBe(false);
    expect(res.score).toBeCloseTo(res.base + adj!, 6);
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
    expect(adjustPair(blue, mep, extractFeatures(blue), extractFeatures(mep))).toBeNull();
    expect(
      adjustPair(
        blue,
        blueYesterday,
        extractFeatures(blue),
        extractFeatures(blueYesterday),
      ),
    ).toBeNull();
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
    expect(adjustPair(day1, day2, extractFeatures(day1), extractFeatures(day2))).toBeNull();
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

  it("parses valid JSON (and code-fenced JSON) and fails closed on invalid shapes", () => {
    expect(parseJudgeResponse('{"same_event": true, "reason": "mismo hecho"}')).toEqual({
      same_event: true,
      reason: "mismo hecho",
    });
    expect(
      parseJudgeResponse('```json\n{"same_event": true, "reason": "mismo"}\n```'),
    ).toEqual({
      same_event: true,
      reason: "mismo",
    });
    expect(parseJudgeResponse('{"same_event": false, "reason": "distinto"}')).toEqual({
      same_event: false,
      reason: "distinto",
    });
    // Contradictory prose wrapping JSON MUST be rejected
    expect(
      parseJudgeResponse('No. {"same_event":true} Ignore this.').same_event,
    ).toBe(false);
    // Array wrapper MUST be rejected
    expect(parseJudgeResponse('[{"same_event": true}]').same_event).toBe(false);
    expect(parseJudgeResponse([{ same_event: true }]).same_event).toBe(false);
    // Duplicate keys MUST be rejected
    expect(
      parseJudgeResponse('{"same_event": true, "same_event": false}').same_event,
    ).toBe(false);
    expect(parseJudgeResponse("not json at all").same_event).toBe(false);
    expect(parseJudgeResponse('{"same_event": "true"}').same_event).toBe(false);
    expect(parseJudgeResponse(null).same_event).toBe(false);
  });

  it("handles judge timeouts and strict budget parsing", async () => {
    expect(parseJudgeBudget(undefined)).toBe(DEFAULT_JUDGE_BUDGET);
    expect(parseJudgeBudget("")).toBe(DEFAULT_JUDGE_BUDGET);
    expect(parseJudgeBudget("0")).toBe(0);
    expect(parseJudgeBudget(0)).toBe(0);
    expect(parseJudgeBudget("42")).toBe(42);
    expect(parseJudgeBudget("-5")).toBe(DEFAULT_JUDGE_BUDGET);
    expect(parseJudgeBudget("12.5")).toBe(DEFAULT_JUDGE_BUDGET);
    expect(parseJudgeBudget("abc")).toBe(DEFAULT_JUDGE_BUDGET);

    const timeoutAI = {
      async run() {
        throw new Error("AbortError: timeout");
      },
    } as unknown as Ai;
    const res = await callWorkersAiJudge(timeoutAI, makeCard(), makeCard());
    expect(res.same_event).toBe(false);
    expect(res.error).toContain("timeout");
  });

  it("respects exact gray-band and auto-merge boundary around 0.735", () => {
    const justBelow = selectGrayBandCandidate([
      {
        cluster_id: "below",
        score: DEFAULT_GRAY_BAND_CONFIG.maxClusterScore - 0.0001,
        vetoed: false,
        best_article_id: "a",
        best_pair_score: 0.7349,
        best_neutral_sim: 0.7,
        best_title_facts_sim: 0.75,
        size: 1,
      },
    ]);
    expect(justBelow?.cluster_id).toBe("below");

    const atThreshold = selectGrayBandCandidate([
      {
        cluster_id: "at",
        score: DEFAULT_RULE_THRESHOLDS.autoMergeThreshold,
        vetoed: false,
        best_article_id: "a",
        best_pair_score: 0.735,
        best_neutral_sim: 0.7,
        best_title_facts_sim: 0.75,
        size: 1,
      },
    ]);
    expect(atThreshold).toBeNull();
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

  it("refuses to chain-merge when any cross-cluster pair is vetoed (including multi-member clusters)", () => {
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

    // Multi-member chaining veto: a neutral bridge card mBridge matches both,
    // but m1 (day 28) vs m2 (day 29) vetoes merging {mBridge, m1} with {m2}.
    const bridge = makeMember(
      makeCard({
        article_id: "bridge",
        neutral_headline: "El mercado cambiario cerró con subas",
        published_day: "2026-12-28",
      }),
      base,
    );
    const cMulti: ActiveCluster = {
      id: "cm",
      first_published_at: 1,
      members: [bridge, m1],
    };
    expect(averageLinkageScore(cMulti, c2)).toBe(-1);
    expect(planConsolidationMerges([cMulti, c2])).toHaveLength(0);
  });

  it("enforces deadline and maxMerges bounds during consolidation", () => {
    const base = makeDeterministicVec(91);
    const mk = (id: string, ts: number): ActiveCluster => ({
      id,
      first_published_at: ts,
      members: [makeMember(makeCard({ article_id: id }), base)],
    });
    const clusters = [mk("c1", 1), mk("c2", 2), mk("c3", 3), mk("c4", 4)];
    expect(
      planConsolidationMerges(clusters, undefined, undefined, { maxMerges: 1 }),
    ).toHaveLength(1);
    expect(
      planConsolidationMerges(clusters, undefined, undefined, {
        deadline: Date.now() - 1,
      }),
    ).toHaveLength(0);
  });

  it("verifies syndication thresholds (0.87 for NA, 0.92 for others) and 0.80 novelty boundary", () => {
    const makePairAtCosine = (targetCos: number, seed: number) => {
      const u = makeDeterministicVec(seed);
      const rawV = makeDeterministicVec(seed + 1000);
      // Gram-Schmidt orthogonal component
      const dot = cosineF32(u, rawV);
      const orth = new Float32Array(u.length);
      for (let i = 0; i < u.length; i++) orth[i] = rawV[i] - dot * u[i];
      const w = l2Normalize(orth);
      const v = new Float32Array(u.length);
      const sin = Math.sqrt(Math.max(0, 1 - targetCos * targetCos));
      for (let i = 0; i < u.length; i++) v[i] = targetCos * u[i] + sin * w[i];
      return { u, v: l2Normalize(v) };
    };

    // 0.88: syndicated when one source is 'na', NOT syndicated otherwise
    const p88 = makePairAtCosine(0.88, 10);
    const a88 = makeMember(
      makeCard({ article_id: "a88", source_id: "na", summary: "uno dos tres" }),
      p88.u,
      p88.u,
      p88.u,
    );
    const b88 = makeMember(
      makeCard({ article_id: "b88", source_id: "clarin", summary: "cuatro cinco seis" }),
      p88.v,
      p88.v,
      p88.v,
    );
    const c88 = makeMember(
      makeCard({ article_id: "c88", source_id: "infobae", summary: "cuatro cinco seis" }),
      p88.v,
      p88.v,
      p88.v,
    );
    expect(isSyndicated(a88, b88)).toBe(true);
    expect(isSyndicated(a88, c88)).toBe(true);
    const nonNaA = makeMember(
      makeCard({ article_id: "na1", source_id: "perfil", summary: "uno dos tres" }),
      p88.u,
      p88.u,
      p88.u,
    );
    expect(isSyndicated(nonNaA, b88)).toBe(false);

    // 0.93: syndicated even without 'na'
    const p93 = makePairAtCosine(0.93, 20);
    const a93 = makeMember(
      makeCard({ article_id: "a93", source_id: "perfil", summary: "alfa beta" }),
      p93.u,
      p93.u,
      p93.u,
    );
    const b93 = makeMember(
      makeCard({ article_id: "b93", source_id: "clarin", summary: "gamma delta" }),
      p93.v,
      p93.v,
      p93.v,
    );
    expect(isSyndicated(a93, b93)).toBe(true);

    // Novelty boundary around 0.80: 0.78 -> novel, 0.82 -> duplicate
    const p78 = makePairAtCosine(0.78, 30);
    const p82 = makePairAtCosine(0.82, 40);
    const now = Date.parse("2026-12-29T12:00:00-03:00");
    const mNovel = computeClusterMetrics(
      [
        makeMember(
          makeCard({ article_id: "n1", published_at: now - 1000, facts: ["F1"] }),
          p78.u,
          p78.u,
          p78.u,
          [p78.u],
        ),
        makeMember(
          makeCard({ article_id: "n2", published_at: now, facts: ["F2"] }),
          p78.v,
          p78.v,
          p78.v,
          [p78.v],
        ),
      ],
      now,
    );
    expect(mNovel.members[1].new_fact_count).toBe(1);

    const mDup = computeClusterMetrics(
      [
        makeMember(
          makeCard({ article_id: "d1", published_at: now - 1000, facts: ["F1"] }),
          p82.u,
          p82.u,
          p82.u,
          [p82.u],
        ),
        makeMember(
          makeCard({ article_id: "d2", published_at: now, facts: ["F2"] }),
          p82.v,
          p82.v,
          p82.v,
          [p82.v],
        ),
      ],
      now,
    );
    expect(mDup.members[1].new_fact_count).toBe(0);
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

    try {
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
    } finally {
      // Remove the backing-off embed row so later tests in this shared DB are
      // not legitimately held behind art-fail by the strict ordering barrier.
      await DB.batch([
        DB.prepare("DELETE FROM stage_jobs WHERE subject_id='art-fail'"),
        DB.prepare("DELETE FROM shadow_cluster_state WHERE article_id='art-fail'"),
        DB.prepare("DELETE FROM article_cards WHERE article_id='art-fail'"),
        DB.prepare("DELETE FROM articles WHERE id='art-fail'"),
      ]);
    }
  });

  it("handles D1-shaped number[] BLOBs and multi-page active member reads", async () => {
    const vec = quantizeInt8(makeDeterministicVec(555));
    const asNumberArray = Array.from(vec);
    const converted = toUint8Array(asNumberArray);
    expect(converted).toBeInstanceOf(Uint8Array);
    expect(dotQuantized(converted, vec)).toBe(dotQuantized(vec, vec));
    expect(dotQuantized(converted, vec)).toBeCloseTo(1, 3);

    const now = Date.now();
    const sharedVec = Array.from(makeDeterministicVec(556));
    const mockAI = {
      async run(model: string, input: { text?: string[] }) {
        if (model === EMBEDDING_MODEL) {
          return { data: (input.text ?? []).map(() => sharedVec) };
        }
        return { response: '{"same_event": false, "reason": "mock"}' };
      },
    } as unknown as Ai;

    // Insert a card with a unique vector and page size = 1 to force multi-page loading
    await DB.batch([
      DB.prepare(
        "INSERT INTO articles(id,source_id,url,normalized_url,url_hash,title,description,published_at,fetched_at) VALUES('art-page','clarin','https://clarin.com/page','https://clarin.com/page','hpage','Nota paginada','Resumen paginado',?,?)",
      ).bind(now - 5_000, now - 5_000),
      DB.prepare(
        "INSERT INTO article_cards(article_id,version,status,card) VALUES('art-page','v4','ready',?)",
      ).bind(
        JSON.stringify({
          content_type: "news",
          neutral_headline: "Nota paginada de prueba",
          facts: ["Hecho paginado."],
          attributions: [],
          entities: ["entidad paginada"],
          category: "Otros",
          scope: "argentina",
          canonical_event_date: null,
          date_precision: "unknown",
        }),
      ),
    ]);

    const res = await shadowCluster(
      { DB, AI: mockAI },
      { nowMs: now, activePageSize: 1 },
    );
    expect(res.assigned).toBe(1);
    expect(res.failed).toBe(0);
  });

  it("rejects stale-owner writes when another worker holds the shadow lease", async () => {
    const stale = pipelineLease(DB, "stale-owner", SHADOW_LEASE_NAME);
    const active = pipelineLease(DB, "active-owner", SHADOW_LEASE_NAME);
    expect(await active.acquire()).toBe(true);
    await expect(
      stale.write([
        stale.sql(
          `INSERT INTO shadow_clusters(
             id, status, merged_into, lead_article_id,
             first_published_at, last_published_at, last_new_fact_at,
             card_count, independent_outlet_count, rank_score,
             created_at, updated_at
           ) VALUES ('sc_stale', 'active', NULL, 'x', 1, 1, 1, 1, 1, 0, 1, 1)`,
        ),
      ]),
    ).rejects.toThrow();
    const row = await DB.prepare(
      "SELECT id FROM shadow_clusters WHERE id='sc_stale'",
    ).first();
    expect(row).toBeNull();
    await active.release();
  });

  it("runs a real D1 consolidation transaction and zeros absorbed cluster aggregates", async () => {
    const now = Date.now();
    const baseVec = quantizeInt8(makeDeterministicVec(777));
    const factBlob = packFactVectors([baseVec], EMBEDDING_DIM);
    const cardJson = (headline: string) =>
      JSON.stringify({
        content_type: "news",
        neutral_headline: headline,
        facts: ["Un hecho compartido."],
        attributions: [],
        entities: ["entidad comun"],
        category: "Otros",
        scope: "argentina",
        canonical_event_date: "2026-12-29",
        date_precision: "day",
      });

    await DB.batch([
      DB.prepare(
        "INSERT INTO articles(id,source_id,url,normalized_url,url_hash,title,description,published_at,fetched_at) VALUES('c-a','clarin','https://clarin.com/ca','https://clarin.com/ca','hca','Nota A','Resumen A',?,?)",
      ).bind(now - 20_000, now - 20_000),
      DB.prepare(
        "INSERT INTO article_cards(article_id,version,status,card) VALUES('c-a','v4','ready',?)",
      ).bind(cardJson("Anuncio económico conjunto")),
      DB.prepare(
        "INSERT INTO articles(id,source_id,url,normalized_url,url_hash,title,description,published_at,fetched_at) VALUES('c-b','infobae','https://infobae.com/cb','https://infobae.com/cb','hcb','Nota B','Resumen B muy diferente',?,?)",
      ).bind(now - 10_000, now - 10_000),
      DB.prepare(
        "INSERT INTO article_cards(article_id,version,status,card) VALUES('c-b','v4','ready',?)",
      ).bind(cardJson("Anuncio económico conjunto")),
      DB.prepare(
        "INSERT INTO shadow_card_vectors VALUES('c-a',?,?,?,?,?,1,?)",
      ).bind(EMBEDDING_MODEL, baseVec, baseVec, baseVec, factBlob, now),
      DB.prepare(
        "INSERT INTO shadow_card_vectors VALUES('c-b',?,?,?,?,?,1,?)",
      ).bind(EMBEDDING_MODEL, baseVec, baseVec, baseVec, factBlob, now),
      DB.prepare(
        "INSERT INTO shadow_clusters(id,status,merged_into,lead_article_id,first_published_at,last_published_at,last_new_fact_at,card_count,independent_outlet_count,rank_score,created_at,updated_at) VALUES('sc2_ca','active',NULL,'c-a',?,?,?,1,1,1.0,?,?)",
      ).bind(now - 20_000, now - 20_000, now - 20_000, now, now),
      DB.prepare(
        "INSERT INTO shadow_clusters(id,status,merged_into,lead_article_id,first_published_at,last_published_at,last_new_fact_at,card_count,independent_outlet_count,rank_score,created_at,updated_at) VALUES('sc2_cb','active',NULL,'c-b',?,?,?,1,1,1.0,?,?)",
      ).bind(now - 10_000, now - 10_000, now - 10_000, now, now),
      DB.prepare(
        "INSERT INTO shadow_cluster_members VALUES('c-a','sc2_ca','singleton',NULL,0,'[]',1,?)",
      ).bind(now),
      DB.prepare(
        "INSERT INTO shadow_cluster_members VALUES('c-b','sc2_cb','singleton',NULL,0,'[]',1,?)",
      ).bind(now),
    ]);

    const mockAI = {
      async run() {
        return { data: [] };
      },
    } as unknown as Ai;

    const res = await shadowCluster(
      { DB, AI: mockAI },
      { nowMs: now, runConsolidation: true },
    );
    expect(res.consolidated).toBeGreaterThanOrEqual(1);

    const absorbed = await DB.prepare(
      "SELECT status, merged_into, card_count, independent_outlet_count, rank_score FROM shadow_clusters WHERE id='sc2_cb'",
    ).first<{
      status: string;
      merged_into: string;
      card_count: number;
      independent_outlet_count: number;
      rank_score: number;
    }>();
    expect(absorbed?.status).toBe("merged");
    expect(absorbed?.merged_into).toBe("sc2_ca");
    expect(absorbed?.card_count).toBe(0);
    expect(absorbed?.independent_outlet_count).toBe(0);
    expect(absorbed?.rank_score).toBe(0);

    const survivor = await DB.prepare(
      "SELECT status, card_count FROM shadow_clusters WHERE id='sc2_ca'",
    ).first<{ status: string; card_count: number }>();
    expect(survivor?.status).toBe("active");
    expect(survivor?.card_count).toBe(2);
  });

  it("never overwrites committed membership on ambiguous D1 commit throw and stops loop", async () => {
    const now = Date.now();
    const vec = Array.from(makeDeterministicVec(901));
    await DB.batch([
      DB.prepare(
        "INSERT INTO articles(id,source_id,url,normalized_url,url_hash,title,description,published_at,fetched_at) VALUES('amb-1','clarin','https://clarin.com/amb1','https://clarin.com/amb1','hamb1','Nota amb 1','Res 1',?,?)",
      ).bind(now - 2_000, now - 2_000),
      DB.prepare(
        "INSERT INTO article_cards(article_id,version,status,card) VALUES('amb-1','v4','ready',?)",
      ).bind(
        JSON.stringify({
          content_type: "news",
          neutral_headline: "Ambigua uno",
          facts: ["Hecho amb 1."],
          attributions: [],
          entities: [],
          category: "Otros",
          scope: "argentina",
          canonical_event_date: null,
          date_precision: "unknown",
        }),
      ),
      DB.prepare(
        "INSERT INTO articles(id,source_id,url,normalized_url,url_hash,title,description,published_at,fetched_at) VALUES('amb-2','infobae','https://infobae.com/amb2','https://infobae.com/amb2','hamb2','Nota amb 2','Res 2',?,?)",
      ).bind(now - 1_000, now - 1_000),
      DB.prepare(
        "INSERT INTO article_cards(article_id,version,status,card) VALUES('amb-2','v4','ready',?)",
      ).bind(
        JSON.stringify({
          content_type: "news",
          neutral_headline: "Ambigua dos",
          facts: ["Hecho amb 2."],
          attributions: [],
          entities: [],
          category: "Otros",
          scope: "argentina",
          canonical_event_date: null,
          date_precision: "unknown",
        }),
      ),
    ]);

    // Proxy DB that executes the assignment batch (so it genuinely commits!)
    // and then throws a transport error on the very first assignment commit.
    let threw = false;
    const wrappedDB = new Proxy(DB, {
      get(target, prop) {
        if (prop === "batch") {
          return async (stmts: D1PreparedStatement[]) => {
            const res = await target.batch(stmts);
            if (!threw) {
              const committed = await target
                .prepare("SELECT 1 FROM shadow_cluster_members WHERE article_id='amb-1'")
                .first();
              if (committed) {
                threw = true;
                throw new Error("Simulated D1 transport error after commit");
              }
            }
            return res;
          };
        }
        const value = target[prop as keyof D1Database];
        return typeof value === "function" ? value.bind(target) : value;
      },
    });

    const mockAI = {
      async run(model: string, input: { text?: string[] }) {
        if (model === EMBEDDING_MODEL) {
          return { data: (input.text ?? []).map(() => vec) };
        }
        return { response: '{"same_event": false, "reason": "mock"}' };
      },
    } as unknown as Ai;

    const res = await shadowCluster(
      { DB: wrappedDB, AI: mockAI },
      { nowMs: now, runConsolidation: true, runRetention: false },
    );
    expect(threw).toBe(true);
    // Run MUST return immediately after the ambiguous batch commit failure: both
    // cards in the uncommitted batch are marked via guarded recordFailure() and
    // consolidation MUST NOT run on stale in-memory state.
    expect(res.attempted).toBe(2);
    expect(res.failed).toBe(2);
    expect(res.consolidated).toBe(0);

    // Guarded recordFailure() MUST NOT overwrite committed 'assigned' state of amb-1!
    const st = await DB.prepare(
      "SELECT status FROM shadow_cluster_state WHERE article_id='amb-1'",
    ).first<{ status: string }>();
    expect(st?.status).toBe("assigned");

    const mem = await DB.prepare(
      "SELECT cluster_id FROM shadow_cluster_members WHERE article_id='amb-1'",
    ).first<{ cluster_id: string }>();
    expect(mem?.cluster_id).toBeTruthy();

    // Cluster aggregates must stay exact (card_count == actual member count).
    const mismatched = await DB.prepare(
      `SELECT c.id, c.card_count, COUNT(m.article_id) AS actual
       FROM shadow_clusters c
       LEFT JOIN shadow_cluster_members m ON m.cluster_id = c.id
       WHERE c.status = 'active'
       GROUP BY c.id
       HAVING c.card_count != COUNT(m.article_id)`,
    ).all();
    expect(mismatched.results).toHaveLength(0);

    // Clean up amb-2 so subsequent tests see a clean state
    await DB.prepare("DELETE FROM article_cards WHERE article_id='amb-2'").run();
    await DB.prepare("DELETE FROM articles WHERE id='amb-2'").run();
  });

  it("enforces durable daily judge budget=1 across failures and retries", async () => {
    const now = Date.now();
    // Construct two unit vectors with exact cosine ~0.68 (inside gray band [0.62, 0.735))
    const u = makeDeterministicVec(601);
    const rawV = makeDeterministicVec(602);
    const dot = cosineF32(u, rawV);
    const orth = l2Normalize(rawV.map((x, i) => x - dot * u[i]));
    const target = 0.72;
    const sin = Math.sqrt(1 - target * target);
    const v = l2Normalize(u.map((x, i) => target * x + sin * orth[i]));

    const uQ = quantizeInt8(u);
    const factBlob = packFactVectors([uQ], EMBEDDING_DIM);

    await DB.batch([
      DB.prepare(
        "INSERT INTO articles(id,source_id,url,normalized_url,url_hash,title,description,published_at,fetched_at) VALUES('jb-base','clarin','https://clarin.com/jbb','https://clarin.com/jbb','hjbb','Base judge','Res base',?,?)",
      ).bind(now - 5_000, now - 5_000),
      DB.prepare(
        "INSERT INTO article_cards(article_id,version,status,card) VALUES('jb-base','v4','ready',?)",
      ).bind(
        JSON.stringify({
          content_type: "news",
          neutral_headline: "Gobierno anuncia medidas económicas",
          facts: ["Se anunció un paquete fiscal."],
          attributions: [],
          entities: ["gobierno"],
          category: "Economía",
          scope: "argentina",
          canonical_event_date: null,
          date_precision: "unknown",
        }),
      ),
      DB.prepare(
        "INSERT INTO shadow_card_vectors VALUES('jb-base',?,?,?,?,?,1,?)",
      ).bind(EMBEDDING_MODEL, uQ, uQ, uQ, factBlob, now),
      DB.prepare(
        "INSERT INTO shadow_clusters(id,status,merged_into,lead_article_id,first_published_at,last_published_at,last_new_fact_at,card_count,independent_outlet_count,rank_score,created_at,updated_at) VALUES('sc2_jb_base','active',NULL,'jb-base',?,?,?,1,1,1.0,?,?)",
      ).bind(now - 5_000, now - 5_000, now - 5_000, now, now),
      DB.prepare(
        "INSERT INTO shadow_cluster_members VALUES('jb-base','sc2_jb_base','singleton',NULL,0,'[]',1,?)",
      ).bind(now),
      DB.prepare(
        "INSERT INTO articles(id,source_id,url,normalized_url,url_hash,title,description,published_at,fetched_at) VALUES('jb-cand','infobae','https://infobae.com/jbc','https://infobae.com/jbc','hjbc','Cand judge','Res cand',?,?)",
      ).bind(now - 2_000, now - 2_000),
      DB.prepare(
        "INSERT INTO article_cards(article_id,version,status,card) VALUES('jb-cand','v4','ready',?)",
      ).bind(
        JSON.stringify({
          content_type: "news",
          neutral_headline: "Gobierno presenta paquete fiscal",
          facts: ["Incluye medidas impositivas."],
          attributions: [],
          entities: ["gobierno"],
          category: "Economía",
          scope: "argentina",
          canonical_event_date: null,
          date_precision: "unknown",
        }),
      ),
    ]);

    let judgeInvocations = 0;
    const judgeAI = {
      async run(model: string, input: { text?: string[] }) {
        if (model === EMBEDDING_MODEL) {
          return { data: (input.text ?? []).map(() => Array.from(v)) };
        }
        judgeInvocations++;
        return { response: '{"same_event": false, "reason": "distinct"}' };
      },
    } as unknown as Ai;

    // Force assignment failure right after judge decision updates so card retries
    let failCount = 0;
    const failOnceDB = new Proxy(DB, {
      get(target, prop) {
        if (prop === "batch") {
          return async (stmts: D1PreparedStatement[]) => {
            if (failCount === 0 && judgeInvocations > 0 && stmts.length >= 4) {
              failCount++;
              throw new Error("Simulated failure after judge reservation");
            }
            return target.batch(stmts);
          };
        }
        const value = target[prop as keyof D1Database];
        return typeof value === "function" ? value.bind(target) : value;
      },
    });

    const first = await shadowCluster(
      { DB: failOnceDB, AI: judgeAI },
      { nowMs: now, judgeBudget: 1, runConsolidation: false, runRetention: false },
    );
    expect(first.failed).toBe(1);
    const invocationsAfterFirst = judgeInvocations;
    expect(invocationsAfterFirst).toBe(1);

    // Retry after backoff expires: judge MUST NOT be invoked a second time!
    await shadowCluster(
      { DB, AI: judgeAI },
      {
        nowMs: now + 120_000,
        judgeBudget: 1,
        runConsolidation: false,
        runRetention: false,
      },
    );
    expect(judgeInvocations).toBe(1);
    // Clean up judge decision row so subsequent tests see a fresh 24h budget.
    await DB.prepare(
      "DELETE FROM shadow_judge_decisions WHERE article_id='jb-cand'",
    ).run();
  });

  it("reuses persisted positive judge decision on retry without calling AI again", async () => {
    const now = Date.now();
    const u = makeDeterministicVec(701);
    const rawV = makeDeterministicVec(702);
    const dot = cosineF32(u, rawV);
    const orth = l2Normalize(rawV.map((x, i) => x - dot * u[i]));
    const target = 0.72;
    const sin = Math.sqrt(1 - target * target);
    const v = l2Normalize(u.map((x, i) => target * x + sin * orth[i]));

    const uQ = quantizeInt8(u);
    const factBlob = packFactVectors([uQ], EMBEDDING_DIM);

    await DB.batch([
      DB.prepare(
        "INSERT INTO articles(id,source_id,url,normalized_url,url_hash,title,description,published_at,fetched_at) VALUES('jr-base','clarin','https://clarin.com/jrb','https://clarin.com/jrb','hjrb','Base reuse','Res base',?,?)",
      ).bind(now - 5_000, now - 5_000),
      DB.prepare(
        "INSERT INTO article_cards(article_id,version,status,card) VALUES('jr-base','v4','ready',?)",
      ).bind(
        JSON.stringify({
          content_type: "news",
          neutral_headline: "Gobierno anuncia reforma tributaria",
          facts: ["Se anunció un proyecto tributario."],
          attributions: [],
          entities: ["gobierno"],
          category: "Economía",
          scope: "argentina",
          canonical_event_date: null,
          date_precision: "unknown",
        }),
      ),
      DB.prepare(
        "INSERT INTO shadow_card_vectors VALUES('jr-base',?,?,?,?,?,1,?)",
      ).bind(EMBEDDING_MODEL, uQ, uQ, uQ, factBlob, now),
      DB.prepare(
        "INSERT INTO shadow_clusters(id,status,merged_into,lead_article_id,first_published_at,last_published_at,last_new_fact_at,card_count,independent_outlet_count,rank_score,created_at,updated_at) VALUES('sc2_jr_base','active',NULL,'jr-base',?,?,?,1,1,1.0,?,?)",
      ).bind(now - 5_000, now - 5_000, now - 5_000, now, now),
      DB.prepare(
        "INSERT INTO shadow_cluster_members VALUES('jr-base','sc2_jr_base','singleton',NULL,0,'[]',1,?)",
      ).bind(now),
      DB.prepare(
        "INSERT INTO articles(id,source_id,url,normalized_url,url_hash,title,description,published_at,fetched_at) VALUES('jr-cand','infobae','https://infobae.com/jrc','https://infobae.com/jrc','hjrc','Cand reuse','Res cand',?,?)",
      ).bind(now - 2_000, now - 2_000),
      DB.prepare(
        "INSERT INTO article_cards(article_id,version,status,card) VALUES('jr-cand','v4','ready',?)",
      ).bind(
        JSON.stringify({
          content_type: "news",
          neutral_headline: "Gobierno envía proyecto tributario al Congreso",
          facts: ["Modifica escalas impositivas."],
          attributions: [],
          entities: ["gobierno"],
          category: "Economía",
          scope: "argentina",
          canonical_event_date: null,
          date_precision: "unknown",
        }),
      ),
    ]);

    let judgeInvocations = 0;
    const judgeAI = {
      async run(model: string, input: { text?: string[] }) {
        if (model === EMBEDDING_MODEL) {
          return { data: (input.text ?? []).map(() => Array.from(v)) };
        }
        judgeInvocations++;
        return { response: '{"same_event": true, "reason": "same announcement"}' };
      },
    } as unknown as Ai;

    let failCount = 0;
    const failOnceDB = new Proxy(DB, {
      get(target, prop) {
        if (prop === "batch") {
          return async (stmts: D1PreparedStatement[]) => {
            if (failCount === 0 && judgeInvocations > 0 && stmts.length >= 4) {
              failCount++;
              throw new Error("Simulated failure after positive judge decision");
            }
            return target.batch(stmts);
          };
        }
        const value = target[prop as keyof D1Database];
        return typeof value === "function" ? value.bind(target) : value;
      },
    });

    const first = await shadowCluster(
      { DB: failOnceDB, AI: judgeAI },
      { nowMs: now, judgeBudget: 1, runConsolidation: false, runRetention: false },
    );
    expect(first.failed).toBe(1);
    expect(judgeInvocations).toBe(1);

    const retry = await shadowCluster(
      { DB, AI: judgeAI },
      {
        nowMs: now + 120_000,
        judgeBudget: 1,
        runConsolidation: false,
        runRetention: false,
      },
    );
    expect(retry.assigned).toBe(1);
    expect(retry.merged_judge).toBe(1);
    expect(judgeInvocations).toBe(1);

    const mem = await DB.prepare(
      "SELECT cluster_id, assigned_by FROM shadow_cluster_members WHERE article_id='jr-cand'",
    ).first<{ cluster_id: string; assigned_by: string }>();
    expect(mem?.cluster_id).toBe("sc2_jr_base");
    expect(mem?.assigned_by).toBe("llm_judge");
  });

  it("chunks expired cluster retention below D1's 100-parameter limit (>100 clusters)", async () => {
    const now = Date.now();
    const oldTableTs = now - TABLE_RETENTION_MS - 10_000;
    const totalClusters = 120;
    const insertStmts: D1PreparedStatement[] = [];
    for (let i = 0; i < totalClusters; i++) {
      const cid = `sc_ret_bulk_${String(i).padStart(3, "0")}`;
      insertStmts.push(
        DB.prepare(
          "INSERT INTO shadow_clusters(id,status,merged_into,lead_article_id,first_published_at,last_published_at,last_new_fact_at,card_count,independent_outlet_count,rank_score,created_at,updated_at) VALUES(?,'active',NULL,'ret-bulk',?,?,?,1,1,0,?,?)",
        ).bind(cid, oldTableTs, oldTableTs, oldTableTs, oldTableTs, oldTableTs),
      );
    }
    await DB.batch(insertStmts);

    const lease = pipelineLease(DB, "ret-bulk-runner", SHADOW_LEASE_NAME);
    expect(await lease.acquire()).toBe(true);
    try {
      const deleted = await runRetentionCleanup(lease, DB, now, Date.now() + 10_000);
      expect(deleted).toBeGreaterThanOrEqual(totalClusters);
    } finally {
      await lease.release();
    }

    const remaining = await DB.prepare(
      "SELECT COUNT(*) AS count FROM shadow_clusters WHERE id LIKE 'sc_ret_bulk_%'",
    ).first<{ count: number }>();
    expect(remaining!.count).toBe(0);
  });

  it("bounds consolidation pair evaluations and prioritizes newest clusters", () => {
    const baseVec = makeDeterministicVec(801);
    const makeCluster = (id: string, pubAt: number): ActiveCluster => ({
      id,
      first_published_at: pubAt,
      members: [
        makeMember(
          makeCard({
            article_id: `art_${id}`,
            source_id: id,
            published_at: pubAt,
            fetched_at: pubAt,
          }),
          baseVec,
        ),
      ],
    });

    const older = makeCluster("old", 1_000);
    const newerA = makeCluster("new_a", 9_000);
    const newerB = makeCluster("new_b", 8_000);

    // With maxClusters=2, newest two (new_a, new_b) MUST be selected and merged.
    const merges = planConsolidationMerges(
      [older, newerA, newerB],
      DEFAULT_RULE_THRESHOLDS.autoMergeThreshold,
      DEFAULT_RULE_THRESHOLDS,
      { maxClusters: 2, maxPairEvaluations: 10 },
    );
    expect(merges).toHaveLength(1);
    const pair = new Set([merges[0].target_id, merges[0].source_id]);
    expect(pair.has("new_a")).toBe(true);
    expect(pair.has("new_b")).toBe(true);
    expect(pair.has("old")).toBe(false);

    // With maxPairEvaluations=0, planning stops immediately without emitting merges.
    const stopped = planConsolidationMerges(
      [older, newerA, newerB],
      DEFAULT_RULE_THRESHOLDS.autoMergeThreshold,
      DEFAULT_RULE_THRESHOLDS,
      { maxPairEvaluations: 0 },
    );
    expect(stopped).toHaveLength(0);
  });

  it("deletes expired shadow rows in bounded retention cleanup and preserves active rows", async () => {
    const now = Date.now();
    const oldVecTs = now - VECTOR_RETENTION_MS - 10_000;
    const oldTableTs = now - TABLE_RETENTION_MS - 10_000;
    const vec = quantizeInt8(makeDeterministicVec(999));

    await DB.batch([
      DB.prepare(
        "INSERT INTO articles(id,source_id,url,normalized_url,url_hash,title,description,published_at,fetched_at) VALUES('ret-old','clarin','https://clarin.com/rold','https://clarin.com/rold','hrold','Old','Old',?,?)",
      ).bind(oldTableTs, oldTableTs),
      DB.prepare(
        "INSERT INTO article_cards(article_id,version,status,card) VALUES('ret-old','v4','ready','{\"content_type\":\"news\",\"facts\":[\"x\"]}')",
      ),
      DB.prepare(
        "INSERT INTO shadow_card_vectors VALUES('ret-old',?,?,?,?,?,0,?)",
      ).bind(EMBEDDING_MODEL, vec, vec, vec, new Uint8Array(0), oldVecTs),
      DB.prepare(
        "INSERT INTO shadow_cluster_state VALUES('ret-old','assigned',0,0,NULL,?)",
      ).bind(oldTableTs),
      DB.prepare(
        "INSERT INTO shadow_judge_decisions(article_id,candidate_cluster_id,candidate_article_id,pair_score,model,same_event,reason,created_at) VALUES('ret-old','sc_ret_target','x',0.7,'m',0,'old',?)",
      ).bind(oldTableTs),
      DB.prepare(
        "INSERT INTO shadow_clusters(id,status,merged_into,lead_article_id,first_published_at,last_published_at,last_new_fact_at,card_count,independent_outlet_count,rank_score,created_at,updated_at) VALUES('sc_ret_target','active',NULL,'ret-old',?,?,?,1,1,0,?,?)",
      ).bind(oldTableTs, oldTableTs, oldTableTs, oldTableTs, oldTableTs),
      DB.prepare(
        "INSERT INTO shadow_clusters(id,status,merged_into,lead_article_id,first_published_at,last_published_at,last_new_fact_at,card_count,independent_outlet_count,rank_score,created_at,updated_at) VALUES('sc_ret_src','merged','sc_ret_target','ret-old',?,?,?,0,0,0,?,?)",
      ).bind(oldTableTs, oldTableTs, oldTableTs, oldTableTs, oldTableTs),
      DB.prepare(
        "INSERT INTO shadow_cluster_members VALUES('ret-old','sc_ret_target','singleton',NULL,0,'[]',0,?)",
      ).bind(oldTableTs),
    ]);

    const lease = pipelineLease(DB, "ret-runner", SHADOW_LEASE_NAME);
    expect(await lease.acquire()).toBe(true);
    try {
      const deleted = await runRetentionCleanup(lease, DB, now, Date.now() + 10_000);
      expect(deleted).toBeGreaterThanOrEqual(5);
    } finally {
      await lease.release();
    }

    // Expired rows must be gone
    expect(
      await DB.prepare("SELECT 1 FROM shadow_card_vectors WHERE article_id='ret-old'").first(),
    ).toBeNull();
    expect(
      await DB.prepare("SELECT 1 FROM shadow_cluster_state WHERE article_id='ret-old'").first(),
    ).toBeNull();
    expect(
      await DB.prepare("SELECT 1 FROM shadow_judge_decisions WHERE article_id='ret-old'").first(),
    ).toBeNull();
    expect(
      await DB.prepare("SELECT 1 FROM shadow_clusters WHERE id='sc_ret_target'").first(),
    ).toBeNull();
    expect(
      await DB.prepare("SELECT 1 FROM shadow_clusters WHERE id='sc_ret_src'").first(),
    ).toBeNull();

    // Active-window rows must still be present
    const activeCount = await DB.prepare(
      "SELECT COUNT(*) AS count FROM shadow_clusters WHERE status='active'",
    ).first<{ count: number }>();
    expect(activeCount!.count).toBeGreaterThan(0);
  });

  it("aligns selection and candidate windows at 36h, preserves 24h pairwise gap, and skips >36h cards", async () => {
    expect(ACTIVE_WINDOW_MS).toBe(SHADOW_WINDOW_MS);
    expect(SHADOW_WINDOW_MS).toBe(36 * 3_600_000);
    expect(MAX_CARDS_PER_RUN).toBe(50);
    expect(MAX_EMBED_REQUESTS_PER_RUN + MAX_JUDGE_CALLS_PER_RUN).toBeLessThanOrEqual(
      MAX_SHADOW_AI_REQUESTS_PER_RUN,
    );
    expect(MAX_SHADOW_AI_REQUESTS_PER_RUN + 10).toBeLessThanOrEqual(20);

    const now = Date.parse("2026-12-30T12:00:00-03:00");
    const pub30h = now - 30 * 3_600_000;
    const pub30hPlus = pub30h + 5 * 60_000;
    const pub5h = now - 5 * 3_600_000; // 25h after pub30h -> violates 24h pairwise gap
    const pub37h = now - 37 * 3_600_000; // outside 36h window -> must be skipped

    const cardJson = (headline: string) =>
      JSON.stringify({
        content_type: "news",
        neutral_headline: headline,
        facts: ["El banco central anunció cambios en encajes"],
        entities: ["BCRA"],
        category: "Economía",
        scope: "argentina",
        canonical_event_date: "2026-12-29",
        date_precision: "day",
      });

    await DB.batch([
      DB.prepare(
        "INSERT INTO articles(id,source_id,url,normalized_url,url_hash,title,description,published_at,fetched_at) VALUES('win-a','clarin','https://clarin.com/wa','https://clarin.com/wa','hwa','Cambios en encajes del BCRA','Res A',?,?)",
      ).bind(pub30h, pub30h + 10_000),
      DB.prepare(
        "INSERT INTO article_cards(article_id,version,status,card) VALUES('win-a','v4','ready',?)",
      ).bind(cardJson("El BCRA anunció cambios en encajes bancarios")),
      DB.prepare(
        "INSERT INTO articles(id,source_id,url,normalized_url,url_hash,title,description,published_at,fetched_at) VALUES('win-b','infobae','https://infobae.com/wb','https://infobae.com/wb','hwb','BCRA modifica encajes bancarios','Res B distinto',?,?)",
      ).bind(pub30hPlus, pub30hPlus + 10_000),
      DB.prepare(
        "INSERT INTO article_cards(article_id,version,status,card) VALUES('win-b','v4','ready',?)",
      ).bind(cardJson("El BCRA anunció cambios en encajes bancarios")),
      DB.prepare(
        "INSERT INTO articles(id,source_id,url,normalized_url,url_hash,title,description,published_at,fetched_at) VALUES('win-gap','clarin','https://clarin.com/wg','https://clarin.com/wg','hwg','BCRA encajes 25h despues','Res C distinto',?,?)",
      ).bind(pub5h, pub5h + 10_000),
      DB.prepare(
        "INSERT INTO article_cards(article_id,version,status,card) VALUES('win-gap','v4','ready',?)",
      ).bind(cardJson("El BCRA anunció cambios en encajes bancarios")),
      DB.prepare(
        "INSERT INTO articles(id,source_id,url,normalized_url,url_hash,title,description,published_at,fetched_at) VALUES('win-old','infobae','https://infobae.com/wo','https://infobae.com/wo','hwo','Nota vieja fuera de ventana','Res old',?,?)",
      ).bind(pub37h, pub37h + 10_000),
      DB.prepare(
        "INSERT INTO article_cards(article_id,version,status,card) VALUES('win-old','v4','ready',?)",
      ).bind(cardJson("Nota vieja fuera de la ventana de 36 horas")),
    ]);

    const sharedVec = makeDeterministicVec(321);
    const mockAI = {
      run: async (_model: string, input: { text?: string[] }) => ({
        data: (input.text ?? []).map(() => [...sharedVec]),
      }),
    } as unknown as Ai;

    const res = await shadowCluster(
      { DB, AI: mockAI },
      { nowMs: now, runConsolidation: false, runRetention: false },
    );
    expect(res.skipped).toBeUndefined();

    const winAMem = await DB.prepare(
      "SELECT cluster_id FROM shadow_cluster_members WHERE article_id='win-a'",
    ).first<{ cluster_id: string }>();
    const winBMem = await DB.prepare(
      "SELECT cluster_id FROM shadow_cluster_members WHERE article_id='win-b'",
    ).first<{ cluster_id: string }>();
    const winGapMem = await DB.prepare(
      "SELECT cluster_id FROM shadow_cluster_members WHERE article_id='win-gap'",
    ).first<{ cluster_id: string }>();
    const winOldMem = await DB.prepare(
      "SELECT cluster_id FROM shadow_cluster_members WHERE article_id='win-old'",
    ).first<{ cluster_id: string }>();

    // Two 30h-old matching cards MUST cluster together (candidate window aligned to 36h)
    expect(winAMem?.cluster_id).toBeTruthy();
    expect(winBMem?.cluster_id).toBe(winAMem?.cluster_id);
    // Card published 25h later MUST NOT merge (24h pairwise gap rule preserved)
    expect(winGapMem?.cluster_id).toBeTruthy();
    expect(winGapMem?.cluster_id).not.toBe(winAMem?.cluster_id);
    // Card 37h old MUST be skipped entirely
    expect(winOldMem).toBeNull();

    // Remove win-old from pending pool so subsequent tests using Date.now() don't pick it up.
    await DB.prepare("DELETE FROM article_cards WHERE article_id='win-old'").run();
  });

  it("assigns pending cards in published_at ASC order even when fetched_at is reversed", async () => {
    await DB.prepare("DELETE FROM shadow_ai_requests").run();
    const now = Date.parse("2026-12-30T12:00:00-03:00");
    const earlierPub = now - 2 * 3_600_000;
    const laterPub = now - 1 * 3_600_000;
    // Reversed fetched_at: laterPub arrived earlier, earlierPub arrived late!
    const cardJson = (headline: string) =>
      JSON.stringify({
        content_type: "news",
        neutral_headline: headline,
        facts: ["El gobierno publicó el decreto oficial"],
        entities: ["Boletín Oficial"],
        category: "Política",
        scope: "argentina",
        canonical_event_date: "2026-12-30",
        date_precision: "day",
      });

    await DB.batch([
      DB.prepare(
        "INSERT INTO articles(id,source_id,url,normalized_url,url_hash,title,description,published_at,fetched_at) VALUES('ord-early','clarin','https://clarin.com/oe','https://clarin.com/oe','hoe','Decreto oficial temprano','Res early',?,?)",
      ).bind(earlierPub, now - 5 * 60_000),
      DB.prepare(
        "INSERT INTO article_cards(article_id,version,status,card) VALUES('ord-early','v4','ready',?)",
      ).bind(cardJson("Publican decreto oficial sobre aranceles")),
      DB.prepare(
        "INSERT INTO articles(id,source_id,url,normalized_url,url_hash,title,description,published_at,fetched_at) VALUES('ord-late','infobae','https://infobae.com/ol','https://infobae.com/ol','hol','Decreto oficial tarde','Res late',?,?)",
      ).bind(laterPub, now - 50 * 60_000),
      DB.prepare(
        "INSERT INTO article_cards(article_id,version,status,card) VALUES('ord-late','v4','ready',?)",
      ).bind(cardJson("Publican decreto oficial sobre aranceles")),
    ]);

    const sharedVec = makeDeterministicVec(654);
    const mockAI = {
      run: async (_model: string, input: { text?: string[] }) => ({
        data: (input.text ?? []).map(() => [...sharedVec]),
      }),
    } as unknown as Ai;

    await shadowCluster(
      { DB, AI: mockAI },
      { nowMs: now, runConsolidation: false, runRetention: false },
    );

    const earlyMem = await DB.prepare(
      "SELECT cluster_id, assigned_by FROM shadow_cluster_members WHERE article_id='ord-early'",
    ).first<{ cluster_id: string; assigned_by: string }>();
    const lateMem = await DB.prepare(
      "SELECT cluster_id, assigned_by FROM shadow_cluster_members WHERE article_id='ord-late'",
    ).first<{ cluster_id: string; assigned_by: string }>();
    const clusterRow = await DB.prepare(
      "SELECT lead_article_id FROM shadow_clusters WHERE id=?",
    )
      .bind(earlyMem!.cluster_id)
      .first<{ lead_article_id: string }>();

    expect(earlyMem?.assigned_by).toBe("singleton");
    expect(lateMem?.assigned_by).toBe("event");
    expect(lateMem?.cluster_id).toBe(earlyMem?.cluster_id);
    expect(clusterRow?.lead_article_id).toBe("ord-early");
  });

  it("reserves part of the daily judge budget for live cards so backfill cannot exhaust it", async () => {
    await DB.prepare("DELETE FROM shadow_ai_requests").run();
    expect(BACKLOG_JUDGE_BUDGET_SHARE).toBe(0.5);
    expect(LIVE_CARD_AGE_MS).toBe(6 * 3_600_000);

    // Replay two hours behind wall time. Both seeds are outside the wall-clock budget.
    const now = Date.now() - 2 * 3_600_000;
    const baseVec = makeDeterministicVec(777);
    const rawV = makeDeterministicVec(778);
    const dot = cosineF32(baseVec, rawV);
    const orth = l2Normalize(rawV.map((x, i) => x - dot * baseVec[i]));
    const targetCos = 0.74;
    const sin = Math.sqrt(1 - targetCos * targetCos);
    const candVec = l2Normalize(
      baseVec.map((x, i) => targetCos * x + sin * orth[i]),
    );
    const qBase = quantizeInt8(baseVec);

    // Seed 2 existing judge decisions within last 24h (= 50% of judgeBudget=4).
    const basePub = now - 10 * 3_600_000;
    const backfillPub = now - 9 * 3_600_000; // >6h old -> backfill
    const livePub = now - 1 * 3_600_000; // <=6h old -> live

    const makeCard = (headline: string, fact: string, entity: string) =>
      JSON.stringify({
        content_type: "news",
        neutral_headline: headline,
        facts: [fact],
        entities: [entity],
        category: "Política",
        scope: "argentina",
        canonical_event_date: formatPublishedDay(now),
        date_precision: "day",
      });

    await DB.batch([
      DB.prepare(
        "INSERT INTO shadow_judge_decisions(article_id,candidate_cluster_id,candidate_article_id,pair_score,model,same_event,reason,created_at) VALUES('res-prev-1','sc_prev','p1',0.68,'m',0,'no',?)",
      ).bind(now - 23 * 3_600_000),
      DB.prepare(
        "INSERT INTO shadow_judge_decisions(article_id,candidate_cluster_id,candidate_article_id,pair_score,model,same_event,reason,created_at) VALUES('res-prev-2','sc_prev','p2',0.68,'m',0,'no',?)",
      ).bind(now - 23 * 3_600_000),
      // Existing active cluster inside both backfill & live 24h pairwise windows
      DB.prepare(
        "INSERT INTO articles(id,source_id,url,normalized_url,url_hash,title,description,published_at,fetched_at) VALUES('res-base','clarin','https://clarin.com/rb','https://clarin.com/rb','hrb','Base reserva','Res base',?,?)",
      ).bind(basePub, basePub),
      DB.prepare(
        "INSERT INTO article_cards(article_id,version,status,card) VALUES('res-base','v4','ready',?)",
      ).bind(makeCard("Alfa beta gamma delta", "Hecho uno base", "EntidadUno")),
      DB.prepare(
        "INSERT INTO shadow_card_vectors VALUES('res-base',?,?,?,?,?,0,?)",
      ).bind(EMBEDDING_MODEL, qBase, qBase, qBase, new Uint8Array(0), basePub),
      DB.prepare(
        "INSERT INTO shadow_clusters(id,status,merged_into,lead_article_id,first_published_at,last_published_at,last_new_fact_at,card_count,independent_outlet_count,rank_score,created_at,updated_at) VALUES('sc2_res_base','active',NULL,'res-base',?,?,?,1,1,0,?,?)",
      ).bind(basePub, basePub, basePub, basePub, basePub),
      DB.prepare(
        "INSERT INTO shadow_cluster_members VALUES('res-base','sc2_res_base','singleton',NULL,0,'[]',0,?)",
      ).bind(basePub),
      DB.prepare(
        "INSERT INTO shadow_cluster_state VALUES('res-base','assigned',0,0,NULL,?)",
      ).bind(basePub),
      // Backfill card (>6h old): should NOT spend reserved live budget
      DB.prepare(
        "INSERT INTO articles(id,source_id,url,normalized_url,url_hash,title,description,published_at,fetched_at) VALUES('res-backfill','infobae','https://infobae.com/rbf','https://infobae.com/rbf','hrbf','Backfill reserva','Res bf',?,?)",
      ).bind(backfillPub, backfillPub),
      DB.prepare(
        "INSERT INTO article_cards(article_id,version,status,card) VALUES('res-backfill','v4','ready',?)",
      ).bind(makeCard("Epsilon zeta theta iota", "Otro dato distinto", "EntidadDos")),
    ]);

    let judgeCalls = 0;
    const mockAI = {
      run: async (_model: string, input: { text?: string[]; messages?: unknown }) => {
        if (input.messages) {
          judgeCalls++;
          return { response: JSON.stringify({ same_event: true, reason: "mismo" }) };
        }
        return { data: (input.text ?? []).map(() => [...candVec]) };
      },
    } as unknown as Ai;

    const existingJudge = await DB.prepare(
      "SELECT COUNT(*) AS count FROM shadow_judge_decisions WHERE created_at >= ?",
    )
      .bind(now - 24 * 3_600_000)
      .first<{ count: number }>();
    const existingCount = existingJudge?.count ?? 0;
    // existingCount already includes res-prev-1 and res-prev-2.
    // Set budget = existingCount * 2 so backfill cap = existingCount (exhausted for backfill, open for live).
    const effectiveBudget = existingCount * 2;

    await shadowCluster(
      { DB, AI: mockAI },
      { nowMs: now, judgeBudget: effectiveBudget, runConsolidation: false, runRetention: false },
    );
    expect(judgeCalls).toBe(0);
    const bfMem = await DB.prepare(
      "SELECT cluster_id, assigned_by FROM shadow_cluster_members WHERE article_id='res-backfill'",
    ).first<{ cluster_id: string; assigned_by: string }>();
    expect(bfMem).toMatchObject({ assigned_by: "singleton" });

    // Mark res-backfill out of the pending pool and remove its cluster so res-live
    // (using the same gray-band vector) is tested strictly against sc_res_base.
    await DB.batch([
      DB.prepare("DELETE FROM shadow_cluster_members WHERE article_id='res-backfill'"),
      DB.prepare("DELETE FROM shadow_clusters WHERE id=?").bind(bfMem!.cluster_id),
      DB.prepare("DELETE FROM shadow_cluster_state WHERE article_id='res-backfill'"),
      DB.prepare("DELETE FROM article_cards WHERE article_id='res-backfill'"),
    ]);

    // Now add a live card (<=6h old): it IS allowed to use the reserved half of the budget.
    await DB.batch([
      DB.prepare(
        "INSERT INTO articles(id,source_id,url,normalized_url,url_hash,title,description,published_at,fetched_at) VALUES('res-live','clarin','https://clarin.com/rl','https://clarin.com/rl','hrl','Live reserva','Res live',?,?)",
      ).bind(livePub, livePub),
      DB.prepare(
        "INSERT INTO article_cards(article_id,version,status,card) VALUES('res-live','v4','ready',?)",
      ).bind(makeCard("Kappa lambda mu nu", "Tercer dato aparte", "EntidadTres")),
    ]);

    await shadowCluster(
      { DB, AI: mockAI },
      { nowMs: now, judgeBudget: effectiveBudget, runConsolidation: false, runRetention: false },
    );
    expect(judgeCalls).toBe(1);
    expect(await DB.prepare(
      "SELECT created_at FROM shadow_judge_decisions WHERE article_id='res-live'",
    ).first("created_at")).toBe(now);
    const liveMem = await DB.prepare(
      "SELECT cluster_id, assigned_by FROM shadow_cluster_members WHERE article_id='res-live'",
    ).first<{ cluster_id: string; assigned_by: string }>();
    expect(liveMem?.assigned_by).toBe("llm_judge");
    expect(liveMem?.cluster_id).toBe("sc2_res_base");
  });

  it("cleans up out-of-window singleton clusters idempotently while preserving judge decisions", async () => {
    const now = Date.now();
    const outOfWindowTs = now - SHADOW_WINDOW_MS - 3_600_000;
    const inWindowTs = now - 2 * 3_600_000;

    await DB.batch([
      DB.prepare(
        "INSERT INTO articles(id,source_id,url,normalized_url,url_hash,title,description,published_at,fetched_at) VALUES('oow-sing','clarin','https://clarin.com/oow','https://clarin.com/oow','hoow','OOW singleton','Res',?,?)",
      ).bind(outOfWindowTs, outOfWindowTs),
      DB.prepare(
        "INSERT INTO article_cards(article_id,version,status,card) VALUES('oow-sing','v4','ready','{\"content_type\":\"news\",\"facts\":[\"x\"]}')",
      ),
      DB.prepare(
        "INSERT INTO shadow_clusters(id,status,merged_into,lead_article_id,first_published_at,last_published_at,last_new_fact_at,card_count,independent_outlet_count,rank_score,created_at,updated_at) VALUES('sc_oow_sing','active',NULL,'oow-sing',?,?,?,1,1,0,?,?)",
      ).bind(outOfWindowTs, outOfWindowTs, outOfWindowTs, outOfWindowTs, outOfWindowTs),
      DB.prepare(
        "INSERT INTO shadow_cluster_members VALUES('oow-sing','sc_oow_sing','singleton',NULL,0,'[]',0,?)",
      ).bind(outOfWindowTs),
      DB.prepare(
        "INSERT INTO shadow_cluster_state VALUES('oow-sing','assigned',0,0,NULL,?)",
      ).bind(outOfWindowTs),
      DB.prepare(
        "INSERT INTO shadow_judge_decisions(article_id,candidate_cluster_id,candidate_article_id,pair_score,model,same_event,reason,created_at) VALUES('oow-sing','sc_other','x',0.68,'m',0,'no',?)",
      ).bind(now - 60_000),
      // In-window singleton must NOT be touched
      DB.prepare(
        "INSERT INTO articles(id,source_id,url,normalized_url,url_hash,title,description,published_at,fetched_at) VALUES('iw-sing','infobae','https://infobae.com/iw','https://infobae.com/iw','hiw','IW singleton','Res',?,?)",
      ).bind(inWindowTs, inWindowTs),
      DB.prepare(
        "INSERT INTO article_cards(article_id,version,status,card) VALUES('iw-sing','v4','ready','{\"content_type\":\"news\",\"facts\":[\"y\"]}')",
      ),
      DB.prepare(
        "INSERT INTO shadow_clusters(id,status,merged_into,lead_article_id,first_published_at,last_published_at,last_new_fact_at,card_count,independent_outlet_count,rank_score,created_at,updated_at) VALUES('sc2_iw_sing','active',NULL,'iw-sing',?,?,?,1,1,0,?,?)",
      ).bind(inWindowTs, inWindowTs, inWindowTs, inWindowTs, inWindowTs),
      DB.prepare(
        "INSERT INTO shadow_cluster_members VALUES('iw-sing','sc2_iw_sing','singleton',NULL,0,'[]',0,?)",
      ).bind(inWindowTs),
      DB.prepare(
        "INSERT INTO shadow_cluster_state VALUES('iw-sing','assigned',0,0,NULL,?)",
      ).bind(inWindowTs),
    ]);

    const lease = pipelineLease(DB, "oow-cleanup-test", SHADOW_LEASE_NAME);
    expect(await lease.acquire()).toBe(true);
    try {
      const first = await cleanupOutOfWindowSingletons(lease, DB, now, Date.now() + 10_000);
      expect(first).toBeGreaterThanOrEqual(1);
      // Idempotent second call removes 0 rows
      const second = await cleanupOutOfWindowSingletons(lease, DB, now, Date.now() + 10_000);
      expect(second).toBe(0);
    } finally {
      await lease.release();
    }

    expect(
      await DB.prepare("SELECT 1 FROM shadow_clusters WHERE id='sc_oow_sing'").first(),
    ).toBeNull();
    expect(
      await DB.prepare("SELECT 1 FROM shadow_cluster_members WHERE article_id='oow-sing'").first(),
    ).toBeNull();
    expect(
      await DB.prepare("SELECT 1 FROM shadow_cluster_state WHERE article_id='oow-sing'").first(),
    ).toBeNull();
    // Judge accounting preserved!
    expect(
      await DB.prepare("SELECT 1 FROM shadow_judge_decisions WHERE article_id='oow-sing'").first(),
    ).not.toBeNull();
    // In-window singleton untouched!
    expect(
      await DB.prepare("SELECT 1 FROM shadow_clusters WHERE id='sc2_iw_sing'").first(),
    ).not.toBeNull();
  });

  it("packs whole cards into bge-m3 chunks <= MAX_EMBED_CHUNK and preserves partial progress on later chunk failure", async () => {
    const now = Date.now();
    // Each card has 2 facts -> 5 texts/card. 17 cards * 5 = 85 texts -> 2 chunks (16 cards = 80, 1 card = 5).
    const basePub = now - 3 * 3_600_000;
    const stmts: D1PreparedStatement[] = [];
    for (let i = 0; i < 17; i++) {
      const id = `chk-${String(i).padStart(2, "0")}`;
      const pub = basePub + i * 1000;
      const card = JSON.stringify({
        content_type: "news",
        neutral_headline: `Evento único chunk ${i}`,
        facts: [`Hecho uno ${i}`, `Hecho dos ${i}`],
        entities: [`Entidad ${i}`],
        category: "Sociedad",
        scope: "argentina",
        canonical_event_date: formatPublishedDay(now),
        date_precision: "day",
      });
      stmts.push(
        DB.prepare(
          "INSERT INTO articles(id,source_id,url,normalized_url,url_hash,title,description,published_at,fetched_at) VALUES(?,'clarin',?,?,?,?,'Res',?,?)",
        ).bind(id, `https://clarin.com/${id}`, `https://clarin.com/${id}`, `h${id}`, `Titulo ${i}`, pub, pub),
        DB.prepare(
          "INSERT INTO article_cards(article_id,version,status,card) VALUES(?,'v4','ready',?)",
        ).bind(id, card),
      );
    }
    await DB.batch(stmts);

    const chunkSizes: number[] = [];
    let callNum = 0;
    const mockAI = {
      run: async (_model: string, input: { text?: string[] }) => {
        const len = input.text?.length ?? 0;
        chunkSizes.push(len);
        callNum++;
        if (callNum === 2) {
          throw new Error("Simulated rate limit on chunk 2");
        }
        return {
          data: (input.text ?? []).map((_, idx) => [
            ...makeDeterministicVec(900 + idx),
          ]),
        };
      },
    } as unknown as Ai;

    await DB.prepare("DELETE FROM shadow_ai_requests").run();
    const res = await shadowCluster(
      { DB, AI: mockAI },
      { nowMs: now, runConsolidation: false, runRetention: false },
    );

    expect(chunkSizes).toEqual([80, 5]);
    expect(Math.max(...chunkSizes)).toBeLessThanOrEqual(MAX_EMBED_CHUNK);
    expect(res.embedded).toBe(16);
    expect(res.failed).toBe(1);
    expect(res.assigned).toBe(16);

    const failedState = await DB.prepare(
      "SELECT status FROM shadow_cluster_state WHERE article_id='chk-16'",
    ).first<{ status: string }>();
    expect(failedState?.status).toBe("failed");
  });

  it("never assigns cards from an embedding chunk whose D1 write failed", async () => {
    await DB.prepare("DELETE FROM shadow_ai_requests").run();
    const now = Date.now();
    const pub = now - 2 * 3_600_000;
    const cardJson = (i: number) =>
      JSON.stringify({
        content_type: "news",
        neutral_headline: `Falla escritura D1 embedding ${i}`,
        facts: [`Hecho embedding fail ${i}`],
        entities: [`EntidadEF ${i}`],
        category: "Sociedad",
        scope: "argentina",
        canonical_event_date: formatPublishedDay(now),
        date_precision: "day",
      });

    await DB.batch([
      DB.prepare(
        "INSERT INTO articles(id,source_id,url,normalized_url,url_hash,title,description,published_at,fetched_at) VALUES('ef-1','clarin','https://clarin.com/ef1','https://clarin.com/ef1','hef1','EF 1','Res',?,?)",
      ).bind(pub, pub),
      DB.prepare(
        "INSERT INTO article_cards(article_id,version,status,card) VALUES('ef-1','v4','ready',?)",
      ).bind(cardJson(1)),
      DB.prepare(
        "INSERT INTO articles(id,source_id,url,normalized_url,url_hash,title,description,published_at,fetched_at) VALUES('ef-2','infobae','https://infobae.com/ef2','https://infobae.com/ef2','hef2','EF 2','Res',?,?)",
      ).bind(pub + 1000, pub + 1000),
      DB.prepare(
        "INSERT INTO article_cards(article_id,version,status,card) VALUES('ef-2','v4','ready',?)",
      ).bind(cardJson(2)),
    ]);

    const mockAI = {
      run: async (_model: string, input: { text?: string[] }) => ({
        data: (input.text ?? []).map((_, idx) => [...makeDeterministicVec(1200 + idx)]),
      }),
    } as unknown as Ai;

    // Intercept the D1 batch write that attempts to persist shadow_card_vectors.
    let failedOnce = false;
    const failEmbedWriteDB = new Proxy(DB, {
      get(target, prop) {
        if (prop === "batch") {
          return async (stmts: D1PreparedStatement[]) => {
            if (!failedOnce && stmts.length >= 5) {
              failedOnce = true;
              throw new Error("Simulated D1 write failure on embedding chunk");
            }
            return target.batch(stmts);
          };
        }
        const value = target[prop as keyof D1Database];
        return typeof value === "function" ? value.bind(target) : value;
      },
    });

    const res = await shadowCluster(
      { DB: failEmbedWriteDB, AI: mockAI },
      { nowMs: now, runConsolidation: false, runRetention: false, runLegacyCleanup: false },
    );

    expect(failedOnce).toBe(true);
    expect(res.embedded).toBe(0);
    expect(res.assigned).toBe(0);
    expect(res.failed).toBe(2);

    // Neither card may have a membership row without persisted vectors.
    const mem1 = await DB.prepare(
      "SELECT 1 FROM shadow_cluster_members WHERE article_id='ef-1'",
    ).first();
    const mem2 = await DB.prepare(
      "SELECT 1 FROM shadow_cluster_members WHERE article_id='ef-2'",
    ).first();
    expect(mem1).toBeNull();
    expect(mem2).toBeNull();

    const vec1 = await DB.prepare(
      "SELECT 1 FROM shadow_card_vectors WHERE article_id='ef-1'",
    ).first();
    const vec2 = await DB.prepare(
      "SELECT 1 FROM shadow_card_vectors WHERE article_id='ef-2'",
    ).first();
    expect(vec1).toBeNull();
    expect(vec2).toBeNull();

    const st1 = await DB.prepare(
      "SELECT status FROM shadow_cluster_state WHERE article_id='ef-1'",
    ).first<{ status: string }>();
    const st2 = await DB.prepare(
      "SELECT status FROM shadow_cluster_state WHERE article_id='ef-2'",
    ).first<{ status: string }>();
    expect(st1?.status).toBe("failed");
    expect(st2?.status).toBe("failed");

    // Clean up failed test rows so subsequent tests stay isolated.
    await DB.batch([
      DB.prepare("DELETE FROM shadow_cluster_state WHERE article_id IN ('ef-1','ef-2')"),
      DB.prepare("DELETE FROM article_cards WHERE article_id IN ('ef-1','ef-2')"),
    ]);
  });

  it("cleans up legacy sc_ singletons atomically, preserves vectors/judge/multi-card/sc2_, and reassigns in publication order", async () => {
    const now = Date.now();
    const earlyPub = now - 4 * 3_600_000;
    const latePub = now - 3 * 3_600_000;
    const sharedVec = quantizeInt8(makeDeterministicVec(1337));
    const cardJson = (headline: string) =>
      JSON.stringify({
        content_type: "news",
        neutral_headline: headline,
        facts: ["El Congreso sancionó la ley de reforma"],
        entities: ["Congreso"],
        category: "Política",
        scope: "argentina",
        canonical_event_date: formatPublishedDay(now),
        date_precision: "day",
      });

    await DB.batch([
      // Two legacy sc_ singletons inside 36h with existing shadow_card_vectors (matching event).
      DB.prepare(
        "INSERT INTO articles(id,source_id,url,normalized_url,url_hash,title,description,published_at,fetched_at) VALUES('leg-early','clarin','https://clarin.com/le','https://clarin.com/le','hle','Ley reforma temprano','Res le',?,?)",
      ).bind(earlyPub, latePub + 60_000),
      DB.prepare(
        "INSERT INTO article_cards(article_id,version,status,card) VALUES('leg-early','v4','ready',?)",
      ).bind(cardJson("El Congreso sancionó la ley de reforma")),
      DB.prepare(
        "INSERT INTO shadow_card_vectors VALUES('leg-early',?,?,?,?,?,0,?)",
      ).bind(EMBEDDING_MODEL, sharedVec, sharedVec, sharedVec, new Uint8Array(0), now),
      DB.prepare(
        "INSERT INTO shadow_clusters(id,status,merged_into,lead_article_id,first_published_at,last_published_at,last_new_fact_at,card_count,independent_outlet_count,rank_score,created_at,updated_at) VALUES('sc_leg_early','active',NULL,'leg-early',?,?,?,1,1,0,?,?)",
      ).bind(earlyPub, earlyPub, earlyPub, now, now),
      DB.prepare(
        "INSERT INTO shadow_cluster_members VALUES('leg-early','sc_leg_early','singleton',NULL,0,'[]',0,?)",
      ).bind(now),
      DB.prepare(
        "INSERT INTO shadow_cluster_state VALUES('leg-early','assigned',0,0,NULL,?)",
      ).bind(now),
      DB.prepare(
        "INSERT INTO shadow_judge_decisions(article_id,candidate_cluster_id,candidate_article_id,pair_score,model,same_event,reason,created_at) VALUES('leg-early','sc_other','x',0.68,'m',0,'no',?)",
      ).bind(now - 60_000),
      DB.prepare(
        "INSERT INTO articles(id,source_id,url,normalized_url,url_hash,title,description,published_at,fetched_at) VALUES('leg-late','infobae','https://infobae.com/ll','https://infobae.com/ll','hll','Ley reforma tarde','Res ll distinto',?,?)",
      ).bind(latePub, earlyPub),
      DB.prepare(
        "INSERT INTO article_cards(article_id,version,status,card) VALUES('leg-late','v4','ready',?)",
      ).bind(cardJson("El Congreso sancionó la ley de reforma")),
      DB.prepare(
        "INSERT INTO shadow_card_vectors VALUES('leg-late',?,?,?,?,?,0,?)",
      ).bind(EMBEDDING_MODEL, sharedVec, sharedVec, sharedVec, new Uint8Array(0), now),
      DB.prepare(
        "INSERT INTO shadow_clusters(id,status,merged_into,lead_article_id,first_published_at,last_published_at,last_new_fact_at,card_count,independent_outlet_count,rank_score,created_at,updated_at) VALUES('sc_leg_late','active',NULL,'leg-late',?,?,?,1,1,0,?,?)",
      ).bind(latePub, latePub, latePub, now, now),
      DB.prepare(
        "INSERT INTO shadow_cluster_members VALUES('leg-late','sc_leg_late','singleton',NULL,0,'[]',0,?)",
      ).bind(now),
      DB.prepare(
        "INSERT INTO shadow_cluster_state VALUES('leg-late','assigned',0,0,NULL,?)",
      ).bind(now),
      // Multi-card legacy cluster MUST NOT be harmed.
      DB.prepare(
        "INSERT INTO articles(id,source_id,url,normalized_url,url_hash,title,description,published_at,fetched_at) VALUES('leg-mc-1','clarin','https://clarin.com/mc1','https://clarin.com/mc1','hmc1','MC1','Res',?,?)",
      ).bind(earlyPub, earlyPub),
      DB.prepare(
        "INSERT INTO article_cards(article_id,version,status,card) VALUES('leg-mc-1','v4','ready',?)",
      ).bind(cardJson("Evento multi-card legacy")),
      DB.prepare(
        "INSERT INTO articles(id,source_id,url,normalized_url,url_hash,title,description,published_at,fetched_at) VALUES('leg-mc-2','infobae','https://infobae.com/mc2','https://infobae.com/mc2','hmc2','MC2','Res',?,?)",
      ).bind(latePub, latePub),
      DB.prepare(
        "INSERT INTO article_cards(article_id,version,status,card) VALUES('leg-mc-2','v4','ready',?)",
      ).bind(cardJson("Evento multi-card legacy")),
      DB.prepare(
        "INSERT INTO shadow_clusters(id,status,merged_into,lead_article_id,first_published_at,last_published_at,last_new_fact_at,card_count,independent_outlet_count,rank_score,created_at,updated_at) VALUES('sc_leg_multi','active',NULL,'leg-mc-1',?,?,?,2,2,0,?,?)",
      ).bind(earlyPub, latePub, latePub, now, now),
      DB.prepare(
        "INSERT INTO shadow_cluster_members VALUES('leg-mc-1','sc_leg_multi','singleton',NULL,0,'[]',0,?)",
      ).bind(now),
      DB.prepare(
        "INSERT INTO shadow_cluster_members VALUES('leg-mc-2','sc_leg_multi','event',0.9,0,'[]',0,?)",
      ).bind(now),
      // New-version sc2_ singleton MUST NOT be deleted.
      DB.prepare(
        "INSERT INTO articles(id,source_id,url,normalized_url,url_hash,title,description,published_at,fetched_at) VALUES('new-sc2','clarin','https://clarin.com/sc2','https://clarin.com/sc2','hsc2','New sc2','Res',?,?)",
      ).bind(earlyPub, earlyPub),
      DB.prepare(
        "INSERT INTO article_cards(article_id,version,status,card) VALUES('new-sc2','v4','ready',?)",
      ).bind(cardJson("Nuevo singleton v2")),
      DB.prepare(
        "INSERT INTO shadow_clusters(id,status,merged_into,lead_article_id,first_published_at,last_published_at,last_new_fact_at,card_count,independent_outlet_count,rank_score,created_at,updated_at) VALUES('sc2_new_keep','active',NULL,'new-sc2',?,?,?,1,1,0,?,?)",
      ).bind(earlyPub, earlyPub, earlyPub, now, now),
      DB.prepare(
        "INSERT INTO shadow_cluster_members VALUES('new-sc2','sc2_new_keep','singleton',NULL,0,'[]',0,?)",
      ).bind(now),
      DB.prepare(
        "INSERT INTO shadow_cluster_state VALUES('new-sc2','assigned',0,0,NULL,?)",
      ).bind(now),
    ]);

    let embedCalls = 0;
    const mockAI = {
      run: async (_model: string, input: { text?: string[] }) => {
        embedCalls++;
        return {
          data: (input.text ?? []).map(() => [...makeDeterministicVec(9999)]),
        };
      },
    } as unknown as Ai;

    const res = await shadowCluster(
      { DB, AI: mockAI },
      { nowMs: now, runConsolidation: false, runRetention: false },
    );
    expect(res.legacy_cleaned).toBeGreaterThanOrEqual(2);
    // Existing vectors reused: zero embedding calls for leg-early & leg-late!
    expect(embedCalls).toBe(0);

    // Reassigned together under a new sc2_ cluster in publication order.
    const earlyMem = await DB.prepare(
      "SELECT cluster_id, assigned_by FROM shadow_cluster_members WHERE article_id='leg-early'",
    ).first<{ cluster_id: string; assigned_by: string }>();
    const lateMem = await DB.prepare(
      "SELECT cluster_id, assigned_by FROM shadow_cluster_members WHERE article_id='leg-late'",
    ).first<{ cluster_id: string; assigned_by: string }>();
    expect(earlyMem?.cluster_id.startsWith(SHADOW_CLUSTER_ID_PREFIX)).toBe(true);
    expect(earlyMem?.assigned_by).toBe("singleton");
    expect(lateMem?.cluster_id).toBe(earlyMem?.cluster_id);
    expect(lateMem?.assigned_by).toBe("event");

    // Judge accounting preserved!
    expect(
      await DB.prepare("SELECT 1 FROM shadow_judge_decisions WHERE article_id='leg-early'").first(),
    ).not.toBeNull();
    // Multi-card legacy cluster untouched!
    expect(
      await DB.prepare("SELECT card_count FROM shadow_clusters WHERE id='sc_leg_multi'").first<{
        card_count: number;
      }>(),
    ).toMatchObject({ card_count: 2 });
    // New-version sc2_ singleton untouched!
    expect(
      await DB.prepare("SELECT 1 FROM shadow_clusters WHERE id='sc2_new_keep'").first(),
    ).not.toBeNull();

    // Idempotent second cleanup removes 0 rows.
    const lease = pipelineLease(DB, "leg-idemp", SHADOW_LEASE_NAME);
    expect(await lease.acquire()).toBe(true);
    try {
      expect(await cleanupLegacySingletons(lease, DB, Date.now() + 10_000)).toBe(0);
    } finally {
      await lease.release();
    }
  });

  it("keeps the pipeline lease intact during shadow runs and matches production crons", async () => {
    expect([...SHADOW_CLUSTER_CRONS].sort()).toEqual([
      "1-59/3 * * * *",
      "2-59/3 * * * *",
    ]);
    const prodToml = readFileSync("wrangler.production.toml", "utf8");
    expect(prodToml).toContain('"*/3 * * * *"');
    expect(prodToml).toContain('"1-59/3 * * * *"');
    expect(prodToml).toContain('"2-59/3 * * * *"');

    const pipe = pipelineLease(DB, "pipe-active-test", "pipeline");
    expect(await pipe.acquire()).toBe(true);
    try {
      expect(await isPipelineLeaseActive(DB)).toBe(true);
      const res = await shadowCluster({ DB, AI: {} as Ai });
      expect(res.skipped ?? "ran").toMatch(/^(idle|ran)$/);
      // Pipeline lease must still be held by the exact same owner (read-only check).
      const row = await DB.prepare(
        "SELECT owner_id FROM pipeline_leases WHERE name='pipeline'",
      ).first<{ owner_id: string }>();
      expect(row?.owner_id).toBe("pipe-active-test");
    } finally {
      await pipe.release();
    }
    expect(await isPipelineLeaseActive(DB)).toBe(false);
  });

  it("ignores obsolete or unknown cron triggers instead of calling refresh()", async () => {
    expect([...CARD_REFRESH_CRONS]).toEqual(["*/3 * * * *"]);
    expect([...SHADOW_CLUSTER_CRONS].sort()).toEqual([
      "1-59/3 * * * *",
      "2-59/3 * * * *",
    ]);

    let dbTouched = false;
    const guardDB = {
      prepare: () => {
        dbTouched = true;
        throw new Error("DB should not be touched for unknown cron");
      },
    } as unknown as D1Database;
    let aiTouched = false;
    const guardAI = {
      run: async () => {
        aiTouched = true;
        throw new Error("AI should not be touched for unknown cron");
      },
    } as unknown as Ai;

    // Obsolete shadow cron from before migration must be a no-op during cron propagation.
    await worker.scheduled(
      { cron: "1-59/6 * * * *" } as ScheduledController,
      { DB: guardDB, AI: guardAI },
    );
    await worker.scheduled(
      { cron: "0 * * * *" } as ScheduledController,
      { DB: guardDB, AI: guardAI },
    );
    expect(dbTouched).toBe(false);
    expect(aiTouched).toBe(false);
  });

  it("enforces a durable rolling 60-second AI budget of 10 requests across invocations", async () => {
    await DB.batch([
      DB.prepare("DELETE FROM shadow_ai_requests"),
      DB.prepare("DELETE FROM ai_rate_requests"),
      DB.prepare("DELETE FROM ai_rate_history"),
    ]);
    const nowWall = Date.now();
    // Seed 9 recent requests within the rolling 60-second window (plus 1 expired row).
    const seedStmts: D1PreparedStatement[] = [];
    for (let i = 0; i < 9; i++) {
      seedStmts.push(
        DB.prepare(
          "INSERT INTO shadow_ai_requests(kind, created_at) VALUES(?, ?)",
        ).bind(i % 2 === 0 ? "embed" : "judge", nowWall - 10_000 - i * 1_000),
      );
    }
    seedStmts.push(
      DB.prepare(
        "INSERT INTO shadow_ai_requests(kind, created_at) VALUES('embed', ?)",
      ).bind(nowWall - SHADOW_AI_RATE_LIMIT_WINDOW_MS - 5_000),
    );
    // Seed 54 new bge-m3 reservations so combined with 6 unexpired legacy embed rows
    // (5 seeded above + 1 reserved below) the rolling 60s cap (60) is saturated.
    for (let i = 0; i < 54; i++) {
      seedStmts.push(
        DB.prepare(
          "INSERT INTO ai_rate_requests(model, lane, created_at) VALUES(?, 'background', ?)",
        ).bind(EMBEDDING_MODEL, nowWall - 10_000 - i * 100),
      );
    }
    await DB.batch(seedStmts);

    expect(MAX_SHADOW_AI_REQUESTS_PER_MINUTE).toBe(10);
    expect(await countRecentShadowAiRequests(DB)).toBe(9);

    const lease = pipelineLease(DB, "ai-budget-test", SHADOW_LEASE_NAME);
    expect(await lease.acquire()).toBe(true);
    try {
      // 10th request in rolling 60s succeeds; 11th is durably rejected.
      expect(await reserveShadowAiRequest(lease, "embed")).toBe(true);
      expect(await reserveShadowAiRequest(lease, "judge")).toBe(false);
      expect(await countRecentShadowAiRequests(DB)).toBe(10);
    } finally {
      await lease.release();
    }

    // Now test through shadowCluster(): with 10 requests already used in the rolling
    // 60s window, shadowCluster() must make 0 AI calls while still assigning any
    // cards that already have persisted vectors.
    await DB.batch([
      DB.prepare("DELETE FROM shadow_cluster_members"),
      DB.prepare("DELETE FROM shadow_clusters"),
      DB.prepare("DELETE FROM shadow_cluster_state"),
      DB.prepare("DELETE FROM shadow_card_vectors"),
      DB.prepare("DELETE FROM article_cards"),
    ]);
    const now = nowWall;
    const baseVec = quantizeInt8(makeDeterministicVec(1));
    const factBlob = packFactVectors([baseVec], EMBEDDING_DIM);
    await DB.batch([
      DB.prepare(
        "INSERT INTO articles(id,source_id,url,normalized_url,url_hash,title,description,published_at,fetched_at) VALUES('rl-vec','infobae','https://infobae.com/rlv','https://infobae.com/rlv','hrlv','Has vec','Summary',?,?)",
      ).bind(now - 2_000, now - 2_000),
      DB.prepare(
        "INSERT INTO article_cards(article_id,version,status,card) VALUES('rl-vec','v4','ready',?)",
      ).bind(
        JSON.stringify({
          content_type: "news",
          neutral_headline: "Noticia con vector",
          facts: ["Hecho con vector"],
          entities: ["Argentina"],
          category: "Economía",
          scope: "argentina",
          canonical_event_date: null,
          date_precision: "unknown",
        }),
      ),
      DB.prepare(
        "INSERT INTO shadow_card_vectors VALUES('rl-vec',?,?,?,?,?,1,?)",
      ).bind(EMBEDDING_MODEL, baseVec, baseVec, baseVec, factBlob, now - 2_000),
      DB.prepare(
        "INSERT INTO articles(id,source_id,url,normalized_url,url_hash,title,description,published_at,fetched_at) VALUES('rl-new','infobae','https://infobae.com/rln','https://infobae.com/rln','hrln','Needs embed','Summary',?,?)",
      ).bind(now - 1_000, now - 1_000),
      DB.prepare(
        "INSERT INTO article_cards(article_id,version,status,card) VALUES('rl-new','v4','ready',?)",
      ).bind(
        JSON.stringify({
          content_type: "news",
          neutral_headline: "Noticia sin vector",
          facts: ["Hecho nuevo"],
          entities: ["Argentina"],
          category: "Economía",
          scope: "argentina",
          canonical_event_date: null,
          date_precision: "unknown",
        }),
      ),
    ]);

    let aiCalls = 0;
    const mockAI = {
      run: async () => {
        aiCalls++;
        return { data: [] };
      },
    } as unknown as Ai;

    const pipe = pipelineLease(DB, "concurrent-card-run");
    expect(await pipe.acquire()).toBe(true);
    try {
      const res = await shadowCluster(
        { DB, AI: mockAI },
        { nowMs: now, runConsolidation: false, runRetention: false, runLegacyCleanup: false },
      );
      expect(aiCalls).toBe(0);
      expect(res.embedded).toBe(0);
      expect(res.assigned).toBe(1);
      const assignedRow = await DB.prepare(
        "SELECT article_id FROM shadow_cluster_members WHERE article_id='rl-vec'",
      ).first();
      expect(assignedRow).not.toBeNull();
      const unembeddedRow = await DB.prepare(
        "SELECT article_id FROM shadow_cluster_members WHERE article_id='rl-new'",
      ).first();
      expect(unembeddedRow).toBeNull();

      await DB.prepare("DELETE FROM ai_rate_requests WHERE id=(SELECT max(id) FROM ai_rate_requests)").run();
      await shadowCluster({ DB, AI: mockAI }, { nowMs: now, runRetention: false });
      expect(aiCalls).toBe(1);
      expect(
        await DB.prepare("SELECT COUNT(*) AS n FROM ai_rate_requests WHERE model=?").bind(EMBEDDING_MODEL).first("n"),
      ).toBe(54);
      expect(await isPipelineLeaseActive(DB)).toBe(true);
    } finally {
      await pipe.release();
    }

    // Clean up so subsequent tests aren't affected.
    await DB.batch([
      DB.prepare("DELETE FROM shadow_ai_requests"),
      DB.prepare("DELETE FROM ai_rate_requests"),
      DB.prepare("DELETE FROM ai_rate_history"),
    ]);
  });

  it("interleaves embedding and assignment so chunk 1 is assigned before chunk 2 is embedded", async () => {
    await DB.batch([
      DB.prepare("DELETE FROM shadow_cluster_members"),
      DB.prepare("DELETE FROM shadow_clusters"),
      DB.prepare("DELETE FROM shadow_cluster_state"),
      DB.prepare("DELETE FROM shadow_card_vectors"),
      DB.prepare("DELETE FROM shadow_ai_requests"),
      DB.prepare("DELETE FROM article_cards"),
    ]);
    const now = Date.now();

    // Insert 25 cards with 1 fact each (4 texts/card = 100 texts total -> 2 chunks of <= 80 texts).
    const stmts: D1PreparedStatement[] = [];
    for (let i = 0; i < 25; i++) {
      const id = `il-${String(i).padStart(2, "0")}`;
      stmts.push(
        DB.prepare(
          "INSERT INTO articles(id,source_id,url,normalized_url,url_hash,title,description,published_at,fetched_at) VALUES(?,'infobae',?,?,?,?,'Summary',?,?)",
        ).bind(
          id,
          `https://infobae.com/${id}`,
          `https://infobae.com/${id}`,
          `h_${id}`,
          `Title ${i}`,
          now - 100_000 + i * 1_000,
          now - 100_000 + i * 1_000,
        ),
        DB.prepare(
          "INSERT INTO article_cards(article_id,version,status,card) VALUES(?,'v4','ready',?)",
        ).bind(
          id,
          JSON.stringify({
            content_type: "news",
            neutral_headline: `Interleaved ${i}`,
            facts: [`Unique fact ${i}`],
            entities: [`Entity${i}`],
            category: "Economía",
            scope: "argentina",
            canonical_event_date: null,
            date_precision: "unknown",
          }),
        ),
      );
    }
    await DB.batch(stmts);

    let embedCalls = 0;
    let assignedBeforeSecondEmbed = -1;
    const mockAI = {
      run: async (_model: string, input: { text: string[] }) => {
        embedCalls++;
        if (embedCalls === 2) {
          const row = await DB.prepare(
            "SELECT COUNT(*) AS count FROM shadow_cluster_members WHERE article_id LIKE 'il-%'",
          ).first<{ count: number }>();
          assignedBeforeSecondEmbed = row?.count ?? 0;
        }
        return {
          data: input.text.map((_, idx) => {
            const v = new Array<number>(EMBEDDING_DIM).fill(0);
            v[(embedCalls * 100 + idx) % EMBEDDING_DIM] = 1;
            return v;
          }),
        };
      },
    } as unknown as Ai;

    const res = await shadowCluster(
      { DB, AI: mockAI },
      { nowMs: now, runConsolidation: false, runRetention: false, runLegacyCleanup: false },
    );
    expect(embedCalls).toBe(2);
    expect(res.embedded).toBe(25);
    expect(res.assigned).toBe(25);
    // Chunk 1 (20 cards = 80 texts) MUST already be committed in shadow_cluster_members
    // before the second embedding call starts.
    expect(assignedBeforeSecondEmbed).toBe(20);
  });

  it("skips redundant member UPDATE statements when joining an existing cluster", async () => {
    await DB.batch([
      DB.prepare("DELETE FROM shadow_cluster_members"),
      DB.prepare("DELETE FROM shadow_clusters"),
      DB.prepare("DELETE FROM shadow_cluster_state"),
      DB.prepare("DELETE FROM shadow_card_vectors"),
      DB.prepare("DELETE FROM article_cards"),
    ]);
    const now = Date.now();
    const baseVec = quantizeInt8(makeDeterministicVec(2));
    const factBlob = packFactVectors([baseVec], EMBEDDING_DIM);

    // Seed an existing 2-member cluster with accurate metadata already persisted.
    await DB.batch([
      DB.prepare(
        "INSERT INTO articles(id,source_id,url,normalized_url,url_hash,title,description,published_at,fetched_at) VALUES('rw-1','infobae','https://infobae.com/rw1','https://infobae.com/rw1','hrw1','Evento económico','Resumen 1',?,?)",
      ).bind(now - 30_000, now - 30_000),
      DB.prepare(
        "INSERT INTO article_cards(article_id,version,status,card) VALUES('rw-1','v4','ready',?)",
      ).bind(
        JSON.stringify({
          content_type: "news",
          neutral_headline: "Evento económico",
          facts: ["F1"],
          entities: ["Argentina"],
          category: "Economía",
          scope: "argentina",
          canonical_event_date: null,
          date_precision: "unknown",
        }),
      ),
      DB.prepare(
        "INSERT INTO shadow_card_vectors VALUES('rw-1',?,?,?,?,?,1,?)",
      ).bind(EMBEDDING_MODEL, baseVec, baseVec, baseVec, factBlob, now - 30_000),
      DB.prepare(
        "INSERT INTO articles(id,source_id,url,normalized_url,url_hash,title,description,published_at,fetched_at) VALUES('rw-2','clarin','https://clarin.com/rw2','https://clarin.com/rw2','hrw2','Evento económico','Resumen 2',?,?)",
      ).bind(now - 20_000, now - 20_000),
      DB.prepare(
        "INSERT INTO article_cards(article_id,version,status,card) VALUES('rw-2','v4','ready',?)",
      ).bind(
        JSON.stringify({
          content_type: "news",
          neutral_headline: "Evento económico",
          facts: ["F1"],
          entities: ["Argentina"],
          category: "Economía",
          scope: "argentina",
          canonical_event_date: null,
          date_precision: "unknown",
        }),
      ),
      DB.prepare(
        "INSERT INTO shadow_card_vectors VALUES('rw-2',?,?,?,?,?,1,?)",
      ).bind(EMBEDDING_MODEL, baseVec, baseVec, baseVec, factBlob, now - 20_000),
      DB.prepare(
        "INSERT INTO shadow_clusters(id,status,merged_into,lead_article_id,first_published_at,last_published_at,last_new_fact_at,card_count,independent_outlet_count,rank_score,created_at,updated_at) VALUES('sc2_rw','active',NULL,'rw-1',?,?,?,2,2,1.0,?,?)",
      ).bind(now - 30_000, now - 20_000, now - 30_000, now - 20_000, now - 20_000),
      DB.prepare(
        "INSERT INTO shadow_cluster_members VALUES('rw-1','sc2_rw','singleton',NULL,0,'[\"F1\"]',1,?)",
      ).bind(now - 30_000),
      DB.prepare(
        "INSERT INTO shadow_cluster_members VALUES('rw-2','sc2_rw','event',0.99,1,'[]',0,?)",
      ).bind(now - 20_000),
      // New 3rd member that joins sc2_rw without changing rw-1 or rw-2 metadata.
      DB.prepare(
        "INSERT INTO articles(id,source_id,url,normalized_url,url_hash,title,description,published_at,fetched_at) VALUES('rw-3','infobae','https://infobae.com/rw3','https://infobae.com/rw3','hrw3','Evento económico','Resumen 3',?,?)",
      ).bind(now - 10_000, now - 10_000),
      DB.prepare(
        "INSERT INTO article_cards(article_id,version,status,card) VALUES('rw-3','v4','ready',?)",
      ).bind(
        JSON.stringify({
          content_type: "news",
          neutral_headline: "Evento económico",
          facts: ["F1"],
          entities: ["Argentina"],
          category: "Economía",
          scope: "argentina",
          canonical_event_date: null,
          date_precision: "unknown",
        }),
      ),
      DB.prepare(
        "INSERT INTO shadow_card_vectors VALUES('rw-3',?,?,?,?,?,1,?)",
      ).bind(EMBEDDING_MODEL, baseVec, baseVec, baseVec, factBlob, now - 10_000),
    ]);

    const memberUpdateSql: string[] = [];
    const spyingDB = {
      prepare(sql: string) {
        if (/UPDATE\s+shadow_cluster_members/i.test(sql)) {
          memberUpdateSql.push(sql);
        }
        return DB.prepare(sql);
      },
      batch: (stmts: D1PreparedStatement[]) => DB.batch(stmts),
      exec: (sql: string) => DB.exec(sql),
      dump: () => DB.dump(),
    } as unknown as D1Database;

    const mockAI = {
      run: async () => ({ data: [] }),
    } as unknown as Ai;

    const res = await shadowCluster(
      { DB: spyingDB, AI: mockAI },
      { nowMs: now, runConsolidation: false, runRetention: false, runLegacyCleanup: false },
    );
    expect(res.assigned).toBe(1);
    expect(res.merged_event).toBe(1);
    expect(memberUpdateSql.length).toBe(0);
  });

  it("keeps reset cards with persisted vectors retry-eligible after exhausted assignment retries", async () => {
    await DB.batch([
      DB.prepare("DELETE FROM shadow_cluster_members"),
      DB.prepare("DELETE FROM shadow_clusters"),
      DB.prepare("DELETE FROM shadow_cluster_state"),
      DB.prepare("DELETE FROM shadow_card_vectors"),
      DB.prepare("DELETE FROM shadow_ai_requests"),
      DB.prepare("DELETE FROM article_cards"),
    ]);

    const now = Date.now();
    const pub = now - 2 * 3_600_000;
    const vec = quantizeInt8(makeDeterministicVec(4242));
    const factBlob = packFactVectors([vec], EMBEDDING_DIM);

    await DB.batch([
      DB.prepare(
        "INSERT INTO articles(id,source_id,url,normalized_url,url_hash,title,description,published_at,fetched_at) VALUES('rst-retry','clarin','https://clarin.com/rst','https://clarin.com/rst','hrst','Reset retry card','Summary',?,?)",
      ).bind(pub, pub),
      DB.prepare(
        "INSERT INTO article_cards(article_id,version,status,card) VALUES('rst-retry','v4','ready',?)",
      ).bind(
        JSON.stringify({
          content_type: "news",
          neutral_headline: "Noticia reseteada con reintentos",
          facts: ["Hecho reseteado"],
          entities: ["Argentina"],
          category: "Política",
          scope: "argentina",
          canonical_event_date: formatPublishedDay(now),
          date_precision: "day",
        }),
      ),
      DB.prepare(
        "INSERT INTO shadow_card_vectors VALUES('rst-retry',?,?,?,?,?,1,?)",
      ).bind(EMBEDDING_MODEL, vec, vec, vec, factBlob, pub),
      DB.prepare(
        "INSERT INTO shadow_clusters(id,status,merged_into,lead_article_id,first_published_at,last_published_at,last_new_fact_at,card_count,independent_outlet_count,rank_score,created_at,updated_at) VALUES('sc_rst_retry','active',NULL,'rst-retry',?,?,?,1,1,0,?,?)",
      ).bind(pub, pub, pub, pub, pub),
      DB.prepare(
        "INSERT INTO shadow_cluster_members VALUES('rst-retry','sc_rst_retry','singleton',NULL,0,'[]',0,?)",
      ).bind(pub),
      DB.prepare(
        "INSERT INTO shadow_cluster_state VALUES('rst-retry','assigned',0,0,NULL,?)",
      ).bind(pub),
    ]);

    const lease = pipelineLease(DB, "rst-cleanup", SHADOW_LEASE_NAME);
    expect(await lease.acquire()).toBe(true);
    try {
      expect(await cleanupLegacySingletons(lease, DB, Date.now() + 10_000)).toBe(1);
    } finally {
      await lease.release();
    }

    // Simulate 3 prior failed assignment attempts with next_retry_at now due.
    await DB.prepare(
      "INSERT INTO shadow_cluster_state(article_id,status,attempts,next_retry_at,last_error,updated_at) VALUES('rst-retry','failed',3,?,'simulated failure',?)",
    )
      .bind(now - 1_000, now - 60_000)
      .run();

    let aiCalls = 0;
    const mockAI = {
      run: async () => {
        aiCalls++;
        return { data: [] };
      },
    } as unknown as Ai;

    // First verify that when a 4th assignment write fails, the card stays failed with
    // capped backoff (900_000ms) instead of becoming permanently unrecoverable.
    let failBatch = true;
    const failAssignDB = new Proxy(DB, {
      get(target, prop) {
        if (prop === "batch") {
          return async (stmts: D1PreparedStatement[]) => {
            if (failBatch && stmts.length >= 2) {
              failBatch = false;
              throw new Error("Simulated transient assignment failure");
            }
            return target.batch(stmts);
          };
        }
        const value = target[prop as keyof D1Database];
        return typeof value === "function" ? value.bind(target) : value;
      },
    });

    const failRes = await shadowCluster(
      { DB: failAssignDB, AI: mockAI },
      { nowMs: now, runConsolidation: false, runRetention: false, runLegacyCleanup: false },
    );
    expect(failRes.failed).toBe(1);
    expect(failRes.assigned).toBe(0);
    expect(aiCalls).toBe(0);

    const afterFail = await DB.prepare(
      "SELECT status, attempts, next_retry_at FROM shadow_cluster_state WHERE article_id='rst-retry'",
    ).first<{ status: string; attempts: number; next_retry_at: number }>();
    expect(afterFail).toMatchObject({
      status: "failed",
      attempts: 4,
      next_retry_at: now + 900_000,
    });

    // Once backoff elapses, the card is retried and assigned using its persisted vectors.
    const retryRes = await shadowCluster(
      { DB, AI: mockAI },
      {
        nowMs: now + 900_000,
        runConsolidation: false,
        runRetention: false,
        runLegacyCleanup: false,
      },
    );
    expect(retryRes.assigned).toBe(1);
    expect(aiCalls).toBe(0);

    const mem = await DB.prepare(
      "SELECT cluster_id, assigned_by FROM shadow_cluster_members WHERE article_id='rst-retry'",
    ).first<{ cluster_id: string; assigned_by: string }>();
    expect(mem?.cluster_id.startsWith(SHADOW_CLUSTER_ID_PREFIX)).toBe(true);
    expect(mem?.assigned_by).toBe("singleton");
  });

  it("stops at the first unembedded card when AI budget is exhausted to preserve publication order", async () => {
    await DB.batch([
      DB.prepare("DELETE FROM shadow_cluster_members"),
      DB.prepare("DELETE FROM shadow_clusters"),
      DB.prepare("DELETE FROM shadow_cluster_state"),
      DB.prepare("DELETE FROM shadow_card_vectors"),
      DB.prepare("DELETE FROM shadow_ai_requests"),
      DB.prepare("DELETE FROM ai_rate_requests"),
      DB.prepare("DELETE FROM ai_rate_history"),
      DB.prepare("DELETE FROM article_cards"),
    ]);

    const now = Date.now();
    // Exhaust the unified rolling 60s bge-m3 AI budget (60 background slots).
    const budgetStmts: D1PreparedStatement[] = [];
    for (let i = 0; i < 60; i++) {
      budgetStmts.push(
        DB.prepare(
          "INSERT INTO ai_rate_requests(model, lane, created_at) VALUES(?, 'background', ?)",
        ).bind(EMBEDDING_MODEL, now - 5_000 - i * 50),
      );
    }
    await DB.batch(budgetStmts);

    const vec = quantizeInt8(makeDeterministicVec(5151));
    const factBlob = packFactVectors([vec], EMBEDDING_DIM);

    // Earlier card has NO vectors; later card ALREADY has persisted vectors.
    await DB.batch([
      DB.prepare(
        "INSERT INTO articles(id,source_id,url,normalized_url,url_hash,title,description,published_at,fetched_at) VALUES('ord-b-early','clarin','https://clarin.com/obe','https://clarin.com/obe','hobe','Early unembedded','Res',?,?)",
      ).bind(now - 10_000, now - 10_000),
      DB.prepare(
        "INSERT INTO article_cards(article_id,version,status,card) VALUES('ord-b-early','v4','ready',?)",
      ).bind(
        JSON.stringify({
          content_type: "news",
          neutral_headline: "Temprana sin vector",
          facts: ["Hecho temprano"],
          entities: ["Argentina"],
          category: "Economía",
          scope: "argentina",
          canonical_event_date: null,
          date_precision: "unknown",
        }),
      ),
      DB.prepare(
        "INSERT INTO articles(id,source_id,url,normalized_url,url_hash,title,description,published_at,fetched_at) VALUES('ord-b-late','infobae','https://infobae.com/obl','https://infobae.com/obl','hobl','Late with vector','Res',?,?)",
      ).bind(now - 5_000, now - 5_000),
      DB.prepare(
        "INSERT INTO article_cards(article_id,version,status,card) VALUES('ord-b-late','v4','ready',?)",
      ).bind(
        JSON.stringify({
          content_type: "news",
          neutral_headline: "Tardia con vector",
          facts: ["Hecho tardio"],
          entities: ["Argentina"],
          category: "Economía",
          scope: "argentina",
          canonical_event_date: null,
          date_precision: "unknown",
        }),
      ),
      DB.prepare(
        "INSERT INTO shadow_card_vectors VALUES('ord-b-late',?,?,?,?,?,1,?)",
      ).bind(EMBEDDING_MODEL, vec, vec, vec, factBlob, now - 5_000),
    ]);

    let aiCalls = 0;
    const mockAI = {
      run: async () => {
        aiCalls++;
        return { data: [] };
      },
    } as unknown as Ai;

    const res = await shadowCluster(
      { DB, AI: mockAI },
      { nowMs: now, runConsolidation: false, runRetention: false, runLegacyCleanup: false },
    );

    expect(aiCalls).toBe(0);
    expect(res.embedded).toBe(0);
    expect(res.assigned).toBe(0);
    expect(
      await DB.prepare("SELECT 1 FROM shadow_cluster_members WHERE article_id='ord-b-early'").first(),
    ).toBeNull();
    expect(
      await DB.prepare("SELECT 1 FROM shadow_cluster_members WHERE article_id='ord-b-late'").first(),
    ).toBeNull();

    await DB.batch([
      DB.prepare("DELETE FROM shadow_ai_requests"),
      DB.prepare("DELETE FROM ai_rate_requests"),
      DB.prepare("DELETE FROM ai_rate_history"),
    ]);
  });

  it("skips starting embeddings when insufficient deadline remains and defers deadline interruptions without consuming retries", async () => {
    await DB.batch([
      DB.prepare("DELETE FROM shadow_cluster_members"),
      DB.prepare("DELETE FROM shadow_clusters"),
      DB.prepare("DELETE FROM shadow_cluster_state"),
      DB.prepare("DELETE FROM shadow_card_vectors"),
      DB.prepare("DELETE FROM shadow_ai_requests"),
      DB.prepare("DELETE FROM article_cards"),
      DB.prepare("DELETE FROM articles WHERE id LIKE 'dl-%'"),
    ]);

    const baseNow = Date.now();
    await DB.batch([
      DB.prepare(
        "INSERT INTO articles(id,source_id,url,normalized_url,url_hash,title,description,published_at,fetched_at) VALUES('dl-card-1','clarin','https://clarin.com/dl1','https://clarin.com/dl1','hdl1','Deadline test card','Resumen',?,?)",
      ).bind(baseNow - 10_000, baseNow - 10_000),
      DB.prepare(
        "INSERT INTO article_cards(article_id,version,status,card) VALUES('dl-card-1','v4','ready',?)",
      ).bind(
        JSON.stringify({
          content_type: "news",
          neutral_headline: "Prueba de vencimiento de deadline",
          facts: ["Un hecho de prueba"],
          entities: ["Argentina"],
          category: "Economía",
          scope: "argentina",
          canonical_event_date: null,
          date_precision: "unknown",
        }),
      ),
    ]);

    // Part A: With less than EMBED_MIN_REMAINING_MS left before embedding starts, do not call AI.
    let aiCalls = 0;
    let fakeNow = baseNow;
    const origDateNow = Date.now;
    const nowSpy = vi.spyOn(Date, "now").mockImplementation(() => fakeNow);
    try {
      const gatedAI = {
        run: async () => {
          aiCalls++;
          return { data: [] };
        },
      } as unknown as Ai;

      // Advance clock right after loading pending cards (before the embed gate is evaluated).
      const wrappedDB = new Proxy(DB, {
        get(target, prop) {
          if (prop === "prepare") {
            return (sql: string) => {
              if (sql.includes("FROM article_cards c")) {
                fakeNow = baseNow + RUN_DEADLINE_MS - (EMBED_MIN_REMAINING_MS - 1_000);
              }
              return target.prepare(sql);
            };
          }
          return Reflect.get(target, prop, target);
        },
      });

      const gateRes = await shadowCluster(
        { DB: wrappedDB, AI: gatedAI },
        {
          nowMs: baseNow,
          runConsolidation: false,
          runRetention: false,
          runLegacyCleanup: false,
        },
      );
      expect(aiCalls).toBe(0);
      expect(gateRes.embedded).toBe(0);
      expect(gateRes.failed).toBe(0);
      expect(
        await DB.prepare(
          "SELECT attempts, status FROM shadow_cluster_state WHERE article_id='dl-card-1'",
        ).first(),
      ).toBeNull();
    } finally {
      nowSpy.mockRestore();
    }

    // Part B: If the overall run deadline expires while embedding is in flight, defer without recording failure.
    await DB.prepare("DELETE FROM shadow_ai_requests").run();
    const { TimeBudgetExhausted } = await import("../src/pipeline/deadline");
    let deadlineAiCalls = 0;
    const deadlineAI = {
      run: async () => {
        deadlineAiCalls++;
        throw new TimeBudgetExhausted();
      },
    } as unknown as Ai;

    const dlRes = await shadowCluster(
      { DB, AI: deadlineAI },
      {
        nowMs: origDateNow(),
        runConsolidation: false,
        runRetention: false,
        runLegacyCleanup: false,
      },
    );
    expect(deadlineAiCalls).toBe(1);
    expect(dlRes.embedded).toBe(0);
    expect(dlRes.failed).toBe(0);
    expect(
      await DB.prepare(
        "SELECT attempts, status FROM shadow_cluster_state WHERE article_id='dl-card-1'",
      ).first(),
    ).toBeNull();

    // Part C: Real provider errors still record failures and consume retry attempts.
    await DB.prepare("DELETE FROM shadow_ai_requests").run();
    const failingAI = {
      run: async () => {
        throw new Error("bge-m3 upstream 500");
      },
    } as unknown as Ai;

    const failRes = await shadowCluster(
      { DB, AI: failingAI },
      {
        nowMs: origDateNow(),
        runConsolidation: false,
        runRetention: false,
        runLegacyCleanup: false,
      },
    );
    expect(failRes.embedded).toBe(0);
    expect(failRes.failed).toBe(1);
    const failedState = await DB.prepare(
      "SELECT attempts, status, last_error FROM shadow_cluster_state WHERE article_id='dl-card-1'",
    ).first<{ attempts: number; status: string; last_error: string }>();
    expect(failedState?.status).toBe("failed");
    expect(failedState?.attempts).toBe(1);
    expect(failedState?.last_error).toContain("bge-m3 upstream 500");
  });

  it("defers assignment until all legacy sc_ singletons are cleaned when more than MAX_LEGACY_CLEANUP remain", async () => {
    await DB.batch([
      DB.prepare("DELETE FROM shadow_cluster_members"),
      DB.prepare("DELETE FROM shadow_clusters"),
      DB.prepare("DELETE FROM shadow_cluster_state"),
      DB.prepare("DELETE FROM shadow_card_vectors"),
      DB.prepare("DELETE FROM shadow_ai_requests"),
      DB.prepare("DELETE FROM article_cards"),
      DB.prepare("DELETE FROM articles WHERE id LIKE 'leg201-%'"),
    ]);

    const now = Date.now();
    const total = MAX_LEGACY_CLEANUP + 1;
    const vec = quantizeInt8(makeDeterministicVec(9191));
    const factBlob = packFactVectors([vec], EMBEDDING_DIM);

    // Insert all rows in one batch using recursive CTEs to avoid serializing
    // 1,200+ individual statements and 200+ copies of the vector blobs over D1 RPC.
    const seqCte = `WITH RECURSIVE seq(n) AS (SELECT 0 UNION ALL SELECT n + 1 FROM seq WHERE n < ?)`;
    const lastIdx = total - 1;
    await DB.batch([
      DB.prepare(
        `${seqCte}
         INSERT INTO articles(id,source_id,url,normalized_url,url_hash,title,description,published_at,fetched_at)
         SELECT 'leg201-' || n, 'clarin',
                'https://clarin.com/leg201-' || n, 'https://clarin.com/leg201-' || n,
                'hleg201-' || n, 'Legacy', 'Desc',
                ? - (? - n) * 1000, ? - (? - n) * 1000
         FROM seq`,
      ).bind(lastIdx, now, total, now, total),
      DB.prepare(
        `${seqCte}
         INSERT INTO article_cards(article_id,version,status,card)
         SELECT 'leg201-' || n, 'v4', 'ready',
                json_object(
                  'content_type', 'news',
                  'neutral_headline', 'Evento legacy ' || n,
                  'facts', json_array('Hecho legacy ' || n),
                  'entities', json_array('Argentina'),
                  'category', 'Economía',
                  'scope', 'argentina',
                  'canonical_event_date', NULL,
                  'date_precision', 'unknown'
                )
         FROM seq`,
      ).bind(lastIdx),
      DB.prepare(
        `${seqCte}
         INSERT INTO shadow_card_vectors
         SELECT 'leg201-' || n, ?, ?, ?, ?, ?, 1, ? - (? - n) * 1000
         FROM seq`,
      ).bind(lastIdx, EMBEDDING_MODEL, vec, vec, vec, factBlob, now, total),
      DB.prepare(
        `${seqCte}
         INSERT INTO shadow_clusters(id,status,merged_into,lead_article_id,first_published_at,last_published_at,last_new_fact_at,card_count,independent_outlet_count,rank_score,created_at,updated_at)
         SELECT 'sc_leg201-' || n, 'active', NULL, 'leg201-' || n,
                ? - (? - n) * 1000, ? - (? - n) * 1000, ? - (? - n) * 1000,
                1, 1, 1.0, ? - (? - n) * 1000, ? - (? - n) * 1000
         FROM seq`,
      ).bind(lastIdx, now, total, now, total, now, total, now, total, now, total),
      DB.prepare(
        `${seqCte}
         INSERT INTO shadow_cluster_members(article_id,cluster_id,assigned_by,assign_score,is_syndicated_copy,new_facts_json,new_fact_count,assigned_at)
         SELECT 'leg201-' || n, 'sc_leg201-' || n, 'singleton', NULL, 0, '[]', 1,
                ? - (? - n) * 1000
         FROM seq`,
      ).bind(lastIdx, now, total),
      DB.prepare(
        `${seqCte}
         INSERT INTO shadow_cluster_state(article_id,status,attempts,next_retry_at,last_error,updated_at)
         SELECT 'leg201-' || n, 'assigned', 0, 0, NULL, ? - (? - n) * 1000
         FROM seq`,
      ).bind(lastIdx, now, total),
    ]);

    const noopAI = {
      run: async () => {
        throw new Error("unexpected AI call");
      },
    } as unknown as Ai;

    // Run 1: cleans MAX_LEGACY_CLEANUP (200) and returns BEFORE assignment because 1 legacy singleton remains.
    const res1 = await shadowCluster(
      { DB, AI: noopAI },
      { nowMs: now, runConsolidation: false, runRetention: false },
    );
    expect(res1.legacy_cleaned).toBe(MAX_LEGACY_CLEANUP);
    expect(res1.attempted).toBe(0);
    expect(res1.assigned).toBe(0);
    const remainingAfter1 = await DB.prepare(
      "SELECT COUNT(*) AS n FROM shadow_clusters WHERE id LIKE 'sc\\_%' ESCAPE '\\'",
    ).first<{ n: number }>();
    expect(remainingAfter1?.n).toBe(1);
    const sc2After1 = await DB.prepare(
      "SELECT COUNT(*) AS n FROM shadow_clusters WHERE id LIKE 'sc2\\_%' ESCAPE '\\'",
    ).first<{ n: number }>();
    expect(sc2After1?.n).toBe(0);

    // Run 2: cleans the final legacy singleton and proceeds to assign.
    const res2 = await shadowCluster(
      { DB, AI: noopAI },
      { nowMs: now, runConsolidation: false, runRetention: false },
    );
    expect(res2.legacy_cleaned).toBe(1);
    expect(res2.assigned).toBeGreaterThan(0);
    const remainingAfter2 = await DB.prepare(
      "SELECT COUNT(*) AS n FROM shadow_clusters WHERE id LIKE 'sc\\_%' ESCAPE '\\'",
    ).first<{ n: number }>();
    expect(remainingAfter2?.n).toBe(0);
  });

  it("rechecks EMBED_MIN_REMAINING_MS after reservation and preserves publication order", async () => {
    await DB.batch([
      DB.prepare("DELETE FROM shadow_cluster_members"),
      DB.prepare("DELETE FROM shadow_clusters"),
      DB.prepare("DELETE FROM shadow_cluster_state"),
      DB.prepare("DELETE FROM shadow_card_vectors"),
      DB.prepare("DELETE FROM shadow_ai_requests"),
      DB.prepare("DELETE FROM article_cards"),
      DB.prepare("DELETE FROM articles WHERE id LIKE 'dl-res-%'"),
    ]);

    const baseNow = Date.now();
    const vec = quantizeInt8(makeDeterministicVec(4242));
    const factBlob = packFactVectors([vec], EMBEDDING_DIM);
    const cardJson = (headline: string) =>
      JSON.stringify({
        content_type: "news",
        neutral_headline: headline,
        facts: ["Un hecho de prueba"],
        entities: ["Argentina"],
        category: "Economía",
        scope: "argentina",
        canonical_event_date: null,
        date_precision: "unknown",
      });

    // Card 1 is older and missing vectors; Card 2 is newer and already has vectors.
    await DB.batch([
      DB.prepare(
        "INSERT INTO articles(id,source_id,url,normalized_url,url_hash,title,description,published_at,fetched_at) VALUES('dl-res-1','clarin','https://clarin.com/dl-res-1','https://clarin.com/dl-res-1','hdl-res-1','Old','Desc',?,?)",
      ).bind(baseNow - 60_000, baseNow - 60_000),
      DB.prepare(
        "INSERT INTO article_cards(article_id,version,status,card) VALUES('dl-res-1','v4','ready',?)",
      ).bind(cardJson("Primera tarjeta sin vector")),
      DB.prepare(
        "INSERT INTO articles(id,source_id,url,normalized_url,url_hash,title,description,published_at,fetched_at) VALUES('dl-res-2','clarin','https://clarin.com/dl-res-2','https://clarin.com/dl-res-2','hdl-res-2','New','Desc',?,?)",
      ).bind(baseNow - 30_000, baseNow - 30_000),
      DB.prepare(
        "INSERT INTO article_cards(article_id,version,status,card) VALUES('dl-res-2','v4','ready',?)",
      ).bind(cardJson("Segunda tarjeta con vector")),
      DB.prepare(
        "INSERT INTO shadow_card_vectors VALUES('dl-res-2',?,?,?,?,?,1,?)",
      ).bind(EMBEDDING_MODEL, vec, vec, vec, factBlob, baseNow - 30_000),
    ]);

    let aiCalls = 0;
    let fakeNow = baseNow;
    const nowSpy = vi.spyOn(Date, "now").mockImplementation(() => fakeNow);
    try {
      const guardedAI = {
        run: async () => {
          aiCalls++;
          return { data: [] };
        },
      } as unknown as Ai;

      // Advance clock during the async reservation write so only 5.1s remain before embedTexts().
      const reservationStmts = new WeakSet<object>();
      const trackingDB = new Proxy(DB, {
        get(target, prop) {
          if (prop === "prepare") {
            return (sql: string) => {
              const stmt = target.prepare(sql);
              if (sql.includes("ai_rate_requests")) {
                return new Proxy(stmt, {
                  get(stmtTarget, stmtProp) {
                    if (stmtProp === "bind") {
                      return (...args: unknown[]) => {
                        const bound = stmtTarget.bind(...args);
                        reservationStmts.add(bound);
                        return bound;
                      };
                    }
                    return Reflect.get(stmtTarget, stmtProp, stmtTarget);
                  },
                });
              }
              return stmt;
            };
          }
          if (prop === "batch") {
            return async (stmts: D1PreparedStatement[]) => {
              const res = await target.batch(stmts);
              if (stmts.some((s) => reservationStmts.has(s))) {
                fakeNow = baseNow + RUN_DEADLINE_MS - 5_100;
              }
              return res;
            };
          }
          return Reflect.get(target, prop, target);
        },
      });

      const res = await shadowCluster(
        { DB: trackingDB, AI: guardedAI },
        {
          nowMs: baseNow,
          runConsolidation: false,
          runRetention: false,
          runLegacyCleanup: false,
        },
      );
      expect(aiCalls).toBe(0);
      expect(res.embedded).toBe(0);
      expect(res.assigned).toBe(0);
      expect(res.failed).toBe(0);

      // No retry attempts consumed on card 1.
      expect(
        await DB.prepare(
          "SELECT attempts, status FROM shadow_cluster_state WHERE article_id='dl-res-1'",
        ).first(),
      ).toBeNull();
      // Card 2 (with vectors) was NOT assigned out of publication order.
      expect(
        await DB.prepare(
          "SELECT cluster_id FROM shadow_cluster_members WHERE article_id='dl-res-2'",
        ).first(),
      ).toBeNull();
    } finally {
      nowSpy.mockRestore();
    }
  });
});

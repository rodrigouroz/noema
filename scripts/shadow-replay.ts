/**
 * Offline replay of Noema's TypeScript shadow clustering pipeline against
 * /workspace/noema-clustering-eval/snapshot-2026-12-29.json.
 *
 * Uses the real Int8 quantizer, event rules + BCRA strict veto,
 * gray-band LLM judge (backed by gemini/llm-cache.jsonl),
 * exact average-linkage consolidation, syndication collapse, novelty, and ranking.
 *
 * Usage:
 *   npx tsx scripts/shadow-replay.ts
 */
import fs from "node:fs";
import path from "node:path";
import { planConsolidationMerges, type ActiveCluster } from "../src/shadow-cluster/consolidate";
import { selectGrayBandCandidate } from "../src/shadow-cluster/judge";
import { computeClusterMetrics } from "../src/shadow-cluster/metrics";
import { extractFeatures, formatPublishedDay, scoreCluster } from "../src/shadow-cluster/rules";
import {
  DEFAULT_JUDGE_BUDGET,
  DEFAULT_RULE_THRESHOLDS,
  EMBEDDING_DIM,
  EMBEDDING_MODEL,
  type ContentType,
  type DatePrecision,
  type MemberVectorData,
  type QuantizedVector,
  type ShadowCard,
} from "../src/shadow-cluster/types";
import {
  dotQuantized,
  l2Normalize,
  packFactVectors,
  quantizeInt8,
} from "../src/shadow-cluster/vectors";

const EVAL_DIR = "/workspace/noema-clustering-eval";
const SNAPSHOT_PATH = path.join(EVAL_DIR, "snapshot-2026-12-29.json");
const SHARED_DIR = path.join(EVAL_DIR, "shared");
const LLM_CACHE_PATH = path.join(EVAL_DIR, "gemini", "llm-cache.jsonl");
const POOL_PATH = path.join(EVAL_DIR, "kai", "pool.json");
const KEY_PATH = path.join(EVAL_DIR, "eval", "pairs-key.json");
const LABELS_PATH = path.join(EVAL_DIR, "eval", "labels-final.json");

interface RawSnapshotCard {
  article_id: string;
  status: string;
  content_type?: ContentType;
  source: { id: string; name: string; domain: string };
  title: string;
  original_title: string;
  summary: string;
  published_at: string;
  fetched_at: string;
  metadata: {
    card: {
      facts?: string[];
      entities?: string[];
      category?: string;
      scope?: string;
      canonical_event_date?: string | null;
      date_precision?: DatePrecision;
    };
  };
}

function readFloat32Matrix(filePath: string, rowCount: number): Float32Array {
  const buf = fs.readFileSync(filePath);
  const f32 = new Float32Array(
    buf.buffer,
    buf.byteOffset,
    buf.byteLength / Float32Array.BYTES_PER_ELEMENT,
  );
  if (f32.length !== rowCount * EMBEDDING_DIM) {
    throw new Error(
      `Unexpected float32 matrix length in ${filePath}: ${f32.length} != ${rowCount * EMBEDDING_DIM}`,
    );
  }
  return f32;
}

function loadCache(): Map<string, { same_event: boolean; reason: string }> {
  const cache = new Map<string, { same_event: boolean; reason: string }>();
  if (!fs.existsSync(LLM_CACHE_PATH)) return cache;
  for (const line of fs.readFileSync(LLM_CACHE_PATH, "utf8").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const rec = JSON.parse(trimmed) as {
      a_id: string;
      b_id: string;
      same_event: boolean;
      reason?: string;
    };
    cache.set(`${rec.a_id}|${rec.b_id}`, {
      same_event: Boolean(rec.same_event),
      reason: rec.reason ?? "",
    });
  }
  return cache;
}

function cosineF32(a: Float32Array, b: Float32Array): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}

function evaluateAgainstPool(name: string, clusters: string[][]) {
  const pool = JSON.parse(fs.readFileSync(POOL_PATH, "utf8")) as {
    strata_sizes: Record<string, number>;
  };
  const key = JSON.parse(fs.readFileSync(KEY_PATH, "utf8")) as {
    pair_id: number;
    a: string;
    b: string;
    stratum: string;
  }[];
  const labels = JSON.parse(fs.readFileSync(LABELS_PATH, "utf8")) as {
    final: Record<string, string>;
  };

  const pairs = new Set<string>();
  for (const cl of clusters) {
    for (let i = 0; i < cl.length; i++) {
      for (let j = i + 1; j < cl.length; j++) {
        const [a, b] = cl[i] < cl[j] ? [cl[i], cl[j]] : [cl[j], cl[i]];
        pairs.add(`${a}|${b}`);
      }
    }
  }

  const strataCounts = new Map<string, number>();
  for (const k of key) {
    strataCounts.set(k.stratum, (strataCounts.get(k.stratum) ?? 0) + 1);
  }

  let totT = 0;
  let tp = 0;
  let fp = 0;
  for (const k of key) {
    const w = pool.strata_sizes[k.stratum] / (strataCounts.get(k.stratum) ?? 1);
    const isSame = labels.final[String(k.pair_id)] === "SAME";
    const [a, b] = k.a < k.b ? [k.a, k.b] : [k.b, k.a];
    const predicted = pairs.has(`${a}|${b}`);
    if (isSame) totT += w;
    if (isSame && predicted) tp += w;
    if (!isSame && predicted) fp += w;
  }

  const prec = tp + fp > 0 ? tp / (tp + fp) : Number.NaN;
  const rec = totT > 0 ? tp / totT : Number.NaN;
  const f1 = prec + rec > 0 ? (2 * prec * rec) / (prec + rec) : 0;
  console.log(
    `  ${name.padEnd(28)} clusters=${String(clusters.length).padStart(4)} pairs=${String(pairs.size).padStart(4)} ` +
      `P=${(prec * 100).toFixed(1)}%  R=${(rec * 100).toFixed(1)}%  F1=${(f1 * 100).toFixed(1)}%  ` +
      `est_fp=${fp.toFixed(0)} est_fn=${(totT - tp).toFixed(0)}`,
  );
  return { clusters: clusters.length, pairs: pairs.size, prec, rec, f1, fp, fn: totT - tp };
}

function replayMode(
  members: MemberVectorData[],
  options: {
    useJudge: boolean;
    judgeBudget?: number;
    useConsolidation: boolean;
    cache: Map<string, { same_event: boolean; reason: string }>;
    nowMs: number;
  },
) {
  const t0 = performance.now();
  const active = new Map<string, ActiveCluster>();
  const judgeBudget = options.judgeBudget ?? DEFAULT_JUDGE_BUDGET;
  let eventMerges = 0;
  let judgeAttempts = 0;
  let judgeHits = 0;
  let judgeYes = 0;
  let judgeNo = 0;
  let judgeMiss = 0;
  let judgeBudgetExhausted = 0;

  for (const m of members) {
    let assignedId: string | null = null;

    if (m.card.content_type === "news" && active.size > 0) {
      const evals = [];
      let bestAuto: { id: string; score: number } | null = null;
      for (const cl of active.values()) {
        const ev = scoreCluster(m, cl.id, cl.members);
        evals.push(ev);
        if (
          !ev.vetoed &&
          ev.score >= DEFAULT_RULE_THRESHOLDS.autoMergeThreshold
        ) {
          if (!bestAuto || ev.score > bestAuto.score) {
            bestAuto = { id: ev.cluster_id, score: ev.score };
          }
        }
      }

      if (bestAuto) {
        assignedId = bestAuto.id;
        eventMerges++;
      } else if (options.useJudge) {
        const gray = selectGrayBandCandidate(evals);
        if (gray) {
          if (judgeAttempts >= judgeBudget) {
            judgeBudgetExhausted++;
          } else {
            // Charge ALL judge attempts (both cache hits and uncached calls) against the daily budget.
            judgeAttempts++;
            const hit =
              options.cache.get(`${gray.best_article_id}|${m.card.article_id}`) ??
              options.cache.get(`${m.card.article_id}|${gray.best_article_id}`);
            if (hit) {
              judgeHits++;
              if (hit.same_event) {
                judgeYes++;
                assignedId = gray.cluster_id;
              } else {
                judgeNo++;
              }
            } else {
              judgeMiss++;
            }
          }
        }
      }
    }

    if (assignedId) {
      const cl = active.get(assignedId)!;
      cl.members.push(m);
    } else {
      const id = `sc_${m.card.article_id.slice(0, 24)}`;
      active.set(id, {
        id,
        first_published_at: m.card.published_at,
        members: [m],
      });
    }
  }

  let consolidatedCount = 0;
  if (options.useConsolidation) {
    const merges = planConsolidationMerges(
      [...active.values()],
      DEFAULT_RULE_THRESHOLDS.autoMergeThreshold,
      DEFAULT_RULE_THRESHOLDS,
      { maxPairEvaluations: Number.MAX_SAFE_INTEGER },
    );
    for (const merge of merges) {
      const target = active.get(merge.target_id);
      const source = active.get(merge.source_id);
      if (!target || !source) continue;
      target.members.push(...source.members);
      target.first_published_at = Math.min(
        target.first_published_at,
        source.first_published_at,
      );
      active.delete(merge.source_id);
      consolidatedCount++;
    }
  }

  const runtimeMs = performance.now() - t0;
  const clusterArrays = [...active.values()].map((cl) =>
    cl.members.map((m) => m.card.article_id),
  );

  // Corroboration & ranking stats
  let multiOutlet = 0;
  let syndLowered = 0;
  let laterCards = 0;
  let laterAddingNew = 0;
  const ranked: { title: string; K: number; size: number; H: number; score: number }[] = [];

  for (const cl of active.values()) {
    const met = computeClusterMetrics(cl.members, options.nowMs);
    const rawOutlets = new Set(cl.members.map((x) => x.card.source_id)).size;
    if (met.independent_outlet_count >= 2) multiOutlet++;
    if (rawOutlets > met.independent_outlet_count) syndLowered++;
    for (let i = 1; i < met.members.length; i++) {
      laterCards++;
      if (met.members[i].new_fact_count > 0) laterAddingNew++;
    }
    const lead = cl.members.find((x) => x.card.article_id === met.lead_article_id)!;
    ranked.push({
      title: lead.card.neutral_headline,
      K: met.independent_outlet_count,
      size: met.card_count,
      H: Math.max(0, (options.nowMs - met.last_new_fact_at) / 3_600_000),
      score: met.rank_score,
    });
  }
  ranked.sort((a, b) => b.score - a.score);

  return {
    clusters: clusterArrays,
    runtimeMs,
    eventMerges,
    judgeHits,
    judgeYes,
    judgeNo,
    judgeMiss,
    judgeBudgetExhausted,
    consolidatedCount,
    multiOutlet,
    syndLowered,
    laterCards,
    laterAddingNew,
    top5: ranked.slice(0, 5),
  };
}

function main() {
  const snap = JSON.parse(fs.readFileSync(SNAPSHOT_PATH, "utf8")) as {
    cards: RawSnapshotCard[];
  };
  const embIndex = JSON.parse(
    fs.readFileSync(path.join(SHARED_DIR, "emb-index.json"), "utf8"),
  ) as { article_ids: string[] };
  if (embIndex.article_ids.length !== snap.cards.length) {
    throw new Error("Snapshot / embedding index length mismatch");
  }
  for (let i = 0; i < snap.cards.length; i++) {
    if (embIndex.article_ids[i] !== snap.cards[i].article_id) {
      throw new Error(
        `Snapshot / embedding index order mismatch at row ${i}: ${embIndex.article_ids[i]} !== ${snap.cards[i].article_id}`,
      );
    }
  }

  const tfMat = readFloat32Matrix(
    path.join(SHARED_DIR, "emb-title_facts.f32"),
    snap.cards.length,
  );
  const ntMat = readFloat32Matrix(
    path.join(SHARED_DIR, "emb-neutral_title.f32"),
    snap.cards.length,
  );
  const otsMat = readFloat32Matrix(
    path.join(SHARED_DIR, "emb-original_title_summary.f32"),
    snap.cards.length,
  );

  const factsIndex = JSON.parse(
    fs.readFileSync(path.join(SHARED_DIR, "emb-facts-index.json"), "utf8"),
  ) as { rows: [string, number][] };
  const factsMat = readFloat32Matrix(
    path.join(SHARED_DIR, "emb-facts.f32"),
    factsIndex.rows.length,
  );
  const factVecsByArticle = new Map<string, QuantizedVector[]>();
  for (let r = 0; r < factsIndex.rows.length; r++) {
    const [articleId] = factsIndex.rows[r];
    const slice = factsMat.subarray(r * EMBEDDING_DIM, (r + 1) * EMBEDDING_DIM);
    const q = quantizeInt8(slice);
    let arr = factVecsByArticle.get(articleId);
    if (!arr) {
      arr = [];
      factVecsByArticle.set(articleId, arr);
    }
    arr.push(q);
  }

  // Filter to the 1,008 visible cards and sort by (fetched_at, article_id)
  const visible: { raw: RawSnapshotCard; rowIdx: number }[] = [];
  for (let i = 0; i < snap.cards.length; i++) {
    const c = snap.cards[i];
    if (
      c.status === "ready" &&
      c.content_type !== "evergreen" &&
      (c.metadata.card.facts?.length ?? 0) > 0
    ) {
      visible.push({ raw: c, rowIdx: i });
    }
  }
  visible.sort((a, b) => {
    if (a.raw.fetched_at !== b.raw.fetched_at) {
      return a.raw.fetched_at.localeCompare(b.raw.fetched_at);
    }
    return a.raw.article_id.localeCompare(b.raw.article_id);
  });

  // Verify Int8 quantization accuracy vs float32 on 500 sampled pairs
  const members: MemberVectorData[] = [];
  const normSample: Float32Array[] = [];
  for (let k = 0; k < visible.length; k++) {
    const { raw, rowIdx } = visible[k];
    const tfRaw = tfMat.subarray(rowIdx * EMBEDDING_DIM, (rowIdx + 1) * EMBEDDING_DIM);
    const ntRaw = ntMat.subarray(rowIdx * EMBEDDING_DIM, (rowIdx + 1) * EMBEDDING_DIM);
    const otsRaw = otsMat.subarray(rowIdx * EMBEDDING_DIM, (rowIdx + 1) * EMBEDDING_DIM);
    const qTf = quantizeInt8(tfRaw);
    const qNt = quantizeInt8(ntRaw);
    const qOts = quantizeInt8(otsRaw);
    if (k < 60) normSample.push(l2Normalize(tfRaw));

    const qFacts = factVecsByArticle.get(raw.article_id) ?? [];
    const publishedAtMs = Date.parse(raw.published_at);
    const card: ShadowCard = {
      article_id: raw.article_id,
      source_id: raw.source.id,
      published_at: publishedAtMs,
      fetched_at: Date.parse(raw.fetched_at),
      published_day: formatPublishedDay(publishedAtMs),
      content_type: raw.content_type ?? "news",
      neutral_headline: raw.title,
      original_title: raw.original_title,
      summary: raw.summary,
      facts: raw.metadata.card.facts ?? [],
      entities: raw.metadata.card.entities ?? [],
      category: raw.metadata.card.category ?? "Otros",
      scope: raw.metadata.card.scope ?? "argentina",
      canonical_event_date: raw.metadata.card.canonical_event_date ?? null,
      date_precision: raw.metadata.card.date_precision ?? "unknown",
    };
    members.push({
      card,
      features: extractFeatures(card),
      vectors: {
        article_id: raw.article_id,
        embedding_model: EMBEDDING_MODEL,
        vec_title_facts: qTf,
        vec_neutral_title: qNt,
        vec_orig_title_summary: qOts,
        fact_vectors: packFactVectors(qFacts, EMBEDDING_DIM),
        fact_count: qFacts.length,
      },
    });
  }

  let maxCosErr = 0;
  let sumCosErr = 0;
  let checkedPairs = 0;
  for (let i = 0; i < normSample.length; i++) {
    for (let j = i + 1; j < normSample.length; j++) {
      const f = cosineF32(normSample[i], normSample[j]);
      const q = dotQuantized(
        members[i].vectors.vec_title_facts,
        members[j].vectors.vec_title_facts,
      );
      const err = Math.abs(f - q);
      if (err > maxCosErr) maxCosErr = err;
      sumCosErr += err;
      checkedPairs++;
    }
  }
  console.log(
    `Loaded ${members.length} visible cards. Quantization check (${checkedPairs} pairs): ` +
      `max_err=${maxCosErr.toFixed(6)}, mean_err=${(sumCosErr / checkedPairs).toFixed(6)}`,
  );

  const cache = loadCache();
  const nowMs = Date.parse("2026-12-29T19:00:00-03:00");

  console.log("\n=== Offline Replay Results ===");
  const eventOnly = replayMode(members, {
    useJudge: false,
    useConsolidation: false,
    cache,
    nowMs,
  });
  evaluateAgainstPool("shadow:event (no consol)", eventOnly.clusters);

  const eventConsol = replayMode(members, {
    useJudge: false,
    useConsolidation: true,
    cache,
    nowMs,
  });
  evaluateAgainstPool("shadow:event+consol", eventConsol.clusters);

  const eventJudge = replayMode(members, {
    useJudge: true,
    useConsolidation: true,
    cache,
    nowMs,
  });
  evaluateAgainstPool("shadow:event+judge+consol", eventJudge.clusters);

  console.log("\n=== Runtime & Stats (shadow:event+consol) ===");
  console.log(
    `  runtime_ms=${eventConsol.runtimeMs.toFixed(1)} event_merges=${eventConsol.eventMerges} ` +
      `consolidated=${eventConsol.consolidatedCount} multi_outlet=${eventConsol.multiOutlet} ` +
      `synd_lowered=${eventConsol.syndLowered} later_adding_new=${eventConsol.laterAddingNew}/${eventConsol.laterCards}`,
  );
  console.log(
    `  judge cache hits=${eventJudge.judgeHits}/${DEFAULT_JUDGE_BUDGET} (yes=${eventJudge.judgeYes}, no=${eventJudge.judgeNo}, uncached=${eventJudge.judgeMiss}, budget_exhausted=${eventJudge.judgeBudgetExhausted})`,
  );
  console.log("\n=== Top 5 Ranked Stories (shadow:event+consol) ===");
  for (const s of eventConsol.top5) {
    console.log(
      `  K=${s.K} size=${s.size} H=${s.H.toFixed(1)} score=${s.score.toFixed(2)} | ${s.title.slice(0, 88)}`,
    );
  }

  // Write score.py-compatible JSON outputs to /tmp
  const outEventPath = "/tmp/shadow-event-consol.json";
  fs.writeFileSync(
    outEventPath,
    JSON.stringify(
      {
        method: "shadow-event-consol",
        arm: "shadow",
        description: "TypeScript shadow clustering: event rules + BCRA strict + average-linkage consolidation",
        online: true,
        clusters: eventConsol.clusters,
        runtime_ms: Math.round(eventConsol.runtimeMs * 100) / 100,
      },
      null,
      2,
    ),
  );
  console.log(`\nWrote ${outEventPath}`);
}

main();

import type {
  ClusterMetrics,
  MemberMetrics,
  MemberVectorData,
  QuantizedVector,
} from "./types";
import { dotQuantized, unpackFactVectors } from "./vectors";

export const NOVELTY_COSINE_THRESHOLD = 0.8;
const SYNDICATION_COSINE_THRESHOLD = 0.92;
const NA_SYNDICATION_COSINE_THRESHOLD = 0.87;
const SHINGLE_SIZE = 10;

function summaryTokens(s: string | null | undefined): string[] {
  return (s ?? "").toLowerCase().match(/[\p{L}\p{N}_]+/gu) ?? [];
}

function summaryShingles(
  summary: string | null | undefined,
  n = SHINGLE_SIZE,
): Set<string> {
  const tokens = summaryTokens(summary);
  const out = new Set<string>();
  for (let i = 0; i + n <= tokens.length; i++) {
    out.add(tokens.slice(i, i + n).join(" "));
  }
  return out;
}

function hasSharedShingle(a: Set<string>, b: Set<string>): boolean {
  const [small, large] = a.size <= b.size ? [a, b] : [b, a];
  for (const s of small) {
    if (large.has(s)) return true;
  }
  return false;
}

/**
 * Port of kai/corro.py `syndicated(a, b)`:
 * - same source_id
 * - cos(orig_title_summary) >= 0.92
 * - 'na' in sources and cos(orig_title_summary) >= 0.87
 * - shared 10-word summary shingle
 */
type SyndicationInput = {
  card: Pick<MemberVectorData["card"], "source_id" | "summary">;
  vectors: Pick<MemberVectorData["vectors"], "vec_orig_title_summary">;
};

export function isSyndicated(
  a: SyndicationInput,
  b: SyndicationInput,
  shinglesA?: Set<string>,
  shinglesB?: Set<string>,
): boolean {
  if (a.card.source_id === b.card.source_id) return true;
  const sim = dotQuantized(
    a.vectors.vec_orig_title_summary,
    b.vectors.vec_orig_title_summary,
  );
  if (sim >= SYNDICATION_COSINE_THRESHOLD) return true;
  if (
    (a.card.source_id === "na" || b.card.source_id === "na") &&
    sim >= NA_SYNDICATION_COSINE_THRESHOLD
  ) {
    return true;
  }
  const sA = shinglesA ?? summaryShingles(a.card.summary);
  const sB = shinglesB ?? summaryShingles(b.card.summary);
  if (sA.size > 0 && sB.size > 0 && hasSharedShingle(sA, sB)) return true;
  return false;
}

/**
 * Compute coverage-times-recency ranking score from kai/rank.py:
 * rank_score = log2(1 + K) * 2^(-H / 10)
 * where H = max(0, (now - lastNewFactAt) / 3_600_000).
 */
export function computeRankScore(
  independentOutletCount: number,
  lastNewFactAt: number,
  nowMs: number,
): number {
  const hours = Math.max(0, (nowMs - lastNewFactAt) / 3_600_000);
  return Math.log2(1 + independentOutletCount) * Math.pow(2, -hours / 10);
}

/**
 * Compute full cluster corroboration, syndication collapse, per-member novelty,
 * last_new_fact_at, and rank_score.
 *
 * Members are sorted deterministically by (published_at ASC, article_id ASC).
 * The earliest member in each connected syndication component is treated as original
 * (is_syndicated_copy = false); subsequent members in the same component are copies.
 */
export function computeClusterMetrics(
  members: MemberVectorData[],
  nowMs: number,
  noveltyThreshold = NOVELTY_COSINE_THRESHOLD,
): ClusterMetrics {
  if (members.length === 0) {
    throw new Error("Cannot compute metrics for empty cluster");
  }

  const ordered = [...members].sort((a, b) => {
    if (a.card.published_at !== b.card.published_at) {
      return a.card.published_at - b.card.published_at;
    }
    return a.card.article_id.localeCompare(b.card.article_id);
  });

  const components = syndicationRoots(ordered);
  const roots = new Set<number>();
  const isCopy: boolean[] = [];
  for (let i = 0; i < ordered.length; i++) {
    const r = components[i];
    roots.add(r);
    isCopy.push(r !== i);
  }
  const independentOutletCount = roots.size;

  // Per-member novelty timeline
  const seenFactVecs: QuantizedVector[] = [];
  let lastNewFactAt = ordered[0].card.published_at;
  const memberMetrics: MemberMetrics[] = [];

  for (let i = 0; i < ordered.length; i++) {
    const m = ordered[i];
    const factVecs = unpackFactVectors(
      m.vectors.fact_vectors,
      m.vectors.fact_count,
    );
    const newFacts: string[] = [];

    for (let k = 0; k < m.card.facts.length && k < factVecs.length; k++) {
      const fv = factVecs[k];
      let maxSim = -1;
      for (const prev of seenFactVecs) {
        const s = dotQuantized(fv, prev);
        if (s > maxSim) maxSim = s;
      }
      if (seenFactVecs.length === 0 || maxSim < noveltyThreshold) {
        newFacts.push(m.card.facts[k]);
      }
    }

    if (newFacts.length > 0) {
      lastNewFactAt = m.card.published_at;
    }
    for (const fv of factVecs) {
      seenFactVecs.push(fv);
    }

    memberMetrics.push({
      article_id: m.card.article_id,
      is_syndicated_copy: isCopy[i],
      new_facts: newFacts,
      new_fact_count: newFacts.length,
    });
  }

  const firstPublishedAt = ordered[0].card.published_at;
  const lastPublishedAt = ordered[ordered.length - 1].card.published_at;
  const rankScore = computeRankScore(
    independentOutletCount,
    lastNewFactAt,
    nowMs,
  );

  return {
    lead_article_id: ordered[0].card.article_id,
    first_published_at: firstPublishedAt,
    last_published_at: lastPublishedAt,
    last_new_fact_at: lastNewFactAt,
    card_count: ordered.length,
    independent_outlet_count: independentOutletCount,
    rank_score: rankScore,
    members: memberMetrics,
  };
}

// Input must be in publication order, with article ID breaking ties.
export function syndicationRoots(ordered: SyndicationInput[]) {
  // Union-Find for syndication connected components -> independent outlet count K
  const parent = ordered.map((_, idx) => idx);
  const find = (x: number): number => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  };
  const union = (a: number, b: number) => {
    const ra = find(a);
    const rb = find(b);
    if (ra === rb) return;
    // Always keep the earlier member as component root.
    if (ra < rb) parent[rb] = ra;
    else parent[ra] = rb;
  };

  const shingles = ordered.map((m) => summaryShingles(m.card.summary));
  for (let i = 0; i < ordered.length; i++) {
    for (let j = i + 1; j < ordered.length; j++) {
      if (isSyndicated(ordered[i], ordered[j], shingles[i], shingles[j])) {
        union(i, j);
      }
    }
  }

  return parent.map((_, i) => find(i));
}

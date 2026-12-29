import { scorePair } from "./rules";
import {
  DEFAULT_RULE_THRESHOLDS,
  type ConsolidationMerge,
  type MemberVectorData,
  type RuleThresholds,
} from "./types";

export interface ActiveCluster {
  id: string;
  first_published_at: number;
  members: MemberVectorData[];
}

export const DEFAULT_MAX_PAIR_EVALUATIONS = 50_000;

interface PairBudget {
  remaining: number;
  exhausted: boolean;
}

/**
 * Compute exact average-linkage event score across all cross-cluster pairs (a in C1, b in C2).
 * Hard veto: if ANY pair (a, b) is vetoed (score < 0), returns -1 (resists chaining).
 * Stops early if the optional synchronous comparison budget is exhausted.
 */
export function averageLinkageScore(
  a: ActiveCluster,
  b: ActiveCluster,
  thresholds: RuleThresholds = DEFAULT_RULE_THRESHOLDS,
  budget?: PairBudget,
): number {
  if (a.members.length === 0 || b.members.length === 0) return -1;
  let sum = 0;
  let count = 0;
  for (const ma of a.members) {
    for (const mb of b.members) {
      if (budget) {
        if (budget.remaining <= 0) {
          budget.exhausted = true;
          return -1;
        }
        budget.remaining--;
      }
      const res = scorePair(ma, mb, thresholds);
      if (res.score < 0) return -1;
      sum += res.score;
      count++;
    }
  }
  return count > 0 ? sum / count : -1;
}

/**
 * Choose which cluster survives when merging two clusters:
 * prefer the larger cluster; on tie, prefer the older (earlier first_published_at), then lexicographic id.
 */
function pickTargetAndSource(
  a: ActiveCluster,
  b: ActiveCluster,
): [ActiveCluster, ActiveCluster] {
  if (a.members.length !== b.members.length) {
    return a.members.length > b.members.length ? [a, b] : [b, a];
  }
  if (a.first_published_at !== b.first_published_at) {
    return a.first_published_at < b.first_published_at ? [a, b] : [b, a];
  }
  return a.id <= b.id ? [a, b] : [b, a];
}

export interface ConsolidationOptions {
  /** Optional epoch-ms deadline; planning and merge loops stop cleanly if exceeded. */
  deadline?: number;
  /** Maximum number of merges to emit in a single run. */
  maxMerges?: number;
  /** Maximum number of active clusters to consider in a single run. */
  maxClusters?: number;
  /** Deterministic synchronous pair-comparison cap (bounds CPU even when Date.now() does not advance). */
  maxPairEvaluations?: number;
}

function clusterLastPublishedAt(c: ActiveCluster): number {
  let maxTs = c.first_published_at;
  for (const m of c.members) {
    if (m.card.published_at > maxTs) maxTs = m.card.published_at;
  }
  return maxTs;
}

/**
 * Greedy exact average-linkage consolidation over active clusters in memory.
 * Caches pairwise cluster scores and updates linkage incrementally on each merge
 * instead of rescanning all pairs. Never drops or duplicates a member.
 */
export function planConsolidationMerges(
  clusters: ActiveCluster[],
  threshold = DEFAULT_RULE_THRESHOLDS.autoMergeThreshold,
  thresholds: RuleThresholds = DEFAULT_RULE_THRESHOLDS,
  options: ConsolidationOptions = {},
): ConsolidationMerge[] {
  const {
    deadline,
    maxMerges = Infinity,
    maxClusters = Infinity,
    maxPairEvaluations = DEFAULT_MAX_PAIR_EVALUATIONS,
  } = options;

  // Filter eligible news clusters and sort newest first (last_published_at DESC)
  // before slicing to maxClusters so newer clusters are never starved by older ones.
  const candidates: { cluster: ActiveCluster; lastPublishedAt: number }[] = [];
  for (const c of clusters) {
    // Opinions are never merged during consolidation.
    if (c.members.length === 0) continue;
    if (c.members.some((m) => m.card.content_type !== "news")) continue;
    candidates.push({ cluster: c, lastPublishedAt: clusterLastPublishedAt(c) });
  }
  candidates.sort((a, b) => {
    if (b.lastPublishedAt !== a.lastPublishedAt) {
      return b.lastPublishedAt - a.lastPublishedAt;
    }
    return a.cluster.id <= b.cluster.id ? -1 : 1;
  });

  // Deep-clone the active working set so callers' inputs are never mutated.
  const eligible: ActiveCluster[] = [];
  for (const { cluster: c } of candidates) {
    eligible.push({
      id: c.id,
      first_published_at: c.first_published_at,
      members: [...c.members],
    });
    if (eligible.length >= maxClusters) break;
  }

  const n = eligible.length;
  if (n <= 1 || maxMerges <= 0) return [];

  // Dense symmetric matrix storing cached pairwise average-linkage scores (-1 = vetoed).
  const scores = new Float64Array(n * n);
  scores.fill(-1);
  const alive = new Uint8Array(n);
  alive.fill(1);
  const sizes = new Int32Array(n);
  for (let i = 0; i < n; i++) sizes[i] = eligible[i].members.length;

  const budget: PairBudget = {
    remaining: maxPairEvaluations,
    exhausted: false,
  };

  for (let i = 0; i < n; i++) {
    if (deadline !== undefined && Date.now() >= deadline) {
      return [];
    }
    for (let j = i + 1; j < n; j++) {
      const s = averageLinkageScore(eligible[i], eligible[j], thresholds, budget);
      if (budget.exhausted) return [];
      scores[i * n + j] = s;
      scores[j * n + i] = s;
    }
  }

  const merges: ConsolidationMerge[] = [];

  while (merges.length < maxMerges) {
    if (deadline !== undefined && Date.now() >= deadline) break;

    let bestScore = -1;
    let bestI = -1;
    let bestJ = -1;

    for (let i = 0; i < n; i++) {
      if (!alive[i]) continue;
      const rowOff = i * n;
      for (let j = i + 1; j < n; j++) {
        if (!alive[j]) continue;
        const s = scores[rowOff + j];
        if (s >= threshold && s > bestScore) {
          bestScore = s;
          bestI = i;
          bestJ = j;
        }
      }
    }

    if (bestI < 0 || bestJ < 0) break;

    const [target, source] = pickTargetAndSource(eligible[bestI], eligible[bestJ]);
    const tIdx = target === eligible[bestI] ? bestI : bestJ;
    const sIdx = source === eligible[bestI] ? bestI : bestJ;
    const nT = sizes[tIdx];
    const nS = sizes[sIdx];
    const nNew = nT + nS;

    // Incremental exact average-linkage update:
    // vetoed if either cluster had a vetoed link to x; otherwise weighted mean of scores.
    const tRow = tIdx * n;
    const sRow = sIdx * n;
    for (let x = 0; x < n; x++) {
      if (!alive[x] || x === tIdx || x === sIdx) continue;
      const st = scores[tRow + x];
      const ss = scores[sRow + x];
      const updated = st < 0 || ss < 0 ? -1 : (st * nT + ss * nS) / nNew;
      scores[tRow + x] = updated;
      scores[x * n + tIdx] = updated;
    }

    const movedIds = source.members.map((m) => m.card.article_id);
    target.members.push(...source.members);
    target.first_published_at = Math.min(
      target.first_published_at,
      source.first_published_at,
    );
    sizes[tIdx] = nNew;
    alive[sIdx] = 0;

    merges.push({
      target_id: target.id,
      source_id: source.id,
      avg_score: bestScore,
      member_ids: movedIds,
    });
  }

  return merges;
}

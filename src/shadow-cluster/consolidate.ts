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

/**
 * Compute exact average-linkage event score across all cross-cluster pairs (a in C1, b in C2).
 * Hard veto: if ANY pair (a, b) is vetoed (score < 0), returns -1 (resists chaining).
 */
export function averageLinkageScore(
  a: ActiveCluster,
  b: ActiveCluster,
  thresholds: RuleThresholds = DEFAULT_RULE_THRESHOLDS,
): number {
  if (a.members.length === 0 || b.members.length === 0) return -1;
  let sum = 0;
  let count = 0;
  for (const ma of a.members) {
    for (const mb of b.members) {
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

/**
 * Greedy exact average-linkage consolidation over active clusters in memory.
 * Iteratively merges the highest-scoring non-vetoed pair >= threshold until none remain.
 * Never drops or duplicates a member.
 */
export function planConsolidationMerges(
  clusters: ActiveCluster[],
  threshold = DEFAULT_RULE_THRESHOLDS.autoMergeThreshold,
  thresholds: RuleThresholds = DEFAULT_RULE_THRESHOLDS,
): ConsolidationMerge[] {
  // Deep-clone the active working set so callers' inputs are never mutated.
  const active = new Map<string, ActiveCluster>();
  for (const c of clusters) {
    // Opinions are never merged during consolidation.
    if (c.members.length === 0) continue;
    if (c.members.some((m) => m.card.content_type !== "news")) continue;
    active.set(c.id, {
      id: c.id,
      first_published_at: c.first_published_at,
      members: [...c.members],
    });
  }

  const merges: ConsolidationMerge[] = [];

  while (active.size > 1) {
    const list = [...active.values()];
    let bestScore = -1;
    let bestPair: [ActiveCluster, ActiveCluster] | null = null;

    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const s = averageLinkageScore(list[i], list[j], thresholds);
        if (s >= threshold && s > bestScore) {
          bestScore = s;
          bestPair = [list[i], list[j]];
        }
      }
    }

    if (!bestPair) break;

    const [target, source] = pickTargetAndSource(bestPair[0], bestPair[1]);
    const movedIds = source.members.map((m) => m.card.article_id);
    target.members.push(...source.members);
    target.first_published_at = Math.min(
      target.first_published_at,
      source.first_published_at,
    );
    active.delete(source.id);

    merges.push({
      target_id: target.id,
      source_id: source.id,
      avg_score: bestScore,
      member_ids: movedIds,
    });
  }

  return merges;
}

import type { Env } from "../env";
import { within } from "../pipeline/deadline";
import { pipelineLease } from "../pipeline/lease";
import { planConsolidationMerges, type ActiveCluster } from "./consolidate";
import { callWorkersAiJudge, selectGrayBandCandidate } from "./judge";
import { computeClusterMetrics } from "./metrics";
import { extractFeatures, scoreCluster } from "./rules";
import {
  DEFAULT_JUDGE_BUDGET,
  DEFAULT_JUDGE_MODEL,
  EMBEDDING_DIM,
  EMBEDDING_MODEL,
  type AssignedBy,
  type CardVectors,
  type ContentType,
  type DatePrecision,
  type MemberVectorData,
  type ShadowCard,
} from "./types";
import {
  buildFactText,
  buildNeutralTitleText,
  buildOriginalTitleSummaryText,
  buildTitleFactsText,
  packFactVectors,
  quantizeInt8,
  toUint8Array,
} from "./vectors";

export const SHADOW_LEASE_NAME = "shadow_cluster";
export const SHADOW_WINDOW_MS = 36 * 3_600_000;
export const ACTIVE_WINDOW_MS = 24 * 3_600_000;
export const MAX_CARDS_PER_RUN = 10;
export const MAX_EMBED_CHUNK = 80;
export const MAX_JUDGE_CALLS_PER_RUN = 3;
export const MAX_RETRY_ATTEMPTS = 3;
export const RUN_DEADLINE_MS = 45_000;
const JUDGE_TIMEOUT_MS = 12_000;

interface PendingCardRow {
  article_id: string;
  source_id: string;
  original_title: string;
  summary: string | null;
  published_at: number;
  fetched_at: number;
  card: string;
  state_status: string | null;
  attempts: number | null;
  has_vectors: number;
}

interface VectorRow {
  article_id: string;
  embedding_model: string;
  vec_title_facts: unknown;
  vec_neutral_title: unknown;
  vec_orig_title_summary: unknown;
  fact_vectors: unknown;
  fact_count: number;
}

interface ActiveMemberRow {
  cluster_id: string;
  first_published_at: number;
  article_id: string;
  source_id: string;
  original_title: string;
  summary: string | null;
  published_at: number;
  fetched_at: number;
  card: string;
  embedding_model: string;
  vec_title_facts: unknown;
  vec_neutral_title: unknown;
  vec_orig_title_summary: unknown;
  fact_vectors: unknown;
  fact_count: number;
}

export interface ShadowClusterSummary {
  skipped?: "lease" | "ai_unavailable";
  attempted: number;
  embedded: number;
  assigned: number;
  merged_event: number;
  merged_judge: number;
  singletons: number;
  judge_calls: number;
  consolidated: number;
  failed: number;
}

function parseShadowCard(row: {
  article_id: string;
  source_id: string;
  original_title: string;
  summary: string | null;
  published_at: number;
  fetched_at: number;
  card: string;
}): ShadowCard {
  const parsed = JSON.parse(row.card) as {
    content_type?: ContentType;
    neutral_headline?: string;
    facts?: string[];
    entities?: string[];
    category?: string;
    scope?: string;
    canonical_event_date?: string | null;
    date_precision?: DatePrecision;
  };
  return {
    article_id: row.article_id,
    source_id: row.source_id,
    published_at: row.published_at,
    fetched_at: row.fetched_at,
    content_type: parsed.content_type ?? "news",
    neutral_headline: parsed.neutral_headline ?? row.original_title,
    original_title: row.original_title,
    summary: row.summary ?? "",
    facts: Array.isArray(parsed.facts) ? parsed.facts : [],
    entities: Array.isArray(parsed.entities) ? parsed.entities : [],
    category: parsed.category ?? "Otros",
    scope: parsed.scope ?? "argentina",
    canonical_event_date: parsed.canonical_event_date ?? null,
    date_precision: parsed.date_precision ?? "unknown",
  };
}

function parseVectorRow(row: VectorRow): CardVectors {
  return {
    article_id: row.article_id,
    embedding_model: row.embedding_model,
    vec_title_facts: toUint8Array(row.vec_title_facts),
    vec_neutral_title: toUint8Array(row.vec_neutral_title),
    vec_orig_title_summary: toUint8Array(row.vec_orig_title_summary),
    fact_vectors: toUint8Array(row.fact_vectors),
    fact_count: row.fact_count,
  };
}

function retryBackoffMs(attempts: number): number {
  // Exponential backoff: 60s, 300s, 900s
  if (attempts <= 1) return 60_000;
  if (attempts === 2) return 300_000;
  return 900_000;
}

async function embedTexts(
  ai: Ai,
  texts: string[],
  deadline: number,
): Promise<number[][]> {
  const out: number[][] = [];
  for (let i = 0; i < texts.length; i += MAX_EMBED_CHUNK) {
    const chunk = texts.slice(i, i + MAX_EMBED_CHUNK);
    const result = await within(deadline, 20_000, (signal) =>
      ai.run(
        EMBEDDING_MODEL as Parameters<Ai["run"]>[0],
        { text: chunk } as Parameters<Ai["run"]>[1],
        { signal },
      ),
    );
    const data = (result as { data?: number[][] })?.data;
    if (!Array.isArray(data) || data.length !== chunk.length) {
      throw new Error(
        `Unexpected bge-m3 output length: got ${Array.isArray(data) ? data.length : "non-array"}, expected ${chunk.length}`,
      );
    }
    out.push(...data);
  }
  return out;
}

async function recordFailure(
  lease: ReturnType<typeof pipelineLease>,
  articleId: string,
  prevAttempts: number,
  error: unknown,
  nowMs: number,
): Promise<void> {
  const attempts = prevAttempts + 1;
  const msg = (error instanceof Error ? error.message : String(error)).slice(
    0,
    500,
  );
  const nextRetryAt = nowMs + retryBackoffMs(attempts);
  try {
    await lease.write([
      lease.sql(
        `INSERT INTO shadow_cluster_state(article_id,status,attempts,next_retry_at,last_error,updated_at)
         VALUES(?,'failed',?,?,?,?)
         ON CONFLICT(article_id) DO UPDATE SET
           status='failed', attempts=excluded.attempts,
           next_retry_at=excluded.next_retry_at, last_error=excluded.last_error,
           updated_at=excluded.updated_at`,
        articleId,
        attempts,
        nextRetryAt,
        msg,
        nowMs,
      ),
    ]);
  } catch (writeErr) {
    console.error("Shadow failure state write failed", {
      article_id: articleId,
      error: writeErr instanceof Error ? writeErr.message : String(writeErr),
    });
  }
}

export interface ShadowClusterOptions {
  nowMs?: number;
  runConsolidation?: boolean;
  judgeBudget?: number;
  judgeModel?: string;
}

export async function shadowCluster(
  env: Env,
  options: ShadowClusterOptions = {},
): Promise<ShadowClusterSummary> {
  const summary: ShadowClusterSummary = {
    attempted: 0,
    embedded: 0,
    assigned: 0,
    merged_event: 0,
    merged_judge: 0,
    singletons: 0,
    judge_calls: 0,
    consolidated: 0,
    failed: 0,
  };

  if (!env.AI) {
    return { ...summary, skipped: "ai_unavailable" };
  }

  const lease = pipelineLease(env.DB, crypto.randomUUID(), SHADOW_LEASE_NAME);
  if (!(await lease.acquire())) {
    return { ...summary, skipped: "lease" };
  }

  const nowMs = options.nowMs ?? Date.now();
  const deadline = Date.now() + RUN_DEADLINE_MS;
  const judgeModel =
    options.judgeModel ?? env.CLUSTER_JUDGE_MODEL ?? DEFAULT_JUDGE_MODEL;
  const parsedBudget = Number(
    options.judgeBudget ?? env.CLUSTER_JUDGE_BUDGET ?? DEFAULT_JUDGE_BUDGET,
  );
  const judgeBudget =
    Number.isFinite(parsedBudget) && parsedBudget >= 0
      ? parsedBudget
      : DEFAULT_JUDGE_BUDGET;

  try {
    // 1. Load up to 10 pending visible ready cards in the 36h window.
    const { results: pendingRows } = await env.DB.prepare(
      `SELECT a.id AS article_id,
              a.source_id AS source_id,
              a.title AS original_title,
              COALESCE(a.description, a.excerpt, '') AS summary,
              a.published_at AS published_at,
              a.fetched_at AS fetched_at,
              c.card AS card,
              st.status AS state_status,
              st.attempts AS attempts,
              CASE WHEN v.article_id IS NOT NULL THEN 1 ELSE 0 END AS has_vectors
       FROM article_cards c
       JOIN articles a ON a.id = c.article_id
       LEFT JOIN shadow_cluster_members m ON m.article_id = c.article_id
       LEFT JOIN shadow_cluster_state st ON st.article_id = c.article_id
       LEFT JOIN shadow_card_vectors v ON v.article_id = c.article_id
       WHERE c.status = 'ready'
         AND COALESCE(json_extract(c.card, '$.content_type'), 'news') != 'evergreen'
         AND COALESCE(json_array_length(c.card, '$.facts'), 0) > 0
         AND a.published_at >= ?
         AND m.article_id IS NULL
         AND (st.article_id IS NULL
              OR st.status IN ('pending', 'embedded')
              OR (st.status = 'failed' AND st.attempts < ? AND st.next_retry_at <= ?))
       ORDER BY a.fetched_at ASC, a.id ASC
       LIMIT ?`,
    )
      .bind(
        nowMs - SHADOW_WINDOW_MS,
        MAX_RETRY_ATTEMPTS,
        nowMs,
        MAX_CARDS_PER_RUN,
      )
      .all<PendingCardRow>();

    // 2. Embed any pending cards missing vectors in a single batched bge-m3 call (chunked <= 80).
    const needEmbedRows = pendingRows.filter((r) => r.has_vectors === 0);
    const pendingCards = pendingRows.map((row) => ({
      row,
      card: parseShadowCard(row),
    }));
    const vectorsById = new Map<string, CardVectors>();

    // Load already-stored vectors for cards resuming from 'embedded' or retry.
    const haveVecIds = pendingRows
      .filter((r) => r.has_vectors === 1)
      .map((r) => r.article_id);
    if (haveVecIds.length > 0) {
      const placeholders = haveVecIds.map(() => "?").join(",");
      const { results: vecRows } = await env.DB.prepare(
        `SELECT article_id, embedding_model, vec_title_facts, vec_neutral_title,
                vec_orig_title_summary, fact_vectors, fact_count
         FROM shadow_card_vectors
         WHERE article_id IN (${placeholders})`,
      )
        .bind(...haveVecIds)
        .all<VectorRow>();
      for (const vr of vecRows) {
        vectorsById.set(vr.article_id, parseVectorRow(vr));
      }
    }

    if (needEmbedRows.length > 0 && Date.now() < deadline - 5000) {
      const needEmbed = pendingCards.filter((p) => p.row.has_vectors === 0);
      const texts: string[] = [];
      const offsets: {
        id: string;
        tf: number;
        nt: number;
        ots: number;
        factsStart: number;
        factCount: number;
      }[] = [];

      for (const { card } of needEmbed) {
        const tf = texts.length;
        texts.push(buildTitleFactsText(card.neutral_headline, card.facts));
        const nt = texts.length;
        texts.push(buildNeutralTitleText(card.neutral_headline));
        const ots = texts.length;
        texts.push(
          buildOriginalTitleSummaryText(card.original_title, card.summary),
        );
        const factsStart = texts.length;
        for (const f of card.facts) {
          texts.push(buildFactText(f));
        }
        offsets.push({
          id: card.article_id,
          tf,
          nt,
          ots,
          factsStart,
          factCount: card.facts.length,
        });
      }

      try {
        const embeddings = await embedTexts(env.AI, texts, deadline);
        const writeStmts: D1PreparedStatement[] = [];
        for (const off of offsets) {
          const vecTf = quantizeInt8(embeddings[off.tf]);
          const vecNt = quantizeInt8(embeddings[off.nt]);
          const vecOts = quantizeInt8(embeddings[off.ots]);
          const qFacts = [];
          for (let k = 0; k < off.factCount; k++) {
            qFacts.push(quantizeInt8(embeddings[off.factsStart + k]));
          }
          const packedFacts = packFactVectors(qFacts, EMBEDDING_DIM);
          vectorsById.set(off.id, {
            article_id: off.id,
            embedding_model: EMBEDDING_MODEL,
            vec_title_facts: vecTf,
            vec_neutral_title: vecNt,
            vec_orig_title_summary: vecOts,
            fact_vectors: packedFacts,
            fact_count: off.factCount,
          });
          writeStmts.push(
            lease.sql(
              `INSERT INTO shadow_card_vectors(
                 article_id, embedding_model, vec_title_facts, vec_neutral_title,
                 vec_orig_title_summary, fact_vectors, fact_count, created_at
               ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
               ON CONFLICT(article_id) DO NOTHING`,
              off.id,
              EMBEDDING_MODEL,
              vecTf,
              vecNt,
              vecOts,
              packedFacts,
              off.factCount,
              nowMs,
            ),
            lease.sql(
              `INSERT INTO shadow_cluster_state(
                 article_id, status, attempts, next_retry_at, last_error, updated_at
               ) VALUES (?, 'embedded', 0, 0, NULL, ?)
               ON CONFLICT(article_id) DO UPDATE SET
                 status='embedded', next_retry_at=0, last_error=NULL, updated_at=excluded.updated_at
                 WHERE shadow_cluster_state.status != 'assigned'`,
              off.id,
              nowMs,
            ),
          );
          summary.embedded++;
        }
        await lease.write(writeStmts);
      } catch (err) {
        for (const { row } of needEmbed) {
          summary.failed++;
          await recordFailure(
            lease,
            row.article_id,
            row.attempts ?? 0,
            err,
            nowMs,
          );
        }
        return summary;
      }
    }

    // 3. Load active clusters and their members inside the 24h window.
    const { results: activeRows } = await env.DB.prepare(
      `SELECT cl.id AS cluster_id,
              cl.first_published_at AS first_published_at,
              a.id AS article_id,
              a.source_id AS source_id,
              a.title AS original_title,
              COALESCE(a.description, a.excerpt, '') AS summary,
              a.published_at AS published_at,
              a.fetched_at AS fetched_at,
              c.card AS card,
              v.embedding_model AS embedding_model,
              v.vec_title_facts AS vec_title_facts,
              v.vec_neutral_title AS vec_neutral_title,
              v.vec_orig_title_summary AS vec_orig_title_summary,
              v.fact_vectors AS fact_vectors,
              v.fact_count AS fact_count
       FROM shadow_clusters cl
       JOIN shadow_cluster_members m ON m.cluster_id = cl.id
       JOIN article_cards c ON c.article_id = m.article_id
       JOIN articles a ON a.id = m.article_id
       JOIN shadow_card_vectors v ON v.article_id = m.article_id
       WHERE cl.status = 'active'
         AND cl.last_published_at >= ?
       ORDER BY cl.first_published_at ASC, a.published_at ASC, a.id ASC`,
    )
      .bind(nowMs - ACTIVE_WINDOW_MS)
      .all<ActiveMemberRow>();

    const activeClusters = new Map<string, ActiveCluster>();
    for (const r of activeRows) {
      const card = parseShadowCard(r);
      const member: MemberVectorData = {
        card,
        features: extractFeatures(card),
        vectors: parseVectorRow(r),
      };
      let cl = activeClusters.get(r.cluster_id);
      if (!cl) {
        cl = {
          id: r.cluster_id,
          first_published_at: r.first_published_at,
          members: [],
        };
        activeClusters.set(r.cluster_id, cl);
      }
      cl.members.push(member);
    }

    // 4. Query how many LLM judge decisions were recorded in the last 24h.
    const budgetRow = await env.DB.prepare(
      `SELECT COUNT(*) AS count FROM shadow_judge_decisions WHERE created_at >= ?`,
    )
      .bind(nowMs - 24 * 3_600_000)
      .first<{ count: number }>();
    let judgeUsed24h = budgetRow?.count ?? 0;

    // 5. Assign each pending card one by one.
    for (const { row, card } of pendingCards) {
      if (Date.now() > deadline - 5000) break;
      const vectors = vectorsById.get(card.article_id);
      if (!vectors) continue;

      summary.attempted++;
      try {
        const candidate: MemberVectorData = {
          card,
          features: extractFeatures(card),
          vectors,
        };

        let assignedClusterId: string | null = null;
        let assignedBy: AssignedBy = "singleton";
        let assignScore: number | null = null;
        let judgeRecord: {
          candidate_cluster_id: string;
          candidate_article_id: string;
          pair_score: number;
          model: string;
          same_event: number;
          reason: string;
        } | null = null;

        if (card.content_type === "news" && activeClusters.size > 0) {
          const evals = [];
          let bestAuto: { id: string; score: number } | null = null;
          for (const cl of activeClusters.values()) {
            const ev = scoreCluster(candidate, cl.id, cl.members);
            evals.push(ev);
            if (!ev.vetoed && ev.score >= 0.735) {
              if (!bestAuto || ev.score > bestAuto.score) {
                bestAuto = { id: ev.cluster_id, score: ev.score };
              }
            }
          }

          if (bestAuto) {
            assignedClusterId = bestAuto.id;
            assignedBy = "event";
            assignScore = bestAuto.score;
          } else if (
            summary.judge_calls < MAX_JUDGE_CALLS_PER_RUN &&
            judgeUsed24h < judgeBudget &&
            Date.now() < deadline - JUDGE_TIMEOUT_MS
          ) {
            const gray = selectGrayBandCandidate(evals);
            if (gray) {
              const targetCluster = activeClusters.get(gray.cluster_id);
              const targetMember = targetCluster?.members.find(
                (m) => m.card.article_id === gray.best_article_id,
              );
              if (targetMember) {
                const decision = await within(
                  deadline,
                  JUDGE_TIMEOUT_MS,
                  (signal) =>
                    callWorkersAiJudge(
                      env.AI!,
                      targetMember.card,
                      card,
                      judgeModel,
                      signal,
                    ),
                ).catch((err) => ({
                  same_event: false,
                  reason: `timeout:${err instanceof Error ? err.message.slice(0, 80) : String(err)}`,
                  model: judgeModel,
                }));

                summary.judge_calls++;
                judgeUsed24h++;
                judgeRecord = {
                  candidate_cluster_id: gray.cluster_id,
                  candidate_article_id: gray.best_article_id,
                  pair_score: gray.score,
                  model: decision.model,
                  same_event: decision.same_event ? 1 : 0,
                  reason: decision.reason,
                };
                if (decision.same_event) {
                  assignedClusterId = gray.cluster_id;
                  assignedBy = "llm_judge";
                  assignScore = gray.score;
                }
              }
            }
          }
        }

        const isNewCluster = assignedClusterId === null;
        const clusterId = assignedClusterId ?? `sc_${card.article_id.slice(0, 24)}`;
        const existingCluster = activeClusters.get(clusterId);
        const nextMembers = existingCluster
          ? [...existingCluster.members, candidate]
          : [candidate];
        const metrics = computeClusterMetrics(nextMembers, nowMs);

        const stmts: D1PreparedStatement[] = [];
        if (judgeRecord) {
          stmts.push(
            lease.sql(
              `INSERT INTO shadow_judge_decisions(
                 article_id, candidate_cluster_id, candidate_article_id,
                 pair_score, model, same_event, reason, created_at
               ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
               ON CONFLICT(article_id, candidate_article_id) DO NOTHING`,
              card.article_id,
              judgeRecord.candidate_cluster_id,
              judgeRecord.candidate_article_id,
              judgeRecord.pair_score,
              judgeRecord.model,
              judgeRecord.same_event,
              judgeRecord.reason,
              nowMs,
            ),
          );
        }

        if (isNewCluster) {
          stmts.push(
            lease.sql(
              `INSERT INTO shadow_clusters(
                 id, status, merged_into, lead_article_id,
                 first_published_at, last_published_at, last_new_fact_at,
                 card_count, independent_outlet_count, rank_score,
                 created_at, updated_at
               ) VALUES (?, 'active', NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              clusterId,
              metrics.lead_article_id,
              metrics.first_published_at,
              metrics.last_published_at,
              metrics.last_new_fact_at,
              metrics.card_count,
              metrics.independent_outlet_count,
              metrics.rank_score,
              nowMs,
              nowMs,
            ),
          );
        } else {
          stmts.push(
            lease.sql(
              `UPDATE shadow_clusters
               SET lead_article_id = ?,
                   first_published_at = ?,
                   last_published_at = ?,
                   last_new_fact_at = ?,
                   card_count = ?,
                   independent_outlet_count = ?,
                   rank_score = ?,
                   updated_at = ?
               WHERE id = ? AND status = 'active'`,
              metrics.lead_article_id,
              metrics.first_published_at,
              metrics.last_published_at,
              metrics.last_new_fact_at,
              metrics.card_count,
              metrics.independent_outlet_count,
              metrics.rank_score,
              nowMs,
              clusterId,
            ),
          );
        }

        const myMetric = metrics.members.find(
          (m) => m.article_id === card.article_id,
        )!;
        stmts.push(
          lease.sql(
            `INSERT INTO shadow_cluster_members(
               article_id, cluster_id, assigned_by, assign_score,
               is_syndicated_copy, new_facts_json, new_fact_count, assigned_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            card.article_id,
            clusterId,
            assignedBy,
            assignScore,
            myMetric.is_syndicated_copy ? 1 : 0,
            JSON.stringify(myMetric.new_facts),
            myMetric.new_fact_count,
            nowMs,
          ),
        );

        // Update existing members' syndication & novelty flags if joining an existing cluster.
        if (!isNewCluster) {
          for (const mm of metrics.members) {
            if (mm.article_id === card.article_id) continue;
            stmts.push(
              lease.sql(
                `UPDATE shadow_cluster_members
                 SET is_syndicated_copy = ?,
                     new_facts_json = ?,
                     new_fact_count = ?
                 WHERE article_id = ? AND cluster_id = ?`,
                mm.is_syndicated_copy ? 1 : 0,
                JSON.stringify(mm.new_facts),
                mm.new_fact_count,
                mm.article_id,
                clusterId,
              ),
            );
          }
        }

        stmts.push(
          lease.sql(
            `INSERT INTO shadow_cluster_state(
               article_id, status, attempts, next_retry_at, last_error, updated_at
             ) VALUES (?, 'assigned', ?, 0, NULL, ?)
             ON CONFLICT(article_id) DO UPDATE SET
               status='assigned', next_retry_at=0, last_error=NULL, updated_at=excluded.updated_at`,
            card.article_id,
            row.attempts ?? 0,
            nowMs,
          ),
        );

        await lease.write(stmts);

        // Update in-memory activeClusters only after atomic D1 commit succeeded.
        activeClusters.set(clusterId, {
          id: clusterId,
          first_published_at: metrics.first_published_at,
          members: nextMembers,
        });

        summary.assigned++;
        if (assignedBy === "event") summary.merged_event++;
        else if (assignedBy === "llm_judge") summary.merged_judge++;
        else summary.singletons++;
      } catch (err) {
        summary.failed++;
        await recordFailure(
          lease,
          row.article_id,
          row.attempts ?? 0,
          err,
          nowMs,
        );
      }
    }

    // 6. Periodic exact average-linkage consolidation over active clusters in the 24h window.
    if (
      options.runConsolidation !== false &&
      activeClusters.size > 1 &&
      Date.now() < deadline - 2000
    ) {
      const merges = planConsolidationMerges([...activeClusters.values()]);
      for (const merge of merges) {
        const target = activeClusters.get(merge.target_id);
        const source = activeClusters.get(merge.source_id);
        if (!target || !source) continue;

        const combinedMembers = [...target.members, ...source.members];
        const metrics = computeClusterMetrics(combinedMembers, nowMs);

        const stmts: D1PreparedStatement[] = [
          lease.sql(
            `UPDATE shadow_cluster_members
             SET cluster_id = ?, assigned_by = 'consolidation', assign_score = ?
             WHERE cluster_id = ?`,
            merge.target_id,
            merge.avg_score,
            merge.source_id,
          ),
          lease.sql(
            `UPDATE shadow_clusters
             SET status = 'merged', merged_into = ?, card_count = 0, updated_at = ?
             WHERE id = ? AND status = 'active'`,
            merge.target_id,
            nowMs,
            merge.source_id,
          ),
          lease.sql(
            `UPDATE shadow_clusters
             SET lead_article_id = ?,
                 first_published_at = ?,
                 last_published_at = ?,
                 last_new_fact_at = ?,
                 card_count = ?,
                 independent_outlet_count = ?,
                 rank_score = ?,
                 updated_at = ?
             WHERE id = ? AND status = 'active'`,
            metrics.lead_article_id,
            metrics.first_published_at,
            metrics.last_published_at,
            metrics.last_new_fact_at,
            metrics.card_count,
            metrics.independent_outlet_count,
            metrics.rank_score,
            nowMs,
            merge.target_id,
          ),
        ];

        for (const mm of metrics.members) {
          stmts.push(
            lease.sql(
              `UPDATE shadow_cluster_members
               SET is_syndicated_copy = ?,
                   new_facts_json = ?,
                   new_fact_count = ?
               WHERE article_id = ? AND cluster_id = ?`,
              mm.is_syndicated_copy ? 1 : 0,
              JSON.stringify(mm.new_facts),
              mm.new_fact_count,
              mm.article_id,
              merge.target_id,
            ),
          );
        }

        await lease.write(stmts);
        target.members = combinedMembers;
        target.first_published_at = metrics.first_published_at;
        activeClusters.delete(merge.source_id);
        summary.consolidated++;
      }
    }

    return summary;
  } finally {
    await lease.release();
  }
}

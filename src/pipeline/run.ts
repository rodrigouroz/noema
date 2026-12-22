import { parseScope } from "../sources/scope";
import type { Env } from "../env";
import { pipelineLease, sqliteNow } from "./lease";
import { RepairProviderError, repairVectors } from "./reembed";
import { pollFeeds } from "./feeds";
import { expireShadow, runShadow, twoStage } from "./two-stage";
import { triage } from "./triage";
import { WINDOW, clusterer, embeddingInput } from "./cluster";
import {
  SYNTHESIS_PROMPT_VERSION,
  synthesizeCluster,
  generateSynthesis,
  synthesisReason,
} from "../prompts/neutral-synthesis";

const PENDING_BUDGET_MS = 60_000;
const REPAIR_BUDGET_MS = 75_000;
const RUN_BUDGET_MS = 90_000;
const MAX_SYNTHESIS_ATTEMPTS = 3;
const RESYNTH_SOURCE_DELTA = 2;
const RESYNTH_COOLDOWN_MS = 3_600_000;
type Article = {
  published_at: number;
  id: string;
  title: string;
  description: string;
  url: string;
  source_id: string;
  excerpt: string;
};
export async function runPipeline(env: Env, now = Date.now()) {
  const started = Date.now();
  const scope = parseScope(env.NOEMA_SCOPE);
  const run = crypto.randomUUID();
  const lease = pipelineLease(env.DB, run);
  const { sql, write } = lease;
  if (!(await lease.acquire())) {
    console.log(
      JSON.stringify({ event: "pipeline_skipped", reason: "lease_held" }),
    );
    return;
  }
  const admit = () => Date.now() - started < RUN_BUDGET_MS;
  const created = new Set<string>(),
    updated = new Set<string>();
  const reasons: Record<string, number> = Object.create(null);
  const stats = { ok: 0, failed: 0, fetched: 0, kept: 0 };
  const repair = { recomputed: 0, regrouped: 0, merged: 0 };
  const indexed: string[] = [];
  let attempted = 0,
    rejected = 0,
    clustered = 0,
    synthesized = 0;
  const errors: string[] = [];
  try {
    await write([
      sql(
        "INSERT INTO pipeline_runs(id,started_at,status) VALUES (?,?,'running')",
        run,
        now,
      ),
    ]);
    await pollFeeds(lease, admit, stats, errors, scope);
    if (!admit()) return;
    const apply = env.CLUSTER_MODE === "on";
    const shadow = env.CLUSTER_MODE === "shadow";
    const assign = apply ? undefined : await clusterer(env, now);
    async function index(
      articleId: string,
      match: Awaited<ReturnType<NonNullable<typeof assign>>>,
    ) {
      try {
        await match.index();
      } catch {
        errors.push("index " + articleId);
        return;
      }
      if (env.AI && env.VECTORIZE) {
        await write([
          sql(
            "UPDATE articles SET vector_indexed=1,embedding_version=2,embedding=? WHERE id=?",
            JSON.stringify(match.vector),
            articleId,
          ),
        ]);
        indexed.push(articleId);
      }
    }
    if (assign && env.AI && env.VECTORIZE) {
      // Stop admitting backlog items after 30s to reserve time for new work.
      const backlog = await sql(
        `SELECT a.id,title,COALESCE(a.description, '') AS description,published_at,cluster_id FROM articles a JOIN cluster_articles ca ON a.id=ca.article_id
        WHERE vector_indexed=0 AND embedding_version<4 AND is_hard_news=1 AND published_at>=? ORDER BY published_at DESC LIMIT 80`,
        now - WINDOW,
      ).all<Article & { cluster_id: string }>();
      for (const a of backlog.results) {
        if (!admit() || Date.now() - started >= 30_000) break;
        let match;
        try {
          match = await assign(
            embeddingInput(a.title, a.description),
            a.id,
            a.cluster_id,
            a.published_at,
          );
        } catch {
          errors.push("index " + a.id);
          continue;
        }
        await index(a.id, match);
      }
    }
    // Reserve the final 30 seconds for synthesis and repair.
    const admitPending = () => Date.now() - started < PENDING_BUDGET_MS;
    const pending = admitPending()
      ? (
          await sql(
            `WITH ranked AS (
        SELECT a.*,ROW_NUMBER() OVER (PARTITION BY source_id ORDER BY published_at DESC,id ASC) AS rn
        FROM articles a WHERE published_at>=? AND is_hard_news IS NULL)
        SELECT id,source_id,url,title,COALESCE(description,'') AS description,excerpt,published_at FROM ranked
        ORDER BY rn ASC,published_at DESC,id ASC LIMIT 80`,
            now - WINDOW,
          ).all<Article>()
        ).results
      : [];
    let decide: ReturnType<typeof twoStage> | undefined;
    for (const a of pending) {
      if (!admitPending()) break;
      const decision = await triage(env, a.title, a.description);
      const update = sql(
        "UPDATE articles SET is_hard_news=?,editorial_tone=?,noise_reason=? WHERE id=? AND is_hard_news IS NULL",
        +decision.isHardNews,
        decision.isLoadedHeadline ? "loaded" : "neutral",
        decision.isHardNews ? null : "triage",
        a.id,
      );
      if (!decision.isHardNews) {
        await write([update]);
        continue;
      }
      let match;
      try {
        if (assign) {
          match = await assign(
            embeddingInput(a.title, a.description),
            a.id,
            undefined,
            a.published_at,
          );
        } else {
          decide ??= twoStage(env, lease, now, admitPending);
          match = await (await decide)(a);
        }
      } catch {
        errors.push("cluster " + a.id);
        continue;
      }
      const attached = Date.now();
      const [, insert] = await write([
        update,
        sql(
          "INSERT OR IGNORE INTO clusters(id,canonical_headline,first_seen_at,updated_at) VALUES(?,?,?,?)",
          match.id,
          a.title,
          attached,
          attached,
        ),
        sql(
          "INSERT INTO cluster_articles(cluster_id,article_id,similarity_score) VALUES(?,?,?)",
          match.id,
          a.id,
          match.score,
        ),
        sql(
          `WITH counts AS (SELECT COUNT(DISTINCT a.source_id) AS n FROM articles a
              JOIN cluster_articles ca ON ca.article_id=a.id WHERE ca.cluster_id=?)
            UPDATE clusters SET revision=revision+1,source_count=counts.n,
              status=CASE WHEN status='failed' AND counts.n>source_count THEN 'pending' ELSE status END,
              synthesis_attempts=CASE WHEN counts.n>source_count THEN 0 ELSE synthesis_attempts END,
              next_synthesis_at=CASE WHEN counts.n>source_count THEN 0 ELSE next_synthesis_at END,
              updated_at=? FROM counts WHERE clusters.id=?`,
          match.id,
          attached,
          match.id,
        ),
        ...("statements" in match ? match.statements : []),
      ]);
      // Never replay a publication on an ambiguous queue failure.
      if (shadow) {
        try {
          await write([
            sql(
              "INSERT INTO cluster_decisions(article_id,run_id,mode,published_id) VALUES(?,?,'shadow',?)",
              a.id,
              run,
              match.id,
            ),
          ]);
        } catch {
          errors.push("shadow enqueue " + a.id);
          await write([]); // Stop if the lease was lost.
        }
      }
      if (insert.meta.changes) created.add(match.id);
      else if (!created.has(match.id)) updated.add(match.id);
      clustered++;
      if ("commit" in match) match.commit();
      else await index(a.id, match);
    }
    const ai = env.AI;
    const admitRepair = () => Date.now() - started < REPAIR_BUDGET_MS;
    if (!apply && env.AI && env.VECTORIZE && admitRepair()) {
      try {
        await repairVectors(
          lease,
          env.AI,
          env.VECTORIZE,
          now,
          admitRepair,
          indexed,
          repair,
        );
      } catch (error) {
        if (!(error instanceof RepairProviderError)) throw error;
        errors.push("vector repair");
        await write([]); // Recheck the lease after a failed provider call.
      }
    }
    // An admitted repair batch can overrun even the synthesis reserve.
    const admitSynthesis = () => attempted === 0 || admit();
    if (ai) {
      const time = Date.now();
      const ready = await sql(
        `SELECT id,revision FROM clusters WHERE first_seen_at>=? AND source_count>=3
        AND synthesis_attempts<? AND next_synthesis_at<=? AND (status='pending' OR
        (status='ready' AND source_count>=synthesized_source_count+? AND synthesized_at+?<=?))
        ORDER BY CASE WHEN status='pending' THEN 0 ELSE 1 END,source_count DESC,updated_at DESC LIMIT 10`,
        time - WINDOW,
        MAX_SYNTHESIS_ATTEMPTS,
        time,
        RESYNTH_SOURCE_DELTA,
        RESYNTH_COOLDOWN_MS,
        time,
      ).all<{ id: string; revision: number }>();
      for (const { id, revision } of ready.results) {
        if (!admitSynthesis()) break;
        const { results } = await sql(
          `SELECT a.id,title,url,source_id,COALESCE(excerpt,'') AS excerpt FROM articles a
          JOIN cluster_articles ca ON ca.article_id=a.id JOIN clusters c ON c.id=ca.cluster_id
          JOIN pipeline_leases l ON l.name='pipeline' AND l.owner_id=?
          WHERE c.id=? AND c.revision=? AND l.expires_at>${sqliteNow}`,
          run,
          id,
          revision,
        ).all<Article>();
        if (!results.length) continue;
        if (!admitSynthesis()) break;
        const stale = () =>
          console.warn(
            JSON.stringify({
              event: "synthesis_stale",
              run_id: run,
              cluster_id: id,
            }),
          );
        attempted++;
        const logRejection = (reason: string, retry: boolean) =>
          console.warn(
            JSON.stringify({
              event: "synthesis_rejected",
              run_id: run,
              cluster_id: id,
              reason,
              retry,
            }),
          );
        let out;
        try {
          out = await synthesizeCluster(
            results,
            (prompt) => generateSynthesis(ai, prompt),
            (reason) => logRejection(reason, true),
          );
        } catch (error) {
          const [failure] = await write([
            sql(
              `UPDATE clusters SET synthesis_attempts=synthesis_attempts+1,
            status=CASE WHEN status='ready' THEN 'ready' WHEN synthesis_attempts+1>=? THEN 'failed' ELSE status END,
            next_synthesis_at=CASE WHEN synthesis_attempts+1>=? THEN 0 ELSE ?+900000*(1<<synthesis_attempts) END
            WHERE id=? AND revision=? AND synthesis_attempts<?`,
              MAX_SYNTHESIS_ATTEMPTS,
              MAX_SYNTHESIS_ATTEMPTS,
              Date.now(),
              id,
              revision,
              MAX_SYNTHESIS_ATTEMPTS,
            ),
          ]);
          if (!failure.meta.changes) {
            stale();
            continue;
          }
          const reason = synthesisReason(error);
          logRejection(reason, false);
          rejected++;
          reasons[reason] = (reasons[reason] ?? 0) + 1;
          errors.push("synthesis " + id);
          continue;
        }
        const committed = await write([
          ...out.tones.map((t) =>
            sql(
              "UPDATE cluster_articles SET headline_tone=? WHERE cluster_id=? AND article_id=? AND EXISTS (SELECT 1 FROM clusters WHERE id=cluster_articles.cluster_id AND revision=?)",
              t.tone,
              id,
              results.find((a) => a.url === t.url)!.id,
              revision,
            ),
          ),
          sql(
            `UPDATE clusters SET canonical_headline=?,shared_facts_json=?,attributed_claims_json=?,
            status='ready',prompt_version=?,synthesized_source_count=source_count,synthesized_at=?,
            synthesis_attempts=0,next_synthesis_at=0,revision=revision+1 WHERE id=? AND revision=?`,
            out.headline,
            JSON.stringify(out.sharedFacts),
            JSON.stringify(out.attributedClaims),
            SYNTHESIS_PROMPT_VERSION,
            Date.now(),
            id,
            revision,
          ),
        ]);
        if (!committed.at(-1)!.meta.changes) stale();
        else synthesized++;
      }
    }
    if ((shadow || apply) && admit()) {
      try {
        await expireShadow(lease, now);
        if (shadow && ai && admit()) await runShadow(env, lease, now, admit);
      } catch {
        errors.push("cluster shadow");
      }
    }
  } catch (e) {
    errors.push("pipeline");
    throw e;
  } finally {
    const { ok: feedsOk, failed: feedsFailed, fetched, kept } = stats;
    const status = errors.includes("pipeline")
      ? "failed"
      : errors.length
        ? "partial"
        : "ok";
    let saved = false;
    try {
      await sql(
        `UPDATE pipeline_runs SET finished_at=?,status=?,fetched_count=?,kept_count=?,clustered_count=?,synthesized_count=?,estimated_neurons=?,error_message=? WHERE id=?`,
        Date.now(),
        status,
        fetched,
        kept,
        clustered,
        synthesized,
        env.AI ? null : 0,
        errors.join(", ").slice(0, 2048) || null,
        run,
      ).run();
      saved = true;
    } finally {
      try {
        await lease.release();
      } catch {
        console.warn(
          JSON.stringify({ event: "lease_release_failed", run_id: run }),
        );
      }
      console.log(
        JSON.stringify({
          event: "pipeline_run",
          run_id: run,
          status: saved ? status : "failed",
          feeds: { ok: feedsOk, failed: feedsFailed },
          articles: { fetched, kept },
          clusters: { created: created.size, updated: updated.size },
          syntheses: { attempted, succeeded: synthesized, rejected, reasons },
          repair,
          budget_reached: !admit(),
          duration_ms: Date.now() - started,
        }),
      );
    }
  }
}

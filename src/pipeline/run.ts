import { parseScope } from "../sources/scope";
import type { Env } from "../env";
import { pipelineLease } from "./lease";
import { RepairProviderError, repairVectors } from "./reembed";
import { pollFeeds } from "./feeds";
import { expireShadow, runShadow, twoStage } from "./two-stage";
import { triage } from "./triage";
import { WINDOW, clusterer, embeddingInput } from "./cluster";
import { editionStats, processEditions } from "./editions";
import { boundedProviders } from "./deadline";

const PENDING_BUDGET_MS = 60_000;
const REPAIR_BUDGET_MS = 75_000;
const RUN_BUDGET_MS = 90_000;
const PROVIDER_BUDGET_MS = 210_000; // Leave 30 seconds to finish D1 writes before the lease expires.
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
  const ai = env.AI;
  const deadline = started + PROVIDER_BUDGET_MS;
  env = boundedProviders(env, deadline);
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
  const editions = editionStats();
  const timings: Record<string, number> = {};
  let checkpoint = started;
  const mark = (stage: string) => {
    const t = Date.now();
    timings[stage] = t - checkpoint;
    checkpoint = t;
  };
  const delayed: Record<string, number> = Object.create(null);
  async function postpone(id: string, reason: string) {
    delayed[reason] = (delayed[reason] ?? 0) + 1;
    await write([
      sql(
        "INSERT INTO article_retries(article_id,attempts,due_at,reason) VALUES(?,1,?+900000,?) " +
          "ON CONFLICT(article_id) DO UPDATE SET attempts=attempts+1,due_at=?+900000*(1<<min(attempts,3)),reason=excluded.reason",
        id,
        Date.now(),
        reason,
        Date.now(),
      ),
    ]);
  }
  const stats = { ok: 0, failed: 0, fetched: 0, kept: 0 };
  const repair = { recomputed: 0, regrouped: 0, merged: 0 };
  const indexed: string[] = [];
  let clustered = 0;
  const errors: string[] = [];
  try {
    await write([
      sql(
        "INSERT INTO pipeline_runs(id,started_at,status) VALUES (?,?,'running')",
        run,
        now,
      ),
    ]);
    await pollFeeds(
      lease,
      () => Date.now() - started < 30_000,
      stats,
      errors,
      scope,
      env.TAVILY_API_KEY,
    );
    mark("feeds");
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
        FROM articles a LEFT JOIN article_retries ar ON ar.article_id=a.id WHERE published_at>=? AND is_hard_news IS NULL AND (ar.article_id IS NULL OR ar.due_at<=?))
        SELECT id,source_id,url,title,COALESCE(description,'') AS description,excerpt,published_at FROM ranked
        ORDER BY rn ASC,published_at DESC,id ASC LIMIT 80`,
            now - WINDOW,
            Date.now(),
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
      const complete = sql(
        "DELETE FROM article_retries WHERE article_id=?",
        a.id,
      );
      if (!decision.isHardNews) {
        await write([update, complete]);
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
        await postpone(a.id, "provider");
        continue;
      }
      if ("retry" in match && match.retry) {
        errors.push("cluster " + match.retry + " " + a.id);
        await postpone(a.id, match.retry);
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
        complete,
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
    mark("articles");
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
    mark("repair");
    if (ai && Date.now() < deadline)
      await processEditions(
        lease,
        scope,
        ai,
        admit,
        deadline,
        editions,
        errors,
      );
    mark("editions");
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
    mark("finish");
    const trace = { timings, delayed, editions };
    let saved = false;
    try {
      await env.DB.batch([
        sql(
          `UPDATE pipeline_runs SET finished_at=?,status=?,fetched_count=?,kept_count=?,clustered_count=?,synthesized_count=?,estimated_neurons=?,error_message=? WHERE id=?`,
          Date.now(),
          status,
          fetched,
          kept,
          clustered,
          editions.succeeded,
          env.AI ? null : 0,
          errors.join(", ").slice(0, 2048) || null,
          run,
        ),
        sql(
          "INSERT INTO pipeline_diagnostics(run_id,trace) SELECT ?,? WHERE EXISTS (SELECT 1 FROM pipeline_runs WHERE id=?)",
          run,
          JSON.stringify(trace),
          run,
        ),
      ]);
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
          syntheses: editions,
          timings,
          delayed,
          repair,
          budget_reached: !admit(),
          duration_ms: Date.now() - started,
        }),
      );
    }
  }
}

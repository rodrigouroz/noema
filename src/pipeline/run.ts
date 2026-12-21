import type { Env } from "../env";
import { SOURCES } from "../sources/catalog";
import { fetchFeed, sha256 } from "./rss";
import { filterNoise } from "./noise-filter";
import { triage } from "./triage";
import { WINDOW, clusterer } from "./cluster";
import {
  SYNTHESIS_PROMPT_VERSION,
  synthesizeCluster,
  generateSynthesis,
  synthesisReason,
} from "../prompts/neutral-synthesis";

type Article = {
  id: string;
  title: string;
  description: string;
  url: string;
  source_id: string;
  excerpt: string;
};
export async function runPipeline(env: Env, now = Date.now()) {
  const started = Date.now();
  const db = env.DB;
  const sql = (statement: string, ...params: (string | number | null)[]) =>
    db.prepare(statement).bind(...params);
  const run = crypto.randomUUID();
  const created = new Set<string>(),
    updated = new Set<string>();
  const reasons: Record<string, number> = Object.create(null);
  let feedsOk = 0,
    feedsFailed = 0,
    attempted = 0,
    rejected = 0;
  let fetched = 0,
    kept = 0,
    clustered = 0,
    synthesized = 0;
  const errors: string[] = [];
  try {
    await sql(
      "INSERT INTO pipeline_runs(id,started_at,status) VALUES (?,?,'running')",
      run,
      now,
    ).run();
    await db.batch(
      SOURCES.map((s) =>
        sql(
          `INSERT INTO sources(id,name,domain,feed_urls_json,poll_interval_minutes,paywall_excerpt_only)
VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,domain=excluded.domain,feed_urls_json=excluded.feed_urls_json,poll_interval_minutes=excluded.poll_interval_minutes,paywall_excerpt_only=excluded.paywall_excerpt_only`,
          s.id,
          s.name,
          s.domain,
          JSON.stringify(s.feedUrls),
          s.pollIntervalMinutes,
          +s.paywallExcerptOnly,
        ),
      ),
    );
    const due = await sql(
      "SELECT id FROM sources WHERE enabled=1 AND updated_at+poll_interval_minutes*60000<=?",
      now,
    ).all<{ id: string }>();
    for (const s of SOURCES.filter((s) =>
      due.results.some((row) => row.id === s.id),
    )) {
      let success = true;
      for (const url of s.feedUrls) {
        try {
          const items = await fetchFeed(url, s.paywallExcerptOnly);
          fetched += items.length;
          const inserts = [];
          for (const a of items) {
            const published = a.publishedAt
              ? Math.min(now, Date.parse(a.publishedAt))
              : now;
            if (
              !filterNoise({ ...a, sourceId: s.id }).keep ||
              published < now - WINDOW
            )
              continue;
            const hash = await sha256(a.normalizedUrl);
            inserts.push(
              sql(
                `INSERT INTO articles(id,source_id,url,normalized_url,url_hash,title,description,excerpt,published_at,fetched_at,section)
VALUES(?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(url_hash) DO NOTHING`,
                hash,
                s.id,
                a.url,
                a.normalizedUrl,
                hash,
                a.title,
                a.description,
                a.excerpt,
                published,
                now,
                a.section,
              ),
            );
          }
          while (inserts.length) {
            const results = await db.batch(inserts.splice(0, 50));
            for (const r of results) kept += r.meta.changes;
          }
          feedsOk++;
        } catch {
          feedsFailed++;
          errors.push(url);
          success = false;
        }
      }
      if (success)
        await sql(
          "UPDATE sources SET updated_at=? WHERE id=?",
          now,
          s.id,
        ).run();
    }
    const assign = await clusterer(env, now);
    async function index(
      articleId: string,
      match: Awaited<ReturnType<typeof assign>>,
    ) {
      await match.index();
      if (env.AI && env.VECTORIZE)
        await sql(
          "UPDATE articles SET vector_indexed=1 WHERE id=?",
          articleId,
        ).run();
    }
    if (env.AI && env.VECTORIZE) {
      const backlog = await sql(
        `SELECT a.id,title,cluster_id FROM articles a JOIN cluster_articles ca ON a.id=ca.article_id
        WHERE vector_indexed=0 AND is_hard_news=1 AND published_at>=? ORDER BY published_at DESC LIMIT 80`,
        now - WINDOW,
      ).all<{ id: string; title: string; cluster_id: string }>();
      for (const a of backlog.results) {
        try {
          await index(a.id, await assign(a.title, a.id, a.cluster_id));
        } catch {
          errors.push("index " + a.id);
        }
      }
    }
    const pending = await sql(
      `SELECT * FROM articles WHERE published_at>=? AND is_hard_news IS NULL ORDER BY fetched_at,published_at DESC LIMIT 80`,
      now - WINDOW,
    ).all<Article>();
    for (const a of pending.results) {
      try {
        const decision = await triage(env, a.title, a.description);
        const update = sql(
          "UPDATE articles SET is_hard_news=?,editorial_tone=?,noise_reason=? WHERE id=?",
          +decision.isHardNews,
          decision.isLoadedHeadline ? "loaded" : "neutral",
          decision.isHardNews ? null : "triage",
          a.id,
        );
        if (!decision.isHardNews) {
          await update.run();
          continue;
        }
        const match = await assign(a.title, a.id);
        const [, insert] = await db.batch([
          update,
          sql(
            "INSERT OR IGNORE INTO clusters(id,canonical_headline,first_seen_at,updated_at) VALUES(?,?,?,?)",
            match.id,
            a.title,
            now,
            now,
          ),
          sql(
            "INSERT INTO cluster_articles(cluster_id,article_id,similarity_score) VALUES(?,?,?)",
            match.id,
            a.id,
            match.score,
          ),
          sql(
            `UPDATE clusters SET revision=revision+1,source_count=(SELECT COUNT(DISTINCT source_id) FROM articles a JOIN cluster_articles ca ON ca.article_id=a.id WHERE ca.cluster_id=?), updated_at=?, status='pending' WHERE id=?`,
            match.id,
            now,
            match.id,
          ),
        ]);
        if (insert.meta.changes) created.add(match.id);
        else if (!created.has(match.id)) updated.add(match.id);
        clustered++;
        await index(a.id, match);
      } catch {
        errors.push("cluster " + a.id);
      }
    }
    const ai = env.AI;
    if (ai) {
      const ready = await sql(
        "SELECT id,revision FROM clusters WHERE source_count>=3 AND status='pending' AND first_seen_at>=? ORDER BY updated_at DESC LIMIT 10",
        now - WINDOW,
      ).all<{ id: string; revision: number }>();
      for (const { id, revision } of ready.results) {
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
        try {
          const { results } = await sql(
            "SELECT a.id,title,url,source_id,excerpt FROM articles a JOIN cluster_articles ca ON ca.article_id=a.id WHERE cluster_id=?",
            id,
          ).all<Article>();
          const out = await synthesizeCluster(
            results,
            (prompt) => generateSynthesis(ai, prompt),
            (reason) => logRejection(reason, true),
          );
          const [write] = await db.batch([
            sql(
              `UPDATE clusters SET canonical_headline=?,shared_facts_json=?,attributed_claims_json=?,status='ready',prompt_version=? WHERE id=? AND revision=?`,
              out.headline,
              JSON.stringify(out.sharedFacts),
              JSON.stringify(out.attributedClaims),
              SYNTHESIS_PROMPT_VERSION,
              id,
              revision,
            ),
            ...out.tones.map((t) =>
              sql(
                "UPDATE cluster_articles SET headline_tone=? WHERE cluster_id=? AND article_id=? AND EXISTS (SELECT 1 FROM clusters WHERE id=cluster_articles.cluster_id AND revision=?)",
                t.tone,
                id,
                results.find((a) => a.url === t.url)!.id,
                revision,
              ),
            ),
          ]);
          if (!write.meta.changes) throw Error("Stale revision");
          synthesized++;
        } catch (error) {
          const reason = synthesisReason(error);
          logRejection(reason, false);
          rejected++;
          reasons[reason] = (reasons[reason] ?? 0) + 1;
          errors.push("synthesis " + id);
        }
      }
    }
  } catch (e) {
    errors.push("pipeline");
    throw e;
  } finally {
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
        errors.join(", ") || null,
        run,
      ).run();
      saved = true;
    } finally {
      console.log(
        JSON.stringify({
          event: "pipeline_run",
          run_id: run,
          status: saved ? status : "failed",
          feeds: { ok: feedsOk, failed: feedsFailed },
          articles: { fetched, kept },
          clusters: { created: created.size, updated: updated.size },
          syntheses: { attempted, succeeded: synthesized, rejected, reasons },
          duration_ms: Date.now() - started,
        }),
      );
    }
  }
}

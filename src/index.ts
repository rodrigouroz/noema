import { parseScope } from "./sources/scope";
import { readText } from "./read-text";
import { Hono, type Context } from "hono";
import { z } from "zod";
import type { Env } from "./env";
import { runPipeline } from "./pipeline/run";
import { sha256 } from "./pipeline/rss";
import { rankingSql } from "./ranking";
import { SOURCES, EXCLUDED_SOURCES } from "./sources/catalog";
import {
  SYNTHESIS_PROMPT_VERSION,
  type Edition,
} from "./prompts/neutral-synthesis";
import { articleFilter } from "./sources/filter";
const app = new Hono<{ Bindings: Env }>();
function apiError(c: Context, status: 500 | 503, code: string, error = code) {
  console.error(
    JSON.stringify({
      event: "api_error",
      method: c.req.method,
      route: c.req.routePath,
      error,
      status,
    }),
  );
  return c.json({ error: code }, status);
}
app.onError((error, c) => apiError(c, 500, "internal_error", error.name));
app.get("/api/health", (c) => c.json({ ok: true }));
app.get("/api/sources", async (c) =>
  c.json({
    scope: parseScope(c.env.NOEMA_SCOPE),
    sources: SOURCES,
    excluded: EXCLUDED_SOURCES,
    promptVersion: SYNTHESIS_PROMPT_VERSION,
    latestRun: await c.env.DB.prepare(
      // Diagnostics may identify held or unpublished groups.
      `SELECT started_at,finished_at,status,fetched_count,kept_count,
        clustered_count,synthesized_count,estimated_neurons
       FROM pipeline_runs ORDER BY started_at DESC LIMIT 1`,
    ).first(),
  }),
);
app.get("/api/stories", async (c) => {
  const view = c.req.query("view") ?? "top";
  const limit = Number(c.req.query("limit") ?? 25);
  if (
    !["top", "few"].includes(view) ||
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > 100
  )
    return c.json({ error: "Invalid query" }, 400);
  const now = Date.now();
  const since = c.req.query("edition") === "24h" ? now - 86400000 : 0;
  const scope = parseScope(c.env.NOEMA_SCOPE);
  const filter = articleFilter(scope);
  const stmt =
    view === "top"
      ? c.env.DB.prepare(
          `SELECT id,source_count,votes_count,first_seen_at,updated_at,
        'ready' AS status,json_extract(content,'$.headline') AS canonical_headline,
        json_extract(content,'$.sharedFacts[0].text') AS summary,
        (SELECT json_group_array(DISTINCT json_extract(a.value,'$.name'))
         FROM json_each(content,'$.articles') a) AS sources
      FROM reader_editions WHERE scope=? AND updated_at>=?
        AND EXISTS (SELECT 1 FROM json_each(content,'$.articles') member
          WHERE json_extract(member.value,'$.published_at')>=?)
      ORDER BY ${rankingSql},id LIMIT ?`,
        ).bind(scope, since, since, now, limit)
      : c.env.DB.prepare(
          `WITH members AS (
      SELECT c.rowid AS cluster_rowid,c.id,c.votes_count,c.first_seen_at,c.updated_at,
        a.source_id,s.name,a.title,a.published_at,
        row_number() OVER (PARTITION BY c.id ORDER BY a.published_at DESC,a.id) AS position
      FROM clusters c JOIN cluster_articles ca ON ca.cluster_id=c.id
      JOIN articles a ON a.id=ca.article_id JOIN sources s ON s.id=a.source_id
      WHERE c.updated_at>=? AND (${filter.sql})
    ) SELECT id,votes_count,first_seen_at,updated_at,'pending' AS status,
      max(CASE WHEN position=1 THEN title END) AS canonical_headline,
      count(DISTINCT source_id) AS source_count,NULL AS summary,
      json_group_array(DISTINCT name) AS sources
    FROM members GROUP BY id HAVING count(DISTINCT source_id) BETWEEN 1 AND 2
      AND max(published_at)>=?
    ORDER BY updated_at DESC,votes_count DESC,source_count ASC,cluster_rowid ASC LIMIT ?`,
        ).bind(since, ...filter.params, since, limit);
  const { results } = await stmt.all<{ sources: string }>();
  return c.json({
    stories: results.map((row) => ({
      ...row,
      sources: JSON.parse(row.sources),
    })),
  });
});
app.get("/api/stories/:id", async (c) => {
  const id = c.req.param("id");
  const scope = parseScope(c.env.NOEMA_SCOPE);
  const filter = articleFilter(scope);
  const row = await c.env.DB.prepare(
    `SELECT id,votes_count,first_seen_at,updated_at,source_count,
    version AS prompt_version,content FROM reader_editions WHERE id=? AND scope=?`,
  )
    .bind(id, scope)
    .first<{ content: string }>();
  if (row) {
    const { content, ...meta } = row;
    // Never spread evaluation metadata into the reader response.
    const { headline, sharedFacts, attributedClaims, articles } = JSON.parse(
      content,
    ) as Edition;
    return c.json({
      ...meta,
      status: "ready",
      canonical_headline: headline,
      sharedFacts,
      attributedClaims,
      articles,
    });
  }
  // Limited coverage is a separate directory of source links. Never serve
  // an unapproved multi-outlet draft, even through a known direct URL.
  const { results } = await c.env.DB.prepare(
    `SELECT c.votes_count,c.first_seen_at,c.updated_at,
      a.source_id,s.name,a.title,a.url,a.published_at
    FROM clusters c JOIN cluster_articles ca ON c.id=ca.cluster_id
    JOIN articles a ON a.id=ca.article_id JOIN sources s ON s.id=a.source_id
    WHERE c.id=? AND (${filter.sql}) ORDER BY a.published_at DESC,a.id`,
  )
    .bind(id, ...filter.params)
    .all<{
      votes_count: number;
      first_seen_at: number;
      updated_at: number;
      source_id: string;
      name: string;
      title: string;
      url: string;
      published_at: number;
    }>();
  const count = new Set(results.map((a) => a.source_id)).size;
  if (!count || count >= 3) return c.notFound();
  const { votes_count, first_seen_at, updated_at } = results[0];
  return c.json({
    id,
    votes_count,
    first_seen_at,
    updated_at,
    status: "pending",
    source_count: count,
    canonical_headline: results[0].title,
    prompt_version: null,
    sharedFacts: [],
    attributedClaims: [],
    articles: results.map(({ source_id, name, title, url, published_at }) => ({
      source_id,
      name,
      title,
      url,
      published_at,
      headline_tone: null,
    })),
  });
});
async function verifyToken(secret: string, token: string) {
  const response = await fetch(
    "https://challenges.cloudflare.com/turnstile/v0/siteverify",
    {
      method: "POST",
      body: new URLSearchParams({ secret, response: token }),
      signal: AbortSignal.timeout(5000),
    },
  );
  if (!response.ok) throw Error("Siteverify unavailable");
  const result = await response.json<{
    success: boolean;
    "error-codes"?: string[];
  }>();
  if (
    typeof result.success !== "boolean" ||
    result["error-codes"]?.includes("internal-error")
  )
    throw Error("Siteverify failed");
  return result.success;
}
const report = z.object({
  reason: z.enum(["duplicate", "error", "misleading"]),
  details: z.string().max(500).optional(),
});
app.post("/api/stories/:id/:action", async (c) => {
  const { id, action } = c.req.param();
  const { DB, TURNSTILE_SECRET_KEY, VOTER_HASH_SALT } = c.env;
  if (
    !["vote", "report"].includes(action) ||
    !(await DB.prepare(
      "SELECT cluster_id FROM cluster_articles WHERE cluster_id=? LIMIT 1",
    )
      .bind(id)
      .first())
  )
    return c.notFound();
  const ip = c.req.header("CF-Connecting-IP");
  const hash =
    ip && VOTER_HASH_SALT ? await sha256(VOTER_HASH_SALT + "|" + ip) : null;
  const raw = await readText(c.req.raw, 16 * 1024);
  if (raw === null) return c.json({ error: "body_too_large" }, 413);
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return c.json({ error: "invalid_json" }, 400);
  }
  const parsed = action === "report" ? report.safeParse(body) : null;
  if (parsed && !parsed.success)
    return c.json({ error: "Invalid report" }, 400);
  if (!hash) return apiError(c, 503, "unavailable");
  if (TURNSTILE_SECRET_KEY) {
    const token = z
      .object({ turnstileToken: z.string().trim().min(1).max(2048) })
      .safeParse(body);
    if (!token.success) return c.json({ error: "Token required" }, 403);
    try {
      if (!(await verifyToken(TURNSTILE_SECRET_KEY, token.data.turnstileToken)))
        return c.json({ error: "Invalid token" }, 403);
    } catch {
      return apiError(c, 503, "verification_unavailable");
    }
  }
  const now = Date.now();
  const [, insert] = await DB.batch([
    DB.prepare("DELETE FROM action_log WHERE created_at<=?").bind(
      now - 3600000,
    ),
    DB.prepare(
      `INSERT INTO action_log SELECT ?,?,?
      WHERE (SELECT COUNT(*) FROM action_log WHERE voter_hash=? AND action=?) < ?`,
    ).bind(hash, action, now, hash, action, parsed ? 5 : 30),
  ]);
  if (!insert.meta.changes) return c.json({ error: "rate_limited" }, 429);
  if (parsed) {
    const saved = await DB.prepare(
      "INSERT INTO reports SELECT ?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM cluster_articles WHERE cluster_id=?)",
    )
      .bind(
        crypto.randomUUID(),
        id,
        parsed.data.reason,
        parsed.data.details ?? null,
        hash,
        Date.now(),
        id,
      )
      .run();
    if (!saved.meta.changes) return c.notFound();
    return c.json({ ok: true }, 201);
  }
  const result = await DB.prepare(
    "INSERT OR IGNORE INTO votes SELECT ?,?,? WHERE EXISTS (SELECT 1 FROM cluster_articles WHERE cluster_id=?)",
  )
    .bind(id, hash, Date.now(), id)
    .run();
  if (
    !result.meta.changes &&
    !(await DB.prepare(
      "SELECT 1 FROM votes WHERE cluster_id=? AND voter_hash=?",
    )
      .bind(id, hash)
      .first())
  )
    return c.notFound();
  return c.json({ ok: true, added: result.meta.changes > 0 });
});
export default {
  fetch: app.fetch,
  async scheduled(_event: ScheduledController, env: Env) {
    await runPipeline(env);
  },
} satisfies ExportedHandler<Env>;

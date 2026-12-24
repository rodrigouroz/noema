import { parseScope } from "./sources/scope";
import { readText } from "./read-text";
import { Hono, type Context } from "hono";
import { z } from "zod";
import type { Env } from "./env";
import { runPipeline } from "./pipeline/run";
import { sha256 } from "./pipeline/rss";
import { rankingSql } from "./ranking";
import { SOURCES, EXCLUDED_SOURCES } from "./sources/catalog";
import { SYNTHESIS_PROMPT_VERSION } from "./prompts/neutral-synthesis";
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
// RSS URLs are absolute HTTP(S). Strip the authority before matching so a
// nested segment or a query parameter cannot be mistaken for an edition.
function articleFilter(scope: string) {
  if (scope === "GLOBAL") return { sql: "1", params: [] };
  const params: string[] = [];
  const path = "substr(a.url, 8 + instr(substr(a.url, 9), '/'))";
  const cases = SOURCES.map(({ id, country, editions }) => {
    params.push(id);
    const rules = Object.entries(editions ?? {}).map(([segment, code]) => {
      params.push("/" + segment + "/%", code);
      return `WHEN replace(replace(${path}, '?', '/'), '#', '/') || '/' LIKE ? THEN ?`;
    });
    params.push(country);
    return rules.length
      ? `WHEN ? THEN CASE ${rules.join(" ")} ELSE ? END`
      : "WHEN ? THEN ?";
  });
  params.push(scope);
  return { sql: `CASE a.source_id ${cases.join(" ")} END = ?`, params };
}
const memberCount =
  "(SELECT count(*) FROM cluster_articles WHERE cluster_id=c.id)";
const publicColumns =
  "id,canonical_headline,source_count,votes_count,first_seen_at,updated_at,status";
app.get("/api/health", (c) => c.json({ ok: true }));
app.get("/api/sources", async (c) =>
  c.json({
    scope: parseScope(c.env.NOEMA_SCOPE),
    sources: SOURCES,
    excluded: EXCLUDED_SOURCES,
    promptVersion: SYNTHESIS_PROMPT_VERSION,
    latestRun: await c.env.DB.prepare(
      "SELECT * FROM pipeline_runs ORDER BY started_at DESC LIMIT 1",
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
  const mixed = scope === "GLOBAL" ? "0" : `count(*) < ${memberCount}`;
  const select = `WITH members AS (
    SELECT ca.cluster_id,a.source_id,s.name,a.title,
      row_number() OVER (PARTITION BY ca.cluster_id ORDER BY a.published_at DESC,a.id) AS position
    FROM clusters c JOIN cluster_articles ca ON ca.cluster_id=c.id
    JOIN articles a ON a.id=ca.article_id JOIN sources s ON s.id=a.source_id
    WHERE c.updated_at >= ? AND (${filter.sql})
  ), visible AS (
    SELECT c.rowid AS cluster_rowid,c.id,c.votes_count,c.first_seen_at,c.updated_at,
      CASE WHEN ${mixed} THEN 'pending' ELSE c.status END AS status,
      CASE WHEN ${mixed} THEN max(CASE WHEN position=1 THEN title END)
        ELSE c.canonical_headline END AS canonical_headline,
      CASE WHEN ${mixed} THEN NULL ELSE c.shared_facts_json END AS shared_facts_json,
      count(DISTINCT source_id) AS source_count,
      CASE WHEN ${mixed} THEN json_group_array(DISTINCT name)
        ELSE (SELECT json_group_array(DISTINCT s.name) FROM cluster_articles ca
          JOIN articles a ON a.id=ca.article_id JOIN sources s ON s.id=a.source_id
          WHERE ca.cluster_id=c.id) END AS sources
    FROM clusters c JOIN members ON members.cluster_id=c.id GROUP BY c.id
  ) SELECT ${publicColumns}, json_extract(shared_facts_json,'$[0].text') AS summary,
    sources FROM visible WHERE source_count `;
  const stmt =
    view === "few"
      // Preserve the feed index scan order for ties after grouping by ID.
      ? c.env.DB.prepare(
          select +
            "BETWEEN 1 AND 2 ORDER BY updated_at DESC,votes_count DESC,source_count ASC,cluster_rowid ASC LIMIT ?",
        ).bind(since, ...filter.params, limit)
      : c.env.DB.prepare(
          select + ">=3 ORDER BY " + rankingSql + ", id LIMIT ?",
        ).bind(since, ...filter.params, now, limit);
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
    `SELECT ${publicColumns},prompt_version,shared_facts_json,attributed_claims_json,
      ${memberCount} AS member_count FROM clusters c WHERE id=?`,
  )
    .bind(id)
    .first<
      Record<string, string | number | null> & {
        shared_facts_json: string;
        attributed_claims_json: string;
      }
    >();
  if (!row) return c.notFound();
  const { results } = await c.env.DB.prepare(
    `SELECT source_id,s.name,title,url,headline_tone,published_at FROM cluster_articles ca JOIN articles a ON a.id=ca.article_id JOIN sources s ON s.id=a.source_id WHERE cluster_id=? AND (${filter.sql}) ORDER BY published_at DESC,a.id`,
  )
    .bind(id, ...filter.params)
    .all<{ source_id: string; title: string }>();
  if (!results.length) return c.notFound();
  const mixed = scope !== "GLOBAL" && results.length !== row.member_count;
  return c.json({
    id: row.id,
    canonical_headline: mixed ? results[0].title : row.canonical_headline,
    source_count: new Set(results.map((a) => a.source_id)).size,
    votes_count: row.votes_count,
    first_seen_at: row.first_seen_at,
    updated_at: row.updated_at,
    status: mixed ? "pending" : row.status,
    prompt_version: row.prompt_version,
    sharedFacts: mixed ? [] : JSON.parse(row.shared_facts_json),
    attributedClaims: mixed ? [] : JSON.parse(row.attributed_claims_json),
    articles: results,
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

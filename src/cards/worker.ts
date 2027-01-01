import { ogImage } from "./og";
import { origin } from "./share";
import { detail, temaFeed } from "./temas";
import { runH7 } from "../clustering/worker";
import { datosProvincia } from "./pronostico";
import { datosHoy } from "./datos";
import { pipelineMetrics, logStage } from "../pipeline/metrics";
import type { Env } from "../env";
import { pollFeeds } from "../pipeline/feeds";
import { pipelineLease } from "../pipeline/lease";
import {
  detailHtml,
  documentHtml,
  renderFeed,
  type HtmlAnalyticsConfig,
} from "./render";
import { FIRST_LIMIT, period, selectedCategories, searchTerms } from "./search";
import { cardStore, servicioIds, type Cursor } from "./store";
import { dispatchStages } from "../pipeline/dispatcher";
import { CARD_GENERATE_STAGE } from "../pipeline/stages/cards";
import { CLUSTER_ASSIGN_STAGE } from "../pipeline/stages/cluster";
import { EMBED_STAGE } from "../pipeline/stages/embed";
import { STORY_MATERIALIZE_STAGE } from "../pipeline/story-writer";

export async function refresh(env: Env) {
  const { DB, AI, TAVILY_API_KEY } = env;
  const lease = pipelineLease(DB, crypto.randomUUID());
  if (!(await lease.acquire())) return { skipped: "lease" as const };
  try {
    const deadline = Date.now() + 90000;
    const stats = { ok: 0, failed: 0, fetched: 0, kept: 0 };
    try {
      await pollFeeds(
        lease,
        () => Date.now() < deadline,
        stats,
        [],
        "AR",
        TAVILY_API_KEY,
      );
    } finally {
      await lease.release();
    }
    const counts = { attempted: 0, ready: 0, invalid: 0, failed: 0 };
    if (!AI) {
      console.warn("RSS only: AI unavailable", stats);
      return { ai: "unavailable" as const, fetched: stats.fetched, ...counts };
    }
    const dispatch = await dispatchStages(env, {
      stages: [
        CARD_GENERATE_STAGE,
        EMBED_STAGE,
        CLUSTER_ASSIGN_STAGE,
        STORY_MATERIALIZE_STAGE,
      ],
      deadlineMs: deadline,
    });
    await runH7(env);
    const details = dispatch.byStage[CARD_GENERATE_STAGE]?.details ?? {};
    return {
      fetched: stats.fetched,
      attempted: Number(details.attempted ?? 0),
      ready: Number(details.ready ?? 0),
      invalid: Number(details.invalid ?? 0),
      failed: Number(details.failed ?? 0),
      dispatch,
    };
  } finally {
    await logStage(DB, "card");
  }
}

async function authorized(request: Request, token: string) {
  const header = request.headers.get("Authorization") ?? "";
  const prefix = "Bearer ";
  if (!header.startsWith(prefix)) return false;
  const encode = new TextEncoder();
  const digest = async (value: string) =>
    new Uint8Array(await crypto.subtle.digest("SHA-256", encode.encode(value)));
  const a = await digest(header.slice(prefix.length));
  const b = await digest(token);
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

function encodeCursor({ published_at, id }: Cursor) {
  return base64url(`${published_at}:${id}`);
}

function base64url(value: string) {
  return btoa(value)
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}

function decodeCursor(raw: string): Cursor | undefined {
  try {
    const match = /^(-?\d+):([!-~]+)$/.exec(
      atob(raw.replaceAll("-", "+").replaceAll("_", "/")),
    );
    if (!match) return;
    const cursor = { published_at: Number(match[1]), id: match[2] };
    if (
      Number.isSafeInteger(cursor.published_at) &&
      encodeCursor(cursor) === raw
    )
      return cursor;
  } catch {
    return;
  }
}

async function feed(
  db: D1Database,
  params: URLSearchParams,
  request: Request,
  home: boolean,
  analytics?: HtmlAnalyticsConfig,
  production: boolean = false,
  h7Enabled = false,
) {
  const fragment = !home && request.headers.get("X-Noema-Fragment") === "1";
  const headers = new Headers();
  if (!home)
    headers.set("Vary", "X-Noema-Fragment, X-Last-Day, X-Loaded-Count");
  const size = home ? String(FIRST_LIMIT) : (params.get("limit") ?? "100");
  const limit = Number(size);
  if (!/^\d+$/.test(size) || limit < 1 || limit > 100)
    return Response.json({ error: "Invalid limit" }, { status: 400, headers });
  const input = params.get("q") ?? "";
  const q = input.trim();
  const excluded = servicioIds(db);
  const store = cardStore(db, excluded);
  const available = store
    .categories()
    .then((cats) => cats.sort((a, b) => a.localeCompare(b, "es")));
  const requested = home
    ? params.has("cat")
      ? params.getAll("cat").join(",")
      : params.get("categoria")
    : params.get("categories");
  const legacy = !home && requested === null && params.get("category");
  const selected = legacy
    ? [legacy]
    : requested
      ? selectedCategories(requested, await available)
      : [];
  const periodo = period(params.get("periodo"));
  // Preserve bare cursors. A valid cursor from another selection starts at page one.
  const terms = searchTerms(q);
  const scope =
    selected.length || terms.length || periodo !== "todo"
      ? "." +
        base64url(
          encodeURIComponent(JSON.stringify([selected, periodo, terms])),
        )
      : "";
  const raw = home ? null : params.get("cursor");
  let cursor: Cursor | undefined;
  if (raw !== null) {
    const [position, filter, ...extra] = raw.split(".");
    const decoded = decodeCursor(position);
    if (
      !decoded ||
      extra.length ||
      (filter !== undefined && !/^[a-zA-Z0-9_-]+$/.test(filter))
    )
      return Response.json(
        { error: "Invalid cursor" },
        { status: 400, headers },
      );
    if (raw === position + scope) cursor = decoded;
  }
  const stories =
    h7Enabled && (home || fragment)
      ? await temaFeed(db, selected, periodo, terms, cursor?.id, limit)
      : undefined;
  const [page, categories, datos] = await Promise.all([
    stories
      ? {
          cards: [],
          next: stories.next
            ? {
                id: stories.next.id,
                published_at: stories.next.first_published_at,
              }
            : undefined,
          total: stories.total,
        }
      : store.page({ limit, cursor, categories: selected, periodo, q }),
    available,
    home ? excluded.then((ids) => datosHoy(db, ids)) : [],
  ]);
  const { cards, next, total } = page;
  const nextCursor = next ? encodeCursor(next) + scope : "";
  if (!home) {
    // Keep header bytes ASCII even for accented category names.
    headers.set(
      "X-Categories",
      JSON.stringify(categories).replace(
        /[^ -~]/g,
        (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"),
      ),
    );
    headers.set("X-Total-Count", String(total));
    if (next) headers.set("X-Next-Cursor", nextCursor);
    if (!fragment) return Response.json(cards, { headers });
  }
  const result = stories
    ? { html: stories.html, lastDay: "" }
    : renderFeed(
        {
          ...page,
          q,
          selected,
          periodo,
          next: nextCursor,
        },
        cursor ? request.headers : undefined,
      );
  headers.set("Content-Type", "text/html; charset=utf-8");
  if (home) {
    headers.set(
      "Cache-Control",
      "public, max-age=0, s-maxage=60, stale-while-revalidate=120",
    );
    return new Response(
      documentHtml(
        result.html,
        input,
        selected,
        periodo,
        categories,
        nextCursor,
        result.lastDay,
        stories ? undefined : analytics,
        production || h7Enabled ? origin + "/" : undefined,
        datos,
        production ? origin : new URL(request.url).origin,
      ),
      { headers },
    );
  }
  headers.set("X-Last-Day", result.lastDay);
  headers.set("X-Card-Count", String(stories?.count ?? cards.length));
  return new Response(result.html, { headers });
}

const PRODUCTION_HOST = "noema.ar";
const PRODUCTION_ROBOTS = `User-agent: *
Allow: /

Sitemap: https://${PRODUCTION_HOST}/sitemap.xml
`;
const NON_PRODUCTION_ROBOTS = `User-agent: *
Disallow: /
`;
const PRODUCTION_SITEMAP = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url>
    <loc>https://${PRODUCTION_HOST}/</loc>
  </url>
</urlset>
`;

function textResponse(body: string, contentType: string, head: boolean) {
  return new Response(head ? null : body, {
    headers: { "Content-Type": contentType },
  });
}

function withNoindex(response: Response) {
  const headers = new Headers(response.headers);
  headers.set("X-Robots-Tag", "noindex, nofollow");
  const nullBody =
    response.status === 101 ||
    response.status === 204 ||
    response.status === 205 ||
    response.status === 304;
  return new Response(nullBody ? null : response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

async function handle(
  request: Request,
  env: Env,
  production: boolean,
  ctx?: ExecutionContext,
) {
  const { pathname, searchParams } = new URL(request.url);
  if (
    (request.method === "GET" || request.method === "HEAD") &&
    (pathname === "/favicon.svg" || pathname === "/favicon.ico")
  ) {
    const icon =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="5" fill="#f8f7f2"/><text x="16" y="25" text-anchor="middle" font-family="serif" font-size="27" font-weight="bold" fill="#096453">N</text></svg>';
    return new Response(request.method === "HEAD" ? null : icon, {
      headers: {
        "content-type": "image/svg+xml",
        "cache-control": "public, max-age=86400",
      },
    });
  }
  const image = /^\/og\/(historia|hecho)\/([^/]+)\.png$/.exec(pathname);
  const match = image ?? /^\/(historia|hecho)\/([^/]+)\/?$/.exec(pathname);
  const head = request.method === "HEAD";
  const h7Enabled =
    env.H7_STAGE === (production ? "noema-db" : "noema-preview-db");
  if (h7Enabled && match && (request.method === "GET" || head)) {
    let id: string;
    try {
      id = decodeURIComponent(match[2]);
    } catch {
      return new Response(null, { status: 400 });
    }
    const page = await detail(env.DB, match[1], id);
    if (!page)
      return new Response(null, {
        status: 404,
        headers: image ? { "Cache-Control": "public, max-age=60" } : undefined,
      });
    if (page.redirect)
      return Response.redirect(
        new URL(image ? page.preview.image : page.redirect, request.url),
        302,
      );
    if (image) {
      const response = await ogImage(
        page.preview,
        searchParams.get("v"),
        env.ASSETS!,
        ctx,
      );
      return head ? new Response(null, response) : response;
    }
    return textResponse(
      head
        ? ""
        : detailHtml(
            await page.html(),
            page.preview,
            production ? origin : new URL(request.url).origin,
          ),
      "text/html; charset=utf-8",
      head,
    );
  }
  if (request.method === "GET" && pathname === "/api/datos-provincia")
    return datosProvincia(request);
  if (
    (request.method === "GET" || request.method === "HEAD") &&
    pathname === "/robots.txt"
  ) {
    return textResponse(
      production ? PRODUCTION_ROBOTS : NON_PRODUCTION_ROBOTS,
      "text/plain; charset=utf-8",
      request.method === "HEAD",
    );
  }
  if (
    (request.method === "GET" || request.method === "HEAD") &&
    pathname === "/sitemap.xml"
  ) {
    return production
      ? textResponse(
          PRODUCTION_SITEMAP,
          "application/xml; charset=utf-8",
          request.method === "HEAD",
        )
      : new Response(null, { status: 404 });
  }
  if (
    (request.method === "GET" ||
      (request.method === "HEAD" && pathname === "/")) &&
    (pathname === "/" || pathname === "/api/cards")
  ) {
    const analytics: HtmlAnalyticsConfig | undefined =
      env.POSTHOG_KEY && env.POSTHOG_HOST
        ? {
            key: env.POSTHOG_KEY,
            host: env.POSTHOG_HOST,
            environment: production ? "production" : "staging",
          }
        : undefined;
    const response = await feed(
      env.DB,
      searchParams,
      request,
      pathname === "/",
      analytics,
      production,
      h7Enabled,
    );
    return request.method === "HEAD"
      ? new Response(null, {
          status: response.status,
          statusText: response.statusText,
          headers: response.headers,
        })
      : response;
  }
  if (
    (request.method === "GET" && pathname === "/api/ops/metrics") ||
    (request.method === "POST" &&
      ["/api/refresh", "/api/shadow-cluster"].includes(pathname))
  ) {
    if (!env.REFRESH_TOKEN) return new Response(null, { status: 404 });
    if (!(await authorized(request, env.REFRESH_TOKEN)))
      return new Response(null, { status: 401 });
    if (pathname === "/api/ops/metrics")
      return Response.json(await pipelineMetrics(env.DB), {
        headers: { "Cache-Control": "no-store" },
      });
    if (pathname === "/api/refresh") return Response.json(await refresh(env));
    try {
      const result = await dispatchStages(env, {
        stages: [EMBED_STAGE, CLUSTER_ASSIGN_STAGE, STORY_MATERIALIZE_STAGE],
      });
      await runH7(env);
      const skipped =
        result.byStage[CLUSTER_ASSIGN_STAGE]?.skipped ??
        result.byStage[EMBED_STAGE]?.skipped;
      return Response.json(skipped ? { skipped, ...result } : result);
    } finally {
      await logStage(env.DB, "shadow");
    }
  }
  if (env.ASSETS) return env.ASSETS.fetch(request);
  return new Response(null, { status: 404 });
}

export const CARD_REFRESH_CRONS = new Set(["*/3 * * * *"]);

export const SHADOW_CLUSTER_CRONS = new Set([
  "1-59/3 * * * *",
  "2-59/3 * * * *",
]);

export default {
  async fetch(request: Request, env: Env, ctx?: ExecutionContext) {
    const url = new URL(request.url);
    const hostname = url.hostname.toLowerCase();
    if (
      hostname === "noema.rodrigouroz.com" &&
      (request.method === "GET" || request.method === "HEAD")
    ) {
      return Response.redirect(
        `https://${PRODUCTION_HOST}${url.pathname}${url.search}`,
        301,
      );
    }
    const production = hostname === PRODUCTION_HOST;
    const response = await handle(request, env, production, ctx);
    return production ? response : withNoindex(response);
  },
  async scheduled(event: ScheduledController, env: Env) {
    if (SHADOW_CLUSTER_CRONS.has(event.cron)) {
      try {
        await dispatchStages(env, {
          stages: [
            CARD_GENERATE_STAGE,
            EMBED_STAGE,
            CLUSTER_ASSIGN_STAGE,
            STORY_MATERIALIZE_STAGE,
          ],
        });
        await runH7(env);
      } catch (error) {
        console.error("Shadow clustering failed", {
          error: error instanceof Error ? error.message : String(error),
        });
      } finally {
        await logStage(env.DB, "shadow");
      }
      return;
    }
    if (CARD_REFRESH_CRONS.has(event.cron)) {
      await refresh(env);
      return;
    }
    console.warn("Ignoring unknown cron trigger", { cron: event.cron });
  },
};

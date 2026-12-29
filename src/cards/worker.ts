import type { Env } from "../env";
import { within } from "../pipeline/deadline";
import { pollFeeds } from "../pipeline/feeds";
import { pipelineLease } from "../pipeline/lease";
import { parseCard } from "./card";
import { generate, inputFor, version } from "./model";
import { cardStore, type Cursor } from "./store";

export async function refresh({ DB, AI, TAVILY_API_KEY }: Env) {
  const lease = pipelineLease(DB, crypto.randomUUID());
  if (!(await lease.acquire())) return { skipped: "lease" as const };
  try {
    const deadline = Date.now() + 90000;
    const stats = { ok: 0, failed: 0, fetched: 0, kept: 0 };
    await pollFeeds(
      lease,
      () => Date.now() < deadline,
      stats,
      [],
      "AR",
      TAVILY_API_KEY,
    );
    const counts = { attempted: 0, ready: 0, invalid: 0, failed: 0 };
    if (!AI) {
      console.warn("RSS only: AI unavailable", stats);
      return { ai: "unavailable" as const, fetched: stats.fetched, ...counts };
    }
    const store = cardStore(DB);
    for (const article of await store.pending()) {
      if (deadline - Date.now() < 15000) break;
      const input = inputFor(article);
      if (!(await store.reserve(article.id, version))) continue;
      counts.attempted++;
      let output;
      try {
        output = await within(deadline, 15000, (signal) =>
          generate(AI, input, signal),
        );
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.error("Card inference failed", {
          article_id: article.id,
          error: message.slice(0, 200),
        });
        await store.finish(article.id, "failed");
        counts.failed++;
        continue;
      }
      const card = parseCard(output);
      await store.finish(article.id, card ?? "invalid");
      if (card) counts.ready++;
      else counts.invalid++;
    }
    return { fetched: stats.fetched, ...counts };
  } finally {
    await lease.release();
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
  return btoa(`${published_at}:${id}`)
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

async function feed(db: D1Database, params: URLSearchParams) {
  const size = params.get("limit") ?? "100";
  const limit = Number(size);
  if (!/^\d+$/.test(size) || limit < 1 || limit > 100)
    return Response.json({ error: "Invalid limit" }, { status: 400 });
  const raw = params.get("cursor");
  const cursor = raw === null ? undefined : decodeCursor(raw);
  if (raw !== null && !cursor)
    return Response.json({ error: "Invalid cursor" }, { status: 400 });

  const category = params.get("category") ?? "";
  const q = params.get("q") ?? "";
  const store = cardStore(db);
  const [{ cards, next, total }, counts] = await Promise.all([
    store.page({ limit, cursor, category, q }),
    store.categoryCounts(),
  ]);
  const categories = counts
    .map((row) => row.category)
    .filter((c): c is string => c !== null);
  const resolvedTotal =
    total !== undefined
      ? total
      : category
        ? (counts.find((row) => row.category === category)?.count ?? 0)
        : counts.reduce((sum, row) => sum + row.count, 0);
  // Keep header bytes ASCII even for accented category names.
  const headers = new Headers();
  headers.set(
    "X-Categories",
    JSON.stringify(categories).replace(
      /[^ -~]/g,
      (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"),
    ),
  );
  headers.set("X-Total-Count", String(resolvedTotal));
  if (next) headers.set("X-Next-Cursor", encodeCursor(next));
  return Response.json(cards, { headers });
}

export default {
  async fetch(request: Request, env: Env) {
    const { pathname, searchParams } = new URL(request.url);
    if (request.method === "GET" && pathname === "/api/cards")
      return feed(env.DB, searchParams);
    if (request.method === "POST" && pathname === "/api/refresh") {
      if (!env.REFRESH_TOKEN) return new Response(null, { status: 404 });
      if (!(await authorized(request, env.REFRESH_TOKEN)))
        return new Response(null, { status: 401 });
      return Response.json(await refresh(env));
    }
    return new Response(null, { status: 404 });
  },
  async scheduled(_event: ScheduledController, env: Env) {
    await refresh(env);
  },
};

import type { Env } from "../env";
import { within } from "../pipeline/deadline";
import { pollFeeds } from "../pipeline/feeds";
import { pipelineLease } from "../pipeline/lease";
import { parseCard } from "./card";
import { generate, inputFor, version } from "./model";
import { cardStore } from "./store";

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
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", encode.encode(value)),
    );
  const a = await digest(header.slice(prefix.length));
  const b = await digest(token);
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

export default {
  async fetch(request: Request, env: Env) {
    const { pathname } = new URL(request.url);
    if (request.method === "GET" && pathname === "/api/cards")
      return Response.json(await cardStore(env.DB).latest());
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

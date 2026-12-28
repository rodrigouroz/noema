import type { Env } from "../env";
import { within } from "../pipeline/deadline";
import { pollFeeds } from "../pipeline/feeds";
import { pipelineLease } from "../pipeline/lease";
import { parseCard } from "./card";
import { generate, inputFor, version } from "./model";
import { cardStore } from "./store";

export async function refresh({ DB, AI }: Env) {
  const lease = pipelineLease(DB, crypto.randomUUID());
  if (!(await lease.acquire())) return;
  try {
    const deadline = Date.now() + 90000;
    const stats = { ok: 0, failed: 0, fetched: 0, kept: 0 };
    await pollFeeds(lease, () => Date.now() < deadline, stats, [], "AR");
    if (!AI) {
      console.warn("RSS only: AI unavailable", stats);
      return;
    }
    const store = cardStore(DB);
    for (const article of await store.pending()) {
      if (Date.now() >= deadline) break;
      const input = inputFor(article);
      if (!(await store.reserve(article.id, version))) continue;
      let output;
      try {
        output = await within(deadline, 15000, (signal) =>
          generate(AI, input, signal),
        );
      } catch {
        await store.finish(article.id, "failed");
        continue;
      }
      const card = parseCard(output);
      await store.finish(article.id, card ?? "invalid");
    }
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
      await refresh(env);
      return Response.json({ ok: true });
    }
    return new Response(null, { status: 404 });
  },
  async scheduled(_event: ScheduledController, env: Env) {
    await refresh(env);
  },
};

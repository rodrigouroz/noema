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
      const card = parseCard(output, input.text);
      await store.finish(article.id, card ?? "invalid");
    }
  } finally {
    await lease.release();
  }
}

export default {
  async fetch(request: Request, env: Env) {
    if (
      request.method === "GET" &&
      new URL(request.url).pathname === "/api/cards"
    )
      return Response.json(await cardStore(env.DB).latest());
    return new Response(null, { status: 404 });
  },
  async scheduled(_event: ScheduledController, env: Env) {
    await refresh(env);
  },
};

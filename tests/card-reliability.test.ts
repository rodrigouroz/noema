import { readFileSync } from "node:fs";
import { getPlatformProxy } from "wrangler";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { upgradeSchema } from "./migrations";
import {
  cardStore,
  CARD_STARTED_STALE_MS,
  MAX_CARD_RETRY_ATTEMPTS,
} from "../src/cards/store";
import { parseCard } from "../src/cards/card";
import { model as cardModel } from "../src/cards/model";
import { PER_MODEL_AI_LIMITS, reserveAiSlot } from "../src/pipeline/ai-limiter";
import { EMBEDDING_MODEL } from "../src/shadow-cluster/types";
import worker, { refresh } from "../src/cards/worker";

let DB: D1Database;
let dispose: () => Promise<void>;
let store: ReturnType<typeof cardStore>;
const now = Date.now();
const card = parseCard({
  neutral_headline: "El Congreso aprobó el proyecto",
  facts: ["La votación terminó hoy."],
  attributions: [],
  entities: ["Congreso"],
  category: "Política",
  scope: "argentina",
  canonical_event_date: null,
  date_precision: "unknown",
})!;

beforeAll(async () => {
  const proxy = await getPlatformProxy<{ DB: D1Database }>({
    persist: false,
    configPath: "wrangler.phase1.toml",
  });
  DB = proxy.env.DB;
  dispose = proxy.dispose;
  for (const sql of readFileSync("migrations/0001_init.sql", "utf8")
    .trim()
    .split(/;\n(?=CREATE)/))
    await DB.prepare(sql).run();
  await upgradeSchema(DB);
  store = cardStore(DB);
  await DB.prepare(
    "INSERT INTO sources(id,name,domain,feed_urls_json,poll_interval_minutes,paywall_excerpt_only,enabled) VALUES('s','S','example.org','[]',60,0,1)",
  ).run();
});
afterAll(async () => dispose());
beforeEach(async () => {
  await DB.batch(
    [
      "stage_jobs",
      "article_cards",
      "articles",
      "card_ai_requests",
      "card_ai_history",
      "shadow_ai_requests",
      "ai_rate_requests",
      "ai_rate_history",
    ].map((table) => DB.prepare(`DELETE FROM ${table}`)),
  );
  await seed("a");
});
async function seed(id: string) {
  await DB.prepare(
    "INSERT INTO articles(id,source_id,url,normalized_url,url_hash,title,published_at,fetched_at) VALUES(?,'s',?,?,?,'Nota',?,?)",
  )
    .bind(id, id, id, id, now - 1000, now)
    .run();
}
const row = () =>
  DB.prepare("SELECT * FROM article_cards WHERE article_id='a'").first();

it("backs off 5, 15 and 45 minutes and exhausts the third failure", async () => {
  expect(MAX_CARD_RETRY_ATTEMPTS).toBe(3);
  let time = now;
  for (const [i, minutes] of [5, 15, 45].entries()) {
    const token = crypto.randomUUID();
    expect(await store.pending(time)).toHaveLength(1);
    expect(await store.reserve("a", "v", token, time)).toBe(true);
    expect(
      await store.finish("a", "failed", token, time, "x".repeat(220)),
    ).toBe(true);
    const due = time + minutes * 60000;
    expect(await row()).toMatchObject({
      attempts: i + 1,
      status: "failed",
      claim_token: null,
      last_error: "x".repeat(200),
      updated_at: time,
      next_retry_at: due,
    });
    expect(await store.pending(due - 1)).toHaveLength(0);
    expect(await store.reserve("a", "v", "early", due - 1)).toBe(false);
    time = due;
  }
  expect(await store.pending(time)).toHaveLength(0);
  expect(await store.reserve("a", "v", "fourth", time)).toBe(false);
});

it("reclaims only stale starts and fences late failures and successes", async () => {
  const stale = now + CARD_STARTED_STALE_MS;
  expect(await store.reserve("a", "v", "old", now)).toBe(true);
  expect(await store.pending(stale - 1)).toHaveLength(0);
  expect(await store.reserve("a", "v", "early", stale - 1)).toBe(false);
  expect(await store.pending(stale)).toHaveLength(1);
  expect(await store.reserve("a", "v2", "new", stale)).toBe(true);
  expect(await store.finish("a", card, "old", stale)).toBe(false);
  expect(await row()).toMatchObject({
    claim_token: "new",
    version: "v2",
    started_at: stale,
    attempts: 0,
  });
  expect(await store.finish("a", card, "new", stale)).toBe(true);
  expect(await store.finish("a", "failed", "old", stale)).toBe(false);
  expect(await row()).toMatchObject({
    status: "ready",
    claim_token: null,
    last_error: null,
  });
  expect(await store.reserve("a", "v", "again", stale + 600000)).toBe(false);
});

it("stops refresh at the unified DeepSeek cap without claiming or failing another article", async () => {
  vi.stubGlobal(
    "fetch",
    async () => new Response("<rss><channel></channel></rss>"),
  );
  const run = vi.fn(async () => ({ response: "{}" }));
  expect(PER_MODEL_AI_LIMITS[cardModel].totalCap).toBe(18);
  // Saturated bge-m3 background slots must not block live card generation.
  for (let i = 0; i < 60; i++) {
    expect(
      await reserveAiSlot(DB, { model: EMBEDDING_MODEL, lane: "background" }),
    ).toBe(true);
  }
  const slots = await Promise.all(
    Array.from({ length: 22 }, () =>
      reserveAiSlot(DB, { model: cardModel, lane: "live" }),
    ),
  );
  expect(slots.filter(Boolean)).toHaveLength(18);
  const env = { DB, AI: { run } as unknown as Ai };
  expect(await refresh(env)).toMatchObject({ attempted: 0, failed: 0 });
  expect(run).not.toHaveBeenCalled();
  expect(await row()).toBeNull();
  await DB.batch([
    DB.prepare(
      "UPDATE ai_rate_requests SET created_at=created_at-61000 WHERE id=(SELECT min(id) FROM ai_rate_requests WHERE model=?)",
    ).bind(cardModel),
    DB.prepare(
      "UPDATE stage_jobs SET next_retry_at=next_retry_at-61000 WHERE stage='card_generate'",
    ),
  ]);
  expect(await refresh(env)).toMatchObject({ attempted: 1, invalid: 1 });
  expect(run).toHaveBeenCalledTimes(1);
  expect(await store.pending(now + 600000)).toHaveLength(0);
  expect(await store.reserve("a", "v", "again", now + 600000)).toBe(false);
});

it("authenticates metrics and preserves hourly counts through pruning", async () => {
  const get = (token?: string, auth = "") =>
    worker.fetch(
      new Request("http://localhost/api/ops/metrics", {
        headers: { Authorization: auth },
      }),
      { DB, REFRESH_TOKEN: token },
    );
  expect((await get()).status).toBe(404);
  expect((await get("secret")).status).toBe(401);
  expect((await get("secret", "Bearer wrong")).status).toBe(401);
  await store.reserve("a", "v", "old", now - CARD_STARTED_STALE_MS);
  await seed("b");
  await store.reserve("b", "v", "new", now);
  await store.finish("b", card, "new", now);
  await DB.batch([
    DB.prepare(
      "INSERT INTO card_ai_requests(created_at) VALUES(?),(?),(?)",
    ).bind(now, now - 180000, now - 4000000),
    DB.prepare(
      "INSERT INTO shadow_ai_requests(kind,created_at) VALUES('embed',?),('judge',?),('judge',?)",
    ).bind(now, now, now - 180000),
  ]);
  await store.pruneRequests();
  expect(
    await DB.prepare("SELECT count(*) AS n FROM card_ai_requests").first("n"),
  ).toBe(1);
  const res = await get("secret", "Bearer secret");
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({
    stories: { pending_jobs: 0, dirty_clusters: 0, materialized_live: 0, dlq_jobs: 0 },
    stage_jobs: {
      card_generate: { pending: 0, leased: 0, done: 0, dlq: 0, oldest_pending_age_ms: 0 },
      embed: { pending: 0, leased: 0, done: 0, dlq: 0, oldest_pending_age_ms: 0 },
      cluster_assign: { pending: 0, leased: 0, done: 0, dlq: 0, oldest_pending_age_ms: 0 },
      story_materialize: { pending: 0, leased: 0, done: 0, dlq: 0, oldest_pending_age_ms: 0 },
    },
    card: {
      pending_count: 1,
      oldest_pending_age_ms: expect.any(Number),
      stuck_started_count: 1,
      retrying_count: 0,
      exhausted_failed_count: 0,
      invalid_count: 0,
      ready_count: 1,
      ai_calls_last_1m: 1,
      ai_calls_last_1h: 2,
    },
    shadow: {
      pending_count: 1,
      oldest_pending_age_ms: expect.any(Number),
      embedded_count: 0,
      assigned_count: 0,
      retrying_count: 0,
      exhausted_failed_count: 0,
      ai_embed_calls_last_1m: 1,
      ai_judge_calls_last_1m: 1,
      ai_calls_last_1h: 3,
      judge_used_24h: 0,
    },
  });
});

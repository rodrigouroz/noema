import { getPlatformProxy } from "wrangler";
import { readFileSync } from "node:fs";
import { beforeAll, afterAll, it, expect, vi } from "vitest";
import worker from "../src";
import type { Env } from "../src/env";
import { runPipeline } from "../src/pipeline/run";
import { SOURCES } from "../src/sources/catalog";
let dispose: () => Promise<void>;
let env: Env;
const urls = SOURCES.slice(0, 3).map((s) => "https://" + s.domain + "/story");
const articles = urls.map(
  (url) =>
    "<item><title>El Senado aprueba la reforma tributaria</title><link>" +
    url +
    "</link></item>",
);
beforeAll(async () => {
  const proxy = await getPlatformProxy<Env>({ persist: false });
  dispose = proxy.dispose;
  const { DB } = proxy.env;
  env = { DB, VOTER_HASH_SALT: crypto.randomUUID() };
  const schema = readFileSync("migrations/0001_init.sql", "utf8");
  for (const statement of schema.trim().split(/;\n(?=CREATE)/))
    await DB.prepare(statement).run();
});
afterAll(() => dispose());
function api(path: string, body?: unknown) {
  return worker.fetch(
    new Request("https://example.org/api/" + path, {
      method: body === undefined ? "GET" : "POST",
      headers: { "CF-Connecting-IP": "192.0.2.1" },
      body: JSON.stringify(body),
    }),
    env,
  );
}
it("serves health", async () =>
  expect(await (await api("health")).json()).toEqual({ ok: true }));
const fetcher = vi.fn(async (url: string) => {
  const i = SOURCES.findIndex((s) => s.feedUrls.includes(url));
  const item =
    i === 3
      ? "<item><title>Reunión diplomática internacional</title><link>https://tn.com.ar/otra</link></item>"
      : (articles[i] ?? "");
  return new Response("<rss><channel>" + item + "</channel></rss>");
});
const run = vi.fn(async (_model: string, { prompt }: { prompt: string }) => ({
  response: prompt.includes("AP/Reuters")
    ? JSON.stringify({
        headline: "Reforma",
        sharedFacts: [{ text: "Aprobada", urls }],
        attributedClaims: [],
        tones: urls.map((url) => ({ url, tone: "critico" })),
      })
    : '{"isHardNews":"yes","isLoadedHeadline":"no"}',
}));
beforeAll(async () => {
  vi.stubGlobal("fetch", fetcher);
  try {
    await worker.scheduled({} as ScheduledController, {
      ...env,
      AI: { run } as unknown as Ai,
    });
  } finally {
    vi.unstubAllGlobals();
  }
});
it("runs cron, deduplicates, groups distinct outlets, synthesizes and respects polling", async () => {
  vi.stubGlobal("fetch", fetcher);
  const aiEnv = { ...env, AI: { run } as unknown as Ai };
  expect(fetcher).toHaveBeenCalledTimes(23);
  expect(
    await env.DB.prepare("SELECT * FROM pipeline_runs").first(),
  ).toMatchObject({
    status: "ok",
    kept_count: 4,
    clustered_count: 4,
    synthesized_count: 1,
  });
  await runPipeline(aiEnv, Date.now() + 60000);
  expect(fetcher).toHaveBeenCalledTimes(23);
  expect(run).toHaveBeenCalledTimes(5);
});
it("exposes sources and stats", async () => {
  const data = await (await api("sources")).json<any>();
  expect(data.sources).toHaveLength(14);
  expect(data.excluded).toHaveLength(3);
  expect(data.latestRun.status).toBe("ok");
  expect(data.promptVersion).toBe("v1.0.0");
});
it("separates feeds and returns attributed detail", async () => {
  const { stories } = await (await api("stories")).json<any>();
  expect(stories).toMatchObject([
    { source_count: 3, canonical_headline: "Reforma" },
  ]);
  expect(await (await api("stories?view=few")).json()).toMatchObject({
    stories: [{ source_count: 1 }],
  });
  expect((await api("stories?limit=-2")).status).toBe(400);
  expect((await api("stories/missing")).status).toBe(404);
  const story = await (await api("stories/" + stories[0].id)).json<any>();
  expect(story.sharedFacts[0].urls.sort()).toEqual([...urls].sort());
  expect(story.articles).toHaveLength(3);
  expect(story.articles[0].headline_tone).toBe("critico");
});
it("counts one vote per voter and enforces Turnstile", async () => {
  const id = await env.DB.prepare("SELECT id FROM clusters LIMIT 1").first(
    "id",
  );
  const path = "stories/" + id + "/vote";
  for (const added of [true, false])
    expect(await (await api(path, {})).json()).toEqual({ ok: true, added });
  expect(
    await env.DB.prepare("SELECT votes_count FROM clusters WHERE id=?")
      .bind(id)
      .first("votes_count"),
  ).toBe(1);
  env.TURNSTILE_SECRET_KEY = crypto.randomUUID();
  expect((await api(path, {})).status).toBe(403);
  vi.stubGlobal("fetch", async () => Response.json({ success: false }));
  expect((await api(path, { turnstileToken: "invalid" })).status).toBe(403);
  delete env.TURNSTILE_SECRET_KEY;
});
it("validates and stores reports", async () => {
  const path =
    "stories/" +
    (await env.DB.prepare("SELECT id FROM clusters LIMIT 1").first("id")) +
    "/report";
  expect((await api(path, { reason: "spam" })).status).toBe(400);
  expect(
    (await api(path, { reason: "error", details: "x".repeat(501) })).status,
  ).toBe(400);
  for (const reason of ["misleading", "duplicate", "error"])
    expect((await api(path, { reason })).status).toBe(201);
  expect(
    await env.DB.prepare("SELECT count(*) FROM reports").first("count(*)"),
  ).toBe(3);
});

import { tavilyResponse } from "./tavily-mock";
import { upgradeSchema } from "./migrations";
import { generateEdition } from "./editorial-mock";
import {
  EDITORIAL,
  SYNTHESIS_PROMPT_VERSION,
} from "../src/prompts/neutral-synthesis";
import { fakeVectorize } from "./vectorize";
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
  (url, i) =>
    "<item><title>El Senado aprueba la reforma tributaria " +
    (i + 1) +
    "</title><description>La reforma tributaria modifica el sistema de impuestos a las empresas del sector " +
    (i + 1) +
    "</description><link>" +
    url +
    "</link></item>",
);
beforeAll(async () => {
  const proxy = await getPlatformProxy<Env>({ persist: false });
  dispose = proxy.dispose;
  const { DB } = proxy.env;
  env = { DB, TAVILY_API_KEY: "test", VOTER_HASH_SALT: crypto.randomUUID() };
  const schema = readFileSync("migrations/0001_init.sql", "utf8");
  for (const statement of schema.trim().split(/;\n(?=CREATE)/))
    await DB.prepare(statement).run();
  await upgradeSchema(DB);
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
const fetcher = vi.fn(async (url: string, init: RequestInit) => {
  if (url === "https://api.tavily.com/extract")
    return tavilyResponse(
      init,
      `<![CDATA[El Senado aprueba la reforma tributaria 3]]>${urls[2]}${new Date().toUTCString().replace("GMT", "+0000")}La reforma tributaria modifica el sistema de impuestos a las empresas del sector 3`,
    );
  const i = SOURCES.findIndex((s) => s.feedUrls.includes(url));
  const item =
    i === 3
      ? "<item><title>Reunión diplomática internacional</title><link>https://tn.com.ar/otra</link></item>"
      : (articles[i] ?? "");
  return new Response("<rss><channel>" + item + "</channel></rss>");
});
const run = vi.fn(
  async (
    _model: string,
    input: { max_tokens?: number; max_completion_tokens?: number },
  ) =>
    input.max_tokens === 80
      ? { response: { isHardNews: true, isLoadedHeadline: false } }
      : generateEdition(
          input,
          3,
          "Reforma tributaria aprobada",
          "El Senado aprueba la reforma tributaria.",
          1,
        ),
);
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
  expect(fetcher).toHaveBeenCalledTimes(21);
  expect(
    await env.DB.prepare("SELECT * FROM pipeline_runs").first(),
  ).toMatchObject({
    status: "ok",
    kept_count: 4,
    clustered_count: 4,
    synthesized_count: 1,
  });
  await runPipeline(aiEnv, Date.now() + 60000);
  expect(fetcher).toHaveBeenCalledTimes(21);
  expect(run).toHaveBeenCalledTimes(13);
  expect(run).toHaveBeenCalledWith(
    EDITORIAL.reviewer,
    expect.objectContaining({
      max_completion_tokens: EDITORIAL.reviewTokens,
      temperature: 0,
      messages: expect.any(Array),
    }),
    expect.objectContaining({ signal: expect.anything() }),
  );
});
it("exposes sources and stats", async () => {
  const data = await (await api("sources")).json<any>();
  expect(data.sources).toHaveLength(14);
  expect(data.excluded).toHaveLength(3);
  expect(data.latestRun.status).toBe("ok");
  expect(data.latestRun).not.toHaveProperty("id");
  expect(data.latestRun).not.toHaveProperty("error_message");
  expect(data.latestRun.synthesized_count).toBe(0);
  expect(data.promptVersion).toBe(SYNTHESIS_PROMPT_VERSION);
});
it("separates feeds and returns attributed detail", async () => {
  const { stories } = await (await api("stories")).json<any>();
  expect(stories).toMatchObject([
    {
      source_count: 3,
      canonical_headline: "Reforma tributaria aprobada",
      summary: "El Senado aprueba la reforma tributaria.",
      sources: expect.arrayContaining(["Clarín", "La Nación", "Infobae AR"]),
    },
  ]);
  expect(await (await api("stories?view=few")).json()).toMatchObject({
    stories: [{ source_count: 1 }],
  });
  expect((await api("stories?limit=-2")).status).toBe(400);
  expect((await api("stories/missing")).status).toBe(404);
  const story = await (await api("stories/" + stories[0].id)).json<any>();
  expect(stories[0]).not.toHaveProperty("revision");
  expect(story).not.toHaveProperty("revision");
  expect(story.sharedFacts[0].urls).toHaveLength(2);
  expect(urls).toEqual(expect.arrayContaining(story.sharedFacts[0].urls));
  expect(story.articles).toHaveLength(3);
  expect(story.articles[0]).toMatchObject({
    headline_tone: "cifras",
    focus: "Destaca la aprobación.",
  });
  expect(story.sharedFacts[0].evidence).toHaveLength(2);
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

async function postPath(action: string) {
  const id = await env.DB.prepare("SELECT id FROM clusters LIMIT 1").first(
    "id",
  );
  return "https://example.org/api/stories/" + id + "/" + action;
}
it.each(["vote", "report"])("guards %s requests", async (action) => {
  const url = await postPath(action);
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const body = JSON.stringify({ reason: "error", turnstileToken: "test" });
  const post = (raw: string, bindings = env, ip = "192.0.2.2") =>
    worker.fetch(
      new Request(url, {
        method: "POST",
        headers: ip ? { "CF-Connecting-IP": ip } : {},
        body: raw,
      }),
      bindings,
    );
  expect((await post("{")).status).toBe(400);
  expect((await post(JSON.stringify("á".repeat(8192)))).status).toBe(413);
  expect((await post(body, { DB: env.DB })).status).toBe(503);
  expect((await post(body, env, "")).status).toBe(503);
  const protectedEnv = { ...env, TURNSTILE_SECRET_KEY: "secret" };
  expect((await post('{"reason":"error"}', protectedEnv)).status).toBe(403);
  const verify = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ success: false }))
    .mockRejectedValueOnce(Error("offline"))
    .mockResolvedValueOnce(new Response(null, { status: 502 }))
    .mockResolvedValueOnce(Response.json({ success: true }));
  vi.stubGlobal("fetch", verify);
  for (const status of [403, 503, 503, action === "vote" ? 200 : 201])
    expect((await post(body, protectedEnv)).status).toBe(status);
  expect(log.mock.calls.map(([line]) => JSON.parse(line))).toMatchObject(
    [
      "unavailable",
      "unavailable",
      "verification_unavailable",
      "verification_unavailable",
    ].map((error) => ({
      event: "api_error",
      status: 503,
      method: "POST",
      error,
    })),
  );
});
it.each([
  ["vote", 30, 200],
  ["report", 5, 201],
] as const)(
  "limits %s requests per voter for one hour",
  async (action, limit, status) => {
    const url = await postPath(action);
    const post = () =>
      worker.fetch(
        new Request(url, {
          method: "POST",
          headers: { "CF-Connecting-IP": "192.0.2.3" },
          body: '{"reason":"error"}',
        }),
        env,
      );
    for (let i = 0; i < limit; i++) expect((await post()).status).toBe(status);
    expect((await post()).status).toBe(429);
    await env.DB.prepare("UPDATE action_log SET created_at=0 WHERE action=?")
      .bind(action)
      .run();
    expect((await post()).status).toBe(status);
  },
);
it("hides unexpected database errors", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const res = await worker.fetch(
    new Request("https://example.org/api/stories"),
    {
      DB: {
        prepare() {
          throw Error("private");
        },
      } as unknown as D1Database,
    },
  );
  expect(res.status).toBe(500);
  expect(log).toHaveBeenCalledTimes(1);
  expect(JSON.parse(log.mock.calls[0][0])).toMatchObject({
    event: "api_error",
    status: 500,
    error: "Error",
  });
  expect(await res.json()).toEqual({ error: "internal_error" });
});
it("retries only unindexed articles without reassigning them", async () => {
  vi.stubGlobal("fetch", fetcher);
  const { upsert, VECTORIZE, query } = fakeVectorize();
  query.mockResolvedValue({ matches: [] });
  upsert.mockRejectedValueOnce(Error("offline"));
  const bindings = {
    ...env,
    AI: {
      run: async (_: string, { text }: { text: string[] }) => ({
        data: text.map((t) => (t.includes("diplomática") ? [0, 1] : [1, 0])),
      }),
    } as unknown as Ai,
    VECTORIZE,
  };
  const pending = () =>
    env.DB.prepare(
      "SELECT COUNT(*) AS n FROM articles WHERE vector_indexed=0",
    ).first("n");
  expect(await pending()).toBe(4);
  await runPipeline(bindings);
  expect(await pending()).toBe(1);
  await runPipeline(bindings);
  expect(await pending()).toBe(0);
  // Four initial attempts, one retry, then three replay refreshes.
  expect(upsert).toHaveBeenCalledTimes(8);
  expect(upsert.mock.calls[4][0][0].id).toBe(upsert.mock.calls[0][0][0].id);
});
it("discards stale synthesis and tones after a concurrent membership change", async () => {
  vi.stubGlobal("fetch", fetcher);
  const { DB } = env;
  const cluster = DB.prepare(
    "SELECT revision,status,canonical_headline FROM clusters WHERE source_count=3",
  );
  expect(await cluster.first("revision")).toBe(5);
  await DB.prepare(
    "UPDATE clusters SET status='pending',revision=revision+1 WHERE source_count=3",
  ).run();
  await DB.prepare(
    "UPDATE story_editions SET published_at=0 WHERE source_count=3",
  ).run();
  let changed = false;
  const generate = async (model: string, input: Parameters<typeof run>[1]) => {
    if (changed) return run(model, input);
    changed = true;
    await DB.prepare(
      "UPDATE clusters SET revision=revision+1,canonical_headline='Nueva' WHERE source_count=3",
    ).run();
    await DB.prepare("UPDATE cluster_articles SET headline_tone=NULL").run();
    return run(model, input);
  };
  await runPipeline({ ...env, AI: { run: generate } as unknown as Ai });
  expect(await cluster.first()).toEqual({
    revision: 7,
    status: "pending",
    canonical_headline: "Nueva",
  });
  expect(
    await DB.prepare(
      "SELECT COUNT(*) AS n FROM cluster_articles WHERE headline_tone IS NOT NULL",
    ).first("n"),
  ).toBe(0);
});
it("requires all composite key columns and indexes pending vectors", async () => {
  for (const table of ["votes", "cluster_articles"]) {
    const { results } = await env.DB.prepare(
      `PRAGMA table_info(${table})`,
    ).all<{ pk: number; notnull: number }>();
    expect(results.filter((c) => c.pk).map((c) => c.notnull)).toEqual([1, 1]);
  }
  const index = await env.DB.prepare(
    "PRAGMA index_info(pending_vectors)",
  ).first("name");
  expect(index).toBe("vector_indexed");
});

it("logs both rejected outputs and counts the cluster once", async () => {
  vi.stubGlobal("fetch", fetcher);
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  const generate = vi
    .fn()
    .mockResolvedValueOnce({ response: "{} trailing prose" })
    .mockResolvedValueOnce({ response: { headline: 42 } });
  await runPipeline({ ...env, AI: { run: generate } as unknown as Ai });
  const failures = warn.mock.calls.map(([line]) => JSON.parse(line));
  expect(failures).toMatchObject([
    { cluster_id: expect.any(String), reason: "Invalid JSON", retry: true },
    {
      cluster_id: failures[0].cluster_id,
      reason: "Schema: lecturas (invalid_type)",
      retry: false,
    },
  ]);
  expect(log).toHaveBeenCalledTimes(1);
  expect(JSON.parse(log.mock.calls[0][0]).syntheses).toMatchObject({
    attempted: 1,
    succeeded: 0,
    rejected: 1,
    reasons: { "Schema: lecturas (invalid_type)": 1 },
  });
});

it("logs a failed run once if the final write fails", async () => {
  vi.stubGlobal("fetch", fetcher);
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  const DB = {
    batch: env.DB.batch.bind(env.DB),
    prepare(statement: string) {
      if (statement.startsWith("UPDATE pipeline_runs"))
        throw Error("final write failed");
      return env.DB.prepare(statement);
    },
  } as D1Database;
  await expect(runPipeline({ DB })).rejects.toThrow("final write failed");
  expect(log).toHaveBeenCalledTimes(1);
  expect(JSON.parse(log.mock.calls[0][0])).toMatchObject({
    event: "pipeline_run",
    status: "failed",
  });
});

import { tavilyResponse } from "./tavily-mock";
import { SYNTHESIS_PROMPT_VERSION } from "../src/prompts/neutral-synthesis";
import { generateEdition } from "./editorial-mock";
import { fakeVectorize } from "./vectorize";
import worker from "../src";
import { beforeAll, afterAll, beforeEach, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { getPlatformProxy } from "wrangler";
import type { Env } from "../src/env";
import { runPipeline } from "../src/pipeline/run";
import { pipelineLease } from "../src/pipeline/lease";
import { clusterer, embeddingInput } from "../src/pipeline/cluster";
import { feedReason } from "../src/pipeline/rss";
import { SOURCES } from "../src/sources/catalog";
import { upgradeSchema } from "./migrations";

let DB: D1Database, dispose: () => Promise<void>;
const sql = (s: string, ...args: (string | number)[]) =>
  DB.prepare(s).bind(...args);
const empty = () => new Response("<rss><channel/></rss>");
const cluster = () => sql("SELECT * FROM clusters").first();
const minute = 60000;
const title = "Congreso aprueba presupuesto";
const description =
  "El debate legislativo sobre la reforma tributaria incluyó los salarios de los trabajadores";
const url = (i: number) => "https://example.org/" + i;
function article(i: number, source = i, headline = title) {
  return sql(
    `INSERT INTO articles(id,source_id,url,normalized_url,url_hash,title,description,published_at,fetched_at)
 VALUES(?,?,?,?,?,?,?,?,?)`,
    String(i),
    SOURCES[source].id,
    url(i),
    url(i),
    String(i),
    headline,
    headline === title ? description : description + " " + i,
    Date.now() - i,
    Date.now(),
  );
}
let legacy: unknown;
let legacyLink: unknown;
beforeAll(async () => {
  const proxy = await getPlatformProxy<Env>({ persist: false });
  DB = proxy.env.DB;
  dispose = proxy.dispose;
  for (const statement of readFileSync("migrations/0001_init.sql", "utf8")
    .trim()
    .split(/;\n(?=CREATE)/))
    await DB.prepare(statement).run();
  await sql(`INSERT INTO clusters(id,status,canonical_headline,shared_facts_json,source_count,revision,prompt_version,first_seen_at,updated_at)
 SELECT column1,column2,'Original','[{}]',4,9,column3,1,42 FROM (VALUES ('old','pending','v1'),('published','ready',NULL),('new','pending',NULL))`).run();
  await sql("INSERT INTO votes VALUES('old','test',1)").run();
  await sql(
    "INSERT INTO sources VALUES(?, 'Example','example.org','[]',30,0,1,0)",
    SOURCES[0].id,
  ).run();
  await article(0).run();
  await sql("INSERT INTO cluster_articles VALUES('old','0','critico',1)").run();
  await upgradeSchema(DB);
  legacyLink = await sql("SELECT * FROM cluster_articles").first();
  legacy = (await sql("SELECT * FROM clusters ORDER BY id").all()).results;
}, 30000);
afterAll(() => dispose());
it("backfills legacy published rows without altering votes, revision or facts", async () => {
  expect(legacyLink).toMatchObject({
    cluster_id: "old",
    article_id: "0",
    headline_tone: "critico",
  });
  expect(legacy).toMatchObject([
    { status: "pending", synthesized_at: 0, synthesized_source_count: 0 },
    {
      status: "ready",
      revision: 9,
      shared_facts_json: "[{}]",
      votes_count: 1,
      synthesized_at: 42,
      synthesized_source_count: 4,
    },
    {
      status: "ready",
      synthesized_at: 42,
      synthesized_source_count: 4,
      synthesis_attempts: 0,
      next_synthesis_at: 0,
    },
  ]);
});
beforeEach(async () => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.stubGlobal("fetch", empty);
  await sql(
    "INSERT OR REPLACE INTO edition_policy VALUES('AR',?,0)",
    SYNTHESIS_PROMPT_VERSION,
  ).run();
  await DB.batch(
    [
      "edition_evaluations",
      "edition_holds",
      "edition_jobs",
      "story_editions",
      "votes",
      "reports",
      "cluster_articles",
      "articles",
      "clusters",
      "pipeline_runs",
      "pipeline_leases",
      "feed_state",
    ].map((table) => sql("DELETE FROM " + table)),
  );
});
it("balances the first 80 articles by rank across all outlets on cold start", async () => {
  const now = Date.now();
  vi.stubGlobal("fetch", async (feed: string, init: RequestInit) => {
    if (feed === "https://api.tavily.com/extract")
      return tavilyResponse(
        init,
        Array.from({ length: 7 }, (_, rank) => {
          const n = 20 + rank;
          const date = new Date(now - 1000 * n)
            .toUTCString()
            .replace("GMT", "+0000");
          return `<![CDATA[${title} ${n}]]>https://www.infobae.com/${n}${date}`;
        })
          .reverse()
          .join(""),
      );
    const index = SOURCES.findIndex((s) => s.feedUrls[0] === feed);
    if (index < 0) return empty();
    return new Response(
      "<rss><channel>" +
        Array.from({ length: 7 }, (_, rank) => {
          const n = index * 10 + rank;
          return `<item><title>${title} ${n}</title><link>${url(n)}</link><pubDate>${new Date(now - 1000 * n).toISOString()}</pubDate></item>`;
        })
          .reverse()
          .join("") +
        "</channel></rss>",
    );
  });
  const order: number[] = [];
  const run = async (_: string, { prompt }: { prompt: string }) => {
    if (!prompt.includes("AP/Reuters"))
      order.push(Number(prompt.match(/presupuesto (\d+)/)![1]));
    return { response: { isHardNews: true, isLoadedHeadline: false } };
  };
  await runPipeline({
    DB,
    TAVILY_API_KEY: "test",
    AI: { run } as unknown as Ai,
  });
  expect(order).toEqual(
    Array.from({ length: 80 }, (_, i) => 10 * (i % 14) + Math.floor(i / 14)),
  );
  expect(await cluster()).toMatchObject({ source_count: 14, revision: 81 });
}, 60000);
it("skips overlapping runs, takes over expired leases and fences late feed outcomes", async () => {
  let signal!: () => void, unblock!: () => void;
  const started = new Promise<void>((r) => (signal = r)),
    resume = new Promise<void>((r) => (unblock = r));
  vi.stubGlobal("fetch", async () => {
    signal();
    await resume;
    return empty();
  });
  const first = runPipeline({ DB });
  await started;
  await runPipeline({ DB });
  expect(await sql("SELECT count(*) n FROM pipeline_runs").first("n")).toBe(1);
  expect(console.log).toHaveBeenCalledWith(
    JSON.stringify({ event: "pipeline_skipped", reason: "lease_held" }),
  );
  await sql("UPDATE pipeline_leases SET expires_at=0").run();
  const next = pipelineLease(DB, "successor");
  expect(await next.acquire()).toBe(true);
  unblock();
  await expect(first).rejects.toThrow(/NOT NULL/);
  expect(
    await sql("SELECT max(last_attempt_at) n FROM feed_state").first("n"),
  ).toBe(0);
  expect(
    await sql("SELECT owner_id FROM pipeline_leases").first("owner_id"),
  ).toBe("successor");
}, 30000);
it("stops admitting pending articles at 60 seconds and starts synthesis", async () => {
  await runPipeline({ DB });
  await DB.batch([article(0), article(1), article(2), article(3)]);
  await independentTitles();
  let time = Date.now();
  vi.spyOn(Date, "now").mockImplementation(() => time);
  let triaged = 0;
  const run = async (_: string, { prompt }: { prompt: string }) => {
    if (!prompt) throw new Error("synthesis attempted");
    if (++triaged === 3) time += minute;
    return { response: { isHardNews: true, isLoadedHeadline: false } };
  };
  await runPipeline({ DB, AI: { run } as unknown as Ai });
  expect(triaged).toBe(3);
  expect(await cluster()).toMatchObject({
    source_count: 3,
    synthesis_attempts: 0,
  });
  expect(await sql("SELECT outages FROM edition_jobs").first("outages")).toBe(
    1,
  );
});
it("drains four active feeds at the budget boundary", async () => {
  let time = Date.now();
  vi.spyOn(Date, "now").mockImplementation(() => time);
  const fetcher = vi.fn(async () => {
    await Promise.resolve();
    time += 90000;
    return empty();
  });
  vi.stubGlobal("fetch", fetcher);
  await runPipeline({ DB });
  expect(fetcher).toHaveBeenCalledTimes(4);
  expect(console.log).toHaveBeenCalledWith(
    expect.stringContaining('"budget_reached":true'),
  );
  expect(await sql("SELECT * FROM pipeline_leases").first()).toBeNull();
});
it("backs off a failing feed independently, reports safe HTTP details and recovers", async () => {
  let now = Date.now();
  vi.spyOn(Date, "now").mockImplementation(() => now);
  const [bad, good] = SOURCES[0].feedUrls;
  let fail = true;
  const fetcher = vi.fn(async (feed: string) =>
    feed === bad && fail
      ? new Response("private body", {
          status: 503,
          statusText: "Unavailable",
          headers: { "content-type": "text/html" },
        })
      : empty(),
  );
  vi.stubGlobal("fetch", fetcher);
  const state = () =>
    sql("SELECT * FROM feed_state WHERE feed_url=?", bad).first();
  await runPipeline({ DB });
  const reason = "Error: HTTP 503 Unavailable (text/html)";
  expect(await state()).toMatchObject({
    last_error: reason,
    next_retry_at: now + 15 * minute,
  });
  expect(await sql("SELECT * FROM pipeline_runs").first()).toMatchObject({
    status: "partial",
    error_message: bad + " " + reason,
  });
  expect(console.warn).toHaveBeenCalledWith(expect.stringContaining(reason));
  expect(fetcher).toHaveBeenCalledWith(
    bad,
    expect.objectContaining({
      headers: expect.objectContaining({
        "Accept-Language": "es-AR,es;q=0.9",
        Accept: expect.stringContaining("application/rss+xml"),
      }),
    }),
  );
  now += 15 * minute;
  await runPipeline({ DB });
  expect(await state()).toMatchObject({
    consecutive_failures: 2,
    next_retry_at: now + 30 * minute,
  });
  expect(fetcher.mock.calls.filter(([u]) => u === good)).toHaveLength(1);
  now += 15 * minute;
  await runPipeline({ DB });
  expect(fetcher.mock.calls.filter(([u]) => u === good)).toHaveLength(2);
  expect(fetcher.mock.calls.filter(([u]) => u === bad)).toHaveLength(2);
  now += 15 * minute;
  fail = false;
  await runPipeline({ DB });
  expect(await state()).toMatchObject({
    last_success_at: now,
    next_retry_at: 0,
    last_error: null,
    consecutive_failures: 0,
  });
  expect(feedReason(new TypeError("connection reset"))).toBe(
    "TypeError: connection reset",
  );
  expect(
    feedReason(Error("timeout https://example.org/?token=private")),
  ).not.toContain("private");
}, 30000);

const independentTitles = () =>
  sql(
    "UPDATE articles SET title=title||' '||id,description=description||' '||id",
  ).run();
async function seed() {
  await runPipeline({ DB });
  await DB.batch([article(0), article(1), article(2)]);
  await independentTitles();
  await runPipeline({ DB });
}
const valid =
  (n: number, headline = "Publicado") =>
  async (_model: string, input: Parameters<typeof generateEdition>[0]) =>
    generateEdition(input, n, headline);
const bindings = (run: Function) => ({ DB, AI: { run } as unknown as Ai });
it.each([true, false])(
  "fences a zombie AI completion (valid=%s), including tones and retries",
  async (validResult) => {
    await seed();
    const snapshot = await cluster();
    const generate = vi.fn(
      async (model: string, input: Parameters<typeof generateEdition>[0]) => {
        await sql("UPDATE pipeline_leases SET owner_id='replacement'").run();
        return validResult ? valid(3)(model, input) : { response: {} };
      },
    );
    await expect(runPipeline(bindings(generate))).rejects.toThrow(/NOT NULL/);
    expect(await cluster()).toEqual(snapshot);
    expect(
      await sql("SELECT count(headline_tone) n FROM cluster_articles").first(
        "n",
      ),
    ).toBe(0);
    expect(
      await sql("SELECT owner_id FROM pipeline_leases").first("owner_id"),
    ).toBe("replacement");
  },
  30000,
);

it.each([false, true])(
  "backs off once per job, caps retries and revives only for distinct outlets (published=%s)",
  async (published) => {
    let now = Date.now();
    vi.spyOn(Date, "now").mockImplementation(() => now);
    await seed();
    if (published) {
      const success = vi.fn(valid(3));
      await runPipeline(bindings(success));
      await sql(
        "UPDATE story_editions SET published_at=?",
        now - 60 * minute,
      ).run();
      await article(3).run();
      await runPipeline({ DB });
      await runPipeline(bindings(success));
      expect(success).toHaveBeenCalledTimes(9);
      await sql("UPDATE story_editions SET published_at=?", now).run();
      await article(4).run();
      await runPipeline({ DB });
      await runPipeline(bindings(success));
      expect(success).toHaveBeenCalledTimes(9);
      expect(await cluster()).toMatchObject({
        status: "ready",
        canonical_headline: "Publicado",
        synthesized_source_count: 3,
        source_count: 5,
      });
      now += 60 * minute;
    }
    const generate = vi.fn(async () => ({ response: {} }));
    const env = bindings(generate);
    const before = await cluster();
    for (const [i, delay] of [15, 30, 0].entries()) {
      await runPipeline(env);
      expect(await cluster()).toMatchObject({
        revision: before!.revision,
        synthesis_attempts: i + 1,
        next_synthesis_at: delay ? now + delay * minute : 0,
        status: published ? "ready" : i === 2 ? "failed" : "pending",
        shared_facts_json: before!.shared_facts_json,
      });
      if (delay) now += delay * minute - 1;
      await runPipeline(env);
      expect(generate).toHaveBeenCalledTimes(2 * (i + 1));
      now++;
    }
    await article(20, 0).run();
    await runPipeline({ DB });
    expect(await cluster()).toMatchObject({
      synthesis_attempts: 3,
      status: published ? "ready" : "failed",
    });
    await article(6).run();
    await runPipeline({ DB });
    expect(await cluster()).toMatchObject({
      synthesis_attempts: 0,
      next_synthesis_at: 0,
      status: published ? "ready" : "pending",
      source_count: published ? 6 : 4,
    });
  },
  60000,
);

it("deduplicates normalized prefixes at original offsets and bounds embedding text", () => {
  expect(
    embeddingInput("  Economía  hoy ", "ECONÓMIA:   HOY — Más   datos"),
  ).toBe("Economía hoy\nMás datos");
  expect(embeddingInput("El Senado votó", "senado")).toBe("El Senado votó");
  expect(embeddingInput("Dato", "Dáto.")).toBe("Dato");
  expect(embeddingInput("a".repeat(500))).toHaveLength(400);
  expect(embeddingInput("Noticia", "texto ".repeat(70))).toBe(
    "Noticia\n" + "texto ".repeat(40).trim(),
  );
  expect(embeddingInput("a".repeat(394), "texto adicional")).toHaveLength(400);
});
it("uses description overlap for local clustering across runs", async () => {
  await runPipeline({ DB });
  await article(0, 0, "Senadores").run();
  await runPipeline({ DB });
  await article(1, 1, "Diputados").run();
  await runPipeline({ DB });
  expect(await cluster()).toMatchObject({ source_count: 2 });
}, 30000);
it("replays the same embedding and publication metadata after a failed upsert", async () => {
  await runPipeline({ DB });
  await article(0).run();
  const { upsert, VECTORIZE } = fakeVectorize();
  upsert.mockRejectedValueOnce(Error("offline"));
  const run = vi.fn(async (_: string, { text }: { text?: string[] }) =>
    text
      ? { data: [[1, 2]] }
      : { response: { isHardNews: true, isLoadedHeadline: false } },
  );
  const env = {
    ...bindings(run),
    VECTORIZE,
  };
  await runPipeline(env);
  expect(
    await sql("SELECT vector_indexed FROM articles").first("vector_indexed"),
  ).toBe(0);
  await runPipeline(env);
  expect(
    run.mock.calls.filter(([, v]) => v.text).map(([, v]) => v.text),
  ).toEqual([[title + "\n" + description], [title + "\n" + description]]);
  expect(upsert.mock.calls[1]).toEqual(upsert.mock.calls[0]);
  expect(upsert.mock.calls[1][0][0].metadata?.time).toBe(
    await sql("SELECT published_at FROM articles").first("published_at"),
  );
  expect(
    await sql(
      "SELECT vector_indexed,embedding_version,embedding FROM articles",
    ).first(),
  ).toEqual({ vector_indexed: 1, embedding_version: 2, embedding: "[1,2]" });
}, 30000);

it("keeps the old publication visible until the entire refresh commits", async () => {
  await seed();
  await runPipeline(bindings(valid(3)));
  await DB.batch([
    article(3, 3, title + " 3"),
    article(4, 4, title + " 4"),
    sql("UPDATE story_editions SET published_at=1"),
  ]);
  await runPipeline({ DB });
  const snapshot = await cluster();
  let during: unknown;
  await runPipeline(
    bindings(
      async (model: string, input: Parameters<typeof generateEdition>[0]) => {
        during = await cluster();
        return valid(5, "Actualizado")(model, input);
      },
    ),
  );
  expect(during).toEqual(snapshot);
  expect(during).toMatchObject({
    status: "ready",
    canonical_headline: "Publicado",
    synthesized_source_count: 3,
    source_count: 5,
  });
  expect(await cluster()).toMatchObject({
    status: "ready",
    canonical_headline: "Actualizado",
    synthesized_source_count: 5,
    revision: Number(snapshot!.revision) + 1,
    synthesis_attempts: 0,
    next_synthesis_at: 0,
  });
  expect(
    await sql("SELECT count(headline_tone) n FROM cluster_articles").first("n"),
  ).toBe(5);
}, 30000);

it("rolls tones back and does not charge a rejected D1 commit as an AI attempt", async () => {
  await seed();
  await sql(`CREATE TRIGGER reject_commit BEFORE UPDATE OF prompt_version ON clusters
 BEGIN SELECT RAISE(ABORT,'commit unavailable'); END`).run();
  try {
    await expect(runPipeline(bindings(valid(3)))).rejects.toThrow(
      /commit unavailable/,
    );
    expect(await cluster()).toMatchObject({
      status: "pending",
      revision: 4,
      synthesis_attempts: 0,
      next_synthesis_at: 0,
    });
    expect(
      await sql("SELECT count(headline_tone) n FROM cluster_articles").first(
        "n",
      ),
    ).toBe(0);
    expect(await sql("SELECT * FROM pipeline_leases").first()).toBeNull();
  } finally {
    await sql("DROP TRIGGER reject_commit").run();
  }
}, 30000);

const getStory = (path = "") =>
  worker.fetch(new Request("https://example.org/api/stories" + path), { DB });
it("hides both routes until publication and freezes all members across a failed refresh", async () => {
  await seed();
  const id = (await cluster())!.id as string;
  expect(await (await getStory()).json()).toEqual({ stories: [] });
  expect((await getStory("/" + id)).status).toBe(404);
  await runPipeline(bindings(valid(3)));
  const list = await (await getStory()).json();
  const detail = await (
    await getStory("/" + id)
  ).json<{ articles: unknown[]; source_count: number }>();
  expect(detail.articles).toHaveLength(3);
  expect(detail.source_count).toBe(3);
  expect(await sql("SELECT state FROM edition_jobs").first("state")).toBe(
    "published",
  );
  await DB.batch([article(3, 3, title + " 3"), article(4, 4, title + " 4")]);
  vi.spyOn(Date, "now").mockReturnValue(Date.now() + 61 * minute);
  await runPipeline({ DB });
  await runPipeline(bindings(async () => ({ response: {} })));
  expect(await (await getStory()).json()).toEqual(list);
  expect(await (await getStory("/" + id)).json()).toEqual(detail);
  expect(
    await sql("SELECT source_count FROM clusters").first("source_count"),
  ).toBe(5);
  await sql("UPDATE edition_jobs SET due_at=0").run();
  await runPipeline(bindings(valid(5, "Actualizado")));
  expect(await (await getStory()).json()).toMatchObject({
    stories: [{ source_count: 5, canonical_headline: "Actualizado" }],
  });
  expect(
    (await (await getStory("/" + id)).json<{ articles: unknown[] }>()).articles,
  ).toHaveLength(5);
  await sql(
    "UPDATE articles SET title='Corrección de origen' WHERE id='0'",
  ).run();
  expect((await getStory("/" + id)).status).toBe(404);
  await sql("UPDATE articles SET title=? WHERE id='0'", title + " 0").run();
  expect((await getStory("/" + id)).status).toBe(200);
  await sql(
    "UPDATE story_editions SET content=json_remove(content,'$.articles[1].focus')",
  ).run();
  expect(await (await getStory()).json()).toEqual({ stories: [] });
  expect((await getStory("/" + id)).status).toBe(404);
});

it("does not present yesterday's articles as today's news after a delayed first synthesis", async () => {
  await seed();
  const old = Date.now() - 25 * 60 * minute;
  await sql("UPDATE articles SET published_at=?", old).run();
  await runPipeline(bindings(valid(3)));
  const list = async (q: string) =>
    (await (await getStory(q)).json<{ stories: { id: string }[] }>()).stories;
  expect(await list("")).toHaveLength(1);
  expect(await list("?edition=24h")).toHaveLength(0);
  const id = (await list(""))[0].id;
  expect((await getStory("/" + id)).status).toBe(200);
  await DB.batch([
    article(3, 3, "Otra cobertura"),
    sql("UPDATE articles SET published_at=? WHERE id='3'", old),
    sql(
      "INSERT INTO clusters(id,canonical_headline,first_seen_at,updated_at,source_count) VALUES('few','Otra cobertura',?,?,1)",
      Date.now(),
      Date.now(),
    ),
    sql(
      "INSERT INTO cluster_articles(cluster_id,article_id) VALUES('few','3')",
    ),
  ]);
  expect(await list("?view=few")).toHaveLength(1);
  expect(await list("?view=few&edition=24h")).toHaveLength(0);
});
it.each(["missing", "paused", "other version"])(
  "keeps automatic publication closed with a %s permit",
  async (mode) => {
    await seed();
    if (mode === "missing") await sql("DELETE FROM edition_policy").run();
    else if (mode === "paused")
      await sql("UPDATE edition_policy SET live_version=NULL").run();
    else await sql("UPDATE edition_policy SET live_version='another'").run();
    const initial = await cluster();
    const generate = vi.fn(valid(3));
    await runPipeline(bindings(generate));
    expect(await cluster()).toEqual(initial);
    expect(
      await sql("SELECT count(*) FROM story_editions").first("count(*)"),
    ).toBe(0);
    expect(
      await sql(
        "SELECT count(headline_tone) AS tones FROM cluster_articles",
      ).first("tones"),
    ).toBe(0);
    expect(await sql("SELECT state,reason FROM edition_jobs").first()).toEqual({
      state: "review",
      reason: "Evaluation only",
    });
    expect(
      await sql(
        "SELECT version,source_count,json_extract(content,'$.headline') AS title FROM edition_evaluations",
      ).first(),
    ).toMatchObject({
      version: SYNTHESIS_PROMPT_VERSION,
      source_count: 3,
      title: "Publicado",
    });
    expect(
      await sql(
        "SELECT max(synthesized_count) AS published FROM pipeline_runs",
      ).first("published"),
    ).toBe(0);
    expect(
      await sql(
        "SELECT max(json_extract(trace,'$.editions.evaluated')) AS n FROM pipeline_diagnostics",
      ).first("n"),
    ).toBe(1);
    const evaluation = await sql(
      "SELECT content FROM edition_evaluations",
    ).first<string>("content");
    const ledger = JSON.parse(evaluation!).ledger;
    expect(ledger.plan.coinciden).toEqual([[1, 3]]);
    expect(ledger.claims[1]).toMatchObject({
      note: 1,
      field: "bajada",
      passage: 2,
      action: "incluyó",
      object: "los salarios de los trabajadores",
      mode: "hecho",
    });
    const diagnostics = await sql(
      "SELECT trace FROM pipeline_diagnostics ORDER BY rowid DESC LIMIT 1",
    ).first<string>("trace");
    expect(JSON.parse(diagnostics!).editions.jobs[0].selection).toEqual({
      articles: 3,
      multiple: 1,
      claims: 4,
      passages: 4,
      pairs: 1,
      differences: 0,
    });
    expect(diagnostics).not.toContain("salarios");
    expect(await (await getStory()).json()).toEqual({ stories: [] });
    expect((await getStory("/" + initial!.id)).status).toBe(404);
    const calls = generate.mock.calls.length;
    await runPipeline(bindings(generate));
    expect(generate).toHaveBeenCalledTimes(calls);
    await expect(
      sql(
        "INSERT INTO story_editions SELECT cluster_id,revision,scope,version,evaluated_at,source_count,content FROM edition_evaluations",
      ).run(),
    ).rejects.toThrow("Publication paused");
  },
);
it("keeps the last valid revision public while evaluating a newer one", async () => {
  await seed();
  await runPipeline(bindings(valid(3)));
  const previous = await sql("SELECT * FROM story_editions").first();
  await sql("UPDATE edition_policy SET live_version=NULL").run();
  await expect(
    sql("UPDATE story_editions SET revision=revision+1").run(),
  ).rejects.toThrow("Publication paused");
  await article(3, 3, title + " 3").run();
  await runPipeline({ DB });
  vi.spyOn(Date, "now").mockReturnValue(Date.now() + 181 * minute);
  await runPipeline(bindings(valid(4, "Actualizado")));
  expect(await sql("SELECT * FROM story_editions").first()).toEqual(previous);
  expect(
    await sql(
      "SELECT json_extract(content,'$.headline') AS headline FROM edition_evaluations",
    ).first("headline"),
  ).toBe("Actualizado");
  expect(
    await (await getStory("/" + previous!.cluster_id)).json(),
  ).toMatchObject({ canonical_headline: "Publicado", source_count: 3 });
});
it("holds only the reviewed revision, preserving its record and permitting a new validated edition", async () => {
  await seed();
  await runPipeline(bindings(valid(3)));
  const published = await sql("SELECT * FROM story_editions").first();
  const id = String(published!.cluster_id);
  const detail = () => getStory("/" + id);
  expect((await detail()).status).toBe(200);
  await sql(
    "INSERT INTO edition_holds(cluster_id,scope,revision,reason,held_at) SELECT cluster_id,scope,revision,'Revisar el alcance',? FROM story_editions",
    Date.now(),
  ).run();
  expect((await detail()).status).toBe(404);
  expect(await (await getStory()).json()).toEqual({ stories: [] });
  expect(await sql("SELECT * FROM story_editions").first()).toEqual(published);
  await sql("UPDATE edition_holds SET released_at=?", Date.now()).run();
  expect((await detail()).status).toBe(200);
  await sql("UPDATE edition_holds SET released_at=NULL").run();
  await article(3, 3, title + " 3").run();
  await runPipeline({ DB });
  expect((await detail()).status).toBe(404);
  vi.spyOn(Date, "now").mockReturnValue(Date.now() + 181 * minute);
  await runPipeline(bindings(valid(4, "Actualizado")));
  expect(await (await detail()).json()).toMatchObject({
    canonical_headline: "Actualizado",
  });
  expect(
    await sql("SELECT revision FROM edition_holds").first("revision"),
  ).toBe(published!.revision);
}, 30000);
it("counts five articles as four outlets and refuses two references to the same outlet on both routes", async () => {
  await runPipeline({ DB });
  await DB.batch([article(0), article(1), article(2), article(3)]);
  await independentTitles();
  await runPipeline({ DB });
  await runPipeline(bindings(valid(4)));
  const { cluster_id, content } = (await sql(
    "SELECT cluster_id,content FROM story_editions",
  ).first<{ cluster_id: string; content: string }>())!;
  const edition = JSON.parse(content);
  const first = edition.articles[2];
  const title2 = "Otra nota sobre la reforma";
  await article(
    4,
    SOURCES.findIndex((s) => s.id === first.source_id),
    title2,
  ).run();
  await sql(
    "INSERT INTO cluster_articles(cluster_id,article_id) VALUES(?,?)",
    cluster_id,
    "4",
  ).run();
  const extra = {
    ...first,
    url: url(4),
    title: title2,
    origin: 5,
    focusEvidence: {
      ...first.focusEvidence,
      url: url(4),
      phrase: title2,
      passage: 9,
    },
  };
  edition.articles.push(extra);
  const detail = () => getStory("/" + cluster_id);
  const save = async () =>
    sql("UPDATE story_editions SET content=?", JSON.stringify(edition)).run();
  await save();
  const row = await (
    await getStory()
  ).json<{ stories: { sources: string[]; source_count: number }[] }>();
  expect(row.stories[0].source_count).toBe(4);
  expect(row.stories[0].sources).toHaveLength(4);
  const story = await (
    await detail()
  ).json<{ source_count: number; articles: { url: string }[] }>();
  expect(story.source_count).toBe(4);
  expect(story.articles.map((a) => a.url)).toEqual(
    edition.articles.map((a: { url: string }) => a.url),
  );
  expect(story.articles).toHaveLength(5);
  const f = edition.sharedFacts[0];
  expect(first.origin).not.toBe(extra.origin);
  f.urls = [first.url, extra.url];
  f.evidence = [
    f.evidence[2],
    { ...f.evidence[2], url: extra.url, passage: 9 },
  ];
  await save();
  expect((await detail()).status).toBe(404);
  expect(await (await getStory()).json()).toEqual({ stories: [] });
});
it.each([
  ["bajada", "description"],
  ["extracto", "excerpt"],
])(
  "verifies %s evidence in its actual article for both list and detail",
  async (field, column) => {
    await seed();
    await runPipeline(bindings(valid(3)));
    const { cluster_id, content } = (await sql(
      "SELECT cluster_id,content FROM story_editions",
    ).first<{ cluster_id: string; content: string }>())!;
    const out = JSON.parse(content);
    expect(out).not.toHaveProperty("ledger");
    const phrase = "La comisión debatió el costo de los cambios.";
    const article = out.articles[0];
    article.focusEvidence = { field, url: article.url, passage: 2, phrase };
    await sql("UPDATE story_editions SET content=?", JSON.stringify(out)).run();
    const detail = () => getStory("/" + cluster_id);
    await sql(
      "UPDATE articles SET " + column + "=? WHERE url<>?",
      phrase,
      article.url,
    ).run();
    expect((await detail()).status).toBe(404);
    expect(await (await getStory()).json()).toEqual({ stories: [] });
    await sql(
      "UPDATE articles SET " + column + "=? WHERE url=?",
      phrase,
      article.url,
    ).run();
    expect((await detail()).status).toBe(200);
    expect(
      ((await (await getStory()).json()) as { stories: unknown[] }).stories,
    ).toHaveLength(1);
    await sql(
      "UPDATE articles SET " + column + "=? WHERE url=?",
      phrase.slice(0, -2),
      article.url,
    ).run();
    expect((await detail()).status).toBe(404);
    expect(await (await getStory()).json()).toEqual({ stories: [] });
  },
);
it("never serves incomplete citations, missing outlet evidence or a lone discrepancy", async () => {
  await seed();
  await runPipeline(bindings(valid(3)));
  const { cluster_id, content } = (await sql(
    "SELECT cluster_id,content FROM story_editions",
  ).first<{ cluster_id: string; content: string }>())!;
  const story = () => getStory("/" + cluster_id);
  expect((await story()).status).toBe(200);
  const original = JSON.parse(content),
    ref = original.sharedFacts[0].evidence[0];
  for (const changed of [
    { ...original, ledger: { claims: [{ text: "private evaluation" }] } },
    {
      ...original,
      attributedClaims: [
        {
          source: "Vocero",
          sourceUrl: ref.url,
          claim: "Falta la otra versión.",
          kind: "discrepancia",
          evidence: ref,
        },
      ],
    },
    {
      ...original,
      attributedClaims: [
        {
          source: "Medio",
          sourceUrl: ref.url,
          claim: "Falta un pasaje.",
          kind: "dato",
          evidence: { url: ref.url },
        },
      ],
    },
    { ...original, articles: [...original.articles, original.articles[0]] },
    {
      ...original,
      articles: original.articles.map((a: object) => ({
        ...a,
        focusEvidence: undefined,
      })),
    },
    {
      ...original,
      articles: original.articles.map((a: object) => ({ ...a, origin: 1 })),
    },
    {
      ...original,
      sharedFacts: original.sharedFacts.map((h: { evidence: object[] }) => ({
        ...h,
        evidence: h.evidence.map((r) => ({ ...r, field: undefined })),
      })),
    },
  ]) {
    await sql(
      "UPDATE story_editions SET content=?",
      JSON.stringify(changed),
    ).run();
    expect(await (await getStory()).json()).toEqual({ stories: [] });
    expect((await story()).status).toBe(404);
  }
  await sql("UPDATE story_editions SET content=?", content).run();
  expect((await story()).status).toBe(200);
});
it("separates transient outages, caps them, and logs only allowlisted reasons and timing", async () => {
  await seed();
  const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now());
  const run = vi.fn(async () => {
    throw Error("unsafe credential");
  });
  for (const [i, delay] of [15, 30, 60, 0].entries()) {
    await runPipeline(bindings(run));
    expect(run).toHaveBeenCalledTimes(i + 1);
    expect(await sql("SELECT * FROM edition_jobs").first()).toMatchObject({
      state: delay ? "waiting" : "review",
      outages: i + 1,
      rejections: 0,
      due_at: delay ? Date.now() + delay * minute : 0,
      reason: "Generation failed",
    });
    expect(await cluster()).toMatchObject({ synthesis_attempts: 0 });
    clock.mockReturnValue(Date.now() + (delay || 60) * minute);
  }
  await runPipeline(bindings(run));
  expect(run).toHaveBeenCalledTimes(4);
  const traces = await sql("SELECT trace FROM pipeline_diagnostics").all<{
    trace: string;
  }>();
  expect(JSON.stringify(traces.results)).not.toContain("unsafe credential");
  expect(JSON.parse(traces.results.at(-1)!.trace)).toMatchObject({
    timings: {
      feeds: expect.any(Number),
      articles: expect.any(Number),
      editions: expect.any(Number),
    },
    editions: { queue: { review: 1, due: 0 }, attempted: 0 },
  });
});

it("a late result cannot be published after the provider budget expires", async () => {
  await seed();
  const start = Date.now(),
    clock = vi.spyOn(Date, "now").mockReturnValue(start);
  const run = vi.fn(
    async (model: string, input: Parameters<typeof generateEdition>[0]) => {
      clock.mockReturnValue(start + 211_000);
      return valid(3)(model, input);
    },
  );
  await runPipeline(bindings(run));
  expect(run).toHaveBeenCalledOnce();
  expect(await sql("SELECT * FROM edition_jobs").first()).toMatchObject({
    reason: "Run deadline",
    rejections: 0,
    outages: 1,
  });
  expect(await sql("SELECT count(*) n FROM story_editions").first("n")).toBe(0);
  expect(await sql("SELECT * FROM pipeline_leases").first()).toBeNull();
});

async function seedEditionBatch() {
  await runPipeline({ DB });
  const start = Date.now();
  for (let i = 0; i < 11; i++) {
    const ids = [i * 3, i * 3 + 1, i * 3 + 2];
    await DB.batch([
      sql(
        "INSERT INTO clusters(id,canonical_headline,first_seen_at,updated_at,source_count) VALUES(?, 'Borrador',?,?,3)",
        String(i),
        start - 1000 + i,
        start - 1000 + i,
      ),
      ...ids.map((n, j) => article(n, j, title + " " + n)),
      ...ids.map((n) =>
        sql(
          "INSERT INTO cluster_articles(cluster_id,article_id) VALUES(?,?)",
          String(i),
          String(n),
        ),
      ),
    ]);
  }
  await sql("UPDATE articles SET is_hard_news=1").run();
  return start;
}

it("tries fresh private groups before repeating a previous version's sample", async () => {
  await seedEditionBatch();
  await sql("UPDATE edition_policy SET live_version=NULL").run();
  await runPipeline(bindings(valid(3)));
  expect(
    await sql(
      "SELECT cluster_id FROM edition_jobs WHERE attempted_at IS NULL",
    ).first("cluster_id"),
  ).toBe("10");
  await sql("UPDATE edition_jobs SET version='previous'").run();
  await runPipeline(bindings(valid(3)));
  expect(
    await sql(
      "SELECT count(*) n FROM edition_evaluations WHERE cluster_id='10'",
    ).first("n"),
  ).toBe(1);
  expect(await sql("SELECT count(*) n FROM story_editions").first("n")).toBe(0);
}, 30000);

it("interleaves recent first looks with old work and counts only eligible retries", async () => {
  const start = await seedEditionBatch();
  await sql("UPDATE edition_policy SET live_version=NULL").run();
  // Group 0 is a retry with a recent article; 1 and 2 are over two hours old.
  // The other eight are untried and ordered by quarter-hour of the newest story.
  await sql(
    `UPDATE articles SET published_at=?-60000*CASE WHEN CAST(id AS INTEGER)<3 THEN 1
      WHEN CAST(id AS INTEGER)<9 THEN 150 ELSE 5+15*(10-CAST(id AS INTEGER)/3) END`,
    start,
  ).run();
  await sql(
    `INSERT INTO edition_jobs(cluster_id,revision,scope,version,source_count,queued_at,due_at,attempted_at,state)
      SELECT id,revision,'AR',?,source_count,0,0,?,'waiting' FROM clusters WHERE id='0'`,
    SYNTHESIS_PROMPT_VERSION,
    start - 20 * minute,
  ).run();
  await runPipeline(bindings(valid(3)));
  const trace = await sql(
    "SELECT trace FROM pipeline_diagnostics ORDER BY rowid DESC LIMIT 1",
  ).first<string>("trace");
  const { editions } = JSON.parse(trace!);
  expect(editions.jobs.map((j: { cluster: string }) => j.cluster)).toEqual([
    "10",
    "9",
    "0",
    "8",
    "7",
    "1",
    "6",
    "5",
    "2",
    "4",
  ]);
  expect(editions.jobs[0]).toMatchObject({ lane: "recent", retry: false });
  expect(editions.jobs[2]).toMatchObject({ lane: "current", retry: true });
  expect(editions.queue).toMatchObject({
    due: 1,
    untried_due: 1,
    recent_untried_due: 1,
  });
  expect(await sql("SELECT count(*) n FROM story_editions").first("n")).toBe(0);
}, 30000);

it("serves the oldest due editions first and makes progress after a full batch", async () => {
  const start = await seedEditionBatch();
  // The oldest cluster is eligible for the archive but has aged out of today's edition.
  await sql(
    "UPDATE articles SET published_at=? WHERE id IN ('0','1','2')",
    start - 25 * 60 * minute,
  ).run();
  await runPipeline(bindings(valid(3)));
  expect(
    await sql(
      "SELECT cluster_id FROM edition_jobs WHERE attempted_at IS NULL",
    ).first("cluster_id"),
  ).toBe("0");
  const recent = await (
    await getStory("?edition=24h")
  ).json<{ stories: { id: string }[] }>();
  expect(recent.stories).toHaveLength(10);
  expect(recent.stories.some((s) => s.id === "0")).toBe(false);
  expect(await sql("SELECT count(*) n FROM story_editions").first("n")).toBe(
    10,
  );
  await runPipeline(bindings(valid(3)));
  expect(await sql("SELECT count(*) n FROM story_editions").first("n")).toBe(
    11,
  );
  expect((await getStory("/0")).status).toBe(200);
  expect(
    (await (await getStory("?edition=24h")).json<{ stories: unknown[] }>())
      .stories,
  ).toHaveLength(10);
}, 30000);

it("rejects invalid scope before polling", async () => {
  await expect(runPipeline({ DB, NOEMA_SCOPE: "ZZ" })).rejects.toThrow(
    "NOEMA_SCOPE",
  );
});

it.each([
  ["AR", 1],
  ["GLOBAL", 3],
] as const)(
  "ingests Cronista editions under %s",
  async (NOEMA_SCOPE, count) => {
    const cronista = SOURCES.find((s) => s.id === "cronista")!;
    vi.stubGlobal("fetch", async (feed: string) =>
      cronista.feedUrls.includes(feed)
        ? new Response(
            "<rss><channel>" +
              ["usa/irs", "espana/zbe", "economia/nota"]
                .map(
                  (path) =>
                    `<item><title>El Senado aprueba la reforma</title><link>https://www.cronista.com/${path}</link></item>`,
                )
                .join("") +
              "</channel></rss>",
          )
        : empty(),
    );
    await runPipeline({ DB, NOEMA_SCOPE });
    const { results } = await sql("SELECT url FROM articles").all();
    expect(results).toHaveLength(count);
    expect(results).toContainEqual({
      url: "https://www.cronista.com/economia/nota",
    });
  },
);

it("logs a specific error for invalid scope", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    const response = await worker.fetch(
      new Request("https://example.org/api/stories"),
      {
        DB,
        NOEMA_SCOPE: "ZZ",
      },
    );
    expect(response.status).toBe(500);
    expect(log).toHaveBeenCalledWith(
      expect.stringContaining('"error":"InvalidScopeError"'),
    );
  } finally {
    log.mockRestore();
  }
});

it("keeps main's feed index order when a few limit cuts through a tie", async () => {
  await runPipeline({ DB });
  await DB.batch([
    sql(`INSERT INTO clusters(id,canonical_headline,source_count,first_seen_at,updated_at)
      VALUES ('b','B',2,1,42),('z','Z',1,1,42),('m','M',1,1,42),('a','A',1,1,42)`),
    article(0, 0),
    article(1, 1),
    article(2, 0),
    article(3, 0),
    article(4, 0),
    sql(`INSERT INTO cluster_articles(cluster_id,article_id)
      VALUES ('b','0'),('b','1'),('z','2'),('m','3'),('a','4')`),
  ]);
  const response = await worker.fetch(
    new Request("https://example.org/api/stories?view=few&limit=2"),
    { DB },
  );
  // Main scans one-source stories in rowid order (z, m, a) before b.
  expect(await response.json()).toMatchObject({
    stories: [{ id: "z" }, { id: "m" }],
  });
});

it("filters stored editions before counting, ranking and limiting stories", async () => {
  await runPipeline({ DB });
  const cronista = SOURCES.findIndex((s) => s.id === "cronista");
  const foreignUrl = "https://www.cronista.com/usa/irs";
  const sharedFacts = [{ text: "Shared fact", urls: [url(0), foreignUrl] }];
  const attributedClaims = [
    { source: "Cronista", claim: "US claim", sourceUrl: foreignUrl },
  ];
  await DB.batch([
    article(0, 0, "Older"),
    article(1, 1, "Newest visible"),
    sql("UPDATE articles SET published_at=CAST(id AS INTEGER)"),
    article(2, cronista),
    article(3, cronista),
    sql("UPDATE articles SET url=? WHERE id='2'", foreignUrl),
    sql(
      "UPDATE articles SET url='https://cronista.com/espana/zbe' WHERE id='3'",
    ),
    sql(
      "INSERT INTO clusters(id,canonical_headline,source_count,first_seen_at,updated_at) VALUES('mixed','Mixed',3,1,1),('foreign','Foreign',1,2,2)",
    ),
    sql(
      "UPDATE clusters SET status='ready',shared_facts_json=?,attributed_claims_json=? WHERE id='mixed'",
      JSON.stringify(sharedFacts),
      JSON.stringify(attributedClaims),
    ),
    sql(
      "INSERT INTO cluster_articles(cluster_id,article_id) VALUES('mixed','0'),('mixed','1'),('mixed','2'),('foreign','3')",
    ),
  ]);
  const get = async (path: string, NOEMA_SCOPE?: string) =>
    worker.fetch(new Request("https://example.org/api/" + path), {
      DB,
      NOEMA_SCOPE,
    });
  const json = async (path: string, scope?: string) =>
    (await get(path, scope)).json<any>();
  expect((await json("sources")).scope).toBe("AR");
  expect((await json("sources", "global")).scope).toBe("GLOBAL");
  expect((await json("stories")).stories).toEqual([]);
  expect((await json("stories?view=few&limit=1")).stories).toMatchObject([
    {
      id: "mixed",
      canonical_headline: "Newest visible",
      status: "pending",
      summary: null,
      source_count: 2,
      sources: expect.arrayContaining(["Clarín", "La Nación"]),
    },
  ]);
  expect(await json("stories/mixed", "AR")).toMatchObject({
    canonical_headline: "Newest visible",
    status: "pending",
    sharedFacts: [],
    attributedClaims: [],
    articles: [{ url: url(1) }, { url: url(0) }],
  });
  expect((await get("stories/foreign")).status).toBe(404);
  expect((await json("stories?view=few", "GLOBAL")).stories).toMatchObject([
    { id: "foreign" },
  ]);
  // An old "ready" flag on its own cannot expose an unverified synthesis.
  expect((await json("stories", "GLOBAL")).stories).toEqual([]);
  expect((await get("stories/mixed", "GLOBAL")).status).toBe(404);
  expect((await json("stories/foreign", "GLOBAL")).articles).toHaveLength(1);
  expect(await json("stories/mixed", "US")).toMatchObject({
    source_count: 1,
    articles: [{ source_id: "cronista" }],
  });
});

async function repairFixture(n: number) {
  await runPipeline({ DB });
  const now = Date.now();
  await DB.batch([
    ...[0, 1].map((i) =>
      sql(
        "INSERT INTO clusters(id,canonical_headline,first_seen_at,updated_at,source_count) VALUES(?,?,?,?,1)",
        String(i),
        title,
        now + i,
        now,
      ),
    ),
    ...Array.from({ length: n }, (_, i) => article(i, Math.min(i, 1))),
    sql(
      "UPDATE articles SET is_hard_news=1,vector_indexed=1,published_at=?+CAST(id AS INTEGER)",
      now - 1000,
    ),
    sql(
      "INSERT INTO cluster_articles(cluster_id,article_id) SELECT CASE WHEN id='0' THEN '0' ELSE '1' END,id FROM articles",
    ),
  ]);
  const fake = fakeVectorize();
  const run = vi.fn(async (_: string, { text }: { text: string[] }) => ({
    data: text.map(() => [1, 0]),
  }));
  return {
    ...fake,
    run,
    env: { ...bindings(run), VECTORIZE: fake.VECTORIZE },
    now,
  };
}

it("validates incoming hits against D1 even below five stale neighbors", async () => {
  const { env, vectors, now } = await repairFixture(6);
  const assign = await clusterer(env, now);
  for (let i = 0; i < 6; i++)
    vectors.set(String(i), {
      id: String(i),
      values: i === 5 ? [0, 1] : [1, 0],
      metadata: { cluster: "0", time: now },
    });
  expect(await assign(title, "new")).toMatchObject({ id: "new", score: 0 });
  await sql(
    "UPDATE articles SET embedding_version=2,embedding='[0,1]' WHERE id='0'",
  ).run();
  expect(await assign(title, "new")).toMatchObject({ id: "new", score: 0 });
  await sql(
    "UPDATE articles SET embedding_version=2,embedding=? WHERE id='5'",
    JSON.stringify([0.82, Math.sqrt(1 - 0.82 ** 2)]),
  ).run();
  const match = await assign(title, "new");
  expect(match.id).toBe("1");
  expect(match.score).toBeCloseTo(0.82);
});

it("recomputes a missing version 2 embedding before replay", async () => {
  const { env } = await repairFixture(2);
  await runPipeline(env);
  await sql("UPDATE articles SET embedding=NULL WHERE id='0'").run();
  await runPipeline(env);
  expect(
    await sql(
      "SELECT embedding_version,embedding FROM articles WHERE id='0'",
    ).first(),
  ).toEqual({ embedding_version: 2, embedding: "[1,0]" });
  await runPipeline(env);
  expect(
    await sql("SELECT MIN(embedding_version) AS v FROM articles").first("v"),
  ).toBe(3);
});

it.each([75000, 91000])(
  "commits slow replay and respects synthesis admission after %i ms",
  async (delay) => {
    const { env, now, run } = await repairFixture(11);
    await DB.batch([
      sql("UPDATE articles SET embedding_version=2,embedding='[1,0]'"),
      sql("UPDATE articles SET source_id=? WHERE id='2'", SOURCES[2].id),
    ]);
    const clock = vi.spyOn(Date, "now").mockReturnValue(now);
    run.mockImplementation(async (_, { text }) => {
      if (!text) throw Error("synthesis attempted");
      clock.mockReturnValue(now + delay);
      return { data: text.map(() => [1, 0]) };
    });
    await runPipeline(env);
    expect(run.mock.calls.filter(([, input]) => input.text)).toHaveLength(1);
    expect(
      await sql(
        "SELECT COUNT(*) AS n FROM articles WHERE embedding_version=3",
      ).first("n"),
    ).toBe(10);
    expect(
      await sql(
        "SELECT count(*) AS n FROM edition_jobs WHERE attempted_at IS NOT NULL",
      ).first("n"),
    ).toBe(delay < 90000 ? 1 : 0);
    expect(
      await sql(
        "SELECT SUM(metadata_pending) AS n FROM cluster_articles",
      ).first("n"),
    ).toBe(10);
  },
);

it("batches legacy repairs before replay and skips expired articles", async () => {
  const { env, run, query, upsert } = await repairFixture(43);
  await sql("UPDATE articles SET embedding_version=2 WHERE id='42'").run();
  await sql("UPDATE articles SET published_at=0 WHERE id='41'").run();
  await runPipeline(env);
  expect(run.mock.calls.map(([, input]) => input.text)).toEqual([
    Array(20).fill(title + "\n" + description),
    Array(20).fill(title + "\n" + description),
  ]);
  expect(upsert.mock.calls.map(([batch]) => batch.length)).toEqual([20, 20]);
  expect(
    await sql(
      "SELECT COUNT(*) AS n FROM articles WHERE embedding_version=2 AND vector_indexed=1",
    ).first("n"),
  ).toBe(41);
  await runPipeline(env);
  expect(query).not.toHaveBeenCalled();
  expect(
    await sql("SELECT id FROM articles WHERE embedding_version=1").first("id"),
  ).toBe("41");
}, 30000);

it("marks new articles as version 2 and repairs a missing vector on replay", async () => {
  await runPipeline({ DB });
  await article(0).run();
  const { VECTORIZE, vectors } = fakeVectorize();
  const env = {
    ...bindings(async (_: string, { text }: { text?: string[] }) =>
      text
        ? { data: [[1, 0]] }
        : { response: { isHardNews: true, isLoadedHeadline: false } },
    ),
    VECTORIZE,
  };
  await runPipeline(env);
  expect(
    await sql(
      "SELECT vector_indexed,embedding_version,embedding FROM articles",
    ).first(),
  ).toEqual({ vector_indexed: 1, embedding_version: 2, embedding: "[1,0]" });
  vectors.clear();
  await runPipeline(env);
  expect(vectors.get("0")?.values).toEqual([1, 0]);
  expect(
    await sql("SELECT embedding_version FROM articles").first(
      "embedding_version",
    ),
  ).toBe(3);
}, 30000);

it.each([0, 0.819, 0.82, 0.9])(
  "replays at fresh cosine %s even when Vectorize would decide the opposite",
  async (score) => {
    const { env, vectors, run, query, getByIds, upsert } =
      await repairFixture(2);
    const neighbor = [score, Math.sqrt(1 - score ** 2)];
    run.mockResolvedValue({ data: [[1, 0], neighbor] });
    await runPipeline(env);
    expect(
      await sql("SELECT embedding FROM articles WHERE id='1'").first(
        "embedding",
      ),
    ).toBe(JSON.stringify(neighbor));
    // Keep both stale neighbors visible throughout replay.
    vectors.get("1")!.values = score >= 0.82 ? [0, 1] : [1, 0];
    vectors.get("0")!.values = score >= 0.82 ? [0, 1] : neighbor;
    upsert.mockImplementation(async () => {});
    await runPipeline(env);
    expect(query).not.toHaveBeenCalled();
    expect(getByIds).not.toHaveBeenCalled();
    expect(
      await sql(
        "SELECT COUNT(DISTINCT cluster_id) AS n FROM cluster_articles",
      ).first("n"),
    ).toBe(score >= 0.82 ? 1 : 2);
    expect(
      await sql("SELECT MIN(embedding_version) AS v FROM articles").first("v"),
    ).toBe(3);
    for (const mock of [run, query, getByIds, upsert]) mock.mockClear();
    await runPipeline(env);
    for (const mock of [run, query, getByIds, upsert])
      expect(mock).not.toHaveBeenCalled();
  },
  30000,
);

it.each([false, true])(
  "keeps AB separate from C after replay (refresh interrupted: %s)",
  async (interrupted) => {
    const { env, now, upsert } = await repairFixture(3);
    // A matches both B and C. Replaying A after merging AB would absorb C.
    await DB.batch([
      sql(
        "INSERT INTO clusters(id,canonical_headline,first_seen_at,updated_at,source_count) VALUES('2','C',?,?,1)",
        now + 2,
        now,
      ),
      sql("UPDATE cluster_articles SET cluster_id='2' WHERE article_id='2'"),
      sql(`UPDATE articles SET embedding_version=CASE WHEN id='0' THEN 2 ELSE 3 END,
        embedding=CASE id WHEN '0' THEN '[1,0]' WHEN '1' THEN '[0.95,0.31225]' ELSE '[0.85,-0.52678]' END`),
    ]);
    if (interrupted)
      upsert
        .mockResolvedValueOnce(undefined)
        .mockRejectedValueOnce(Error("offline"));
    await runPipeline(env);
    expect(
      await sql(
        "SELECT SUM(metadata_pending) AS n FROM cluster_articles",
      ).first("n"),
    ).toBe(Number(interrupted));
    await runPipeline(env);
    expect(
      (
        await sql(
          "SELECT cluster_id,metadata_pending FROM cluster_articles ORDER BY article_id",
        ).all()
      ).results,
    ).toEqual(
      ["0", "0", "2"].map((cluster_id) => ({
        cluster_id,
        metadata_pending: 0,
      })),
    );
  },
);

it.each(["embedding", "upsert"])(
  "retries failed repair %s without starving synthesis",
  async (operation) => {
    const { env, run, upsert } = await repairFixture(4);
    await DB.batch([
      sql("UPDATE articles SET source_id=? WHERE id='2'", SOURCES[2].id),
      sql("UPDATE articles SET source_id=? WHERE id='3'", SOURCES[3].id),
      sql("UPDATE clusters SET source_count=3 WHERE id='1'"),
    ]);
    for (let attempt = 1; attempt <= 2; attempt++) {
      (operation === "embedding" ? run : upsert).mockRejectedValueOnce(
        Error("offline"),
      );
      await sql("UPDATE edition_jobs SET due_at=0").run();
      await runPipeline(env);
      expect(
        await sql("SELECT synthesis_attempts FROM clusters WHERE id='1'").first(
          "synthesis_attempts",
        ),
      ).toBe(attempt);
      expect(
        await sql("SELECT MAX(embedding_version) AS v FROM articles").first(
          "v",
        ),
      ).toBe(1);
      expect(
        await sql(
          "SELECT COUNT(*) AS n FROM pipeline_runs WHERE status='partial' AND error_message LIKE '%vector repair%'",
        ).first("n"),
      ).toBe(attempt);
    }
    await runPipeline(env);
    expect(
      await sql("SELECT MIN(embedding_version) AS v FROM articles").first("v"),
    ).toBe(2);
  },
);

it("resumes a crashed metadata refresh for all moved members, including version 3", async () => {
  const { env, vectors, upsert } = await repairFixture(3);
  await runPipeline(env);
  await DB.batch([
    sql("UPDATE articles SET embedding_version=3 WHERE id='2'"),
    sql("INSERT INTO votes VALUES('0','a',1),('1','a',2),('1','b',3)"),
    sql("INSERT INTO reports VALUES('r','1','error',NULL,'b',3)"),
  ]);
  upsert
    .mockResolvedValueOnce(undefined)
    .mockRejectedValueOnce(Error("interrupted"));
  await runPipeline(env);
  expect(
    await sql("SELECT embedding_version FROM articles WHERE id='0'").first(
      "embedding_version",
    ),
  ).toBe(3);
  expect(
    (
      await sql(
        "SELECT id,source_count,votes_count,revision FROM clusters ORDER BY id",
      ).all()
    ).results,
  ).toEqual([
    { id: "0", source_count: 2, votes_count: 2, revision: 2 },
    { id: "1", source_count: 0, votes_count: 0, revision: 1 },
  ]);
  expect(await sql("SELECT cluster_id FROM reports").first("cluster_id")).toBe(
    "0",
  );
  await runPipeline(env);
  expect([...vectors.values()].map((v) => v.metadata?.cluster)).toEqual([
    "0",
    "0",
    "0",
  ]);
  expect(
    await sql(
      "SELECT COUNT(*) AS n FROM cluster_articles WHERE cluster_id='0' AND metadata_pending=0",
    ).first("n"),
  ).toBe(3);
}, 30000);

it("finishes only the admitted repair batch at the run deadline", async () => {
  const { env, run, now } = await repairFixture(21);
  const clock = vi.spyOn(Date, "now").mockReturnValue(now);
  run.mockImplementationOnce(async (_, { text }) => {
    clock.mockReturnValue(now + 90000);
    return { data: text.map(() => [1, 0]) };
  });
  await runPipeline(env);
  expect(run).toHaveBeenCalledOnce();
  expect(
    await sql(
      "SELECT COUNT(*) AS n FROM articles WHERE embedding_version=2",
    ).first("n"),
  ).toBe(20);
}, 30000);

it("rejects a matching article whose current cluster has expired", async () => {
  const { env, vectors, now } = await repairFixture(2);
  await runPipeline(env);
  await DB.batch([
    sql("UPDATE articles SET embedding_version=3 WHERE id='1'"),
    sql("UPDATE clusters SET first_seen_at=0 WHERE id='1'"),
  ]);
  vectors.set("1", {
    id: "1",
    values: [1, 0],
    metadata: { cluster: "0", time: now - 999 },
  });
  await runPipeline(env);
  expect(
    await sql(
      "SELECT COUNT(DISTINCT cluster_id) AS n FROM cluster_articles",
    ).first("n"),
  ).toBe(2);
}, 30000);

it("marks an expired cluster's recent article complete without absorbing a live story", async () => {
  const { env, query, run } = await repairFixture(2);
  await runPipeline(env);
  await sql("UPDATE clusters SET first_seen_at=0 WHERE id='0'").run();
  run.mockClear();
  await runPipeline(env);
  expect(query).not.toHaveBeenCalled();
  expect(run.mock.calls[0][1].text).toHaveLength(1);
  expect(
    await sql(
      "SELECT MIN(embedding_version) AS v, COUNT(DISTINCT cluster_id) AS n FROM articles JOIN cluster_articles ON article_id=id",
    ).first(),
  ).toEqual({ v: 3, n: 2 });
});

it("replays stale vectors using fresh batched embeddings and current metadata", async () => {
  const { env, vectors, run, query } = await repairFixture(2);
  await runPipeline(env);
  vectors.get("0")!.values = [0, 1];
  run.mockClear();
  await runPipeline(env);
  expect(run.mock.calls.map(([, input]) => input.text)).toEqual([
    Array(2).fill(title + "\n" + description),
  ]);
  expect(query).not.toHaveBeenCalled();
  expect(vectors.get("0")!.values).toEqual([1, 0]);
  expect(vectors.get("1")!.metadata?.cluster).toBe("0");
});

it("looks past a stronger same-cluster match and rejects actions on the emptied story", async () => {
  const { env, vectors } = await repairFixture(3);
  await runPipeline(env);
  await sql(
    "UPDATE cluster_articles SET cluster_id='0' WHERE article_id='2'",
  ).run();
  await sql("UPDATE articles SET embedding_version=3 WHERE id='1'").run();
  // Article 2 still advertises cluster 1, but now belongs to 0.
  vectors.get("1")!.values = [0.9, Math.sqrt(0.19)];
  await runPipeline(env);
  expect(
    await sql(
      "SELECT COUNT(*) AS n FROM cluster_articles WHERE cluster_id='0'",
    ).first("n"),
  ).toBe(3);
  for (const action of ["vote", "report"]) {
    const response = await worker.fetch(
      new Request("https://example.org/api/stories/1/" + action, {
        method: "POST",
      }),
      env,
    );
    expect(response.status).toBe(404);
  }
});

it.each(["ready", "failed", "pending"])(
  "preserves a published synthesis when the survivor is %s",
  async (status) => {
    const { env } = await repairFixture(2);
    await runPipeline(env);
    await sql(
      `UPDATE clusters SET status=CASE WHEN id='0' THEN ? ELSE 'ready' END,
    canonical_headline='headline'||id,shared_facts_json='['||id||']',attributed_claims_json='['||id||']',
    prompt_version='v'||id,synthesized_source_count=1+id,synthesized_at=100+id,
    synthesis_attempts=3,next_synthesis_at=123`,
      status,
    ).run();
    await runPipeline(env);
    const id = status === "ready" ? 0 : 1;
    expect(
      await sql("SELECT * FROM clusters WHERE id='0'").first(),
    ).toMatchObject({
      status: "ready",
      canonical_headline: "headline" + id,
      shared_facts_json: "[" + id + "]",
      attributed_claims_json: "[" + id + "]",
      prompt_version: "v" + id,
      synthesized_source_count: 1 + id,
      synthesized_at: 100 + id,
      synthesis_attempts: 0,
      next_synthesis_at: 0,
    });
  },
);

it.each(["failed", "pending"])(
  "resets %s retries on a distinct source",
  async (status) => {
    const { env } = await repairFixture(2);
    await runPipeline(env);
    await sql(
      "UPDATE clusters SET status=?,synthesis_attempts=3,next_synthesis_at=123 WHERE id='0'",
      status,
    ).run();
    await runPipeline(env);
    expect(
      await sql("SELECT * FROM clusters WHERE id='0'").first(),
    ).toMatchObject({
      status: "pending",
      source_count: 2,
      synthesis_attempts: 0,
      next_synthesis_at: 0,
    });
  },
);

it("repairs before synthesis can overrun the 90 second budget", async () => {
  const { env, now, run } = await repairFixture(6);
  await DB.batch([
    sql(
      "UPDATE cluster_articles SET cluster_id='0' WHERE article_id IN ('1','2')",
    ),
    ...[0, 1, 2, 3, 4, 5].map((i) =>
      sql(
        "UPDATE articles SET source_id=? WHERE id=?",
        SOURCES[i].id,
        String(i),
      ),
    ),
    sql("UPDATE clusters SET source_count=3"),
  ]);
  await independentTitles();
  const clock = vi.spyOn(Date, "now").mockReturnValue(now);
  run.mockImplementation(async (_, { text }) => {
    if (text) return { data: text.map(() => [1, 0]) };
    clock.mockReturnValue(now + 91000);
    throw Error("slow synthesis");
  });
  await runPipeline(env);
  expect(
    await sql("SELECT SUM(outages) AS n FROM edition_jobs").first("n"),
  ).toBe(1);
  expect(
    await sql("SELECT MIN(embedding_version) AS v FROM articles").first("v"),
  ).toBe(2);
});

it("merges two clusters of 11 even when each has ten closer neighbors", async () => {
  const { env, run, query } = await repairFixture(22);
  await DB.batch([
    sql(
      "UPDATE cluster_articles SET cluster_id='0' WHERE CAST(article_id AS INTEGER)<11",
    ),
    sql(
      "UPDATE articles SET title='Other story' WHERE CAST(id AS INTEGER)>=11",
    ),
  ]);
  run.mockImplementation(async (_, { text }) => ({
    data: text.map((t) =>
      t.startsWith("Other") ? [0.9, Math.sqrt(0.19)] : [1, 0],
    ),
  }));
  await runPipeline(env);
  await runPipeline(env);
  expect(query).not.toHaveBeenCalled();
  expect(
    await sql(
      "SELECT COUNT(*) AS n FROM cluster_articles WHERE cluster_id='0'",
    ).first("n"),
  ).toBe(22);
}, 30000);

it.each(["vote", "report"])(
  "returns 404 if a merge races a %s insert",
  async (action) => {
    const { env } = await repairFixture(2);
    await runPipeline(env);
    const post = (ip: string, db = DB) =>
      worker.fetch(
        new Request("https://example.org/api/stories/1/" + action, {
          method: "POST",
          headers: { "CF-Connecting-IP": ip },
          body: JSON.stringify({ reason: "error" }),
        }),
        { ...env, DB: db, VOTER_HASH_SALT: "salt" },
      );
    if (action === "vote") {
      expect(await (await post("a")).json()).toEqual({ ok: true, added: true });
      expect(await (await post("a")).json()).toEqual({
        ok: true,
        added: false,
      });
    }
    const racing = {
      prepare: (q: string) => DB.prepare(q),
      async batch(statements: D1PreparedStatement[]) {
        const result = await DB.batch(statements);
        await runPipeline(env);
        return result;
      },
    } as D1Database;
    expect((await post("b", racing)).status).toBe(404);
  },
);

function staged(mode: string, answer: () => unknown) {
  const index = fakeVectorize();
  const judge = vi.fn(async (_input: unknown) => answer());
  const run = vi.fn(
    async (model: string, input: { text?: string[]; max_tokens?: number }) => {
      if (input.text)
        return {
          data: input.text.map((t) =>
            (t.startsWith("Otra") ? [1, 0] : [0.7, 0.71]).concat(
              Array(1022).fill(0),
            ),
          ),
        };
      if (model === "test-judge") return judge(input);
      if (input.max_tokens === 80)
        return { response: { isHardNews: true, isLoadedHeadline: false } };
      return generateEdition(input, 3);
    },
  );
  const env = {
    ...bindings(run),
    VECTORIZE: index.VECTORIZE,
    CLUSTER_MODE: mode,
    CLUSTER_JUDGE_MODEL: "test-judge",
  };
  return { env, index, judge, run };
}

it("keeps the legacy groups and persists a separate shadow history across runs", async () => {
  await runPipeline({ DB });
  const { env, judge, index } = staged("shadow", () => ({
    response: '{"match":1}',
  }));
  index.query.mockResolvedValue({ matches: [] });
  await article(0).run();
  await runPipeline(env);
  await article(1, 1, "Otra perspectiva").run();
  await runPipeline(env);
  expect(judge).toHaveBeenCalledOnce();
  expect(
    (
      await sql(
        "SELECT article_id,cluster_id FROM cluster_articles ORDER BY article_id",
      ).all()
    ).results,
  ).toEqual([
    { article_id: "0", cluster_id: "0" },
    { article_id: "1", cluster_id: "1" },
  ]);
  expect(
    await sql("SELECT * FROM cluster_decisions WHERE article_id='1'").first(),
  ).toMatchObject({
    mode: "shadow",
    published_id: "1",
    proposed_id: "0",
    outcome: "join",
  });
  await article(2).run();
  await runPipeline(env);
  expect(
    JSON.parse(
      (await sql(
        "SELECT candidates FROM cluster_decisions WHERE article_id='2'",
      ).first<string>("candidates")) ?? "",
    ),
  ).toHaveLength(1);
});

it("uses D1 across runs in on mode, embeds the excerpt and only judges headlines and descriptions", async () => {
  await runPipeline({ DB });
  const { env, index, judge, run } = staged("on", () => ({
    response: { match: 1 },
  }));
  await article(0).run();
  await runPipeline(env);
  await article(1).run();
  await sql(
    "UPDATE articles SET excerpt='secreto Leer más' WHERE id='1'",
  ).run();
  await runPipeline(env);
  expect(run).toHaveBeenCalledWith(
    "@cf/baai/bge-m3",
    {
      text: [title + "\nsecreto"],
    },
    expect.objectContaining({ signal: expect.anything() }),
  );
  expect(JSON.stringify(judge.mock.calls)).toContain(description);
  expect(JSON.stringify(judge.mock.calls)).not.toContain("secreto");
  expect(
    await sql(
      "SELECT cluster_id FROM cluster_articles WHERE article_id='1'",
    ).first(),
  ).toEqual({ cluster_id: "0" });
  expect(index.query).not.toHaveBeenCalled();
  expect(index.upsert).not.toHaveBeenCalled();
});

it.each([
  ["reject", () => ({ response: '{"match":null}' })],
  ["judge_error", () => ({ response: { match: 7 } })],
  [
    "judge_error",
    () => {
      throw Error("unavailable");
    },
  ],
  ["timeout", () => new Promise(() => {})],
] as const)(
  "isolates %s and respects the call budget",
  async (reason, answer) => {
    await runPipeline({ DB });
    const { env, judge } = staged("on", answer);
    await DB.batch([article(0), article(1), article(2)]);
    await sql("UPDATE articles SET published_at=?", Date.now()).run();
    await runPipeline({ ...env, CLUSTER_JUDGE_BUDGET: "1" });
    expect(judge).toHaveBeenCalledOnce();
    const outcomes =
      reason === "reject" ? ["no_candidate", "reject"] : ["no_candidate"];
    expect(
      (
        await sql(
          "SELECT article_id,proposed_id,outcome FROM cluster_decisions ORDER BY article_id",
        ).all()
      ).results,
    ).toEqual(
      outcomes.map((outcome, i) => ({
        article_id: String(i),
        proposed_id: String(i),
        outcome,
      })),
    );
    expect(await sql("SELECT count(*) n FROM clusters").first("n")).toBe(
      outcomes.length,
    );
    expect(
      (
        await sql(
          "SELECT reason FROM article_retries ORDER BY article_id",
        ).all()
      ).results,
    ).toEqual(
      (reason === "reject" ? ["budget"] : [reason, "budget"]).map((r) => ({
        reason: r,
      })),
    );
    expect(
      await sql(
        "SELECT count(*) n FROM articles WHERE is_hard_news IS NULL",
      ).first("n"),
    ).toBe(3 - outcomes.length);
  },
  15000,
);

it("still synthesizes an eligible story after a judge outage", async () => {
  await runPipeline({ DB });
  const { env, judge } = staged("on", () => ({ response: { match: 1 } }));
  judge
    .mockImplementationOnce(async () => ({ response: { match: 1 } }))
    .mockImplementationOnce(async () => ({ response: { match: 1 } }))
    .mockRejectedValueOnce(Error("down"));
  await DB.batch([article(0), article(1), article(2), article(3)]);
  await independentTitles();
  await sql("UPDATE articles SET published_at=?", Date.now()).run();
  await runPipeline(env);
  expect(
    await sql("SELECT status FROM clusters WHERE id='0'").first("status"),
  ).toBe("ready");
  expect(
    await sql("SELECT reason FROM article_retries WHERE article_id='3'").first(
      "reason",
    ),
  ).toBe("judge_error");
  await sql("UPDATE article_retries SET due_at=0").run();
  await runPipeline(env);
  expect(
    await sql(
      "SELECT outcome FROM cluster_decisions WHERE article_id='3'",
    ).first("outcome"),
  ).toBe("join");
  expect(await sql("SELECT count(*) n FROM article_retries").first("n")).toBe(
    0,
  );
});

it("excludes expired articles and clusters from the D1 window", async () => {
  await runPipeline({ DB });
  const { env, judge } = staged("on", () => ({ response: { match: null } }));
  await DB.batch([article(0), article(1)]);
  await runPipeline(env);
  await sql("UPDATE articles SET published_at=1 WHERE id='0'").run();
  await sql("UPDATE clusters SET first_seen_at=1 WHERE id='1'").run();
  judge.mockClear();
  await article(2).run();
  await runPipeline(env);
  expect(judge).not.toHaveBeenCalled();
  expect(
    await sql(
      "SELECT outcome FROM cluster_decisions WHERE article_id='2'",
    ).first("outcome"),
  ).toBe("no_candidate");
});

it("continues publication, replay and synthesis after a shadow enqueue abort", async () => {
  await runPipeline({ DB });
  const { env } = staged("shadow", () => ({ response: { match: null } }));
  await article(0).run();
  await runPipeline(env);
  await sql(`CREATE TRIGGER fail_queue BEFORE INSERT ON cluster_decisions
    BEGIN SELECT RAISE(ABORT,'queue failure'); END`).run();
  try {
    await DB.batch([article(1), article(2)]);
    await independentTitles();
    await runPipeline(env);
    expect(await cluster()).toMatchObject({ source_count: 3, status: "ready" });
    expect(
      await sql("SELECT embedding_version FROM articles WHERE id='0'").first(
        "embedding_version",
      ),
    ).toBe(3);
    expect(
      await sql("SELECT count(*) n FROM cluster_decisions").first("n"),
    ).toBe(1);
    expect(
      await sql(
        "SELECT error_message FROM pipeline_runs WHERE status='partial'",
      ).first("error_message"),
    ).toContain("shadow enqueue");
  } finally {
    await sql("DROP TRIGGER fail_queue").run();
  }
});

it.each([true, false])(
  "filters shadow members by simulated fact age (live: %s)",
  async (live) => {
    await runPipeline({ DB });
    const { env, index } = staged("shadow", () => ({
      response: { match: live ? null : 1 },
    }));
    if (!live) index.query.mockResolvedValue({ matches: [] });
    const hour = 3600000;
    const old = Date.now() - 35 * hour;
    await article(0).run();
    await runPipeline(env);
    await DB.batch([
      sql("UPDATE articles SET published_at=?", old),
      sql("UPDATE clusters SET first_seen_at=?", old),
      sql("UPDATE cluster_decisions SET proposed_first_seen_at=?", old),
      article(1, 1, live ? title : "Otra perspectiva"),
    ]);
    await runPipeline(env);
    expect(
      await sql(
        "SELECT proposed_id,published_id FROM cluster_decisions WHERE article_id='1'",
      ).first(),
    ).toEqual({
      proposed_id: live ? "1" : "0",
      published_id: live ? "0" : "1",
    });
    await article(2).run();
    await runPipeline(env, Date.now() + 2 * hour);
    expect(
      await sql(
        "SELECT outcome FROM cluster_decisions WHERE article_id='2'",
      ).first("outcome"),
    ).toBe(live ? "reject" : "no_candidate");
  },
);

it.each(["shadow", undefined])(
  "preserves rejections and mixed groups on rollback to %s",
  async (mode) => {
    await runPipeline({ DB });
    const { env, index } = staged("on", () => ({ response: { match: null } }));
    await DB.batch([
      article(0),
      article(1),
      sql("UPDATE articles SET published_at=?", Date.now()),
    ]);
    await runPipeline(env);
    expect(
      await sql(
        "SELECT outcome FROM cluster_decisions WHERE article_id='1'",
      ).first("outcome"),
    ).toBe("reject");
    const legacy = { ...env, CLUSTER_MODE: mode };
    index.query.mockResolvedValue({ matches: [] });
    await article(2).run();
    await runPipeline(legacy);
    // An indexed legacy neighbor in group 1 must not expose it as a replay target.
    await sql(
      "UPDATE cluster_articles SET cluster_id='1' WHERE article_id='2'",
    ).run();
    await article(3).run();
    await runPipeline(legacy);
    await runPipeline(legacy);
    expect(
      (
        await sql(
          "SELECT id,embedding_version,cluster_id FROM articles JOIN cluster_articles ON id=article_id ORDER BY id",
        ).all()
      ).results,
    ).toEqual([
      { id: "0", embedding_version: 4, cluster_id: "0" },
      { id: "1", embedding_version: 4, cluster_id: "1" },
      { id: "2", embedding_version: 2, cluster_id: "1" },
      { id: "3", embedding_version: 3, cluster_id: "3" },
    ]);
  },
);

it.each(["on", "shadow"])(
  "skips malformed window rows in %s and counts them once",
  async (mode) => {
    await runPipeline({ DB });
    const { env } = staged(mode, () => ({ response: { match: null } }));
    await DB.batch([article(0), article(1), article(2), article(3)]);
    await runPipeline(env);
    const table =
      mode === "on"
        ? "articles SET embedding"
        : "cluster_decisions SET shadow_embedding";
    const key = mode === "on" ? "id" : "article_id";
    await DB.batch([
      sql(
        `UPDATE ${table}=CASE ${key} WHEN '0' THEN '[' WHEN '1' THEN '[1]' WHEN '2' THEN ? END WHERE ${key}<>'3'`,
        JSON.stringify(Array(1024).fill(0)),
      ),
      article(4),
      article(5),
    ]);
    await runPipeline(env);
    expect(console.warn).toHaveBeenCalledWith(
      expect.stringContaining('"invalid":3'),
    );
    expect(
      await sql(
        "SELECT count(*) n FROM cluster_decisions WHERE article_id IN ('4','5') AND outcome='reject'",
      ).first("n"),
    ).toBe(2);
  },
);

it("attempts a failed window initialization only once per run", async () => {
  await runPipeline({ DB });
  const { env } = staged("on", () => ({ response: { match: null } }));
  await DB.batch([article(0), article(1), article(2)]);
  let reads = 0;
  const failing = {
    prepare(q: string) {
      if (q.includes("INDEXED BY article_window")) {
        reads++;
        throw Error("window unavailable");
      }
      return DB.prepare(q);
    },
    batch: DB.batch.bind(DB),
  } as D1Database;
  await runPipeline({ ...env, DB: failing });
  expect(reads).toBe(1);
  expect(await sql("SELECT count(*) n FROM article_retries").first("n")).toBe(
    3,
  );
  await sql("UPDATE article_retries SET due_at=0").run();
  await runPipeline(env);
  expect(await sql("SELECT count(*) n FROM cluster_decisions").first("n")).toBe(
    3,
  );
});

it("expires pending shadow work and drops only old vectors even after switching on", async () => {
  await runPipeline({ DB });
  const { env } = staged("shadow", () => ({ response: { match: null } }));
  await DB.batch([
    article(0),
    article(1),
    article(2),
    sql("UPDATE articles SET published_at=?", Date.now()),
  ]);
  await runPipeline(env);
  await DB.batch([
    sql("UPDATE articles SET published_at=1 WHERE id IN ('0','1')"),
    sql(
      "UPDATE cluster_decisions SET outcome=NULL,decided_at=NULL,shadow_embedding=NULL WHERE article_id='1'",
    ),
  ]);
  await runPipeline({ ...env, CLUSTER_MODE: "on" });
  expect(
    (
      await sql(
        "SELECT article_id,outcome,shadow_embedding IS NULL cleared,decided_at IS NOT NULL decided FROM cluster_decisions ORDER BY article_id",
      ).all()
    ).results,
  ).toEqual([
    { article_id: "0", outcome: "no_candidate", cleared: 1, decided: 1 },
    { article_id: "1", outcome: "expired", cleared: 1, decided: 1 },
    { article_id: "2", outcome: "reject", cleared: 0, decided: 1 },
  ]);
});

it("drains expired shadow work in bounded batches", async () => {
  await runPipeline({ DB });
  await DB.batch([
    sql(
      `WITH RECURSIVE ids(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM ids WHERE i<101)
      INSERT INTO articles(id,source_id,url,normalized_url,url_hash,title,published_at,fetched_at)
      SELECT i,?,i,i,i,'old',1,1 FROM ids`,
      SOURCES[0].id,
    ),
    sql(`INSERT INTO cluster_decisions(article_id,run_id,mode,published_id)
      SELECT id,'old','shadow',id FROM articles`),
  ]);
  for (const n of [100, 101]) {
    await runPipeline({ DB, CLUSTER_MODE: "shadow" });
    expect(
      await sql(
        "SELECT count(*) n FROM cluster_decisions WHERE outcome='expired'",
      ).first("n"),
    ).toBe(n);
  }
});

import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { getPlatformProxy } from "wrangler";
import type { Env } from "../src/env";
import { pollFeeds } from "../src/pipeline/feeds";
import { pipelineLease } from "../src/pipeline/lease";
import { parseTavilyFeed, fetchTavilyFeeds } from "../src/pipeline/tavily";
import { SOURCES } from "../src/sources/catalog";
import { upgradeSchema } from "./migrations";
import { tavilyResponse } from "./tavily-mock";

const { politica, sociedad } = JSON.parse(
  readFileSync("tests/fixtures/infobae-tavily.json", "utf8"),
);
const feeds = SOURCES.find((s) => s.id === "infobae")!.feedUrls;
const start = Date.parse("2026-12-28T18:00:00.123Z");
const hour = 3600000;
const endpoint = "https://api.tavily.com/extract";
const key = "test-credential";
const single =
  '<![CDATA[Impuestos &amp; tarifas]]>https://www.infobae.com/economia/nota/?utm_source=xMon, 28 Dec 2026 17:30:00 +0000![foto](image) **Uno** &amp; *dos*\n\n[tres](url "title")]]&gt;Autor';

it("keeps the first article after each channel and cleans both captured feeds", () => {
  const politics = parseTavilyFeed(politica, false, feeds[0]);
  const society = parseTavilyFeed(sociedad, false, feeds[2]);
  expect(politics).toHaveLength(3);
  expect(society).toHaveLength(2);
  expect(politics[0]).toMatchObject({
    title:
      "Con críticas al Gobierno nacional, Kicillof envía recursos bonaerenses a las provincias afectadas por las inundaciones",
    publishedAt: "2026-12-28T16:54:24.000Z",
    section: "politica",
    description: expect.stringMatching(
      /^El gobierno de Axel Kicillof .*Iguazú\.$/,
    ),
  });
  expect(society[0]).toMatchObject({
    title:
      "Condenaron a “La Toretto” a 10 años de prisión por la muerte del motociclista Walter Armand",
    publishedAt: "2026-12-28T17:31:28.000Z",
    section: "sociedad",
    description: expect.stringContaining("La Plata condenó a Felicitas Alvite"),
  });
  for (const item of [...politics, ...society]) {
    expect(item.url).toMatch(/^https:\/\/www\.infobae\.com\/[\w/-]+\/$/);
    expect(item.normalizedUrl).toBe(item.url);
    expect(item.excerpt).toHaveLength(1500);
    expect(item.excerpt.startsWith(item.description)).toBe(true);
    expect(item.excerpt).not.toMatch(/\*|\]\(|\]\](?:>|&gt;)/);
  }
});
it("handles a single URL, encoded terminator, and excerpt-only feeds", () => {
  expect(parseTavilyFeed(single)[0]).toMatchObject({
    title: "Impuestos & tarifas",
    section: "economia",
    description: "Uno & dos",
    excerpt: "Uno & dos tres",
  });
  expect(parseTavilyFeed(single, true)[0].excerpt).toBe("Uno & dos");
  for (const bad of [
    "stripped",
    politica.split("hourly1")[0],
    "<![CDATA[broken]]>",
  ])
    expect(() => parseTavilyFeed(bad)).toThrow("Invalid Tavily feed markdown");
});

it("skips a malformed article URL and keeps the following item", () => {
  const broken = single.replace("www.infobae.com", "www.infobae.com:bad");
  expect(parseTavilyFeed(broken + single)).toEqual(parseTavilyFeed(single));
});
it("removes heading markers from the first and subsequent paragraphs", () => {
  const markdown = single.replace(/!\[foto\].*/s, "## Uno\n\n###### Dos");
  expect(parseTavilyFeed(markdown)[0]).toMatchObject({
    description: "Uno",
    excerpt: "Uno Dos",
  });
});

let lease: ReturnType<typeof pipelineLease>, dispose: () => Promise<void>;
beforeAll(async () => {
  const proxy = await getPlatformProxy<Env>({ persist: false });
  dispose = proxy.dispose;
  const { DB } = proxy.env;
  for (const statement of readFileSync("migrations/0001_init.sql", "utf8")
    .trim()
    .split(/;\n(?=CREATE)/))
    await DB.prepare(statement).run();
  await upgradeSchema(DB);
  lease = pipelineLease(DB, "test");
  expect(await lease.acquire()).toBe(true);
}, 30000);
afterAll(() => dispose());
const post = vi.fn(async (init: RequestInit) => tavilyResponse(init, single));
beforeEach(async () => {
  await lease.write([
    lease.sql("DELETE FROM articles"),
    lease.sql("DELETE FROM feed_state"),
  ]);
  vi.spyOn(Date, "now").mockReturnValue(start);
  vi.spyOn(console, "warn").mockImplementation(() => {});
  post.mockClear();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) =>
      url === endpoint ? post(init) : new Response("<rss><channel/></rss>"),
    ),
  );
});
async function poll(apiKey?: string, admit = true) {
  const stats = { ok: 0, failed: 0, fetched: 0, kept: 0 };
  const errors: string[] = [];
  await pollFeeds(lease, () => admit, stats, errors, "AR", apiKey);
  return { ...stats, errors };
}
const state = async () =>
  (
    await lease
      .sql(
        "SELECT * FROM feed_state WHERE source_id='infobae' ORDER BY feed_url",
      )
      .all()
  ).results;

it("posts all three cache-busted URLs once and stores a deduplicated canonical article", async () => {
  expect(await poll(key)).toMatchObject({ failed: 0, fetched: 3, kept: 1 });
  expect(post).toHaveBeenCalledTimes(1);
  const [request] = post.mock.calls[0];
  expect(request).toMatchObject({
    method: "POST",
    headers: {
      Authorization: "Bearer " + key,
      "Content-Type": "application/json",
    },
  });
  const body = JSON.parse(String(request.body));
  expect(body).toEqual({
    urls: expect.arrayContaining(
      feeds.map((url) => url + "?_t=" + Math.floor(start / 1000)),
    ),
    format: "markdown",
    extract_depth: "basic",
  });
  expect(body.urls).toHaveLength(3);
  expect(await lease.sql("SELECT * FROM articles").first()).toMatchObject({
    source_id: "infobae",
    normalized_url: "https://www.infobae.com/economia/nota/",
  });
  expect((await state()).map((f) => f.last_success_at)).toEqual([
    start,
    start,
    start,
  ]);
});
it("keeps valid articles when other sections fail or return malformed content", async () => {
  post.mockImplementationOnce(async (init) => {
    const { urls } = JSON.parse(String(init.body));
    const [politics, economy, society] = feeds.map((feed) =>
      urls.find((url: string) => url.startsWith(feed)),
    );
    return Response.json({
      results: [
        { url: society, raw_content: sociedad },
        { url: politics, raw_content: null },
      ],
      failed_results: [{ url: economy, error: key }],
    });
  });
  expect(await poll(key)).toMatchObject({ failed: 2, kept: 2 });
  const rows = await state();
  expect(rows.find((f) => f.feed_url === feeds[2])).toMatchObject({
    last_success_at: start,
    last_error: null,
  });
  expect(rows.find((f) => f.feed_url === feeds[1])?.last_error).toContain(
    "Tavily extraction failed",
  );
  expect(
    await lease.sql("SELECT DISTINCT section FROM articles").all(),
  ).toMatchObject({
    results: [{ section: "sociedad" }],
  });
});
it("preserves existing query parameters when matching results", async () => {
  const url = feeds[0] + "?outputType=xml";
  expect((await fetchTavilyFeeds([url], key, start)).get(url)).toBe(single);
  expect(JSON.parse(String(post.mock.calls[0][0].body)).urls).toEqual([
    url + "&_t=" + Math.floor(start / 1000),
  ]);
});
it("matches rewritten success and failure URLs to their original feeds", async () => {
  const original = feeds.slice(0, 2).map((url) => url + "?z=1&a=2");
  const [success, failed] = feeds.map((url) => url.slice(0, -1) + "?a=2&z=1");
  post.mockResolvedValueOnce(
    Response.json({
      results: [{ url: success, raw_content: single }],
      failed_results: [{ url: failed }],
    }),
  );
  const batch = await fetchTavilyFeeds(original, key, start);
  expect(batch.get(original[0])).toBe(single);
  expect(batch.get(original[1])).toEqual(Error("Tavily extraction failed"));
});
it("keeps the hourly reservation if the lease is lost during the POST", async () => {
  await poll(); // Complete RSS work before interrupting the Tavily batch.
  post.mockImplementationOnce(async (init) => {
    await lease.release();
    return tavilyResponse(init, single);
  });
  try {
    await expect(poll(key)).rejects.toThrow(/NOT NULL/);
  } finally {
    await lease.acquire();
  }
  for (const row of await state())
    expect(row).toMatchObject({
      last_attempt_at: start,
      last_success_at: 0,
      next_retry_at: 0,
    });
  for (const elapsed of [hour / 4, hour - 1]) {
    vi.mocked(Date.now).mockReturnValue(start + elapsed);
    await poll(key);
    expect(post).toHaveBeenCalledTimes(1);
  }
  vi.mocked(Date.now).mockReturnValue(start + hour);
  await poll(key);
  expect(post).toHaveBeenCalledTimes(2);
});
it("gates even on a non-due sibling until exactly one hour", async () => {
  await poll(key, false);
  await lease
    .sql(
      "UPDATE feed_state SET last_attempt_at=?,next_retry_at=? WHERE feed_url=?",
      start,
      start + 2 * hour,
      feeds[0],
    )
    .run();
  vi.mocked(Date.now).mockReturnValue(start + hour - 1);
  await poll(key);
  expect(post).not.toHaveBeenCalled();
  vi.mocked(Date.now).mockReturnValue(start + hour);
  await poll(key);
  expect(post).toHaveBeenCalledTimes(1);
  expect(JSON.parse(String(post.mock.calls[0][0].body)).urls).toHaveLength(2);
});
it.each(["http", "timeout", "invalid payload", "partial"])(
  "backs off for at least an hour on %s without exposing credentials",
  async (mode) => {
    post.mockImplementationOnce(async (init) => {
      if (mode === "http")
        return new Response(key, { status: 503, statusText: key });
      if (mode === "timeout") throw Error(key);
      if (mode === "invalid payload")
        return Response.json({ results: [{ raw_content: 42 }] });
      const { urls } = JSON.parse(String(init.body));
      return Response.json({
        results: [{ url: urls[0], raw_content: "stripped" }],
        failed_results: [{ url: urls[1], error: key }],
      });
    });
    const result = await poll(key);
    expect(result.failed).toBe(3);
    const rows = await state();
    for (const row of rows)
      expect(row).toMatchObject({
        last_attempt_at: start,
        next_retry_at: start + hour,
        consecutive_failures: 1,
      });
    expect(
      JSON.stringify([result, rows, vi.mocked(console.warn).mock.calls]),
    ).not.toContain(key);
    vi.mocked(Date.now).mockReturnValue(start + hour / 4);
    await poll(key);
    expect(post).toHaveBeenCalledTimes(1);
  },
);
it("skips missing and blank keys without touching Infobae state or blocking RSS", async () => {
  const stats = await poll();
  expect(stats.ok).toBeGreaterThan(0);
  expect(stats.failed).toBe(0);
  expect(await state()).toEqual([]);
  await poll(key, false);
  const before = await state();
  expect((await poll(" ")).failed).toBe(0);
  expect(await state()).toEqual(before);
  expect(post).not.toHaveBeenCalled();
  for (const url of feeds)
    expect(fetch).not.toHaveBeenCalledWith(url, expect.anything());
});

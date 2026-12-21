import { describe, it, expect, vi } from "vitest";
import { parseFeedXml, normalizeUrl, sha256 } from "../src/pipeline/rss";
import { filterNoise } from "../src/pipeline/noise-filter";
import { score } from "../src/ranking";
import {
  validateSynthesisOutput,
  synthesizeCluster,
} from "../src/prompts/neutral-synthesis";
import {
  assignToCluster,
  cosineSimilarity,
  clusterer,
  WINDOW,
} from "../src/pipeline/cluster";
import { triage } from "../src/pipeline/triage";
import type { Env } from "../src/env";

it("reads BOM, CDATA, entities, namespaces, RFC dates and paywall limits", () => {
  const xml =
    "\uFEFF<rss><channel><item><title><![CDATA[Pol&iacute;tica &amp; economía]]></title><link>https://a.ar/?id=2&amp;ref=x</link><description>Bajada</description><dc:creator>Ana</dc:creator><content:encoded><![CDATA[<p>" +
    "x".repeat(1600) +
    "</p>]]></content:encoded><pubDate>Thu, 01 Jan 1970 00:00:00 GMT</pubDate></item></channel></rss>";
  expect(parseFeedXml(xml)[0]).toMatchObject({
    title: "Política & economía",
    creator: "Ana",
    excerpt: "x".repeat(1500),
    normalizedUrl: "https://a.ar/?id=2",
    publishedAt: new Date(0).toISOString(),
  });
  expect(parseFeedXml(xml, true)[0].excerpt).toBe("Bajada");
});
it("reads Atom alternate links, ISO dates and markup, skips unsafe links", () => {
  expect(
    parseFeedXml(
      '<feed><entry><title>Nota</title><link rel="self" href="https://a.ar/self"/><link rel="alternate" href="https://a.ar/n"/><updated>2026-01-01T00:00:00Z</updated><summary>&lt;b&gt;Texto&lt;/b&gt;</summary><category term="Economía"/></entry><entry><title>X</title><link href="javascript:x"/></entry></feed>',
    ),
  ).toMatchObject([
    {
      url: "https://a.ar/n",
      publishedAt: "2026-01-01T00:00:00.000Z",
      excerpt: "Texto",
      section: "Economía",
    },
  ]);
});
it("normalizes and hashes URLs", async () => {
  const url = normalizeUrl(
    "https://A.ar/n?utm_source=s&fbclid=a&gclid=x&ref=t&b=2&a=1#fragment",
  );
  expect(url).toBe("https://a.ar/n?a=1&b=2");
  expect(await sha256(url)).toMatch(/^[a-f0-9]{64}$/);
});
it.each(
  "horóscopo quiniela lotería espectáculos farándula show tv gran-hermano deportes fútbol tenis nba f1 recetas turismo lifestyle autos juegos".split(
    " ",
  ),
)("drops %s", (section) => {
  for (const field of ["url", "title", "section"])
    expect(
      filterNoise({ url: "https://a.ar", title: "Nota", [field]: section })
        .keep,
    ).toBe(false);
});
it("filters US and English La Nación items and keeps hard news", () => {
  for (const path of ["/en/story", "/estados-unidos/nota"])
    expect(
      filterNoise({ url: "https://www.lanacion.com.ar" + path, title: "Nota" })
        .keep,
    ).toBe(false);
  expect(
    filterNoise({
      url: "https://lanacion.com.ar/",
      title: "How the vote changed",
    }).keep,
  ).toBe(false);
  expect(
    filterNoise({
      url: "https://a.ar/politica",
      title: "El Congreso debatirá el presupuesto",
    }),
  ).toEqual({ keep: true });
});
it("rewards coverage and upvotes, decays and ignores negative votes", () => {
  const base = score(3, 0, 1);
  expect(score(4, 0, 1)).toBeGreaterThan(base);
  expect(score(3, 1, 1)).toBeGreaterThan(base);
  expect(score(3, 0, 2)).toBeLessThan(base);
  expect(score(3, -1, 1)).toBe(base);
});
it("uses cosine and excludes stale clusters", () => {
  expect(cosineSimilarity([0, 0], [1, 2])).toBe(0);
  expect(cosineSimilarity([1, 0], [0, 1])).toBe(0);
  expect(cosineSimilarity([1, 0], [2, 0])).toBe(1);
  expect(
    assignToCluster(
      [1, 0],
      [
        { id: "old", vector: [1, 0], time: 0 },
        { id: "new", vector: [1, 0.1], time: 2 },
      ],
      WINDOW + 1,
    ).id,
  ).toBe("new");
});
it("queries Vectorize and buffers writes for the same run", async () => {
  const query = vi.fn(async () => ({ matches: [] })),
    upsert = vi.fn();
  const assign = await clusterer(
    {
      AI: { run: async () => ({ data: [[1, 2]] }) },
      VECTORIZE: { query, upsert },
    } as unknown as Env,
    WINDOW,
  );
  await (await assign("nota", "a")).index();
  expect((await assign("otra", "b")).id).toBe("a");
  expect(query).toHaveBeenCalledWith(
    [1, 2],
    expect.objectContaining({ filter: { time: { $gte: 0 } } }),
  );
  expect(upsert).toHaveBeenCalledOnce();
});
it("falls back from Jev to AI and then local rules", async () => {
  vi.stubGlobal("fetch", async () => new Response("", { status: 500 }));
  const env = {
    JEV_API_URL: "https://example.org",
    JEV_API_KEY: crypto.randomUUID(),
    AI: {
      run: async () => ({
        response: '{"isHardNews":"no","isLoadedHeadline":"yes"}',
      }),
    },
  } as unknown as Env;
  expect(await triage(env, "Nota", "")).toEqual({
    isHardNews: false,
    isLoadedHeadline: true,
  });
  expect(await triage({ ...env, AI: undefined }, "El Senado votó", "")).toEqual(
    { isHardNews: true, isLoadedHeadline: false },
  );
});
describe("synthesis", () => {
  const urls = ["https://a.ar/n", "https://b.ar/n"];
  const valid = {
    headline: "Nota",
    sharedFacts: [{ text: "Hecho", urls }],
    attributedClaims: [{ text: "Según A", url: urls[0] }],
    tones: urls.map((url) => ({ url, tone: "descriptivo" })),
  };
  it("accepts valid JSON", () =>
    expect(validateSynthesisOutput(JSON.stringify(valid), urls)).toEqual(
      valid,
    ));
  it.each([
    { attributedClaims: [{ text: "Sin fuente" }] },
    { attributedClaims: [{ text: "Otra", url: "https://c.ar/" }] },
    { tones: [{ tone: "biased", url: urls[0] }, valid.tones[1]] },
    { tones: [] },
    { sharedFacts: [{ text: "Solo", urls: [urls[0], urls[0]] }] },
  ])("rejects invalid attribution or tone %j", (change) =>
    expect(() =>
      validateSynthesisOutput({ ...valid, ...change }, urls),
    ).toThrow(),
  );
  it("retries once and propagates repeated failures", async () => {
    const input = urls.map((url) => ({
      url,
      source_id: url,
      title: "Nota",
      excerpt: "",
    }));
    const generate = vi
      .fn()
      .mockResolvedValueOnce("invalid")
      .mockResolvedValueOnce(valid);
    expect(await synthesizeCluster(input, generate)).toEqual(valid);
    await expect(synthesizeCluster(input, generate)).rejects.toThrow();
    expect(generate).toHaveBeenCalledTimes(4);
  });
});

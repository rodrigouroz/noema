import { it, expect, vi } from "vitest";
import {
  fetchFeed,
  parseFeedXml,
  normalizeUrl,
  sha256,
} from "../src/pipeline/rss";
import { filterNoise } from "../src/pipeline/noise-filter";
import { score } from "../src/ranking";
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
  for (const field of ["url", "section"])
    expect(
      filterNoise({
        url: "https://a.ar",
        title: "Nota",
        [field]: field === "url" ? `https://a.ar/${section}/nota` : section,
      }).keep,
    ).toBe(false);
});
it("filters English headlines and keeps hard news", () => {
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
it("keeps Spanish news and filters clear title patterns", () => {
  const keep = (title: string) =>
    filterNoise({
      title,
      url: "https://lanacion.com.ar/politica/impuestos-a-los-autos/",
    }).keep;
  for (const title of [
    "El Gobierno sube impuestos a los autos",
    "El presidente viaja a New York",
    "El diario The New York Times",
  ])
    expect(keep(title)).toBe(true);
  for (const title of [
    "Senate passes budget",
    "Horóscopo hoy",
    "Gran Hermano",
    "Receta de pan",
    "Loto Plus",
    "Quiniela",
    "Resultados del Quini 6 de hoy",
    "Sorteo del Telekino: números ganadores",
  ])
    expect(keep(title)).toBe(false);
});
it("applies conservative per-source noise filters without dropping hard news", () => {
  const drop = [
    ["perfil", "https://www.perfil.com/entretenimiento/nota", "Nota"],
    ["tn", "https://tn.com.ar/estilo/nota", "Nota"],
    ["tn", "https://tn.com.ar/jardineria/nota", "Nota"],
    ["tn", "https://tn.com.ar/cocina/nota", "Nota"],
    [
      "tn",
      "https://tn.com.ar/clima/nota",
      "Clima en Tucumán: cielo claro y máxima de 30°",
    ],
    [
      "tn",
      "https://tn.com.ar/clima/nota",
      "¿Cómo estará el clima en Córdoba este fin de semana?",
    ],
    ["c5n", "https://www.c5n.com/ratingcero/nota", "Nota"],
    ["eldestape", "https://www.eldestapeweb.com/atr/nota", "Nota"],
    ["lanacion", "https://www.lanacion.com.ar/loterias/nota", "Nota"],
    ["lanacion", "https://www.lanacion.com.ar/revista-hola/nota", "Nota"],
    ["lanacion", "https://www.lanacion.com.ar/revista-jardin/nota", "Nota"],
    ["lanacion", "https://www.lanacion.com.ar/que-sale/nota", "Nota"],
    ["cronista", "https://www.cronista.com/clase/nota", "Nota"],
    ["cronista", "https://www.cronista.com/brand-strategy/nota", "Nota"],
    ["cronista", "https://www.cronista.com/contenido-patrocinado/nota", "Nota"],
    ["na", "https://noticiasargentinas.com/sociedad/nota", "Quini 6: resultados"],
    ["na", "https://noticiasargentinas.com/sociedad/nota", "Telekino: resultados"],
  ] as const;
  for (const [sourceId, url, title] of drop)
    expect(filterNoise({ sourceId, url, title }).keep, `${sourceId} ${url} ${title}`).toBe(false);

  const keep = [
    [
      "tn",
      "https://tn.com.ar/clima/alertas/alerta-naranja",
      "Alerta naranja por temperaturas extremas para este martes 22 de diciembre en la ciudad de Salta",
    ],
    [
      "tn",
      "https://tn.com.ar/clima/alertas/alerta-roja",
      "Clima en Salta: el SMN emitió alerta roja",
    ],
    [
      "tn",
      "https://tn.com.ar/clima/nota",
      "Clima en Salta: el SMN emitió alertas por tormentas",
    ],
    [
      "tn",
      "https://tn.com.ar/politica/nota",
      "Clima en el Congreso tras la votación",
    ],
    [
      "na",
      "https://noticiasargentinas.com/sociedad/nota",
      "La Justicia investiga una estafa con el Telekino",
    ],
    [
      "na",
      "https://noticiasargentinas.com/sociedad/nota",
      "Telekino: la Justicia investiga una estafa",
    ],
    [
      "na",
      "https://noticiasargentinas.com/sociedad/nota",
      "Investigan una estafa con una boleta falsa del Quini 6",
    ],
    [
      "clarin",
      "https://www.clarin.com/entretenimiento/nota",
      "Nota de otro medio en entretenimiento",
    ],
    [
      "clarin",
      "https://www.clarin.com/atr/nota",
      "Nota de otro medio en atr",
    ],
    [
      "cronista",
      "https://www.cronista.com/informacion-gral/pami-nota",
      "PAMI confirmó cambios en los turnos de atención",
    ],
    [
      "perfil",
      "https://www.perfil.com/comercial/ranking-intendentes",
      "Ranking de intendentes bonaerenses",
    ],
    [
      "infobae",
      "https://www.infobae.com/politica/nota",
      "Bullrich cuestionó el truco político de la oposición",
    ],
    [
      "clarin",
      "https://www.clarin.com/sociedad/nota",
      "Avanza la causa judicial contra Aníbal Lotocki",
    ],
    [
      "tn",
      "https://tn.com.ar/salud/nota",
      "Desarrollan un hígado artificial para pacientes en espera de trasplante",
    ],
    [
      "lanacion",
      "https://www.lanacion.com.ar/feriados/nota",
      "El Gobierno publicó el calendario oficial de feriados",
    ],
  ] as const;
  for (const [sourceId, url, title] of keep)
    expect(filterNoise({ sourceId, url, title }).keep, `${sourceId} ${url} ${title}`).toBe(true);
});
it("resolves relative links and inherited Atom bases", async () => {
  const feed = "https://a.ar/rss/feed";
  expect(
    parseFeedXml(
      "<rss><channel><item><title>X</title><link>nota</link><pubDate>invalid</pubDate></item></channel></rss>",
      false,
      feed,
    )[0],
  ).toMatchObject({ url: "https://a.ar/rss/nota", publishedAt: null });
  vi.stubGlobal(
    "fetch",
    async () =>
      new Response(
        `<atom:feed xmlns:atom="http://www.w3.org/2005/Atom" xml:base="../"><atom:entry xml:base="news/"><atom:title>Nota</atom:title><atom:link href="n"/><atom:updated>2026-01-01</atom:updated><atom:summary>Texto</atom:summary></atom:entry></atom:feed>`,
      ),
  );
  expect(await fetchFeed(feed, false)).toMatchObject([
    {
      url: "https://a.ar/news/n",
      title: "Nota",
      excerpt: "Texto",
      publishedAt: "2026-01-01T00:00:00.000Z",
    },
  ]);
});
it("cancels oversized feeds without a content length", async () => {
  const cancel = vi.fn();
  vi.stubGlobal(
    "fetch",
    async () =>
      new Response(
        new ReadableStream({
          pull(c) {
            c.enqueue(new Uint8Array(1024 * 1024));
          },
          cancel,
        }),
      ),
  );
  await expect(fetchFeed("https://a.ar", false)).rejects.toThrow("too large");
  expect(cancel).toHaveBeenCalledOnce();
});

import { readFileSync } from "node:fs";
import { XMLParser, XMLValidator } from "fast-xml-parser";
import { expect, it, vi } from "vitest";
import type { ArticleCard } from "../src/cards/card";
import { renderFeed } from "../src/cards/render";
import { resolveCategory } from "../src/cards/search";
import worker from "../src/cards/worker";

const card: ArticleCard = {
  id: "one",
  published_at: Date.parse("2026-02-02T01:00Z"),
  neutral_headline: "Economía <script>alert('x')</script>",
  facts: ["Economía & empleo"],
  attributions: ['"Economía"'],
  category: "Economía",
  outlet: "Economía",
  source_url: 'https://example.org/?a="&b=2',
  scope: "argentina",
  content_type: "news",
  entities: [],
  canonical_event_date: "2026-02",
  date_precision: "month",
};

const page = vi.fn(
  async ({ limit }: { limit: number; categories: string[] }) => ({
    cards: Array.from({ length: limit }, (_, i) => ({
      ...card,
      id: String(i),
    })),
    total: 13,
    next: card,
  }),
);
vi.mock("../src/cards/store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/cards/store")>();
  return {
    ...actual,
    servicioIds: async () => "[]",
    cardStore: () => ({
      page,
      categories: async () => ["Economía"],
    }),
  };
});
function get(path: string, headers: Record<string, string> = {}) {
  return worker.fetch(new Request("https://example.org" + path, { headers }), {
    DB: {} as D1Database,
  });
}

it("serves searchable page one with inline reader styles and a short edge lifetime", async () => {
  const response = await get(
    "/?categoria=economia&q=economia&limit=1&cursor=bogus",
  );
  expect(response.headers.get("Cache-Control")).toBe(
    "public, max-age=0, s-maxage=60, stale-while-revalidate=120",
  );
  expect(response.headers.get("Content-Type")).toContain("text/html");
  const html = await response.text();
  expect(page).toHaveBeenCalledWith(
    expect.objectContaining({
      limit: 12,
      categories: ["Economía"],
      q: "economia",
    }),
  );
  expect(html.match(/<article>/g)).toHaveLength(12);
  expect(html).toContain('aria-pressed="true">Economía</button>');
  expect(html).toContain('method="get" action="/"');
  expect(html).toContain(
    "<style>" + readFileSync("client/phase1/reader.css", "utf8") + "</style>",
  );
  expect(html).toContain('<script defer src="/app.js">');
  expect(html).not.toContain('class="list-end"');
});

it("resolves only exact or unambiguous categories", () => {
  expect(resolveCategory("POLITICA", ["Política"])).toBe("Política");
  expect(resolveCategory("á", ["a", "á"])).toBe("á");
  expect(resolveCategory("A", ["a", "á"])).toBe("");
  expect(resolveCategory("unknown", ["a"])).toBe("");
});

it("escapes input, story text and URLs and marks only editorial text", async () => {
  const html = await (await get("/?q=%22%3E%3Csvg%20onload%3Dx%3E")).text();
  expect(html).toContain('value="&quot;&gt;&lt;svg onload=x&gt;"');
  expect(html).not.toContain("<svg onload");
  const { html: story } = renderFeed({
    cards: [card],
    q: "economia",
    selected: [],
    total: 1,
    next: "",
  });
  expect(story).toContain("<h3><mark>Economía</mark> &lt;script&gt;");
  expect(story).toContain("<li><mark>Economía</mark> &amp; empleo");
  expect(story).toContain("<p>&quot;<mark>Economía</mark>&quot;");
  expect(story.match(/<mark>/g)).toHaveLength(3);
  expect(story).toContain(
    'href="https://example.org/?a=&quot;&amp;b=2" target="_blank" rel="noopener noreferrer" data-outlet="Economía" data-category="Economía"',
  );
  expect(story).toContain("Hecho: febrero de 2026");
  expect(
    renderFeed({
      cards: [{ ...card, source_url: "javascript:alert(1)" }],
      q: "",
      selected: [],
      total: 1,
      next: "",
    }).html,
  ).not.toContain("javascript:");
});

it("compares declarations with the Argentina day continued by a search fragment", () => {
  const declaration: ArticleCard = {
    ...card,
    facts: [],
    date_precision: "day",
  };
  const { html } = renderFeed(
    {
      cards: ["2026-02-01", "2026-02-02"].map((canonical_event_date) => ({
        ...declaration,
        canonical_event_date,
      })),
      q: "economia",
      selected: [],
      total: 2,
      next: "",
    },
    new Headers({ "X-Last-Day": "2026-02-01" }),
  );
  expect(html).not.toContain("<h2>");
  expect(html.match(/class="event-date"/g)).toHaveLength(1);
  expect(html).toContain("Fecha: 2 de febrero de 2026");
});

it("negotiates fragments without changing JSON or repeating the previous day", async () => {
  const path = "/api/cards?limit=1";
  const json = await get(path);
  expect(await json.json()).toEqual([{ ...card, id: "0" }]);
  const headers = { "X-Noema-Fragment": "1" };
  const fragment = await get(path, headers);
  for (const response of [json, fragment])
    expect(response.headers.get("Vary")).toContain("X-Noema-Fragment");
  for (const key of ["X-Next-Cursor", "X-Categories", "X-Total-Count"])
    expect(fragment.headers.get(key)).toBe(json.headers.get(key));
  expect(fragment.headers.get("Content-Type")).toContain("text/html");
  expect(fragment.headers.get("X-Last-Day")).toBe("2026-02-01");
  const first = await fragment.text();
  expect(first).toContain("<h2>");
  expect(first).not.toContain("<html");
  const next = await get(
    path + "&cursor=" + fragment.headers.get("X-Next-Cursor"),
    { ...headers, "X-Last-Day": "2026-02-01" },
  );
  expect(await next.text()).toBe(first.match(/<article>.*<\/article>/s)![0]);
});

it("uses selected period, category and search singulars in the footer", () => {
  const end = (cards: ArticleCard[], q = "", category = "") =>
    renderFeed({
      cards,
      q,
      selected: category ? [category] : [],
      total: cards.length,
      next: "",
    }).html;
  const today = { ...card, published_at: Date.now() };
  expect(
    renderFeed({
      cards: [today],
      total: 1,
      next: "",
      selected: [],
      q: "",
      periodo: "hoy",
    }).html,
  ).toContain("Llegaste al final · 1 noticia de hoy");
  expect(end([card])).toContain("Llegaste al final · 1 noticia</p>");
  expect(
    end(
      [{ ...card, published_at: card.published_at + 86400000 }, card],
      "",
      "Economía",
    ),
  ).toContain("Llegaste al final · 2 noticias de Economía</p>");
  expect(end([card], "empleo")).toContain(
    "No hay más resultados · 1 noticia</p>",
  );
  expect(end([card, card], "empleo")).toContain(
    "No hay más resultados · 2 noticias",
  );
});

it.each(["/", "/?categoria=economia&q=economia"])(
  "serves HEAD %s with the same headers as GET and no body",
  async (path) => {
    const getRes = await get(path);
    const headRes = await worker.fetch(
      new Request("https://example.org" + path, { method: "HEAD" }),
      { DB: {} as D1Database },
    );
    expect(headRes.status).toBe(getRes.status);
    expect(headRes.headers.get("Content-Type")).toBe(
      getRes.headers.get("Content-Type"),
    );
    expect(headRes.headers.get("Cache-Control")).toBe(
      getRes.headers.get("Cache-Control"),
    );
    expect([...headRes.headers.entries()]).toEqual([
      ...getRes.headers.entries(),
    ]);
    expect(await headRes.text()).toBe("");
  },
);

it("clamps X-Loaded-Count to non-negative integers", () => {
  const renderWith = (loadedCount: string) =>
    renderFeed(
      { cards: [card], q: "", selected: [], total: 1, next: "" },
      new Headers({
        "X-Last-Day": "2026-02-01",
        "X-Loaded-Count": loadedCount,
      }),
    ).html;

  for (const bad of ["-3", "NaN", "Infinity", "-Infinity", "", "   ", "abc"]) {
    expect(renderWith(bad)).toContain("Llegaste al final · 1 noticia</p>");
  }
  expect(renderWith("4.8")).toContain("Llegaste al final · 5 noticias</p>");
});

it.each([
  ["GET", "noema.rodrigouroz.com", "/?cat=economia&periodo=hoy"],
  ["GET", "noema.rodrigouroz.com", "/api/cards?limit=1"],
  ["HEAD", "NOEMA.RODRIGOUROZ.COM", "/app.js?v=a%20b&v=2"],
])("redirects %s https://%s%s permanently", async (method, host, path) => {
  const res = await worker.fetch(new Request(`https://${host}${path}`, { method }), {
    DB: {} as D1Database,
  });
  expect(res.status).toBe(301);
  expect(res.headers.get("Location")).toBe(`https://noema.ar${path}`);
  expect(await res.text()).toBe("");
});

it.each([
  "noema-preview.rodrigouroz.workers.dev",
  "branch-123.workers.dev",
  "noema.rodrigouroz.com.evil.example",
  "noema.ar.evil.example",
  "localhost:8787",
])("blocks indexing on non-production host %s", async (host) => {
  const origin = `https://${host}`;
  const req = (path: string, method = "GET") =>
    worker.fetch(new Request(origin + path, { method }), {
      DB: {} as D1Database,
    });

  const robots = await req("/robots.txt");
  expect(robots.status).toBe(200);
  expect(robots.headers.get("Content-Type")).toContain("text/plain");
  expect(robots.headers.get("X-Robots-Tag")).toBe("noindex, nofollow");
  expect(await robots.text()).toBe("User-agent: *\nDisallow: /\n");

  const robotsHead = await req("/robots.txt", "HEAD");
  expect(robotsHead.status).toBe(200);
  expect(robotsHead.headers.get("X-Robots-Tag")).toBe("noindex, nofollow");
  expect(await robotsHead.text()).toBe("");

  const sitemap = await req("/sitemap.xml");
  expect(sitemap.status).toBe(404);
  expect(sitemap.headers.get("X-Robots-Tag")).toBe("noindex, nofollow");

  for (const [path, method, status] of [
    ["/", "GET", 200],
    ["/", "HEAD", 200],
    ["/api/cards?limit=1", "GET", 200],
    ["/api/cards?limit=0", "GET", 400],
    ["/missing", "GET", 404],
  ] as const) {
    const res = await req(path, method);
    expect(res.status, `${method} ${path}`).toBe(status);
    expect(res.headers.get("Location")).toBeNull();
    if (path === "/" && method === "GET")
      expect(await res.text()).not.toContain('rel="canonical"');
    expect(res.headers.get("X-Robots-Tag"), `${method} ${path}`).toBe(
      "noindex, nofollow",
    );
  }
});

it("adds X-Robots-Tag to static asset responses on non-production hosts", async () => {
  const assetFetch = vi.fn(async (request: Request) => {
    if (request.headers.get("If-None-Match") === '"v1"') {
      return new Response(null, { status: 304, headers: { ETag: '"v1"' } });
    }
    return new Response("console.log('ok');", {
      status: 200,
      headers: {
        "Content-Type": "application/javascript; charset=utf-8",
        ETag: '"v1"',
      },
    });
  });
  const env = {
    DB: {} as D1Database,
    ASSETS: { fetch: assetFetch } as unknown as Fetcher,
  };

  const asset = await worker.fetch(
    new Request("https://noema-preview.rodrigouroz.workers.dev/app.js"),
    env,
  );
  expect(assetFetch).toHaveBeenCalledTimes(1);
  expect(asset.status).toBe(200);
  expect(asset.headers.get("Content-Type")).toContain("application/javascript");
  expect(asset.headers.get("ETag")).toBe('"v1"');
  expect(asset.headers.get("X-Robots-Tag")).toBe("noindex, nofollow");
  expect(await asset.text()).toBe("console.log('ok');");

  const notModified = await worker.fetch(
    new Request("https://noema-preview.rodrigouroz.workers.dev/app.js", {
      headers: { "If-None-Match": '"v1"' },
    }),
    env,
  );
  expect(notModified.status).toBe(304);
  expect(notModified.headers.get("X-Robots-Tag")).toBe("noindex, nofollow");
  expect(await notModified.text()).toBe("");
});

it.each(["noema.ar", "NOEMA.AR"])(
  "allows crawling and serves sitemap on production host %s without X-Robots-Tag",
  async (host) => {
    const origin = `https://${host}`;
    const req = (path: string, method = "GET") =>
      worker.fetch(new Request(origin + path, { method }), {
        DB: {} as D1Database,
      });

    const robots = await req("/robots.txt");
    expect(robots.status).toBe(200);
    expect(robots.headers.get("Content-Type")).toContain("text/plain");
    expect(robots.headers.get("X-Robots-Tag")).toBeNull();
    const robotsBody = await robots.text();
    expect(robotsBody).toContain("User-agent: *");
    expect(robotsBody).toContain("Allow: /");
    expect(robotsBody).not.toContain("Disallow: /");
    expect(robotsBody).toContain(
      "Sitemap: https://noema.ar/sitemap.xml",
    );

    const robotsHead = await req("/robots.txt", "HEAD");
    expect(robotsHead.status).toBe(200);
    expect(robotsHead.headers.get("X-Robots-Tag")).toBeNull();
    expect(await robotsHead.text()).toBe("");

    const sitemap = await req("/sitemap.xml");
    expect(sitemap.status).toBe(200);
    expect(sitemap.headers.get("Content-Type")).toContain("application/xml");
    expect(sitemap.headers.get("X-Robots-Tag")).toBeNull();
    const xml = await sitemap.text();
    expect(XMLValidator.validate(xml)).toBe(true);
    const parsed = new XMLParser({
      ignoreAttributes: false,
      isArray: (name) => name === "url",
    }).parse(xml);
    expect(parsed.urlset["@_xmlns"]).toBe(
      "http://www.sitemaps.org/schemas/sitemap/0.9",
    );
    expect(parsed.urlset.url).toEqual([
      { loc: "https://noema.ar/" },
    ]);

    const sitemapHead = await req("/sitemap.xml", "HEAD");
    expect(sitemapHead.status).toBe(200);
    expect(sitemapHead.headers.get("Content-Type")).toContain(
      "application/xml",
    );
    expect(sitemapHead.headers.get("X-Robots-Tag")).toBeNull();
    expect(await sitemapHead.text()).toBe("");

    for (const [path, method, status] of [
      ["/", "GET", 200],
      ["/", "HEAD", 200],
      ["/api/cards?limit=1", "GET", 200],
      ["/missing", "GET", 404],
    ] as const) {
      const res = await req(path, method);
      expect(res.status, `${method} ${path}`).toBe(status);
      expect(res.headers.get("Location")).toBeNull();
      if (path === "/" && method === "GET")
        expect(await res.text()).toContain('<link rel="canonical" href="https://noema.ar/">');
      expect(res.headers.get("X-Robots-Tag"), `${method} ${path}`).toBeNull();
    }
  },
);

it("renders PostHog config attributes only when env vars are set", async () => {
  const unset = await (
    await worker.fetch(new Request("https://noema.ar/"), {
      DB: {} as D1Database,
    })
  ).text();
  expect(unset).toContain('<html lang="es-AR"><head>');
  expect(unset).not.toContain("data-ph-key");

  const staging = await (
    await worker.fetch(
      new Request("https://noema-preview.rodrigouroz.workers.dev/"),
      {
        DB: {} as D1Database,
        POSTHOG_KEY: "phc_test",
        POSTHOG_HOST: "https://us.i.posthog.com",
      },
    )
  ).text();
  expect(staging).toContain(
    'data-ph-key="phc_test" data-ph-host="https://us.i.posthog.com" data-ph-env="staging"',
  );

  const prod = await (
    await worker.fetch(new Request("https://noema.ar/"), {
      DB: {} as D1Database,
      POSTHOG_KEY: "phc_test",
      POSTHOG_HOST: "https://us.i.posthog.com",
    })
  ).text();
  expect(prod).toContain(
    'data-ph-key="phc_test" data-ph-host="https://us.i.posthog.com" data-ph-env="production"',
  );
});

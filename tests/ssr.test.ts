import { readFileSync } from "node:fs";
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
  async ({ limit, category }: { limit: number; category: string }) => ({
    cards: Array.from({ length: limit }, (_, i) => ({
      ...card,
      id: String(i),
    })),
    total: 13,
    next: card,
  }),
);
vi.mock("../src/cards/store", () => ({
  cardStore: () => ({
    page,
    categoryCounts: async () => [{ category: "Economía", count: 13 }],
  }),
}));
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
    expect.objectContaining({ limit: 12, category: "Economía", q: "economia" }),
  );
  expect(html.match(/<article>/g)).toHaveLength(12);
  expect(html).toContain("<option selected>Economía</option>");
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
    category: "",
    total: 1,
    next: "",
  });
  expect(story).toContain("<h3><mark>Economía</mark> &lt;script&gt;");
  expect(story).toContain("<li><mark>Economía</mark> &amp; empleo");
  expect(story).toContain("<p>&quot;<mark>Economía</mark>&quot;");
  expect(story.match(/<mark>/g)).toHaveLength(3);
  expect(story).toContain(
    'href="https://example.org/?a=&quot;&amp;b=2" target="_blank" rel="noopener noreferrer"',
  );
  expect(story).toContain("Hecho: febrero de 2026");
  expect(
    renderFeed({
      cards: [{ ...card, source_url: "javascript:alert(1)" }],
      q: "",
      category: "",
      total: 1,
      next: "",
    }).html,
  ).not.toContain("javascript:");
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

it("uses Buenos Aires publication days, category and search singulars in the footer", () => {
  const end = (cards: ArticleCard[], q = "", category = "") =>
    renderFeed({ cards, q, category, total: cards.length, next: "" }).html;
  const today = { ...card, published_at: Date.now() };
  expect(end([today])).toContain("Llegaste al final · 1 noticia de hoy");
  expect(end([card])).toContain(
    "Llegaste al final · 1 noticia del 1 de febrero",
  );
  expect(
    end(
      [{ ...card, published_at: card.published_at + 86400000 }, card],
      "",
      "Economía",
    ),
  ).toContain(
    "Llegaste al final · 2 noticias de Economía de los últimos 2 días",
  );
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

it("clamps X-Day-Count and X-Loaded-Count to non-negative integers", () => {
  const renderWith = (dayCount: string, loadedCount: string) =>
    renderFeed(
      { cards: [card], q: "", category: "", total: 1, next: "" },
      new Headers({
        "X-Last-Day": "2026-02-01",
        "X-Day-Count": dayCount,
        "X-Loaded-Count": loadedCount,
      }),
    ).html;

  for (const bad of ["-3", "NaN", "Infinity", "-Infinity", "", "   ", "abc"]) {
    expect(renderWith(bad, bad)).toContain(
      "Llegaste al final · 1 noticia del 1 de febrero",
    );
  }
  expect(renderWith("2.9", "4.8")).toContain(
    "Llegaste al final · 5 noticias de los últimos 2 días",
  );
});

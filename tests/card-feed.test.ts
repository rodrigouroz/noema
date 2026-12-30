import { readFileSync } from "node:fs";
import { beforeAll, it, expect } from "vitest";
import { getPlatformProxy } from "wrangler";
import { upgradeSchema } from "./migrations";
import worker from "../src/cards/worker";
import type { ArticleCard } from "../src/cards/card";

let DB: D1Database;
async function insert(
  id: string,
  published: number,
  category = "Economía",
  extra = {},
) {
  const url = "https://example.org/" + id;
  const card = {
    neutral_headline: "Informe mensual",
    facts: ["Subieron los precios"],
    attributions: [],
    entities: [],
    category,
    scope: "argentina",
    canonical_event_date: null,
    date_precision: "unknown",
    ...extra,
  };
  await DB.batch([
    DB.prepare(
      "INSERT INTO articles(id,source_id,url,normalized_url,url_hash,title,published_at,fetched_at) VALUES(?,'s',?,?,?,?,?,?)",
    ).bind(
      id,
      url,
      url,
      id,
      id === "a" ? "El índice porteño" : "Nota",
      published,
      published,
    ),
    DB.prepare(
      "INSERT INTO article_cards(article_id,version,status,card) VALUES(?,'v1','ready',?)",
    ).bind(id, JSON.stringify(card)),
  ]);
}
beforeAll(async () => {
  const proxy = await getPlatformProxy<{ DB: D1Database }>({
    persist: false,
    configPath: "wrangler.phase1.toml",
  });
  DB = proxy.env.DB;
  for (const statement of readFileSync("migrations/0001_init.sql", "utf8")
    .trim()
    .split(/;\n(?=CREATE)/))
    await DB.prepare(statement).run();
  await upgradeSchema(DB);
  await DB.prepare(
    "INSERT INTO sources(id,name,domain,feed_urls_json,poll_interval_minutes,paywall_excerpt_only,enabled) VALUES('s','S','example.org','[]',60,0,1)",
  ).run();
  await insert("hidden", 50, "Salud", {
    content_type: "evergreen",
    entities: ["secreto"],
  });
  await insert("zero-facts", 45, "Cultura", {
    content_type: "opinion",
    facts: [],
    attributions: ["El autor afirma que sinhechos no hay noticia"],
  });
  await DB.batch([
    DB.prepare(
      "INSERT INTO articles(id,source_id,url,normalized_url,url_hash,title,published_at,fetched_at) VALUES('missing-facts','s','https://example.org/missing-facts','https://example.org/missing-facts','missing-facts','Nota',44,44)",
    ),
    DB.prepare(
      "INSERT INTO article_cards(article_id,version,status,card) VALUES('missing-facts','v1','ready',?)",
    ).bind(
      JSON.stringify({
        content_type: "opinion",
        neutral_headline: "Columna sin clave facts",
        attributions: ["Solo declaraciones"],
        entities: ["sinclavehechos"],
        category: "Cultura",
        scope: "argentina",
        canonical_event_date: null,
        date_precision: "unknown",
      }),
    ),
  ]);
  await insert("z", 40, "Política");
  await insert("c", 30);
  await insert("b", 30, "Política", { content_type: "opinion" });
  await insert("a", 30, "Economía", {
    neutral_headline: "Informe sobre inflación",
    attributions: ["Milei habló"],
    entities: ["Cordoba"],
  });
  await insert("d", 20);
  return () => proxy.dispose();
}, 15000);

type Params = Record<string, string>;
function get(params: Params) {
  return worker.fetch(
    new Request("http://localhost/api/cards?" + new URLSearchParams(params)),
    { DB },
  );
}
async function page(params: Params = {}) {
  const response = await get(params);
  expect(response.status).toBe(200);
  const rawTotal = response.headers.get("X-Total-Count");
  expect(rawTotal).not.toBeNull();
  expect(rawTotal).toMatch(/^\d+$/);
  const cards = (await response.json()) as ArticleCard[];
  return {
    cards,
    ids: cards.map((c) => c.id),
    next: response.headers.get("X-Next-Cursor"),
    total: Number(rawTotal),
    categories: JSON.parse(response.headers.get("X-Categories")!),
  };
}
async function walk(params: Params = {}, cursor?: string) {
  const ids: string[] = [];
  do {
    const result = await page({
      limit: "2",
      ...params,
      ...(cursor ? { cursor } : {}),
    });
    expect(result.ids.length).toBeLessThanOrEqual(Number(params.limit ?? 2));
    ids.push(...result.ids);
    expect(ids.length).toBeLessThanOrEqual(5);
    if (result.next === null) break;
    expect(result.next).toBeTruthy();
    cursor = result.next;
  } while (cursor);
  return ids;
}
const ordered = ["z", "a", "b", "c", "d"];
it("preserves the bare feed and walks ties in ascending id order", async () => {
  const bare = await page();
  expect(bare.ids).toEqual(ordered);
  expect(bare.next).toBeNull();
  expect(bare.cards[1]).toMatchObject({
    content_type: "news",
    source_url: "https://example.org/a",
    outlet: "S",
  });
  expect((await page({ limit: "2" })).next).toBe(
    Buffer.from("30:a").toString("base64url"),
  );
  expect(await walk()).toEqual(bare.ids);
  expect(await walk({ q: "   ", category: "" })).toEqual(ordered);
});
it("filters categories across pages and always lists all public categories", async () => {
  expect(await walk({ category: "Economía", limit: "1" })).toEqual([
    "a",
    "c",
    "d",
  ]);
  expect(await page({ category: "economía" })).toMatchObject({
    ids: [],
    next: null,
    categories: ["Economía", "Política"],
  });
});
it.each([
  "INFLACION",
  "MILEI",
  "Córdoba",
  "porteno",
  "  inflac   precios\tÍNDICE ",
])("finds %s without exposing the original title", async (q) => {
  const result = await page({ q });
  expect(result.ids).toEqual(["a"]);
  expect(result.cards).toEqual((await page()).cards.slice(1, 2));
});
it("requires every token, excludes evergreen and zero-facts cards, and respects category", async () => {
  const misses: Params[] = [
    { q: "secreto" },
    { q: "sinhechos" },
    { q: "sinclavehechos" },
    { q: "precios ausente" },
    { q: "milei", category: "Política" },
    { category: "Cultura" },
  ];
  for (const params of misses)
    expect(await page(params)).toMatchObject({
      cards: [],
      next: null,
      total: 0,
      categories: ["Economía", "Política"],
    });
  expect(await walk({ q: "precios informe" })).toEqual(ordered);
  expect(await walk({ q: "precios", category: "Economía" })).toEqual([
    "a",
    "c",
    "d",
  ]);
});
it("exposes X-Total-Count across pages and searches outlet and category", async () => {
  const bare = await page({ limit: "2" });
  expect(bare.ids).toEqual(["z", "a"]);
  expect(bare.total).toBe(5);
  const second = await page({ limit: "2", cursor: bare.next! });
  expect(second.ids).toEqual(["b", "c"]);
  expect(second.total).toBe(5);

  const byCat = await page({ category: "Economía", limit: "1" });
  expect(byCat.ids).toEqual(["a"]);
  expect(byCat.total).toBe(3);

  const bySearch = await page({ q: "precios", limit: "2" });
  expect(bySearch.ids).toEqual(["z", "a"]);
  expect(bySearch.total).toBe(5);
  const bySearchNext = await page({
    q: "precios",
    limit: "2",
    cursor: bySearch.next!,
  });
  expect(bySearchNext.ids).toEqual(["b", "c"]);
  expect(bySearchNext.total).toBe(5);

  // Searches category ("Economía" / "Política" folded)
  const byCategoryText = await page({ q: "politica" });
  expect(byCategoryText.ids).toEqual(["z", "b"]);
  expect(byCategoryText.total).toBe(2);

  // Combined query + category total stays consistent across cursor boundary
  const combined1 = await page({
    q: "precios",
    category: "Economía",
    limit: "2",
  });
  expect(combined1.ids).toEqual(["a", "c"]);
  expect(combined1.total).toBe(3);
  const combined2 = await page({
    q: "precios",
    category: "Economía",
    limit: "2",
    cursor: combined1.next!,
  });
  expect(combined2.ids).toEqual(["d"]);
  expect(combined2.total).toBe(3);

  // Searches outlet using a token that exists only in the outlet name
  await DB.prepare(
    "INSERT INTO sources(id,name,domain,feed_urls_json,poll_interval_minutes,paywall_excerpt_only,enabled) VALUES('s2','CronicaUnica','cronica.example','[]',60,0,1)",
  ).run();
  await DB.batch([
    DB.prepare(
      "INSERT INTO articles(id,source_id,url,normalized_url,url_hash,title,published_at,fetched_at) VALUES('out1','s2','https://cronica.example/1','https://cronica.example/1','out1','Titulo neutro',35,35)",
    ),
    DB.prepare(
      "INSERT INTO article_cards(article_id,version,status,card) VALUES('out1','v1','ready',?)",
    ).bind(
      JSON.stringify({
        neutral_headline: "Nota sin el token",
        facts: ["Hecho neutro"],
        attributions: [],
        entities: [],
        category: "Economía",
        scope: "argentina",
        canonical_event_date: null,
        date_precision: "unknown",
      }),
    ),
  ]);
  try {
    const byOutlet = await page({ q: "cronicaunica" });
    expect(byOutlet.ids).toEqual(["out1"]);
    expect(byOutlet.total).toBe(1);
  } finally {
    await DB.prepare("DELETE FROM articles WHERE id = 'out1'").run();
    await DB.prepare("DELETE FROM sources WHERE id = 's2'").run();
  }
});
it("rejects malformed limits and cursors with JSON errors", async () => {
  for (const [key, values] of Object.entries({
    limit: ["", "0", "-1", "101", "1.5", "1e1", "abc"],
    cursor: [
      "",
      "!",
      "abc",
      btoa("bad:id"),
      btoa("30:"),
      btoa("99999999999999999999:a"),
    ],
  }))
    for (const value of values) {
      const response = await get({ [key]: value });
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: expect.any(String) });
    }
});
it("continues past newer inserts without skips or duplicates", async () => {
  const first = await page({ limit: "2" });
  const searched = await page({ limit: "2", q: "informe" });
  try {
    await insert("new1", 60);
    await insert("new2", 70);
    expect((await page({ limit: "2" })).ids).toEqual(["new2", "new1"]);
    expect([...first.ids, ...(await walk({}, first.next!))]).toEqual(ordered);
    expect([
      ...searched.ids,
      ...(await walk({ q: "informe" }, searched.next!)),
    ]).toEqual(ordered);
    expect(
      (await page({ q: "informe", limit: "2", cursor: first.next! })).ids,
    ).toEqual(["new2", "new1"]);
  } finally {
    await DB.prepare("DELETE FROM articles WHERE id IN ('new1','new2')").run();
  }
});

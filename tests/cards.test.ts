import { readFileSync } from "node:fs";
import { getPlatformProxy } from "wrangler";
import { expect, it, vi } from "vitest";
import { upgradeSchema } from "./migrations";
import { parseCard } from "../src/cards/card";
import { inputFor } from "../src/cards/model";
import worker, { refresh } from "../src/cards/worker";
import { SOURCES } from "../src/sources/catalog";

const facts = [
  "El Senado aprobó la reforma.",
  "Hubo 42 votos a favor.",
  "La sesión duró cuatro horas.",
];
const source = facts.join(" ") + " La ministra dijo que habrá cambios.";
const valid = {
  neutral_headline: "El Senado aprobó la reforma",
  facts,
  attributions: ["Según la ministra, habrá cambios."],
  entities: [" Senado ", "senado", "Argentina"],
  category: "Política",
  scope: "argentina",
  canonical_event_date: "2026-12-27",
  date_precision: "day",
};
it("normalizes entities and enforces day, month and unknown contracts", () => {
  expect(parseCard(JSON.stringify(valid))?.entities).toEqual([
    "argentina",
    "senado",
  ]);
  for (const [date_precision, canonical_event_date] of [
    ["month", "2026-12"],
    ["day", "2026-12-01"],
    ["unknown", null],
  ]) {
    expect(
      parseCard({ ...valid, date_precision, canonical_event_date }),
    ).toMatchObject({ date_precision, canonical_event_date });
  }
  for (const patch of [
    { canonical_event_date: "2026-02-29" },
    { date_precision: "unknown" },
    { date_precision: "month" },
    { date_precision: "month", canonical_event_date: "2026-12-01" },
    { date_precision: "month", canonical_event_date: "2026-13" },
    { canonical_event_date: null },
    { facts: facts.slice(1) },
    { facts: [...facts, ...facts] },
    { facts: [" ", ...facts.slice(1)] },
    { attributions: [""] },
    { entities: [" "] },
    { source_url: "https://example.org" },
    { outlet: "Medio" },
    { neutral_headline: "a".repeat(141) },
  ])
    expect(parseCard({ ...valid, ...patch })).toBeNull();
  expect(parseCard("{")).toBeNull();
});
it("accepts paraphrases, alternate attribution styles and number formats", () => {
  const card = {
    ...valid,
    neutral_headline: "El Senado aprobó la reforma con 42 votos",
    facts: [
      facts[0],
      "Cuarenta y dos senadores votaron a favor.",
      "La sesión duró 4 horas.",
    ],
    attributions: ["La titular de la cartera anticipó cambios para 2027."],
  };
  expect(parseCard(card)).toMatchObject({
    facts: card.facts,
    attributions: card.attributions,
  });
});
it("anchors relative days to Buenos Aires and omits fallback timestamps", () => {
  const published_at = Date.parse("2026-12-29T01:00:00Z");
  const article = {
    id: "a",
    title: "Título",
    description: source,
    excerpt: source,
    published_at,
    fetched_at: published_at + 1,
  };
  expect(inputFor(article)).toEqual({
    published: "2026-12-28 (lunes)",
    text: "Título\n" + source,
  });
  expect(
    inputFor({ ...article, fetched_at: published_at }).published,
  ).toBeNull();
});
it("isolates articles through RSS, one attempt, D1 view and ordered feed", async () => {
  const proxy = await getPlatformProxy<{ DB: D1Database }>({
    persist: false,
    configPath: "wrangler.phase1.toml",
  });
  const { DB } = proxy.env;
  try {
    for (const statement of readFileSync("migrations/0001_init.sql", "utf8")
      .trim()
      .split(/;\n(?=CREATE)/))
      await DB.prepare(statement).run();
    await upgradeSchema(DB);
    const item = (id: string, minutes: number) =>
      `<item><title>El Senado votó la reforma ${id}</title><link>https://www.clarin.com/${id}?utm_source=rss</link><description>${facts[0]}</description><content:encoded>${source}</content:encoded><pubDate>${new Date(Date.now() - minutes * 60000).toUTCString()}</pubDate></item>`;
    vi.stubGlobal(
      "fetch",
      async (url: string) =>
        new Response(
          `<rss><channel>${url === SOURCES[0].feedUrls[0] ? [item("vieja", 6), item("nueva", 2), item("nueva", 2), item("rechazo", 3), item("error", 4)].join("") : ""}</channel></rss>`,
        ),
    );
    const run = vi.fn(
      async (
        _model: string,
        { messages }: { messages: { content: string }[] },
      ) => {
        const data = messages[1].content;
        if (data.includes("error")) throw Error("offline");
        return {
          response: data.includes("rechazo") ? "{}" : JSON.stringify(valid),
        };
      },
    );
    const env = { DB, AI: { run } as unknown as Ai };
    await refresh({ DB });
    await refresh(env);
    await refresh(env);
    expect(run).toHaveBeenCalledTimes(4);
    expect(run.mock.calls[0][1].messages[1].content).toContain("cuatro horas");
    expect(run.mock.calls[0][1].messages[1].content).not.toContain("vieja");
    const response = await worker.fetch(
      new Request("http://localhost/api/cards"),
      env,
    );
    const cards = (await response.json()) as { source_url: string }[];
    expect(cards.map((c) => c.source_url)).toEqual(
      ["nueva", "vieja"].map(
        (id) => "https://www.clarin.com/" + id + "?utm_source=rss",
      ),
    );
    expect(cards[0]).toMatchObject({
      outlet: "Clarín",
      facts,
      entities: ["argentina", "senado"],
    });
    expect(
      await DB.prepare(
        "SELECT date_precision,category,canonical_event_date FROM factual_cards",
      ).first(),
    ).toEqual({
      date_precision: "day",
      category: "Política",
      canonical_event_date: "2026-12-27",
    });
    expect(
      (
        await DB.prepare(
          "SELECT status FROM article_cards ORDER BY status",
        ).raw()
      ).flat(),
    ).toEqual(["failed", "invalid", "ready", "ready"]);
    expect(
      await DB.prepare("SELECT count(*) FROM clusters").first("count(*)"),
    ).toBe(0);
  } finally {
    await proxy.dispose();
  }
}, 15000);

import { readFileSync } from "node:fs";
import { getPlatformProxy } from "wrangler";
import { expect, it, vi } from "vitest";
import { upgradeSchema } from "./migrations";
import { parseCard } from "../src/cards/card";
import { generate, inputFor, model } from "../src/cards/model";
import { cardStore } from "../src/cards/store";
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
it("accepts brief reports and attribution-only cards but requires content", () => {
  for (const count of [1, 2]) {
    const brief = facts.slice(0, count);
    expect(
      parseCard({ ...valid, facts: brief, attributions: [] })?.facts,
    ).toEqual(brief);
  }
  expect(parseCard({ ...valid, facts: [] })?.attributions).toEqual(
    valid.attributions,
  );
  expect(parseCard({ ...valid, facts: [], attributions: [] })).toBeNull();
  expect(
    parseCard({ ...valid, facts: [" "], attributions: ["\n"] }),
  ).toBeNull();
});

it("unwraps fenced JSON, strips extra keys and normalizes whitespace", () => {
  const raw = JSON.stringify({
    ...valid,
    outlet: "Medio",
    source_url: "https://example.org",
    scope: "  ArGeNtInA ",
    neutral_headline: "  El   Senado\nvotó ",
    facts: ["", "  Hubo\t42 votos. "],
    attributions: [" Según  la ministra. ", " "],
    entities: [" ", " Río  Negro ", "RI\u0301O NEGRO", ...valid.entities],
  });
  expect(parseCard(`\`\`\`json\n${raw}\n\`\`\``)).toEqual({
    ...valid,
    content_type: "news",
    neutral_headline: "El Senado votó",
    facts: ["Hubo 42 votos."],
    attributions: ["Según la ministra."],
    entities: ["argentina", "río negro", "senado"],
  });
});

it("parses content_type, defaults missing values to news and rejects invalid values", () => {
  expect(parseCard(valid)?.content_type).toBe("news");
  for (const content_type of ["news", "opinion", "evergreen"] as const) {
    expect(parseCard({ ...valid, content_type })?.content_type).toBe(
      content_type,
    );
  }
  expect(parseCard({ ...valid, content_type: "editorial" })).toBeNull();
});

it("unwraps text objects only in facts and attributions", () => {
  expect(
    parseCard({
      ...valid,
      facts: ["Se votó.", { text: " Hubo  42 votos. " }, { text: " " }],
      attributions: [{ text: " Según  la ministra. " }],
    }),
  ).toMatchObject({
    facts: ["Se votó.", "Hubo 42 votos."],
    attributions: ["Según la ministra."],
  });
  expect(parseCard({ ...valid, facts: [{ text: 42 }] })).toBeNull();
  expect(parseCard({ ...valid, entities: [{ text: "Senado" }] })).toBeNull();
});

it("limits lists after filtering and selects distinct entities before sorting", () => {
  const items = Array.from({ length: 16 }, (_, i) => String(16 - i));
  expect(
    parseCard({
      ...valid,
      facts: ["", ...items],
      attributions: [" ", ...items],
      entities: ["", items[0], ...items, "a".repeat(101)],
    }),
  ).toMatchObject({
    facts: items.slice(0, 5),
    attributions: items.slice(0, 6),
    entities: items.slice(0, 15).sort(),
  });
});

it("enforces normalized text limits", () => {
  const line = "a".repeat(360);
  expect(
    parseCard({
      ...valid,
      neutral_headline: "a".repeat(180),
      facts: [line],
      attributions: [line],
      entities: ["a".repeat(101)],
    })?.entities,
  ).toEqual([]);
  for (const patch of [
    { neutral_headline: " " },
    { neutral_headline: "a".repeat(181) },
    { facts: [line + "a"] },
    { attributions: [line + "a"] },
  ])
    expect(parseCard({ ...valid, ...patch })).toBeNull();
  expect(parseCard("{")).toBeNull();
});

it("normalizes date precision and rejects invalid dates", () => {
  for (const [date_precision, canonical_event_date, precision, date] of [
    ["month", "2026-12", "month", "2026-12"],
    ["day", "2026-12-01", "day", "2026-12-01"],
    ["month", "2027-01-01", "month", "2027-01"],
    ["day", "2026-11", "month", "2026-11"],
    ["unknown", null, "unknown", null],
    ["unknown", "2026", "unknown", null],
    ["day", null, "unknown", null],
    ["month", "", "unknown", null],
  ]) {
    expect(
      parseCard({ ...valid, date_precision, canonical_event_date }),
    ).toMatchObject({ date_precision: precision, canonical_event_date: date });
  }
  for (const [date_precision, canonical_event_date] of [
    ["day", "2026-02-29"],
    ["unknown", "2026-12-01"],
    ["unknown", "2026-12"],
    ["day", "2026"],
    ["month", "2026"],
    ["month", "2026-13"],
    ["month", "2026-02-99"],
    ["month", "2026-02-02"],
    ["month", "noviembre"],
    ["day", "2026-13"],
  ])
    expect(
      parseCard({ ...valid, date_precision, canonical_event_date }),
    ).toBeNull();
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
it("drops only the unfinished RSS tail before deduplicating fields", () => {
  const tail =
    " La ofensiva encontró el respaldo de Javier Milei, quien viajará e";
  const complete = "El Senado aprobó la reforma.".padStart(
    1500 - tail.length,
    "x",
  );
  const article = {
    id: "a",
    title: "Título",
    description: complete,
    excerpt: complete + tail,
    published_at: 0,
    fetched_at: 0,
  };
  expect(inputFor(article).text).toBe("Título\n" + complete);
  for (const description of [
    complete + tail.slice(0, -1),
    complete + " Final.".padStart(tail.length, "x"),
    complete + " “¿Cuándo?”".padStart(tail.length, "x"),
  ]) {
    expect(inputFor({ ...article, description, excerpt: null }).text).toBe(
      "Título\n" + description,
    );
  }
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
        aiModel: string,
        input: { messages?: { content: string }[]; text?: string[] },
      ) => {
        if (input.text) {
          return { data: input.text.map(() => new Array(1024).fill(0)) };
        }
        const data = input.messages![1].content;
        if (data.includes("error")) throw Error("offline");
        return {
          response: data.includes("rechazo") ? "{}" : JSON.stringify(valid),
        };
      },
    );
    const env = { DB, AI: { run } as unknown as Ai };
    expect(await refresh({ DB })).toEqual({
      ai: "unavailable",
      fetched: 5,
      attempted: 0,
      ready: 0,
      invalid: 0,
      failed: 0,
    });
    expect(await refresh(env)).toMatchObject({
      fetched: 0,
      attempted: 4,
      ready: 2,
      invalid: 1,
      failed: 1,
      dispatch: expect.objectContaining({ namespace: "live" }),
    });
    expect(await refresh(env)).toMatchObject({
      fetched: 0,
      attempted: 0,
      ready: 0,
      invalid: 0,
      failed: 0,
      dispatch: expect.objectContaining({ namespace: "live" }),
    });
    const cardCalls = run.mock.calls.filter(([m]) => m === model);
    expect(cardCalls).toHaveLength(4);
    expect(cardCalls[0][0]).toBe(model);
    expect(cardCalls[0][1].messages![1].content).toContain("cuatro horas");
    expect(cardCalls[0][1].messages![1].content).not.toContain("vieja");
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

it("calls DeepSeek with reasoning off and accepts both response shapes", async () => {
  const signal = new AbortController().signal;
  const input = { text: "Nota", published: "2026-12-28 (lunes)" };
  const ai = (reply: unknown) =>
    ({ run: vi.fn(async () => reply) }) as unknown as Ai;
  const chat = ai({ choices: [{ message: { content: "{}" } }] });
  expect(await generate(chat, input, signal)).toBe("{}");
  const call = (chat.run as ReturnType<typeof vi.fn>).mock.calls[0];
  expect(call).toEqual([
    "@cf/deepseek-ai/deepseek-v4.1-flash-1214",
    expect.objectContaining({
      temperature: 0,
      max_tokens: 850,
      response_format: { type: "json_object" },
      reasoning_effort: "none",
      chat_template_kwargs: { thinking: false },
    }),
    { signal },
  ]);
  const prompt = call[1].messages[0].content;
  expect(prompt).toMatch(
    /canonical_event_date:.*Nunca uses fechas de contexto.*hecho principal.*null.*"unknown"/,
  );
  expect(prompt).toMatch(
    /columna de opinión.*género en neutral_headline.*autor o a "la nota" en attributions/,
  );
  expect(prompt).toContain(
    "nunca dejes hechos ni atribuciones a mitad de frase",
  );
  expect(await generate(ai({ response: '{"ok":true}' }), input, signal)).toBe(
    '{"ok":true}',
  );
  expect(
    await generate(
      ai({ response: "", choices: [{ message: { content: "{}" } }] }),
      input,
      signal,
    ),
  ).toBe("{}");
  await expect(generate(ai({ choices: [] }), input, signal)).rejects.toThrow(
    "Missing response",
  );
  await expect(generate(ai({ response: "" }), input, signal)).rejects.toThrow(
    "Missing response",
  );
});

it("guards POST /api/refresh with REFRESH_TOKEN", async () => {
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
    vi.stubGlobal(
      "fetch",
      async () => new Response("<rss><channel></channel></rss>"),
    );
    const req = (auth?: string) =>
      new Request("http://localhost/api/refresh", {
        method: "POST",
        headers: auth ? { Authorization: auth } : undefined,
      });
    expect((await worker.fetch(req("Bearer secret"), { DB })).status).toBe(404);
    const env = { DB, REFRESH_TOKEN: "secret" };
    expect((await worker.fetch(req(), env)).status).toBe(401);
    expect((await worker.fetch(req("Bearer wrong"), env)).status).toBe(401);
    expect((await worker.fetch(req("Basic secret"), env)).status).toBe(401);
    const ok = await worker.fetch(req("Bearer secret"), env);
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({
      ai: "unavailable",
      fetched: 0,
      attempted: 0,
      ready: 0,
      invalid: 0,
      failed: 0,
    });
    await DB.prepare(
      "INSERT INTO pipeline_leases(name,owner_id,acquired_at,expires_at) VALUES('pipeline','other',?,?)",
    )
      .bind(Date.now(), Date.now() + 60000)
      .run();
    const busy = await worker.fetch(req("Bearer secret"), env);
    expect(busy.status).toBe(200);
    expect(await busy.json()).toEqual({ skipped: "lease" });
  } finally {
    await proxy.dispose();
  }
}, 15000);

it("stops before reserving when less than 15s remain before deadline", async () => {
  const proxy = await getPlatformProxy<{ DB: D1Database }>({
    persist: false,
    configPath: "wrangler.phase1.toml",
  });
  const { DB } = proxy.env;
  const now = Date.now();
  const spy = vi.spyOn(Date, "now");
  try {
    for (const statement of readFileSync("migrations/0001_init.sql", "utf8")
      .trim()
      .split(/;\n(?=CREATE)/))
      await DB.prepare(statement).run();
    await upgradeSchema(DB);
    await DB.prepare(
      "INSERT INTO sources(id,name,domain,feed_urls_json,poll_interval_minutes,paywall_excerpt_only,enabled) VALUES('s1','S1','example.org','[]',60,0,1)",
    ).run();
    await DB.prepare(
      "INSERT INTO articles(id,source_id,url,normalized_url,url_hash,title,published_at,fetched_at) VALUES('a1','s1','https://example.org/a1','https://example.org/a1','h1','Nota',?,?)",
    )
      .bind(now - 60000, now - 59000)
      .run();
    let fetched = false;
    vi.stubGlobal("fetch", async () => {
      fetched = true;
      return new Response("<rss><channel></channel></rss>");
    });
    const run = vi.fn();
    spy.mockImplementation(() => (fetched ? now + 80000 : now));
    expect(await refresh({ DB, AI: { run } as unknown as Ai })).toMatchObject({
      fetched: 0,
      attempted: 0,
      ready: 0,
      invalid: 0,
      failed: 0,
      dispatch: expect.objectContaining({ namespace: "live" }),
    });
    expect(run).not.toHaveBeenCalled();
    expect(
      await DB.prepare("SELECT count(*) FROM article_cards").first("count(*)"),
    ).toBe(0);
  } finally {
    spy.mockRestore();
    await proxy.dispose();
  }
}, 15000);

it("hides evergreen cards from cardStore.latest while keeping news, opinion and legacy cards", async () => {
  const proxy = await getPlatformProxy<{ DB: D1Database }>({
    persist: false,
    configPath: "wrangler.phase1.toml",
  });
  const { DB } = proxy.env;
  const now = Date.now();
  try {
    for (const statement of readFileSync("migrations/0001_init.sql", "utf8")
      .trim()
      .split(/;\n(?=CREATE)/))
      await DB.prepare(statement).run();
    await upgradeSchema(DB);
    await DB.prepare(
      "INSERT INTO sources(id,name,domain,feed_urls_json,poll_interval_minutes,paywall_excerpt_only,enabled) VALUES('s1','S1','example.org','[]',60,0,1)",
    ).run();
    const store = cardStore(DB);
    const rows: [string, number, object][] = [
      ["a-news", now - 1000, { ...valid, content_type: "news" }],
      ["a-opinion", now - 2000, { ...valid, content_type: "opinion" }],
      ["a-evergreen", now - 3000, { ...valid, content_type: "evergreen" }],
      ["a-legacy", now - 4000, valid],
    ];
    for (const [id, publishedAt, card] of rows) {
      await DB.prepare(
        "INSERT INTO articles(id,source_id,url,normalized_url,url_hash,title,published_at,fetched_at) VALUES(?,'s1',?,?,?, 'Nota', ?, ?)",
      )
        .bind(id, `https://example.org/${id}`, `https://example.org/${id}`, id, publishedAt, now)
        .run();
      if (id === "a-legacy") {
        await DB.prepare(
          "INSERT INTO article_cards(article_id,version,status,card) VALUES(?,'phase1-cards-v3','ready',?)",
        )
          .bind(id, JSON.stringify(card))
          .run();
      } else {
        expect(await store.reserve(id, "phase1-cards-v4", id)).toBe(true);
        const parsed = parseCard(card);
        expect(parsed).not.toBeNull();
        await store.finish(id, parsed!, id);
      }
    }
    const latest = await store.latest();
    expect(latest.map((c) => [c.id, c.content_type])).toEqual([
      ["a-news", "news"],
      ["a-opinion", "opinion"],
      ["a-legacy", "news"],
    ]);
    const evergreen = await DB.prepare(
      "SELECT status, card FROM article_cards WHERE article_id='a-evergreen'",
    ).first<{ status: string; card: string }>();
    expect(evergreen?.status).toBe("ready");
    expect(JSON.parse(evergreen!.card)).toMatchObject({
      content_type: "evergreen",
    });
  } finally {
    await proxy.dispose();
  }
}, 15000);

it("hides cards with empty or missing facts while keeping opinion cards with facts and preserving D1 rows", async () => {
  const proxy = await getPlatformProxy<{ DB: D1Database }>({
    persist: false,
    configPath: "wrangler.phase1.toml",
  });
  const { DB } = proxy.env;
  const now = Date.now();
  try {
    for (const statement of readFileSync("migrations/0001_init.sql", "utf8")
      .trim()
      .split(/;\n(?=CREATE)/))
      await DB.prepare(statement).run();
    await upgradeSchema(DB);
    await DB.prepare(
      "INSERT INTO sources(id,name,domain,feed_urls_json,poll_interval_minutes,paywall_excerpt_only,enabled) VALUES('s1','S1','example.org','[]',60,0,1)",
    ).run();
    const store = cardStore(DB);
    const { facts: _omitted, ...missingFacts } = {
      ...valid,
      content_type: "opinion",
      attributions: ["El autor afirma algo."],
    };
    const rows: [string, number, object][] = [
      [
        "op-with-fact",
        now - 1000,
        {
          ...valid,
          content_type: "opinion",
          facts: ["Un hecho verificable."],
          attributions: ["Una opinión."],
          category: "Política",
        },
      ],
      [
        "op-empty-facts",
        now - 2000,
        {
          ...valid,
          content_type: "opinion",
          facts: [],
          attributions: ["El autor de la nota afirma…"],
          category: "Otros",
        },
      ],
      ["op-missing-facts", now - 3000, { ...missingFacts, category: "Cultura" }],
    ];
    for (const [id, publishedAt, card] of rows) {
      await DB.batch([
        DB.prepare(
          "INSERT INTO articles(id,source_id,url,normalized_url,url_hash,title,published_at,fetched_at) VALUES(?,'s1',?,?,?,'Nota',?,?)",
        ).bind(
          id,
          `https://example.org/${id}`,
          `https://example.org/${id}`,
          id,
          publishedAt,
          now,
        ),
        DB.prepare(
          "INSERT INTO article_cards(article_id,version,status,card) VALUES(?,'phase1-cards-v4','ready',?)",
        ).bind(id, JSON.stringify(card)),
      ]);
    }
    const latest = await store.latest();
    expect(latest.map((c) => [c.id, c.content_type])).toEqual([
      ["op-with-fact", "opinion"],
    ]);
    expect(await store.categories()).toEqual(["Política"]);
    expect(await store.categoryCounts()).toEqual([
      { category: "Política", count: 1 },
    ]);
    const storedCount = await DB.prepare(
      "SELECT count(*) AS count FROM article_cards",
    ).first<{ count: number }>();
    expect(storedCount?.count).toBe(3);
  } finally {
    await proxy.dispose();
  }
}, 15000);

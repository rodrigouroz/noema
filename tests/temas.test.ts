import { readFileSync } from "node:fs";
import { beforeAll, afterAll, it, expect, vi } from "vitest";
import { getPlatformProxy } from "wrangler";
import { upgradeSchema } from "./migrations";
import { storyCard, storyPage, eventPage } from "../src/cards/temas";
import worker from "../src/cards/worker";
import { restore, writes } from "../src/clustering/storage";
import { online, reconcile } from "../src/clustering/h7v3";
import type { Article, Client } from "../src/clustering/features";
import { SYS_ATTACH, SYSTEM, SYS_TITLE } from "../src/clustering/prompts";
import { runH7 } from "../src/clustering/worker";

let DB: D1Database, dispose: () => Promise<void>;
let emptyH7Feed: string;
const stage = { H7_STAGE: "noema-preview-db" };
const get = (path: string) =>
  worker.fetch(new Request("https://preview.test" + path), { DB, ...stage });
const now = Date.now() - 10000;
const ai: Client = async (_, input) => {
  if (input.text) return { data: (input.text as string[]).map(() => [1, 0]) };
  const [s, u] = input.messages as { content: string }[];
  if (s.content === SYS_TITLE)
    return { response: { title: "Temporal en Corrientes" } };
  if (s.content === SYSTEM)
    return {
      response: {
        hecho: "Acto",
        lugar: "",
        protagonistas: [],
        fecha_hecho: "",
        hecho_disparador: "Una tormenta afectó a familias del litoral",
      },
    };
  if (s.content === SYS_ATTACH)
    return {
      response: {
        evento: 0,
        tema:
          u.content.startsWith("NOTA NUEVA:") &&
          !u.content.split("EVENTOS EXISTENTES")[0].includes("Suelto")
            ? 1
            : 0,
        tipo: u.content.split("EVENTOS EXISTENTES")[0].includes("Quién era")
          ? "para_entender"
          : "hecho",
      },
    };
  return { response: { rel: "N", mismo_tema: false } };
};
async function add(id: string, title: string, source_id: string, at: number) {
  const url = "https://medio.test/" + id;
  const card: Article["card"] = {
    neutral_headline: title,
    facts: ["Información confirmada por el medio " + id],
    category: "Sociedad",
    content_type: "news",
    scope: "argentina",
    entities: [],
    date_precision: "unknown",
    canonical_event_date: null,
    attributions: [],
  };
  await DB.batch([
    DB.prepare(
      "INSERT INTO articles(id,source_id,url,normalized_url,url_hash,title,published_at,fetched_at) VALUES(?,?,?,?,?,?,?,?)",
    ).bind(id, source_id, url, url, id, title + " <original>", at, at),
    DB.prepare(
      "INSERT INTO article_cards(article_id,version,status,card) VALUES(?,'v1','ready',?)",
    ).bind(id, JSON.stringify(card)),
  ]);
  return {
    id,
    title,
    source_id,
    summary: "",
    card,
    published_at: at,
    fetched_at: at,
  };
}
beforeAll(async () => {
  const proxy = await getPlatformProxy<{ DB: D1Database }>({
    persist: false,
    configPath: "wrangler.phase1.toml",
  });
  DB = proxy.env.DB;
  dispose = proxy.dispose;
  for (const stmt of readFileSync("migrations/0001_init.sql", "utf8")
    .trim()
    .split(/;\n(?=CREATE)/))
    await DB.prepare(stmt).run();
  await upgradeSchema(DB);
  for (const id of ["a", "b", "c"])
    await DB.prepare(
      "INSERT INTO sources(id,name,domain,feed_urls_json,poll_interval_minutes,paywall_excerpt_only,enabled) VALUES(?,?,?,'[]',60,0,1)",
    )
      .bind(id, "Medio " + id, id + ".test")
      .run();
  const articles = [];
  for (const id of ["a", "b", "c"])
    articles.push(
      await add(
        id,
        "Una crecida del río obligó a evacuar a varias familias del litoral",
        id,
        now,
      ),
    );
  articles.push(
    await add("d", "Llegó asistencia", "a", now),
    await add("e", "Quién era el rescatista", "b", now + 1),
  );
  for (let i = 0; i < 9; i++)
    articles.push(await add("s" + i, "Suelto " + i, "c", now + 1000 + i));
  emptyH7Feed = await (
    await worker.fetch(new Request("https://noema.ar/"), {
      DB,
      H7_STAGE: "noema-db",
    })
  ).text();
  const result = await reconcile(ai, await online(ai, articles));
  const statements = [...writes(result, now)].map((w) =>
    DB.prepare(w.sql).bind(...w.values),
  );
  await DB.batch(statements);
  await DB.batch(statements);
}, 20000);
afterAll(async () => dispose());
it("persists a replayable hierarchy, rehydrates both models and excludes profiles from counts", async () => {
  const groups = await restore(DB, 0);
  expect(groups.find((g) => g.id === "h7e_a")?.tema).toMatchObject({
    title: "Temporal en Corrientes",
    title_source_events: 3,
  });
  expect(groups.find((g) => g.id === "h7e_a")?.members).toHaveLength(3);
  expect(
    await DB.prepare(
      "SELECT hecho_count,para_entender_count,outlet_count,last_hecho_at FROM temas WHERE id='h7t_a'",
    ).first(),
  ).toEqual({
    hecho_count: 2,
    para_entender_count: 1,
    outlet_count: 3,
    last_hecho_at: now,
  });
  expect((await reconcile(ai, groups)).groups).toHaveLength(groups.length);
});
it("serves ranked stories, tie-breaks by outlets and links original headlines safely", async () => {
  const feed = await (await get("/")).text();
  expect(feed).toContain("Temporal en Corrientes");
  expect(feed).toContain("Una crecida");
  expect(feed).not.toContain("Llegó asistencia");
  expect(feed).toContain("2 hechos");
  expect(feed).toContain(
    '<link rel="icon" type="image/svg+xml" href="/favicon.svg">',
  );
  expect(feed).not.toContain("Quién era");
  expect(feed).toContain('href="/hecho/h7e_s0"');
  const page = await (await get("/historia/h7t_a")).text();
  expect(page).toContain(
    "Perfiles, explicaciones y análisis. No son hechos nuevos.",
  );
  expect(page.match(/data-seen=/g)).toHaveLength(2);
  expect(page).toContain("Quién era");
  expect(page.indexOf("Una crecida")).toBeLessThan(
    page.indexOf("Llegó asistencia"),
  );
  const event = await (await get("/hecho/h7e_a")).text();
  expect(event).toContain("<h2>Titulares de cada medio</h2>");
  expect(event).toContain(
    '<details class="igual"><summary>Ver los titulares de 3 medios</summary>',
  );
  expect(event).not.toMatch(/lo cuentan igual|Cómo lo cuenta cada medio/);
  expect(
    event.match(/rel="noopener noreferrer"><span class="who">Medio/g),
  ).toHaveLength(3);
  const single = await (await get("/hecho/h7e_d")).text();
  expect(single).toContain('<ul class="titulares">');
  expect(single).not.toContain('<details class="igual">');
  expect(event.match(/&lt;original&gt;/g)).toHaveLength(3);
  expect(event).toContain('href="https://medio.test/b"');
  expect((await get("/hecho/missing")).status).toBe(404);
  expect(await (await get("/?q=rescatista")).text()).not.toContain("Suelto 0");
});
it("uses the existing production reader when H7 tables are empty", () => {
  expect(emptyH7Feed).toContain("Una crecida");
  expect(emptyH7Feed).not.toContain('href="/historia/');
});

it.each([
  ["noema.ar", "noema-db", true],
  ["noema.ar", undefined, false],
  ["noema.ar", "noema-preview-db", false],
  ["preview.test", "noema-preview-db", true],
  ["preview.test", undefined, false],
  ["preview.test", "noema-db", false],
] as const)(
  "gates story navigation on %s with stage %s",
  async (host, H7_STAGE, enabled) => {
    const request = (path: string) =>
      worker.fetch(new Request(`https://${host}${path}`), { DB, H7_STAGE });
    const feed = await (await request("/")).text();
    expect(feed.includes("Temporal en Corrientes")).toBe(enabled);
    for (const path of ["/historia/h7t_a", "/hecho/h7e_a"])
      expect((await request(path)).status).toBe(enabled ? 200 : 404);
  },
);

it.each(["noema-preview-db", "noema-db"])(
  "appends with the lease on %s and leaves old memberships intact",
  async (H7_STAGE) => {
    await DB.prepare("DELETE FROM ai_rate_requests").run();
    const id = H7_STAGE === "noema-db" ? "y" : "z";
    await add(id, "Suelto " + id, "a", now + 2);
    const AI = { run: ai } as unknown as Ai;
    const membership = () =>
      DB.prepare("SELECT evento_id FROM evento_members WHERE article_id=?")
        .bind(id)
        .first("evento_id");
    await runH7({ DB, AI });
    expect(await membership()).toBeNull();
    await runH7({ DB, H7_STAGE, AI });
    expect(await membership()).toBe("h7e_" + id);
    expect(
      await DB.prepare(
        "SELECT count(*) AS n FROM evento_members WHERE evento_id='h7e_a'",
      ).first("n"),
    ).toBe(3);
  },
);

// Run after npm run build with TEMAS_BROWSER=1 for the actual client bundle.
if (process.env.TEMAS_BROWSER)
  it("restores position and focus, waits for consent, and only counts hechos", async () => {
    const { chromium } = await import("@playwright/test");
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      const errors: string[] = [];
      page.on("console", (msg) => {
        if (msg.type() === "error") errors.push(msg.text());
      });
      page.on("pageerror", (e) => errors.push(e.message));
      await page.route("**/*", async (route) => {
        const url = new URL(route.request().url());
        if (url.pathname === "/app.js" || url.pathname.startsWith("/fonts/"))
          return route.fulfill({ path: "dist/phase1" + url.pathname });
        const response = await get(url.pathname + url.search);
        await route.fulfill({
          body: await response.text(),
          status: response.status,
          contentType: response.headers.get("content-type") ?? "text/html",
        });
      });
      const storage = () => page.evaluate(() => ({ ...localStorage }));
      for (const width of [320, 390, 1280]) {
        await page.setViewportSize({ width, height: 750 });
        await page.goto("https://preview.test/?reset=1");
        expect(await page.locator(".ask").isVisible()).toBe(false);
        expect(await storage()).toEqual({});
        const check = async () =>
          expect(
            await page.evaluate(
              () => document.documentElement.scrollWidth <= innerWidth,
            ),
          ).toBe(true);
        await check();
        const title = page.locator(".historia h2 a").first();
        await page.evaluate(() => document.fonts.ready);
        const top = (await title.boundingBox())!.y;
        await title.click();
        await check();
        await page.locator(".ev a").first().click();
        await check();
        await page.locator("summary").click();
        expect(await page.locator(".titulares a").count()).toBe(3);
        await page.locator(".back").first().click();
        await page.waitForSelector(".ev a:focus");
        await page.goBack();
        await page.waitForSelector(".historia h2 a:focus");
        expect(Math.abs((await title.boundingBox())!.y - top)).toBeLessThan(2);
        expect(await storage()).toEqual({});
        expect(await page.locator(".ask").isVisible()).toBe(true);
        await check();
        if (width === 390)
          await page.screenshot({ path: ".wrangler/temas.png" });
        await page.getByText("No, gracias").click();
        expect(await storage()).toEqual({ "noema:nuevo": "rechazado" });
        await page.getByText("Activar", { exact: true }).click();
        expect(
          Object.keys(JSON.parse((await storage())["noema:visitas"])),
        ).toEqual(["_desde"]);
        await page.goto(
          "https://preview.test/?permiso=aceptado&visita=anterior",
        );
        expect(await page.locator(".historia .nuevo").innerText()).toBe(
          "2 nuevos",
        );
        await title.click();
        expect(await page.locator(".nuevo:visible").count()).toBe(2);
        await page.locator(".back").first().click();
        await page.waitForSelector(".historia h2 a:focus");
        expect(await page.locator(".historia .nuevo").isVisible()).toBe(false);
      }
      expect(errors).toEqual([]);
    } finally {
      await browser.close();
    }
  }, 60000);

it.each(["/favicon.svg", "/favicon.ico"])(
  "serves a cacheable icon at %s",
  async (path) => {
    const response = await get(path);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/svg+xml");
    expect(response.headers.get("cache-control")).toBe("public, max-age=86400");
    expect(await response.text()).toContain(">N</text>");
  },
);

it("uses ART calendar days across New Year and falls back to three single-outlet rows", () => {
  const at = Date.parse("2027-01-01T03:00:00Z");
  const tema = {
    id: "t",
    title: "Historia",
    outlet_count: 1,
    last_hecho_at: at,
    first_published_at: at,
  };
  const events = [0, 1, 1441, 2881].map((minutes, i) => ({
    ...tema,
    id: String(i),
    tema_id: "t",
    tipo: "hecho" as const,
    title: "Nota " + i,
    category: "Sociedad",
    card: '{"facts":[]}',
    first_published_at: at - minutes * 60000,
  }));
  const card = storyCard(tema, events, at);
  expect(card).toContain("4 hechos");
  expect(card).not.toContain("Nota 3");
  const page = storyPage(tema, events, at);
  expect(page).toContain("Nota 3");
  for (const html of [card, page]) {
    expect(html).toContain("Último hecho: hoy 00:00");
    expect(html).toContain("ayer 23:59");
    expect(html).toContain("30/12 23:59");
  }
  expect(eventPage({ ...events[1], outlet_count: 2 }, true, [], at)).toContain(
    'datetime="2027-01-01T02:59:00.000Z">ayer 23:59',
  );
  events[2].outlet_count = 2;
  const mixed = storyCard(tema, events, at);
  expect(mixed).toContain("Nota 2");
  expect(mixed).not.toContain("Nota 0");
  expect(mixed).toContain("Último hecho: hoy 00:00");
});

it("renders sharing metadata in initial HTML, including preview images and canonical links", async () => {
  const home = await (await get("/")).text();
  expect(home).toContain('property="og:type" content="website"');
  expect(home).toContain(
    'property="og:image" content="https://preview.test/og/noema.png"',
  );
  expect(home).toContain(
    'name="description" content="Las noticias de Argentina, contadas por historia. Leé los hechos y compará cómo los cuenta cada medio."',
  );
  expect(home).not.toContain('class="share-btn"');
  for (const path of ["/historia/h7t_a", "/hecho/h7e_a"]) {
    const res = await get(path + "/?utm_source=test");
    const html = await res.text();
    expect(html).toContain(`rel="canonical" href="https://noema.ar${path}"`);
    expect(html).toContain(
      `property="og:url" content="https://noema.ar${path}"`,
    );
    expect(html).toContain('name="twitter:card" content="summary_large_image"');
    expect(html).toContain('class="share" hidden');
    expect(html).toContain(
      path.startsWith("/historia")
        ? 'name="description" content="2 hechos · 3 medios. Último: Una crecida'
        : 'name="description" content="Información confirmada por el medio',
    );
    const head = await worker.fetch(
      new Request("https://preview.test" + path, { method: "HEAD" }),
      { DB, ...stage },
    );
    expect(head.status).toBe(200);
    expect([...head.headers]).toEqual([...res.headers]);
    expect(head.body).toBeNull();
  }
});

it("resolves merge chains in one hop for HTML, HEAD and images and rejects cycles", async () => {
  for (const [table, type, id] of [
    ["temas", "historia", "h7t_"],
    ["eventos", "hecho", "h7e_"],
  ]) {
    const merge = async (from: string, to: string) =>
      DB.prepare(
        `UPDATE ${table} SET status='merged', merged_into=? WHERE id=?`,
      )
        .bind(id + to, id + from)
        .run();
    await merge("s0", "s1");
    await merge("s1", "a");
    const path = "/" + type + "/" + id;
    for (const method of ["GET", "HEAD"]) {
      const res = await worker.fetch(
        new Request("https://preview.test" + path + "s0?utm=1", { method }),
        { DB, ...stage },
      );
      expect(res.status).toBe(302);
      expect(res.headers.get("location")).toBe(
        "https://preview.test" + path + "a",
      );
      expect(res.body).toBeNull();
    }
    const image = await get("/og" + path + "s0.png?v=old");
    expect(image.status).toBe(302);
    expect(image.headers.get("location")).toContain("/og" + path + "a.png?v=");
    await merge("s1", "s0");
    expect((await get(path + "s0")).status).toBe(404);
  }
});

it("serves versioned PNGs, changes the hash with the title and escapes attributes", async () => {
  const assets = {
    fetch: async (url: string) =>
      new Response(readFileSync("public" + new URL(url).pathname)),
  } as unknown as Fetcher;
  const request = (url: string) =>
    worker.fetch(new Request(url), {
      DB,
      ASSETS: assets,
      H7_STAGE: "noema-db",
    });
  const imageUrl = (html: string) =>
    html.match(/property="og:image" content="([^"]+)"/)![1];
  const story = "https://noema.ar/historia/h7t_s2";
  const html = await (await request(story)).text();
  expect(html).toContain("1 hecho · 1 medio. Último hecho (1 medio): Suelto 2");
  const url = imageUrl(html);
  expect(url).toMatch(
    /^https:\/\/noema\.ar\/og\/historia\/h7t_s2\.png\?v=[a-f0-9]{12}$/,
  );
  const cache = { match: vi.fn(), put: vi.fn(async () => {}) };
  vi.stubGlobal("caches", { default: cache });
  const waitUntil = vi.fn();
  const image = await worker.fetch(
    new Request(url + "&title=ignored"),
    { DB, ASSETS: assets, H7_STAGE: "noema-db" },
    { waitUntil } as unknown as ExecutionContext,
  );
  expect(cache.match).toHaveBeenCalledWith(url);
  expect(cache.put).toHaveBeenCalledWith(url, expect.any(Response));
  expect(waitUntil).toHaveBeenCalledOnce();
  expect(image.status).toBe(200);
  expect(image.headers.get("content-type")).toBe("image/png");
  expect(image.headers.get("etag")).toBe('"' + url.slice(-12) + '"');
  expect(image.headers.get("cache-control")).toBe(
    "public, max-age=86400, s-maxage=31536000, immutable",
  );
  const png = Buffer.from(await image.arrayBuffer());
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 630]);
  await DB.prepare("UPDATE temas SET title=? WHERE id='h7t_s2'")
    .bind(`A <B> & "C" 'D'`)
    .run();
  const changed = await (await request(story)).text();
  expect(changed).toContain(
    'content="A &lt;B&gt; &amp; &quot;C&quot; &apos;D&apos; · Noema"',
  );
  expect(imageUrl(changed)).not.toBe(url);
  for (const stale of [url, "https://noema.ar/og/hecho/h7e_a.png"]) {
    const res = await request(stale);
    expect(res.headers.get("cache-control")).toBe("public, max-age=300");
    expect(res.headers.get("content-type")).toBe("image/png");
  }
  const missing = await get("/og/hecho/missing.png");
  expect(missing.status).toBe(404);
  expect(missing.headers.get("cache-control")).toContain("max-age=60");
});

it("dates the image by the latest real hecho while preferring broader coverage in the description", async () => {
  const at = Date.parse("2027-01-01T02:59:00Z");
  for (const [index, outlets] of [1, 2, 3, 3].entries()) {
    await DB.prepare(
      "UPDATE eventos SET tema_id='h7t_s3',first_published_at=?,outlet_count=? WHERE id=?",
    )
      .bind(index === 0 ? at : at - 86400000, outlets, "h7e_s" + (index + 3))
      .run();
  }
  const story = async () => (await get("/historia/h7t_s3")).text();
  const html = await story();
  expect(html).toContain('content="4 hechos · 1 medio. Último: Suelto 5"');
  expect(html).toContain("4 hechos · 1 medio · 31 dic 2026");
  await DB.prepare(
    "UPDATE eventos SET tipo='para_entender' WHERE tema_id='h7t_s3'",
  ).run();
  expect(await story()).toContain(
    "0 hechos · 1 medio. Los hechos y los titulares de cada medio en Noema.",
  );
});

import { execFileSync } from "node:child_process";
import path from "node:path";
import { expect, test } from "@playwright/test";

const ROOT = path.resolve(import.meta.dirname, "..");
const PORT = process.env.E2E_PORT ?? "8799";
const STATE_DIR = path.join(
  ROOT,
  ".wrangler",
  PORT === "8799" ? "e2e-state" : `e2e-state-${PORT}`,
);
const ISOLATED_CATEGORY = "PruebaEstabilidad";

function runD1(sql: string) {
  execFileSync(
    "npx",
    [
      "wrangler",
      "d1",
      "execute",
      "DB",
      "--local",
      "-c",
      "wrangler.phase1.toml",
      "--persist-to",
      STATE_DIR,
      "--command",
      sql,
    ],
    {
      cwd: ROOT,
      stdio: "pipe",
      env: {
        ...process.env,
        WRANGLER_SEND_METRICS: "false",
      },
    },
  );
}

test.describe("Noema API E2E", () => {
  test.describe.configure({ mode: "serial" });

  test("returns expected headers including ASCII-encoded accented categories", async ({
    request,
  }) => {
    const res = await request.get("/api/cards?limit=12");
    expect(res.status()).toBe(200);

    const headers = res.headers();
    expect(headers["x-total-count"]).toBe("28");
    expect(headers["x-next-cursor"]).toBeTruthy();

    const rawCategories = headers["x-categories"];
    expect(rawCategories).toBeTruthy();
    expect(rawCategories).toMatch(/^[ -~]+$/);
    const categories = JSON.parse(rawCategories) as string[];
    expect(categories).toEqual([
      "Economía",
      "Internacionales",
      "Política",
      "Sociedad",
    ]);

    const cards = (await res.json()) as { id: string }[];
    expect(cards).toHaveLength(12);

    const zeroFactsRes = await request.get("/api/cards?q=XYZZF1");
    expect(zeroFactsRes.status()).toBe(200);
    expect(zeroFactsRes.headers()["x-total-count"]).toBe("0");
    expect(await zeroFactsRes.json()).toEqual([]);
  });

  test("returns 400 for invalid limit and invalid cursor values", async ({
    request,
  }) => {
    for (const invalidLimit of ["0", "101", "abc"]) {
      const res = await request.get(`/api/cards?limit=${invalidLimit}`);
      expect(res.status(), `limit=${invalidLimit}`).toBe(400);
    }

    const badCursorRes = await request.get(
      "/api/cards?limit=10&cursor=not-a-valid-cursor",
    );
    expect(badCursorRes.status()).toBe(400);
  });

  test("cursor pagination stays stable when a newer card is inserted between pages", async ({
    request,
  }) => {
    const ids = ["stab-1", "stab-2", "stab-3", "stab-4", "stab-new"];
    const baseTime = 1798500000000;

    const cleanup = () => {
      const idList = ids.map((id) => `'${id}'`).join(",");
      runD1(
        `DELETE FROM article_cards WHERE article_id IN (${idList}); DELETE FROM articles WHERE id IN (${idList});`,
      );
    };

    try {
      // Seed 4 isolated cards in descending published_at order
      const seedArticles = [
        `('stab-1','clarin','https://example.org/stab/1','https://example.org/stab/1','h-stab-1','Estabilidad 1',${baseTime + 4000},${baseTime + 4001})`,
        `('stab-2','clarin','https://example.org/stab/2','https://example.org/stab/2','h-stab-2','Estabilidad 2',${baseTime + 3000},${baseTime + 3001})`,
        `('stab-3','clarin','https://example.org/stab/3','https://example.org/stab/3','h-stab-3','Estabilidad 3',${baseTime + 2000},${baseTime + 2001})`,
        `('stab-4','clarin','https://example.org/stab/4','https://example.org/stab/4','h-stab-4','Estabilidad 4',${baseTime + 1000},${baseTime + 1001})`,
      ].join(",");
      const seedCards = [1, 2, 3, 4]
        .map(
          (n) =>
            `('stab-${n}','e2e','ready','{"neutral_headline":"Nota estabilidad ${n}","facts":["Hecho ${n}."],"attributions":[],"canonical_event_date":"2026-12-28","date_precision":"day","category":"${ISOLATED_CATEGORY}","scope":"argentina","entities":[]}')`,
        )
        .join(",");
      runD1(
        `INSERT INTO articles(id,source_id,url,normalized_url,url_hash,title,published_at,fetched_at) VALUES ${seedArticles}; INSERT INTO article_cards(article_id,version,status,card) VALUES ${seedCards};`,
      );

      // Fetch page 1 (2 cards)
      const page1Res = await request.get(
        `/api/cards?limit=2&category=${encodeURIComponent(ISOLATED_CATEGORY)}`,
      );
      expect(page1Res.status()).toBe(200);
      const cursor = page1Res.headers()["x-next-cursor"];
      expect(cursor).toBeTruthy();
      const page1 = (await page1Res.json()) as { id: string }[];
      expect(page1.map((c) => c.id)).toEqual(["stab-1", "stab-2"]);

      // Insert a newer card between page 1 and page 2
      runD1(
        `INSERT INTO articles(id,source_id,url,normalized_url,url_hash,title,published_at,fetched_at) VALUES ('stab-new','clarin','https://example.org/stab/new','https://example.org/stab/new','h-stab-new','Estabilidad nueva',${baseTime + 10000},${baseTime + 10001}); INSERT INTO article_cards(article_id,version,status,card) VALUES ('stab-new','e2e','ready','{"neutral_headline":"Nota estabilidad nueva","facts":["Hecho nuevo."],"attributions":[],"canonical_event_date":"2026-12-28","date_precision":"day","category":"${ISOLATED_CATEGORY}","scope":"argentina","entities":[]}');`,
      );

      // Fetch page 2 using the cursor from page 1
      const page2Res = await request.get(
        `/api/cards?limit=2&category=${encodeURIComponent(ISOLATED_CATEGORY)}&cursor=${encodeURIComponent(cursor)}`,
      );
      expect(page2Res.status()).toBe(200);
      const page2 = (await page2Res.json()) as { id: string }[];
      expect(page2.map((c) => c.id)).toEqual(["stab-3", "stab-4"]);
      expect(page2Res.headers()["x-next-cursor"]).toBeUndefined();

      const combined = [...page1, ...page2].map((c) => c.id);
      expect(new Set(combined).size).toBe(4);
      expect(combined).not.toContain("stab-new");
    } finally {
      cleanup();
    }
  });
});

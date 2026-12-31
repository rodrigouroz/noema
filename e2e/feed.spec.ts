import { expect, test, type Page } from "@playwright/test";

const TOTAL_VISIBLE = 28;
const FIRST_PAGE = 12;
const SECOND_PAGE = 22;

function articles(page: Page) {
  return page.getByRole("article");
}

function liveRegion(page: Page) {
  return page.getByRole("status").and(page.locator('[aria-live="polite"]'));
}

async function scrollToBottomAndWait(page: Page) {
  await page.evaluate(() => {
    window.scrollTo(0, document.documentElement.scrollHeight);
  });
}

test.describe("Noema reader E2E", () => {
  test("first load shows header, tools, category chips, and initial batch of 12 cards", async ({
    page,
  }) => {
    await page.goto("/");

    await expect(
      page.getByRole("heading", { level: 1, name: "Noema" }),
    ).toBeVisible();
    await expect(page.getByText("Argentina · Hora local")).toBeVisible();
    await expect(
      page.getByText("Noticias agrupadas por historia. Resúmenes con IA."),
    ).toBeVisible();

    const searchInput = page.getByRole("searchbox", {
      name: "Buscar en las noticias",
    });
    await expect(searchInput).toBeVisible();

    await page.getByRole("button", { name: "Filtros" }).click();
    const economy = page.getByRole("button", { name: "Economía", exact: true });
    await expect(economy).toBeVisible();
    await expect(page.locator(".chip")).toHaveText([
      "Economía",
      "Internacionales",
      "Política",
      "Sociedad",
    ]);

    await expect(articles(page)).toHaveCount(FIRST_PAGE);
  });

  test("only shows event dates that add to the day heading", async ({
    page,
  }) => {
    await page.goto("/");
    const day = page
      .locator("section")
      .filter({ hasText: "28 de diciembre de 2026" });
    const same = day.getByRole("article").filter({ hasText: "energía solar" });
    await expect(same).toBeVisible();
    await expect(same.locator(".event-date")).toHaveCount(0);
    const earlier = day
      .getByRole("article")
      .filter({ hasText: "educación técnica" });
    await expect(earlier.locator(".event-date")).toHaveText(
      "Hecho: 27 de diciembre de 2026",
    );
  });

  test("infinite scroll loads all pages without duplicates and shows end-of-list footer", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(articles(page)).toHaveCount(FIRST_PAGE);

    await scrollToBottomAndWait(page);
    await expect(articles(page)).toHaveCount(SECOND_PAGE);

    await scrollToBottomAndWait(page);
    await expect(articles(page)).toHaveCount(TOTAL_VISIBLE);

    const headlines = await articles(page)
      .getByRole("heading", { level: 3 })
      .allTextContents();
    expect(headlines.length).toBe(TOTAL_VISIBLE);
    expect(new Set(headlines).size).toBe(TOTAL_VISIBLE);

    await expect(
      page.getByText(`Llegaste al final · ${TOTAL_VISIBLE} noticias`),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Volver arriba", exact: true }),
    ).toBeVisible();
  });

  test("load-more error preserves existing cards and Reintentar retries only the failed cursor page", async ({
    page,
  }) => {
    let failedCursor: string | null = null;
    let failedOnce = false;
    const allRequests: { url: string; cursor: string | null }[] = [];

    await page.route("**/api/cards*", async (route) => {
      const url = new URL(route.request().url());
      const cursor = url.searchParams.get("cursor");
      allRequests.push({ url: route.request().url(), cursor });
      if (cursor && !failedOnce) {
        failedOnce = true;
        failedCursor = cursor;
        await route.fulfill({
          status: 500,
          contentType: "application/json",
          body: JSON.stringify({ error: "Simulated server error" }),
        });
        return;
      }
      await route.continue();
    });

    await page.goto("/");
    await expect(articles(page)).toHaveCount(FIRST_PAGE);

    const initialHeadlines = await articles(page)
      .getByRole("heading", { level: 3 })
      .allTextContents();
    expect(initialHeadlines).toHaveLength(FIRST_PAGE);
    const cursorlessBeforeScroll = allRequests.filter(
      (r) => r.cursor === null,
    ).length;
    expect(cursorlessBeforeScroll).toBe(0);

    await scrollToBottomAndWait(page);

    const alert = page.getByRole("alert");
    await expect(alert).toBeVisible();
    await expect(alert).toContainText("No pudimos cargar más noticias.");
    await expect(articles(page)).toHaveCount(FIRST_PAGE);
    expect(
      await articles(page).getByRole("heading", { level: 3 }).allTextContents(),
    ).toEqual(initialHeadlines);
    expect(allRequests.filter((r) => r.cursor === null)).toHaveLength(
      cursorlessBeforeScroll,
    );

    await alert.getByRole("button", { name: "Reintentar" }).click();

    await expect(alert).toBeHidden();
    await expect(articles(page)).toHaveCount(SECOND_PAGE);
    expect(failedCursor).not.toBeNull();
    expect(allRequests.filter((r) => r.cursor === null)).toHaveLength(
      cursorlessBeforeScroll,
    );
    const cursorRequests = allRequests
      .filter((r) => r.cursor !== null)
      .map((r) => r.cursor);
    expect(cursorRequests.slice(0, 2)).toEqual([failedCursor, failedCursor]);

    const afterRetryHeadlines = await articles(page)
      .getByRole("heading", { level: 3 })
      .allTextContents();
    expect(afterRetryHeadlines.slice(0, FIRST_PAGE)).toEqual(initialHeadlines);
    expect(afterRetryHeadlines).toHaveLength(SECOND_PAGE);

    await scrollToBottomAndWait(page);
    await expect(articles(page)).toHaveCount(TOTAL_VISIBLE);
  });

  test("back-to-top button visibility, scroll, and focus behavior at 390px and 1280px", async ({
    page,
  }) => {
    for (const viewport of [
      { width: 390, height: 844, showsDesktopLabel: false },
      { width: 1280, height: 800, showsDesktopLabel: true },
    ]) {
      await page.setViewportSize({
        width: viewport.width,
        height: viewport.height,
      });
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.goto("/");
      await expect(articles(page)).toHaveCount(FIRST_PAGE);

      const backToTop = page.getByRole("button", {
        name: "Volver arriba, a la búsqueda y los filtros",
      });
      await expect(backToTop).toBeHidden();

      // Still hidden at ~1.0 viewport (below the 1.5x threshold)
      await page.evaluate(async () => {
        window.scrollTo(0, window.innerHeight * 1.0);
        await new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        );
      });
      await expect(backToTop).toBeHidden();

      // Visible after scrolling >1.5 viewports
      await page.evaluate(async () => {
        window.scrollTo(0, window.innerHeight * 1.8);
        await new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        );
      });
      await expect(backToTop).toBeVisible();

      if (viewport.showsDesktopLabel) {
        await expect(backToTop).toContainText("Arriba");
      }

      await backToTop.click();

      await expect
        .poll(() => page.evaluate(() => window.scrollY))
        .toBeLessThanOrEqual(2);

      const tools = page.getByLabel("Búsqueda y filtros");
      await expect(tools).toBeFocused();

      const searchInput = page.getByRole("searchbox", {
        name: "Buscar en las noticias",
      });
      await expect(searchInput).not.toBeFocused();
    }
  });

  test("search supports accent/case-insensitive matching, multi-word AND, selective <mark>, count, clear button, Escape, and debounce", async ({
    page,
  }) => {
    const searchRequests: string[] = [];
    page.on("request", (req) => {
      if (req.url().includes("/api/cards")) {
        const q = new URL(req.url()).searchParams.get("q");
        if (q) searchRequests.push(q);
      }
    });

    await page.goto("/");
    await expect(articles(page)).toHaveCount(FIRST_PAGE);

    const searchInput = page.getByRole("searchbox", {
      name: "Buscar en las noticias",
    });

    // Rapid typing should be debounced instead of firing one request per keystroke
    await searchInput.pressSequentially("cordoba", { delay: 30 });
    await expect(page.getByText(/3 resultados para “cordoba”/)).toBeVisible();
    expect(searchRequests.length).toBeLessThanOrEqual(2);
    expect(searchRequests[searchRequests.length - 1]).toBe("cordoba");

    await expect(articles(page)).toHaveCount(3);
    const marks = page.locator("article mark");
    expect(await marks.count()).toBeGreaterThan(0);
    const markTexts = await marks.allTextContents();
    expect(markTexts.every((t) => /c[oó]rdoba/i.test(t))).toBe(true);

    // Multi-word AND search
    await searchInput.fill("cordoba energia");
    await expect(
      page.getByText(/1 resultado para “cordoba energia”/),
    ).toBeVisible();
    await expect(articles(page)).toHaveCount(1);
    await expect(
      articles(page).getByRole("heading", {
        level: 3,
        name: /energía solar en Córdoba/i,
      }),
    ).toBeVisible();

    // Clear with × button
    await page.getByRole("button", { name: "Limpiar búsqueda" }).click();
    await expect(searchInput).toHaveValue("");
    await expect(articles(page)).toHaveCount(FIRST_PAGE);

    // Highlighting appears in BOTH headline and facts/body separately
    await searchInput.fill("inflacion");
    await expect(page.getByText(/3 resultados para “inflacion”/)).toBeVisible();
    await expect(articles(page)).toHaveCount(3);

    const headlineMatchCard = articles(page).filter({
      hasText: "La inflación mensual registró una desaceleración en noviembre",
    });
    await expect(
      headlineMatchCard.getByRole("heading", { level: 3 }).locator("mark"),
    ).toHaveText([/inflaci[oó]n/i]);

    const bodyOnlyMatchCard = articles(page).filter({
      hasText: "El tipo de cambio cerró la semana sin variaciones bruscas",
    });
    await expect(
      bodyOnlyMatchCard.getByRole("heading", { level: 3 }).locator("mark"),
    ).toHaveCount(0);
    await expect(bodyOnlyMatchCard.locator("mark")).toHaveText([
      /inflaci[oó]n/i,
    ]);

    // Category name search does NOT apply <mark> inside the category badge across ALL matching cards
    await searchInput.fill("politica");
    await expect(page.getByText(/7 resultados para “politica”/)).toBeVisible();
    const politicaCards = articles(page);
    await expect(politicaCards).toHaveCount(7);

    const politicaCount = await politicaCards.count();
    for (let i = 0; i < politicaCount; i++) {
      const card = politicaCards.nth(i);
      const badge = card.getByText("Política", { exact: true });
      await expect(badge).toBeVisible();
      await expect(badge.locator("mark")).toHaveCount(0);
      await expect(card.locator("mark")).toHaveCount(0);
    }

    // Clear with Escape key
    await searchInput.focus();
    await searchInput.press("Escape");
    await expect(searchInput).toHaveValue("");
    await expect(articles(page)).toHaveCount(FIRST_PAGE);
  });

  test("category filter works alone and combined with search", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(articles(page)).toHaveCount(FIRST_PAGE);

    await page.getByRole("button", { name: "Filtros" }).click();
    const economy = page.getByRole("button", { name: "Economía", exact: true });
    const searchInput = page.getByRole("searchbox", {
      name: "Buscar en las noticias",
    });

    // Global cross-category search matches 3 cards across Economía, Política, and Sociedad
    await searchInput.fill("cordoba");
    await expect(page.getByText(/3 resultados para “cordoba”/)).toBeVisible();
    await expect(articles(page)).toHaveCount(3);

    // Narrowing by category reduces 3 -> 1 and matches exact headline + category
    await economy.click();
    await expect(
      page.getByText(/1 resultado para “cordoba” en Economía/),
    ).toBeVisible();
    await expect(articles(page)).toHaveCount(1);
    await expect(
      articles(page).getByRole("heading", {
        level: 3,
        name: "Inauguran una planta de energía solar en Córdoba",
      }),
    ).toBeVisible();
    await expect(
      articles(page).getByText("Economía", { exact: true }),
    ).toBeVisible();

    // Category-only filter returns only Economía cards
    await searchInput.fill("");
    await expect(articles(page)).toHaveCount(7);
    await expect(
      page.getByText("Llegaste al final · 7 noticias de Economía"),
    ).toBeVisible();

    const economyCount = await articles(page).count();
    for (let i = 0; i < economyCount; i++) {
      await expect(
        articles(page).nth(i).getByText("Economía", { exact: true }),
      ).toBeVisible();
    }
  });

  test("URL state syncs ?q= and ?categoria= and restores unaccented category on reload", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(articles(page)).toHaveCount(FIRST_PAGE);

    await page.getByRole("button", { name: "Filtros" }).click();
    const economy = page.getByRole("button", { name: "Economía", exact: true });
    const searchInput = page.getByRole("searchbox", {
      name: "Buscar en las noticias",
    });

    await economy.click();
    await searchInput.fill("cordoba");

    await expect(page).toHaveURL(/cat=economia/);
    await expect(page).toHaveURL(/q=cordoba/);
    await expect(articles(page)).toHaveCount(1);

    await page.reload();
    await expect(page.locator(".filters-toggle")).toHaveAccessibleName(
      "Filtros, 1 activo: Economía",
    );
    await expect(page).toHaveURL(/cat=economia/);
    await expect(searchInput).toHaveValue("cordoba");
    await expect(articles(page)).toHaveCount(1);

    // Unaccented category in URL resolves to accented category
    await page.goto("/?categoria=economia&q=inflacion");
    await expect(page.locator(".filters-toggle")).toHaveAccessibleName(
      "Filtros, 1 activo: Economía",
    );
    await expect(page).toHaveURL(/cat=economia/);
    await expect(searchInput).toHaveValue("inflacion");
    await expect(articles(page)).toHaveCount(3);
  });

  test("empty state shows global and category-scoped actions", async ({
    page,
  }) => {
    // Global 0 results
    await page.goto("/?q=ornitorrinco");
    await expect(
      page.getByRole("heading", {
        level: 2,
        name: "No encontramos noticias para “ornitorrinco”",
      }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: /en todas las categorías/i }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Limpiar búsqueda y filtros" }),
    ).toBeVisible();

    // 0 results in Política, 3 results globally in Economía
    await page.goto("/?categoria=Pol%C3%ADtica&q=inflacion");
    await expect(
      page.getByRole("heading", {
        level: 2,
        name: "No encontramos noticias para “inflacion”",
      }),
    ).toBeVisible();
    await page
      .getByRole("button", {
        name: "Buscar en todas las categorías (3)",
      })
      .click();

    await expect(page).toHaveURL(/q=inflacion/);
    await expect(page).not.toHaveURL(/cat=/);
    await expect(articles(page)).toHaveCount(3);

    // Now test "Limpiar búsqueda y filtros" from a scoped empty state
    await page.goto("/?categoria=Pol%C3%ADtica&q=inflacion");
    await page
      .getByRole("button", { name: "Limpiar búsqueda y filtros" })
      .click();
    await expect(page).toHaveURL(/\/$/);
    await expect(articles(page)).toHaveCount(FIRST_PAGE);
  });

  test("outlet links use card source_url and open safely in a new tab", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(articles(page)).toHaveCount(FIRST_PAGE);

    const links = articles(page).getByRole("link");
    const count = await links.count();
    expect(count).toBe(FIRST_PAGE);

    const seenHrefs = new Set<string>();
    for (let i = 0; i < count; i++) {
      const link = links.nth(i);
      const href = await link.getAttribute("href");
      const target = await link.getAttribute("target");
      const rel = await link.getAttribute("rel");
      expect(href).toMatch(/^https:\/\/example\.org\/e2e\/\d+$/);
      seenHrefs.add(href!);
      expect(target).toBe("_blank");
      expect(rel).toContain("noreferrer");
    }
    expect(seenHrefs.size).toBe(FIRST_PAGE);

    // Spot-check headline -> exact expected fixture URL + outlet name
    const spotChecks = [
      {
        headline: "Inauguran una planta de energía solar en Córdoba",
        href: "https://example.org/e2e/01",
        outlet: "Clarín",
      },
      {
        headline:
          "La inflación mensual registró una desaceleración en noviembre",
        href: "https://example.org/e2e/02",
        outlet: "La Nación",
      },
      {
        headline: "Delegaciones firmaron un convenio sanitario en Ginebra",
        href: "https://example.org/e2e/06",
        outlet: "El Destape",
      },
      {
        headline: "Aumenta la tensión por rutas marítimas en el Pacífico",
        href: "https://example.org/e2e/12",
        outlet: "El Destape",
      },
    ];
    for (const check of spotChecks) {
      const card = articles(page).filter({ hasText: check.headline });
      const link = card.getByRole("link");
      await expect(link).toHaveAttribute("href", check.href);
      await expect(link).toContainText(check.outlet);
    }
  });

  test("evergreen cards never appear in the full feed or in search results", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(articles(page)).toHaveCount(FIRST_PAGE);

    // Scroll to load all visible cards
    await scrollToBottomAndWait(page);
    await expect(articles(page)).toHaveCount(SECOND_PAGE);
    await scrollToBottomAndWait(page);
    await expect(articles(page)).toHaveCount(TOTAL_VISIBLE);

    await expect(page.getByText("XYZEV1")).toHaveCount(0);
    await expect(page.getByText("XYZEV2")).toHaveCount(0);
    await expect(page.getByText("XYZZF1")).toHaveCount(0);

    const searchInput = page.getByRole("searchbox", {
      name: "Buscar en las noticias",
    });
    await searchInput.fill("XYZEV1");
    await expect(
      page.getByRole("heading", {
        level: 2,
        name: "No encontramos noticias para “XYZEV1”",
      }),
    ).toBeVisible();

    await searchInput.fill("XYZEV2");
    await expect(
      page.getByRole("heading", {
        level: 2,
        name: "No encontramos noticias para “XYZEV2”",
      }),
    ).toBeVisible();

    await searchInput.fill("XYZZF1");
    await expect(
      page.getByRole("heading", {
        level: 2,
        name: "No encontramos noticias para “XYZZF1”",
      }),
    ).toBeVisible();
  });

  for (const width of [320, 390, 1280])
    test(`responsive filters at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await page.goto(
        "/?cat=economia,internacionales,politica,sociedad&periodo=6h",
      );
      const search = page.getByRole("searchbox", {
        name: "Buscar en las noticias",
      });
      await expect(search).toHaveAttribute(
        "placeholder",
        width < 360 ? "Buscar…" : "Buscar en las noticias",
      );
      const toggle = page.locator(".filters-toggle");
      expect((await search.boundingBox())!.y).toBe(
        (await toggle.boundingBox())!.y,
      );
      await expect(page.locator(".fa-period")).toHaveText("· 6 horas");
      await expect(page.locator(".filters-active-text")).toHaveAttribute(
        "title",
        "Economía, Internacionales, Política y Sociedad · las últimas 6 horas",
      );
      for (const open of [false, true]) {
        if (open) await toggle.click();
        await expect(toggle).toHaveAttribute("aria-expanded", String(open));
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth - innerWidth,
          ),
        ).toBe(0);
      }
      expect(
        await page
          .locator(".chip,.seg button")
          .evaluateAll((els) => els.every((el) => el.clientHeight + 2 >= 44)),
      ).toBe(true);
    });

  test("basic accessibility: polite aria-live region and accessible control labels", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(articles(page)).toHaveCount(FIRST_PAGE);

    const live = liveRegion(page);
    await expect(live).toHaveCount(1);

    await expect(page.getByRole("search")).toBeVisible();
    await expect(
      page.getByRole("searchbox", { name: "Buscar en las noticias" }),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Filtros" })).toBeVisible();
    await expect(page.getByLabel("Búsqueda y filtros")).toBeVisible();

    const searchInput = page.getByRole("searchbox", {
      name: "Buscar en las noticias",
    });
    await searchInput.fill("cordoba");
    await expect(live).toContainText("3 noticias para cordoba");
  });
});

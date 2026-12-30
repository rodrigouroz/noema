import { test, expect } from "@playwright/test";

test("disclosure, roving period, multi-select, Escape and clearing from either summary", async ({
  page,
}) => {
  await page.goto("/?q=cordoba");
  const toggle = page.locator(".filters-toggle");
  const panel = page.locator("#filters");
  const search = page.getByRole("searchbox");
  await expect(toggle).toHaveAccessibleName("Filtros");
  await expect(toggle).toHaveAttribute("aria-controls", "filters");
  await expect(panel).toHaveJSProperty("inert", true);
  await expect(panel).toHaveAttribute("aria-hidden", "true");
  await expect(page.getByRole("radio")).toHaveCount(0);
  await toggle.press("Space");
  await expect(toggle).toBeFocused();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("Tab");
  const economy = page.getByRole("button", { name: "Economía", exact: true });
  await expect(economy).toBeFocused();
  await page.getByRole("button", { name: "Política", exact: true }).click();
  await economy.press("Enter");
  await expect(economy).toHaveAttribute("aria-pressed", "true");
  await expect(page).toHaveURL(/cat=economia,politica/);
  await expect(page.locator(".results-bar")).toHaveText(
    "2 resultados para “cordoba” en Economía y Política",
  );
  await page.getByRole("radio", { name: "Todo" }).focus();
  for (const [key, label] of [
    ["ArrowRight", "6 horas"],
    ["End", "Todo"],
    ["ArrowLeft", "Ayer"],
    ["Home", "6 horas"],
    ["ArrowDown", "Hoy"],
  ]) {
    await page.keyboard.press(key);
    const checked = page.getByRole("radio", { checked: true });
    await expect(checked).toHaveText(label);
    await expect(checked).toBeFocused();
    await expect(page.locator('.seg [tabindex="0"]')).toHaveCount(1);
  }
  await expect(toggle).toHaveAccessibleName(
    "Filtros, 3 activos: Economía y Política · hoy",
  );
  await expect(page).toHaveURL(/periodo=hoy/);
  await page.keyboard.press("Escape");
  await expect(toggle).toBeFocused();
  await expect(panel).toHaveJSProperty("inert", true);
  await expect(page.locator(".fa-cats")).toHaveText("Economía, Política");
  await expect(page.locator(".fa-period")).toHaveText("· Hoy");
  await page.keyboard.press("Tab");
  await expect(page.locator(".filters-active button")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(toggle).toBeFocused();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(page.locator(".filters-active")).toBeHidden();
  await expect(page).toHaveURL(/\/?\?q=cordoba$/);
  await expect(page.getByRole("status")).toHaveText("3 noticias para cordoba");
  expect(await page.evaluate(() => localStorage.getItem("noema:filtros"))).toBe(
    '{"cats":[]}',
  );
  await toggle.click();
  await search.press("Escape");
  await expect(search).toHaveValue("");
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await economy.click();
  await panel.getByRole("button", { name: "Limpiar filtros" }).click();
  await expect(economy).toBeFocused();
  await toggle.press("Escape");
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
});

test("restore categories alone, while any URL filter takes precedence without saving", async ({
  page,
}) => {
  await page.goto("/");
  const toggle = page.locator(".filters-toggle");
  await toggle.click();
  await page.getByRole("button", { name: "Política", exact: true }).click();
  await page.getByRole("radio", { name: "Ayer" }).click();
  await expect(page).toHaveURL(/periodo=ayer/);
  for (const url of [
    "?q=cordoba",
    "?periodo=hoy",
    "?cat=economia",
    "?categoria=Economía",
    "?cat=&q=",
  ]) {
    await page.goto("/" + url);
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(page.locator(".fa-cats")).toHaveText(
      url.includes("conom") ? "Economía" : "",
    );
    expect(
      await page.evaluate(() => localStorage.getItem("noema:filtros")),
    ).toBe('{"cats":["Política"]}');
  }
  await page.goto("/");
  await expect(page).toHaveURL(/\?cat=politica$/);
  await expect(toggle).toHaveAccessibleName("Filtros, 1 activo: Política");
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByRole("article")).toHaveCount(7);
  await expect(page.getByText(/Mostramos tus categorías/)).toHaveCount(0);
});

test("slow replacement, cancellation and retry retain the selected filters", async ({
  page,
}) => {
  await page.goto("/");
  let release!: () => void;
  const delayed = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/api/cards?*", async (route) => {
    if (route.request().url().includes("economia")) {
      await delayed;
      await route.continue();
    } else await route.fulfill({ status: 500 });
  });
  await page.locator(".filters-toggle").click();
  const economy = page.getByRole("button", { name: "Economía", exact: true });
  await economy.click();
  await expect(page.locator(".more")).toBeHidden();
  await expect(page.getByText("Cargando noticias…")).toBeVisible();
  await economy.click();
  release();
  await expect(page.getByRole("alert")).toContainText(
    "No pudimos cargar las noticias.",
  );
  await page.getByRole("button", { name: "Política", exact: true }).click();
  await expect(page).toHaveURL(/cat=politica/);
  await expect(page.getByRole("alert")).toBeVisible();
  await page.unrouteAll();
  await page.getByRole("button", { name: "Reintentar" }).click();
  await expect(page.getByRole("status")).toHaveText("7 noticias en Política");
});

test("a filtered scroll carries its cursor and starts over on a new selection", async ({
  page,
}) => {
  await page.goto("/?cat=economia,politica");
  await expect(page.getByRole("article")).toHaveCount(12);
  await page.evaluate(() =>
    scrollTo({ top: document.body.scrollHeight, behavior: "instant" }),
  );
  await expect(page.locator(".list-end")).toContainText(
    "Llegaste al final · 14 noticias de Economía y Política",
  );
  await page.locator(".filters-toggle").click();
  await page.getByRole("button", { name: "Economía", exact: true }).click();
  await expect(page.getByRole("article")).toHaveCount(7);
  await expect(page.locator(".list-end")).toContainText(
    "Llegaste al final · 7 noticias de Política",
  );
  await page.reload();
  await expect(page.locator(".filters-toggle")).toHaveAttribute(
    "aria-expanded",
    "false",
  );
});

test("saved categories reserve the summary and never paint the unfiltered feed", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.addInitScript(() => {
    localStorage.setItem(
      "noema:filtros",
      JSON.stringify({ cats: ["Política"] }),
    );
    new PerformanceObserver(() => performance.mark("shift")).observe({
      type: "layout-shift",
      buffered: true,
    });
    function checkFrame() {
      for (const category of document.querySelectorAll(
        "article .byline span:first-of-type",
      )) {
        if (
          category.textContent !== "Política" &&
          category.checkVisibility({ visibilityProperty: true })
        ) {
          performance.mark("wrong-category");
          return;
        }
      }
      requestAnimationFrame(checkFrame);
    }
    requestAnimationFrame(checkFrame);
  });

  // Hold each response separately so we inspect both sides of app startup.
  let start!: () => void, finish!: () => void;
  const bundle = new Promise<void>((resolve) => (start = resolve));
  const fragment = new Promise<void>((resolve) => (finish = resolve));
  await page.route("**/app.js", async (route) => {
    await bundle;
    await route.continue();
  });
  await page.route("**/api/cards?*", async (route) => {
    await fragment;
    await route.continue();
  });
  await page.goto("/", { waitUntil: "commit" });
  const results = page.locator("#results");
  await expect(results.locator("article")).toHaveCount(12);
  await expect(results).toHaveCSS("visibility", "hidden");
  await expect(page.locator(".filters-toggle")).toHaveAccessibleName(
    "Filtros, 1 activo: Política",
  );
  await expect(page.locator(".filters-count")).toHaveText("1");
  await expect(page.locator(".fa-cats")).toBeVisible();
  await expect(
    page.getByRole("searchbox", { name: "Buscar en las noticias" }),
  ).toHaveAttribute("placeholder", "Buscar…");
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  const top = await results.evaluate((el) => el.getBoundingClientRect().top);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - innerWidth,
    ),
  ).toBe(0);

  start();
  await expect(page).toHaveURL(/\?cat=politica$/);
  await expect(results.locator("article")).toHaveCount(0);
  await expect(page.getByText("Cargando noticias…")).toBeVisible();
  finish();
  await expect(page.getByRole("article")).toHaveCount(7);
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
  expect(await results.evaluate((el) => el.getBoundingClientRect().top)).toBe(
    top,
  );
  expect(
    await page.evaluate(() => performance.getEntriesByName("wrong-category")),
  ).toHaveLength(0);
  expect(
    await page.evaluate(() => performance.getEntriesByName("shift")),
  ).toHaveLength(0);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - innerWidth,
    ),
  ).toBe(0);
});

test("a failed saved-category request shows a usable retry", async ({
  page,
}) => {
  await page.addInitScript(() =>
    localStorage.setItem("noema:filtros", '{"cats":["Política"]}'),
  );
  await page.route(
    "**/api/cards?*",
    (route) => route.fulfill({ status: 500 }),
    { times: 1 },
  );
  await page.goto("/");
  await expect(page.getByRole("alert")).toBeVisible();
  await page.getByRole("button", { name: "Reintentar" }).click();
  await expect(page.getByRole("article")).toHaveCount(7);
});

test("saved categories fall back to filtered SSR if the client bundle fails", async ({
  page,
}) => {
  await page.addInitScript(() =>
    localStorage.setItem("noema:filtros", '{"cats":["Política"]}'),
  );
  await page.route("**/app.js", (route) => route.abort());
  await page.goto("/?source=test", { waitUntil: "commit" });
  await page.waitForURL(/source=test&cat=/);
  await expect(page.getByRole("article")).toHaveCount(7);
  await expect(page.locator(".fa-cats")).toHaveText("Política");
});

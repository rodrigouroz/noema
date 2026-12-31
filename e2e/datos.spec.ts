import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";

const fixture = readFileSync("tests/fixtures/pron5d.zip").toString("base64");
const headers = (region: string) => ({
  "X-Test-Region": region,
  "X-Test-SMN": fixture,
  "X-Test-Day": "2026-12-31",
});

for (const [region, expected] of [
  ["CABA", "CABA 26°"],
  ["Buenos Aires", "Buenos Aires 27°"],
  ["Mendoza", "Mendoza 30°"],
  ["unknown", ""],
]) {
  test("Datos de hoy in " + region, async ({ page }) => {
    await page.setExtraHTTPHeaders(headers(region));
    const pending = page.waitForResponse((res) =>
      res.url().endsWith("/api/datos-provincia"),
    );
    const home = await page.goto("/");
    expect(await home!.text()).not.toContain("Fuente: SMN");
    const response = await pending;
    expect(response.headers()["cache-control"]).toBe("private, no-store");
    if (!expected) expect(await response.json()).toEqual({});
    await expect(page.locator(".datos-sum")).toHaveText(
      ["Dólar $1.655", expected, "alertas"].filter(Boolean).join(" · "),
    );
    await page.locator(".datos-toggle").click();
    await expect(page.getByText("Fuente: SMN", { exact: false })).toHaveCount(
      expected ? 1 : 0,
    );
    if (expected)
      await expect(page.locator(".dato h3").nth(1)).toContainText(
        "Pronóstico " + region,
      );
    if (region === "Mendoza")
      await expect(page.locator("#datos-panel")).toContainText(
        "en Mendoza, Córdoba y Salta.",
      );
  });
}

for (const width of [320, 390, 1280]) {
  test(`Datos de hoy fits and resets at ${width}px`, async ({ page }) => {
    await page.setExtraHTTPHeaders(headers("Cordoba"));
    await page.setViewportSize({ width, height: 720 });
    await page.goto("/");
    const toggle = page.getByRole("button", { name: /Datos de hoy/ });
    const panel = page.locator("#datos-panel");
    const fits = () =>
      page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(toggle).toHaveCSS("height", "44px");
    await expect(toggle).toContainText("Dólar $1.655 · Córdoba 25° · alertas");
    await expect(panel).toBeHidden();
    expect(await fits()).toBe(true);
    if (width === 320) {
      const summary = toggle.locator(".datos-sum");
      await expect(summary).toHaveCSS("text-overflow", "ellipsis");
      expect(
        await summary.evaluate((el) => el.scrollWidth > el.clientWidth),
      ).toBe(true);
    }
    await expect(
      page.locator(".filters-active ~ .datos ~ #results h2").first(),
    ).toBeVisible();
    await toggle.focus();
    await page.keyboard.press("Enter");
    await expect(panel).toBeVisible();
    await page.keyboard.press("Space");
    await expect(panel).toBeHidden();
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await expect(panel).toBeVisible();
    await expect(panel.locator("p")).toHaveText([
      "Oficial $1.655 · blue $1.720",
      "Máxima 25°",
      "Amarilla por tormentas en Córdoba, Mendoza y Salta.",
      "Calendario de enero: del 11 al 29",
    ]);
    expect(await fits()).toBe(true);
    const columns = await panel
      .locator(".datos-grid")
      .evaluate(
        (el) => getComputedStyle(el).gridTemplateColumns.split(" ").length,
      );
    expect(columns).toBe(width >= 1180 ? 2 : 1);
    await page.reload();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(panel).toBeHidden();
  });
}

test("servicio is absent from feed, story members and search", async ({
  page,
  request,
}) => {
  await page.goto("/");
  await expect(page.locator("#results")).not.toContainText("XYZSERVICIO");
  await page.goto("/?q=genomica");
  const response = await request.get("/api/cards");
  expect(await response.text()).not.toContain("svc-");
  const story = page.locator('[data-story="lab"]');
  await expect(story.locator(".cnt")).toHaveText("2 medios");
  await expect(story.locator(".medios a")).toHaveCount(2);
  const stories = await response.json();
  const lab = stories.find((item: { id: string }) => item.id === "lab");
  expect(lab.outlets).toHaveLength(2);
  expect(lab).toMatchObject({
    kind: "story",
    outlets: expect.arrayContaining([
      expect.objectContaining({ name: "Perfil" }),
      expect.objectContaining({ name: "Infobae" }),
    ]),
  });
  const search = await request.get("/api/cards?q=XYZSERVICIO");
  expect(search.headers()["x-total-count"]).toBe("0");
  expect(await search.json()).toEqual([]);
});

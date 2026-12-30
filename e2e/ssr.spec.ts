import { expect, test } from "@playwright/test";

test.describe("Without JavaScript", () => {
  test.use({ javaScriptEnabled: false });
  test("the 320px search placeholder and feed fit before any scripts", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 700 });
    await page.goto("/");
    await expect(
      page.getByRole("searchbox", { name: "Buscar en las noticias" }),
    ).toHaveAttribute("placeholder", "Buscar…");
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - innerWidth,
      ),
    ).toBe(0);
  });

  test("the first page and combined GET filters work without JavaScript", async ({
    page,
  }) => {
    await page.goto("/");
    await expect(page.getByRole("article")).toHaveCount(12);
    await expect(page.getByText("XYZZF1")).toHaveCount(0);
    await page.getByRole("searchbox").fill("XYZZF1");
    await page.getByRole("button", { name: "Buscar", exact: true }).click();
    await expect(
      page.getByRole("heading", {
        level: 2,
        name: "No encontramos noticias para “XYZZF1”",
      }),
    ).toBeVisible();
    await page.getByRole("searchbox").fill("cordoba");
    await page.getByRole("checkbox", { name: "Economía" }).check();
    await page.getByRole("button", { name: "Buscar", exact: true }).click();
    await expect(page).toHaveURL(/q=cordoba&cat=economia/);
    await expect(page.getByRole("article")).toHaveCount(1);
    await expect(
      page.getByText("1 resultado para “cordoba” en Economía"),
    ).toBeVisible();
  });
});
test("the footer scrolls smoothly back to the tools after appending complete day groups", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/");
  for (const count of [22, 28]) {
    await page.evaluate(() =>
      window.scrollTo({ top: document.body.scrollHeight, behavior: "instant" }),
    );
    await expect(page.locator(".feed section article")).toHaveCount(count);
  }
  await expect(page.locator(".feed section")).toHaveCount(4);
  await page
    .getByRole("button", { name: "Volver arriba", exact: true })
    .click();
  await expect(page.getByLabel("Búsqueda y filtros")).toBeFocused();
  expect(await page.evaluate(() => scrollY)).toBe(0);
});

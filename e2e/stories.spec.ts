import { expect, test } from "@playwright/test";

test("story disclosure, visit and member-only search with primary category", async ({
  page,
}) => {
  await page.goto("/?q=genomica&cat=internacionales");
  await expect(page.getByRole("article")).toHaveCount(0);
  await page.goto("/?q=genomica&cat=sociedad");
  const story = page.locator('[data-story="lab"]');
  await expect(page.getByRole("article")).toHaveCount(1);
  await expect(story.locator("h3")).toContainText("biotecnología");
  await expect(story.locator(".cnt")).toHaveText("2 medios");
  await expect(story.locator(".upd")).toHaveCount(0);
  await expect(story.locator(".detail")).toBeHidden();
  const toggle = story.getByRole("button");
  await expect(toggle).toHaveAccessibleName("Ver 2 datos de un solo medio");
  expect(
    await page.evaluate(() => localStorage.getItem("noema:visto:lab")),
  ).toBeNull();
  await toggle.focus();
  await page.keyboard.press("Enter");
  await expect(toggle).toBeFocused();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(toggle).toHaveAttribute("aria-controls", "d-lab");
  await expect(story.locator("mark")).toHaveText("genómica");
  await expect(story.locator(".medios a")).toHaveCount(2);
  await expect(story.locator(".medios li").first()).toContainText("primero");
  await expect(story).not.toContainText(/XYZEV1|XYZZF1/);
  await expect(story.locator("aside")).toContainText("· Perfil");
  expect(
    await page.evaluate(() => localStorage.getItem("noema:visto:lab")),
  ).toBeTruthy();
  await page.keyboard.press("Space");
  await expect(toggle).toBeFocused();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await page.evaluate(() =>
    localStorage.setItem(
      "noema:visto:lab",
      new Date(1798300000000).toISOString(),
    ),
  );
  await page.reload();
  await expect(story.locator(".since")).toContainText(
    "+1 medio y +1 dato desde las",
  );
  await toggle.click();
  await expect(story.locator(".solo-list")).toContainText("Nuevo desde las");
});

test("single notes retain their source and a story only occurs once across pages", async ({
  page,
}) => {
  await page.goto("/");
  const note = page.getByRole("article").first();
  await expect(note.getByRole("link")).toContainText("Hechos según Clarín");
  await expect(note.getByRole("button")).toHaveCount(0);
  await expect(page.locator(".story")).toHaveCount(0);
  for (const count of [22, 28]) {
    await page.evaluate(() =>
      window.scrollTo({ top: document.body.scrollHeight, behavior: "instant" }),
    );
    await expect(page.locator("article")).toHaveCount(count);
  }
  await expect(page.locator(".story")).toHaveCount(1);
  await expect(page.getByText("Anuncian laboratorios")).toHaveCount(0);
  await expect(page.getByText("Repetición del anuncio")).toHaveCount(0);
  await page.locator(".story button").click();
  await expect(page.locator(".story .detail")).toBeVisible();
});

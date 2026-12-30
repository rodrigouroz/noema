import { expect, test } from "@playwright/test";

type CapturedCall = {
  event: string;
  properties: Record<string, unknown>;
  options?: { transport?: string };
};

test("tracks reader interactions with mocked PostHog without leaking search queries", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const calls: CapturedCall[] = [];
    const inits: Array<[string, Record<string, unknown>]> = [];
    (window as unknown as Record<string, unknown>).__phCalls = calls;
    (window as unknown as Record<string, unknown>).__phInits = inits;
    let beforeSend:
      | ((event: { event: string; properties: Record<string, unknown> }) => {
          event: string;
          properties: Record<string, unknown>;
        } | null)
      | undefined;
    (window as unknown as Record<string, unknown>).posthog = {
      init(key: string, config: Record<string, unknown>) {
        inits.push([key, config]);
        beforeSend = config.before_send as typeof beforeSend;
      },
      capture(
        event: string,
        properties: Record<string, unknown>,
        options?: { transport?: string },
      ) {
        // Simulate PostHog SDK enriching payloads before invoking before_send.
        const enriched = {
          event,
          properties: {
            ...properties,
            $current_url: window.location.href,
            $session_entry_referrer:
              "https://example.org/private?x=referrermarker987",
            $session_entry_url: window.location.href,
            ph_keyword: "sdk-search-secret",
            $session_entry_ph_keyword: "sdk-search-secret",
            utm_term: "sdk-utm-term",
            $session_entry_utm_term: "sdk-utm-term",
            gclid: "sdk-gclid",
            $session_entry_gclid: "sdk-gclid",
            fbclid: "sdk-fbclid",
            $set_once: {
              $initial_referrer: "https://example.org/init?q=initsecret",
              utm_term: "nested-utm-term",
            },
          },
        };
        const finalEvent = beforeSend ? beforeSend(enriched) : enriched;
        if (finalEvent) {
          calls.push({
            event: finalEvent.event,
            properties: finalEvent.properties,
            options,
          });
        }
      },
    };
  });

  await page.route(
    (url) => url.pathname === "/",
    async (route) => {
      const response = await route.fetch();
      const html = await response.text();
      const injected = html.replace(
        '<html lang="es-AR">',
        '<html lang="es-AR" data-ph-key="phc_e2e_test" data-ph-host="https://us.i.posthog.com" data-ph-env="staging">',
      );
      await route.fulfill({ response, body: injected });
    },
  );

  await page.goto("/?q=genomica&cat=sociedad");

  const getCalls = () =>
    page.evaluate(
      () => (window as unknown as { __phCalls: CapturedCall[] }).__phCalls,
    );

  // Pageview fires once, carries staging environment, and scrubs SDK-added props.
  await expect
    .poll(async () => (await getCalls()).map((c) => c.event))
    .toEqual(["$pageview"]);
  const pageviewProps = (await getCalls())[0].properties;
  expect(pageviewProps.environment).toBe("staging");
  expect(pageviewProps.$session_entry_referrer).toBe("https://example.org");
  expect(pageviewProps.$current_url).toMatch(/\/\?cat=sociedad$/);
  expect(pageviewProps.$session_entry_url).toMatch(/\/\?cat=sociedad$/);
  expect(pageviewProps.$set_once).toEqual({
    $initial_referrer: "https://example.org",
  });
  const pvSerialized = JSON.stringify(pageviewProps);
  for (const leaked of [
    "genomica",
    "referrermarker987",
    "sdk-search-secret",
    "sdk-utm-term",
    "sdk-gclid",
    "sdk-fbclid",
    "initsecret",
    "ph_keyword",
    "utm_term",
    "gclid",
    "fbclid",
  ]) {
    expect(pvSerialized).not.toContain(leaked);
  }

  // Open story (only on opening, not closing).
  const story = page.locator('[data-story="lab"]');
  const storyBtn = story.getByRole("button");
  await storyBtn.click();
  await expect(story.locator(".detail")).toBeVisible();
  await storyBtn.click();
  await expect(story.locator(".detail")).toBeHidden();
  await storyBtn.click();
  await expect(story.locator(".detail")).toBeVisible();

  await expect
    .poll(async () =>
      (await getCalls()).filter((c) => c.event === "story_opened"),
    )
    .toHaveLength(2);
  expect(
    (await getCalls()).find((c) => c.event === "story_opened")?.properties,
  ).toMatchObject({
    story_id: "lab",
    category: "Sociedad",
    environment: "staging",
  });

  // Outbound click (primary and middle/aux) inside story with sendBeacon.
  const firstOutletLink = story.locator(".medios a").first();
  await firstOutletLink.evaluate((el) => {
    el.addEventListener("click", (e) => e.preventDefault(), { once: true });
    el.addEventListener("auxclick", (e) => e.preventDefault(), { once: true });
  });
  const expectedOutlet = await firstOutletLink.getAttribute("data-outlet");
  await firstOutletLink.click();
  await firstOutletLink.dispatchEvent("auxclick", { button: 1, bubbles: true });

  await expect
    .poll(async () =>
      (await getCalls()).filter((c) => c.event === "outbound_click"),
    )
    .toHaveLength(2);
  const outboundCalls = (await getCalls()).filter(
    (c) => c.event === "outbound_click",
  );
  expect(outboundCalls[0]).toMatchObject({
    event: "outbound_click",
    properties: {
      outlet: expectedOutlet,
      category: "Sociedad",
      story_id: "lab",
      click_type: "primary",
      environment: "staging",
    },
    options: { transport: "sendBeacon" },
  });
  expect(outboundCalls[1].properties.click_type).toBe("aux");
  expect(outboundCalls[1].options).toEqual({ transport: "sendBeacon" });

  // Filter panel opened, category toggled, period changed, Limpiar.
  await page.getByRole("button", { name: /^Filtros/ }).click();
  await page.getByRole("button", { name: "Sociedad", exact: true }).click();
  await page.getByRole("radio", { name: "Hoy" }).click();
  await page.getByRole("button", { name: "Limpiar filtros" }).click();

  // Debounced search sends has_query and result_count, never raw query text.
  const search = page.getByRole("searchbox", {
    name: "Buscar en las noticias",
  });
  await search.fill("cordoba");
  await expect
    .poll(async () =>
      (await getCalls()).filter((c) => c.event === "search_completed"),
    )
    .toHaveLength(1);

  const calls = await getCalls();
  const events = calls.map((c) => c.event);
  expect(events).toContain("filter_panel_opened");
  expect(events).toContain("filter_category_toggled");
  expect(events).toContain("filter_period_changed");
  expect(events).toContain("filters_cleared");

  const searchEvent = calls.find((c) => c.event === "search_completed")!;
  expect(searchEvent.properties.has_query).toBe(true);
  expect(typeof searchEvent.properties.result_count).toBe("number");
  expect(JSON.stringify(searchEvent)).not.toContain("cordoba");

  // Privacy config passed to init.
  const inits = await page.evaluate(
    () =>
      (
        window as unknown as {
          __phInits: Array<[string, Record<string, unknown>]>;
        }
      ).__phInits,
  );
  expect(inits).toHaveLength(1);
  expect(inits[0][1]).toMatchObject({
    debug: false,
    persistence: "memory",
    autocapture: false,
    capture_pageview: false,
    disable_session_recording: true,
    person_profiles: "never",
    respect_dnt: true,
  });
});

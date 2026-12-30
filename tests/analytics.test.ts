import { describe, expect, it, vi } from "vitest";
import {
  assetsUrl,
  createAnalytics,
  isDntEnabled,
  sanitizeReferrer,
  sanitizeUrl,
  scrubEvent,
  type AnalyticsConfig,
  type PostHogClient,
} from "../client/phase1/analytics";

const config: AnalyticsConfig = {
  key: "phc_test_key",
  host: "https://us.i.posthog.com",
  environment: "staging",
};

function makeEnv(posthog?: PostHogClient) {
  const win = {
    location: { origin: "https://noema.rodrigouroz.com" },
    setTimeout: (cb: () => void) => {
      cb();
      return 0;
    },
    addEventListener: vi.fn(),
    posthog,
  } as unknown as Window;
  const doc = {
    readyState: "complete",
    documentElement: { dataset: {}, append: vi.fn() },
    head: { append: vi.fn() },
    createElement: vi.fn(() => ({})),
  } as unknown as Document;
  const nav = { doNotTrack: null } as unknown as Navigator;
  return { win, doc, nav };
}

function makeMockPostHog() {
  const init = vi.fn();
  const capture = vi.fn();
  return { init, capture } satisfies PostHogClient;
}

describe("analytics config and helpers", () => {
  it("maps PostHog cloud host to assets script URL", () => {
    expect(assetsUrl("https://us.i.posthog.com")).toBe(
      "https://us-assets.i.posthog.com/static/array.js",
    );
    expect(assetsUrl("https://eu.i.posthog.com")).toBe(
      "https://eu-assets.i.posthog.com/static/array.js",
    );
  });

  it("detects Do Not Track across navigator, window, and ms equivalents", () => {
    expect(isDntEnabled({ doNotTrack: "1" }, {})).toBe(true);
    expect(isDntEnabled({ doNotTrack: "yes" }, {})).toBe(true);
    expect(isDntEnabled({ doNotTrack: "YES" }, {})).toBe(true);
    expect(isDntEnabled({}, { doNotTrack: "1" })).toBe(true);
    expect(isDntEnabled({ msDoNotTrack: "1" }, {})).toBe(true);
    expect(isDntEnabled({ doNotTrack: "0" }, {})).toBe(false);
    expect(isDntEnabled({ doNotTrack: "unspecified" }, {})).toBe(false);
    expect(isDntEnabled(undefined, undefined)).toBe(false);
  });

  it("sanitizes URLs to keep only safe filter and utm parameters", () => {
    const origin = "https://noema.rodrigouroz.com";
    expect(
      sanitizeUrl(
        "https://noema.rodrigouroz.com/?q=juan+perez&cat=economia&periodo=hoy&token=secret&utm_source=hn&utm_medium=social&utm_campaign=launch&foo=bar",
        origin,
      ),
    ).toBe(
      "https://noema.rodrigouroz.com/?cat=economia&periodo=hoy&utm_source=hn&utm_medium=social&utm_campaign=launch",
    );
    expect(
      sanitizeUrl("https://noema.rodrigouroz.com/?q=private", origin),
    ).toBe("https://noema.rodrigouroz.com/");
    expect(sanitizeUrl("javascript:alert(1)", origin)).toBe("");
  });

  it("keeps only the origin for external referrers and scrubs same-origin referrers", () => {
    const origin = "https://noema.rodrigouroz.com";
    expect(
      sanitizeReferrer(
        "https://google.com/search?q=sensitive+person+name",
        origin,
      ),
    ).toBe("https://google.com");
    expect(
      sanitizeReferrer(
        "https://noema.rodrigouroz.com/?q=secret&cat=politica",
        origin,
      ),
    ).toBe("https://noema.rodrigouroz.com/?cat=politica");
    expect(sanitizeReferrer("$direct", origin)).toBe("$direct");
  });

  it("scrubs auto-added URL and search properties in before_send", () => {
    const scrubbed = scrubEvent(
      {
        event: "$pageview",
        properties: {
          $current_url:
            "https://noema.rodrigouroz.com/?q=personal&cat=economia&secret=1",
          $initial_current_url:
            "https://noema.rodrigouroz.com/?q=initial&periodo=hoy",
          $referrer: "https://news.ycombinator.com/item?id=123&q=foo",
          $initial_referrer: "https://noema.rodrigouroz.com/?q=old",
          $search: "?q=personal",
          $initial_search: "?q=initial",
          $prev_pageview_search: "?q=prev",
          q: "should-drop",
          query: "should-drop",
          custom_url: "https://example.org/path?q=secret&cat=salud",
        },
      },
      "https://noema.rodrigouroz.com",
      "production",
    );

    expect(scrubbed.properties).toEqual({
      $current_url: "https://noema.rodrigouroz.com/?cat=economia",
      $initial_current_url: "https://noema.rodrigouroz.com/?periodo=hoy",
      $referrer: "https://news.ycombinator.com",
      $initial_referrer: "https://noema.rodrigouroz.com/",
      custom_url: "https://example.org/path?cat=salud",
      environment: "production",
    });
  });
});

describe("createAnalytics", () => {
  it("stays disabled when config is null", () => {
    const { win, doc, nav } = makeEnv();
    const loadScript = vi.fn();
    const analytics = createAnalytics(null, {
      win,
      doc,
      nav,
      loadScript,
      schedule: (run) => run(),
    });
    expect(analytics.enabled).toBe(false);
    analytics.track("$pageview", {});
    expect(loadScript).not.toHaveBeenCalled();
  });

  it("does not load PostHog or send events when Do Not Track is enabled", () => {
    const { win, doc } = makeEnv();
    const nav = { doNotTrack: "1" } as unknown as Navigator;
    const loadScript = vi.fn();
    const analytics = createAnalytics(config, {
      win,
      doc,
      nav,
      loadScript,
      schedule: (run) => run(),
    });
    expect(analytics.enabled).toBe(false);
    analytics.track("$pageview", {});
    expect(loadScript).not.toHaveBeenCalled();
  });

  it("queues early events up to the bound and flushes them after script load with privacy config", () => {
    const { win, doc, nav } = makeEnv();
    const sdk = makeMockPostHog();
    let triggerLoad!: () => void;
    const loadScript = vi.fn((src: string, onLoad: () => void) => {
      expect(src).toBe("https://us-assets.i.posthog.com/static/array.js");
      triggerLoad = onLoad;
    });

    const analytics = createAnalytics(config, {
      win,
      doc,
      nav,
      loadScript,
      schedule: (run) => run(),
    });

    analytics.track("$pageview", {});
    for (let i = 0; i < 60; i++) {
      analytics.track("story_opened", {
        story_id: `s-${i}`,
        category: "Economía",
      });
    }

    expect(sdk.init).not.toHaveBeenCalled();
    expect(sdk.capture).not.toHaveBeenCalled();

    (win as unknown as { posthog: PostHogClient }).posthog = sdk;
    triggerLoad();

    expect(sdk.init).toHaveBeenCalledTimes(1);
    const [key, initOptions] = sdk.init.mock.calls[0];
    expect(key).toBe(config.key);
    expect(initOptions).toMatchObject({
      api_host: config.host,
      persistence: "memory",
      autocapture: false,
      capture_pageview: false,
      capture_pageleave: false,
      disable_session_recording: true,
      enable_heatmaps: false,
      capture_dead_clicks: false,
      disable_surveys: true,
      capture_performance: false,
      capture_exceptions: false,
      advanced_disable_feature_flags: true,
      advanced_disable_feature_flags_on_first_load: true,
      disable_external_dependency_loading: true,
      person_profiles: "never",
      respect_dnt: true,
    });

    // Bounded to 50 queued events (first is $pageview, next 49 are s-0..s-48).
    expect(sdk.capture).toHaveBeenCalledTimes(50);
    expect(sdk.capture.mock.calls[0]).toEqual([
      "$pageview",
      { environment: "staging" },
      undefined,
    ]);
    expect(sdk.capture.mock.calls[49]).toEqual([
      "story_opened",
      { story_id: "s-48", category: "Economía", environment: "staging" },
      undefined,
    ]);

    // Subsequent events capture immediately with sendBeacon when requested.
    analytics.track(
      "outbound_click",
      { outlet: "Clarín", category: "Economía", click_type: "aux" },
      { transport: "sendBeacon" },
    );
    expect(sdk.capture).toHaveBeenLastCalledWith(
      "outbound_click",
      {
        outlet: "Clarín",
        category: "Economía",
        click_type: "aux",
        environment: "staging",
      },
      { transport: "sendBeacon" },
    );

    // before_send scrubs events emitted directly by PostHog SDK.
    const beforeSend = initOptions.before_send as (e: {
      event: string;
      properties: Record<string, unknown>;
    }) => { event: string; properties: Record<string, unknown> };
    expect(
      beforeSend({
        event: "$pageview",
        properties: {
          $current_url: "https://noema.rodrigouroz.com/?q=secret&cat=sociedad",
          $referrer: "https://example.com/private?a=b",
        },
      }),
    ).toEqual({
      event: "$pageview",
      properties: {
        $current_url: "https://noema.rodrigouroz.com/?cat=sociedad",
        $referrer: "https://example.com",
        environment: "staging",
      },
    });
  });

  it("handles blocked script and SDK errors without throwing", () => {
    const { win, doc, nav } = makeEnv();
    let triggerError!: () => void;
    const loadScript = vi.fn(
      (_src: string, _onLoad: () => void, onError: () => void) => {
        triggerError = onError;
      },
    );
    const analytics = createAnalytics(config, {
      win,
      doc,
      nav,
      loadScript,
      schedule: (run) => run(),
    });
    analytics.track("$pageview", {});
    expect(() => triggerError()).not.toThrow();
    expect(() => analytics.track("filter_panel_opened", {})).not.toThrow();

    const throwingSdk: PostHogClient = {
      init: vi.fn(),
      capture: vi.fn(() => {
        throw new Error("boom");
      }),
    };
    const env2 = makeEnv(throwingSdk);
    const analytics2 = createAnalytics(config, {
      ...env2,
      schedule: (run) => run(),
    });
    expect(() => analytics2.track("$pageview", {})).not.toThrow();
  });
});

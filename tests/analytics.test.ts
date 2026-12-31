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
    location: { origin: "https://noema.ar" },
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
    const origin = "https://noema.ar";
    expect(
      sanitizeUrl(
        "https://noema.ar/?q=juan+perez&cat=economia&periodo=hoy&token=secret&utm_source=hn&utm_medium=social&utm_campaign=launch&foo=bar",
        origin,
      ),
    ).toBe(
      "https://noema.ar/?cat=economia&periodo=hoy&utm_source=hn&utm_medium=social&utm_campaign=launch",
    );
    expect(
      sanitizeUrl("https://noema.ar/?q=private", origin),
    ).toBe("https://noema.ar/");
    expect(sanitizeUrl("javascript:alert(1)", origin)).toBe("");
  });

  it("removes search and sensitive parameters from relative production URLs", () => {
    expect(
      sanitizeUrl(
        "/?q=privado&email=a%40example.com&token=secret&cat=economia#private",
        "https://noema.ar",
      ),
    ).toBe("https://noema.ar/?cat=economia");
  });

  it("keeps only the origin for external referrers and scrubs same-origin referrers", () => {
    const origin = "https://noema.ar";
    expect(
      sanitizeReferrer(
        "https://google.com/search?q=sensitive+person+name",
        origin,
      ),
    ).toBe("https://google.com");
    expect(
      sanitizeReferrer(
        "https://noema.ar/?q=secret&cat=politica",
        origin,
      ),
    ).toBe("https://noema.ar/?cat=politica");
    expect(sanitizeReferrer("$direct", origin)).toBe("$direct");
  });

  it("scrubs auto-added URL and search properties in before_send", () => {
    const scrubbed = scrubEvent(
      {
        event: "$pageview",
        properties: {
          $current_url:
            "https://noema.ar/?q=personal&cat=economia&secret=1",
          $initial_current_url:
            "https://noema.ar/?q=initial&periodo=hoy",
          $referrer: "https://news.ycombinator.com/item?id=123&q=foo",
          $initial_referrer: "https://noema.ar/?q=old",
          $search: "?q=personal",
          $initial_search: "?q=initial",
          $prev_pageview_search: "?q=prev",
          q: "should-drop",
          query: "should-drop",
          custom_url: "https://example.org/path?q=secret&cat=salud",
        },
      },
      "https://noema.ar",
      "production",
    );

    expect(scrubbed.properties).toEqual({
      $current_url: "https://noema.ar/?cat=economia",
      $initial_current_url: "https://noema.ar/?periodo=hoy",
      $referrer: "https://news.ycombinator.com",
      $initial_referrer: "https://noema.ar/",
      custom_url: "https://example.org/path?cat=salud",
      environment: "production",
    });
  });

  it("scrubs real PostHog SDK session-entry, initial, keyword, tracking, and nested $set/$set_once properties", () => {
    const scrubbed = scrubEvent(
      {
        event: "$pageview",
        properties: {
          $lib_version: "1.467.18",
          $current_url:
            "https://noema-preview.rodrigouroz.workers.dev/?q=juan+perez&cat=economia&utm_source=google&utm_term=juan+perez&gclid=abc123&fbclid=fb1",
          $referrer: "https://www.google.com/search?q=juan+perez",
          $referring_domain: "www.google.com",
          $session_entry_referrer:
            "https://example.org/private?x=referrermarker987",
          $session_entry_referring_domain: "example.org",
          $session_entry_url:
            "https://noema-preview.rodrigouroz.workers.dev/?q=juan+perez&periodo=hoy&gbraid=gb1&wbraid=wb1",
          $session_entry_pathname: "/",
          $initial_referrer: "https://example.org/init?q=secret",
          $initial_current_url:
            "https://noema-preview.rodrigouroz.workers.dev/?q=secret&utm_campaign=launch",
          ph_keyword: "juan perez",
          $session_entry_ph_keyword: "juan perez",
          $initial_ph_keyword: "juan perez",
          $search_engine: "google",
          utm_source: "google",
          utm_medium: "cpc",
          utm_campaign: "launch",
          utm_term: "juan perez",
          utm_content: "ad-1",
          $session_entry_utm_source: "google",
          $session_entry_utm_medium: "cpc",
          $session_entry_utm_campaign: "launch",
          $session_entry_utm_term: "juan perez",
          $session_entry_utm_content: "ad-1",
          gclid: "abc123",
          gbraid: "gb1",
          wbraid: "wb1",
          dclid: "dc1",
          fbclid: "fb1",
          msclkid: "ms1",
          ScCid: "sc1",
          $session_entry_gclid: "abc123",
          $session_entry_fbclid: "fb1",
          $initial_msclkid: "ms1",
          $set: {
            $referrer: "https://example.org/nested?secret=1",
            ph_keyword: "nested secret",
            utm_term: "nested term",
            utm_source: "google",
          },
          $set_once: {
            $initial_referrer: "https://example.org/once?secret=2",
            $initial_current_url:
              "https://noema-preview.rodrigouroz.workers.dev/?q=once&cat=sociedad",
            gclid: "once-gclid",
            utm_medium: "cpc",
          },
          nested: {
            link: "https://example.org/article?q=leak&cat=politica",
          },
        },
        $set_once: {
          $initial_referrer: "https://example.org/top?secret=3",
          fbclid: "top-fbclid",
        },
      },
      "https://noema-preview.rodrigouroz.workers.dev",
      "staging",
    );

    expect(scrubbed.properties).toEqual({
      $lib_version: "1.467.18",
      $current_url:
        "https://noema-preview.rodrigouroz.workers.dev/?cat=economia&utm_source=google",
      $referrer: "https://www.google.com",
      $referring_domain: "www.google.com",
      $session_entry_referrer: "https://example.org",
      $session_entry_referring_domain: "example.org",
      $session_entry_url:
        "https://noema-preview.rodrigouroz.workers.dev/?periodo=hoy",
      $session_entry_pathname: "/",
      $initial_referrer: "https://example.org",
      $initial_current_url:
        "https://noema-preview.rodrigouroz.workers.dev/?utm_campaign=launch",
      utm_source: "google",
      utm_medium: "cpc",
      utm_campaign: "launch",
      $session_entry_utm_source: "google",
      $session_entry_utm_medium: "cpc",
      $session_entry_utm_campaign: "launch",
      $set: {
        $referrer: "https://example.org",
        utm_source: "google",
      },
      $set_once: {
        $initial_referrer: "https://example.org",
        $initial_current_url:
          "https://noema-preview.rodrigouroz.workers.dev/?cat=sociedad",
        utm_medium: "cpc",
      },
      nested: {
        link: "https://example.org/article?cat=politica",
      },
      environment: "staging",
    });
    expect(scrubbed.$set_once).toEqual({
      $initial_referrer: "https://example.org",
    });
    const serialized = JSON.stringify(scrubbed);
    for (const leaked of [
      "referrermarker987",
      "juan",
      "perez",
      "secret",
      "abc123",
      "gb1",
      "wb1",
      "dc1",
      "fb1",
      "ms1",
      "sc1",
      "ad-1",
      "ph_keyword",
      "utm_term",
      "utm_content",
      "gclid",
      "fbclid",
    ]) {
      expect(serialized).not.toContain(leaked);
    }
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
      debug: false,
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
          $current_url: "https://noema.ar/?q=secret&cat=sociedad",
          $referrer: "https://example.com/private?a=b",
        },
      }),
    ).toEqual({
      event: "$pageview",
      properties: {
        $current_url: "https://noema.ar/?cat=sociedad",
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

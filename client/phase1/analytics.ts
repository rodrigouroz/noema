import type { Period } from "../../src/cards/search";

export type AnalyticsEnvironment = "staging" | "production";

export type AnalyticsConfig = {
  key: string;
  host: string;
  environment: AnalyticsEnvironment;
};

export type AnalyticsEventMap = {
  $pageview: Record<string, never>;
  filter_category_toggled: {
    category: string;
    enabled: boolean;
  };
  filter_period_changed: {
    period: Period;
  };
  filter_panel_opened: Record<string, never>;
  filters_cleared: {
    source: "summary" | "active_bar" | "empty_state";
  };
  search_completed: {
    has_query: boolean;
    result_count: number;
  };
  story_opened: {
    story_id: string;
    category: string;
  };
  outbound_click: {
    outlet: string;
    category: string;
    story_id?: string;
    click_type: "primary" | "aux";
  };
};

export type AnalyticsEventName = keyof AnalyticsEventMap;

type CaptureOptions = {
  transport?: "sendBeacon";
};

type PostHogEvent = {
  event: string;
  properties?: Record<string, unknown>;
  [key: string]: unknown;
};

export type PostHogClient = {
  init: (key: string, config: Record<string, unknown>) => void;
  capture: (
    event: string,
    properties?: Record<string, unknown>,
    options?: CaptureOptions,
  ) => void;
};

type QueuedEvent = {
  event: AnalyticsEventName;
  properties: Record<string, unknown>;
  options?: CaptureOptions;
};

const MAX_QUEUE = 50;
const SAFE_PARAMS = new Set([
  "cat",
  "periodo",
  "utm_source",
  "utm_medium",
  "utm_campaign",
]);
const URL_KEYS = new Set(["$current_url", "$initial_current_url"]);
const REFERRER_KEYS = new Set(["$referrer", "$initial_referrer"]);
const DROP_KEYS = new Set([
  "$search",
  "$initial_search",
  "$prev_pageview_search",
  "$prev_pageview_query",
  "q",
  "query",
]);

function isDntValue(value: unknown): boolean {
  if (typeof value !== "string") return false;
  const normalized = value.trim().toLowerCase();
  return normalized === "1" || normalized === "yes";
}

export function isDntEnabled(
  nav: { doNotTrack?: unknown; msDoNotTrack?: unknown } | undefined,
  win: { doNotTrack?: unknown } | undefined,
): boolean {
  return (
    isDntValue(nav?.doNotTrack) ||
    isDntValue(win?.doNotTrack) ||
    isDntValue(nav?.msDoNotTrack)
  );
}

export function assetsUrl(host: string): string {
  const url = new URL(host);
  url.hostname = url.hostname.replace(
    /^([a-z]{2})\.i\.posthog\.com$/i,
    "$1-assets.i.posthog.com",
  );
  return `${url.origin}/static/array.js`;
}

export function sanitizeUrl(raw: string, currentOrigin: string): string {
  try {
    const url = new URL(raw, currentOrigin);
    if (url.protocol !== "https:" && url.protocol !== "http:") return "";
    const safe = new URLSearchParams();
    for (const [key, value] of url.searchParams) {
      if (SAFE_PARAMS.has(key)) safe.append(key, value);
    }
    const query = safe.toString();
    return `${url.origin}${url.pathname}${query ? "?" + query : ""}`;
  } catch {
    return "";
  }
}

export function sanitizeReferrer(raw: string, currentOrigin: string): string {
  if (!raw || raw === "$direct") return raw;
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" && url.protocol !== "http:") return "";
    if (url.origin === currentOrigin) return sanitizeUrl(raw, currentOrigin);
    return url.origin;
  } catch {
    return "";
  }
}

export function scrubEvent<T extends PostHogEvent>(
  event: T,
  currentOrigin: string,
  environment: AnalyticsEnvironment,
): T {
  const properties: Record<string, unknown> = { ...(event.properties ?? {}) };
  for (const key of DROP_KEYS) delete properties[key];
  for (const [key, value] of Object.entries(properties)) {
    if (typeof value !== "string") continue;
    if (URL_KEYS.has(key)) {
      properties[key] = sanitizeUrl(value, currentOrigin);
    } else if (REFERRER_KEYS.has(key)) {
      properties[key] = sanitizeReferrer(value, currentOrigin);
    } else if (key.endsWith("_url") && /^https?:\/\//i.test(value)) {
      properties[key] = sanitizeUrl(value, currentOrigin);
    }
  }
  properties.environment = environment;
  return { ...event, properties };
}

export function readAnalyticsConfig(doc: Document): AnalyticsConfig | null {
  const el = doc.documentElement;
  const key = el.dataset.phKey?.trim();
  const host = el.dataset.phHost?.trim();
  const env = el.dataset.phEnv?.trim();
  if (!key || !host || !/^https:\/\//i.test(host)) return null;
  if (env !== "staging" && env !== "production") return null;
  return { key, host, environment: env };
}

function getWindowPostHog(win: Window): PostHogClient | undefined {
  const candidate = (win as unknown as { posthog?: unknown }).posthog;
  if (
    candidate &&
    typeof candidate === "object" &&
    "init" in candidate &&
    "capture" in candidate &&
    typeof (candidate as PostHogClient).init === "function" &&
    typeof (candidate as PostHogClient).capture === "function"
  ) {
    return candidate as PostHogClient;
  }
  return undefined;
}

export type AnalyticsController = {
  track: <K extends AnalyticsEventName>(
    event: K,
    properties: AnalyticsEventMap[K],
    options?: CaptureOptions,
  ) => void;
  readonly enabled: boolean;
};

const noopAnalytics: AnalyticsController = {
  track: () => {},
  enabled: false,
};

export function createAnalytics(
  config: AnalyticsConfig | null,
  deps: {
    win?: Window;
    doc?: Document;
    nav?: Navigator;
    loadScript?: (src: string, onLoad: () => void, onError: () => void) => void;
    schedule?: (run: () => void) => void;
  } = {},
): AnalyticsController {
  const win = deps.win ?? (typeof window !== "undefined" ? window : undefined);
  const doc =
    deps.doc ?? (typeof document !== "undefined" ? document : undefined);
  const nav =
    deps.nav ?? (typeof navigator !== "undefined" ? navigator : undefined);
  if (!config || !win || !doc) return noopAnalytics;
  if (
    isDntEnabled(
      nav as { doNotTrack?: unknown; msDoNotTrack?: unknown },
      win as { doNotTrack?: unknown },
    )
  ) {
    return noopAnalytics;
  }

  let client: PostHogClient | undefined;
  let failed = false;
  let loadStarted = false;
  const queue: QueuedEvent[] = [];

  const currentOrigin = () => {
    try {
      return win.location.origin;
    } catch {
      return "";
    }
  };

  const send = (item: QueuedEvent) => {
    if (!client) return;
    try {
      const origin = currentOrigin();
      const props = scrubEvent(
        { event: item.event, properties: item.properties },
        origin,
        config.environment,
      ).properties;
      client.capture(item.event, props, item.options);
    } catch {
      /* analytics must never break the site */
    }
  };

  const flush = () => {
    if (!client) return;
    while (queue.length) {
      const item = queue.shift()!;
      send(item);
    }
  };

  const initClient = () => {
    if (client || failed) return;
    const sdk = getWindowPostHog(win);
    if (!sdk) {
      failed = true;
      queue.length = 0;
      return;
    }
    try {
      sdk.init(config.key, {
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
        before_send: (event: PostHogEvent | null) => {
          if (!event) return null;
          try {
            return scrubEvent(event, currentOrigin(), config.environment);
          } catch {
            return null;
          }
        },
      });
      client = sdk;
      flush();
    } catch {
      failed = true;
      queue.length = 0;
    }
  };

  const defaultLoadScript = (
    src: string,
    onLoad: () => void,
    onError: () => void,
  ) => {
    try {
      const script = doc.createElement("script");
      script.async = true;
      script.crossOrigin = "anonymous";
      script.src = src;
      script.onload = onLoad;
      script.onerror = onError;
      (doc.head ?? doc.documentElement).appendChild(script);
    } catch {
      onError();
    }
  };

  const defaultSchedule = (run: () => void) => {
    const runIdle = () => {
      try {
        const ric = (
          win as unknown as {
            requestIdleCallback?: (
              cb: () => void,
              opts?: { timeout: number },
            ) => void;
          }
        ).requestIdleCallback;
        if (typeof ric === "function") ric(run, { timeout: 2000 });
        else win.setTimeout(run, 0);
      } catch {
        win.setTimeout(run, 0);
      }
    };
    if (doc.readyState === "complete") runIdle();
    else win.addEventListener("load", runIdle, { once: true });
  };

  const startLoad = () => {
    if (loadStarted || failed) return;
    loadStarted = true;
    if (getWindowPostHog(win)) {
      initClient();
      return;
    }
    let src: string;
    try {
      src = assetsUrl(config.host);
    } catch {
      failed = true;
      queue.length = 0;
      return;
    }
    const loader = deps.loadScript ?? defaultLoadScript;
    loader(src, initClient, () => {
      failed = true;
      queue.length = 0;
    });
  };

  (deps.schedule ?? defaultSchedule)(startLoad);

  return {
    enabled: true,
    track(event, properties, options) {
      if (failed) return;
      const item: QueuedEvent = {
        event,
        properties: { ...properties },
        options,
      };
      if (client) {
        send(item);
      } else if (queue.length < MAX_QUEUE) {
        queue.push(item);
      }
    },
  };
}

import { articleUrl, catalog, publicUrl } from "./catalog";
import { limitedRead, type Kind, type Snapshot } from "./transport";

type Rule = { path: string; permit: boolean };
type Group = { agents: string[]; rules: Rule[]; delay: number; deny: boolean };
function parse(body: string) {
  const groups: Group[] = [];
  let current: Group | undefined,
    started = false;
  for (const line of body.split(/[\r\n]+/)) {
    const pair = line.split("#", 1)[0].match(/^\s*([\w-]+)\s*:\s*(.*?)\s*$/);
    if (!pair) continue;
    const name = pair[1].toLowerCase(),
      value = pair[2];
    if (name === "user-agent") {
      if (!current || started) {
        current = { agents: [], rules: [], delay: 0, deny: false };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
      started = false;
    } else if (current) {
      started = true;
      if ((name === "allow" || name === "disallow") && value)
        current.rules.push({ path: value, permit: name === "allow" });
      if (name === "crawl-delay")
        current.delay = Math.max(
          current.delay,
          Math.ceil(Number(value) * 1000) || 0,
        );
      if (
        name === "content-signal" &&
        /(?:ai-input|search)\s*=\s*no/i.test(value)
      )
        current.deny = true;
    }
  }
  return groups;
}

// Match a prefix with optional * and trailing $. Avoid compiling untrusted patterns.
function matches(pattern: string, path: string) {
  const exact = pattern.endsWith("$");
  const parts = (exact ? pattern.slice(0, -1) : pattern).split("*");
  if (!path.startsWith(parts[0])) return false;
  let at = parts[0].length;
  if (parts.length === 1) return !exact || path.length === at;
  for (const part of parts.slice(1, exact ? -1 : undefined)) {
    if (!part) continue;
    const i = path.indexOf(part, at);
    if (i < 0) return false;
    at = i + part.length;
  }
  return !exact || path.slice(at).endsWith(parts.at(-1)!);
}

export const noReuse = (value: string) =>
  /(?:^|[\s,:;])(?:none|noai|noarchive|nosnippet|noindex|max-snippet\s*:\s*0)(?:$|[\s,;])/i.test(
    value,
  );
export function checkRobots(robots: Snapshot, u: URL, now = Date.now()) {
  const deny = (reason: string) => ({ delay: 0, reason });
  const time = Date.parse(robots.at);
  if (
    robots.url !== u.origin + "/robots.txt" ||
    !Number.isFinite(time) ||
    time > now ||
    now - time > 86400000
  )
    return deny("Robots missing or stale");
  if (robots.status === 404 || robots.status === 410)
    return { delay: 0, reason: "" };
  if (
    robots.status !== 200 ||
    robots.reason ||
    robots.body === undefined ||
    /^\s*</.test(robots.body)
  )
    return deny("Robots unavailable");
  const groups = parse(robots.body);
  // Apply wildcard rules AND named prohibitions, including a generic ban on Node scrapers.
  const relevant = groups.filter((g) =>
    g.agents.some((a) => a === "*" || a === "noema" || a === "node.js scraper"),
  );
  const raw = u.pathname + u.search;
  let decoded: string;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    return deny("Invalid path");
  }
  const delay = Math.max(0, ...relevant.map((g) => g.delay));
  if (relevant.some((g) => g.deny) || delay > 60000)
    return deny("Content policy");
  for (const agent of ["*", "noema", "node.js scraper"]) {
    const rules = relevant
      .filter((g) => g.agents.includes(agent))
      .flatMap((g) => g.rules);
    for (const path of new Set([raw, decoded])) {
      const match = rules
        .filter((r) => matches(r.path, path))
        .sort(
          (a, b) =>
            b.path.length - a.path.length ||
            Number(b.permit) - Number(a.permit),
        );
      if (match[0] && !match[0].permit) return deny("Robots disallow");
    }
  }
  return { delay, reason: "" };
}

export function access(policies: Snapshot[], read = limitedRead()) {
  const checks = new Map(policies.map((r) => [r.url, r]));
  return async (
    url: string,
    id: string,
    kind: Exclude<Kind, "robots">,
  ): Promise<Snapshot> => {
    const block = (reason: string) => ({
      url,
      status: 0,
      at: new Date().toISOString(),
      reason,
    });
    let u: URL;
    try {
      u = kind === "article" ? articleUrl(url, id) : publicUrl(url, id);
      if (
        kind === "feed" &&
        !catalog.some(
          (c) =>
            c.id === id &&
            c.url === url &&
            ["feed", "discovery", "verification"].includes(c.kind),
        )
      )
        return block("Unknown feed");
      if (
        kind === "listing" &&
        !catalog.some(
          (c) => c.id === id && c.url === url && c.kind === "listing",
        )
      )
        return block("Unknown listing");
      if (
        kind === "primary" &&
        !(
          (id === "bcra" &&
            /^\/estadisticas\/v4\.0\/Monetarias(?:\/[0-9]+)?$/.test(
              u.pathname,
            )) ||
          (id === "datos" && /^\/series\/api\/(?:series\/?)?$/.test(u.pathname))
        )
      )
        return block("Unknown primary");
      if (
        kind === "terms" &&
        (!/(?:terminos|condiciones|aviso-legal|legal|politicas)/i.test(
          u.pathname,
        ) ||
          u.search)
      )
        return block("Unknown terms");
    } catch {
      return block("Outside permitted routes");
    }
    const robots = checks.get(u.origin + "/robots.txt");
    if (!robots) return block("No policy");
    const { delay, reason } = checkRobots(robots, u);
    if (reason) return block(reason);
    // No redirects at all. A human may review changed URLs in a subsequent sample.
    const response = await read(u.href, kind, delay);
    if (response.redirect)
      return {
        ...response,
        redirect: undefined,
        reason: "Redirect " + response.status,
      };
    if (noReuse(response.directives ?? ""))
      return { ...response, body: undefined, reason: "X-Robots-Tag" };
    return response;
  };
}

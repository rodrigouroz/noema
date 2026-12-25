import { access } from "./access";
import { inspect, inspectFeed, kind, wire } from "./article";
import { articleUrl, catalog, metadataOnly, publicUrl } from "./catalog";
import { select, type Extra } from "./evidence";
import { feed, listing, type FeedArticle } from "./feeds";
import { byHost, limitedRead, hash, type Snapshot } from "./transport";
import { fixture, material } from "./trial";

type Get = ReturnType<typeof access>;
type Request = ReturnType<typeof limitedRead>;
const message = (e: unknown) =>
  e instanceof Error && /^[A-Za-z ]{1,80}$/.test(e.message)
    ? e.message
    : "Unable to parse";
async function open(urls: string[], read: Request) {
  const domains = [...new Set(urls.map((raw) => publicUrl(raw).origin))];
  const policies = await byHost(
    domains.map((origin) => ({ url: origin + "/robots.txt" })),
    (r) => read(r.url, "robots"),
  );
  return {
    get: access(policies, read),
    policies: policies.map(({ url, at, status, hash, reason }) => ({
      url,
      at,
      status,
      hash,
      reason,
    })),
  };
}
const safeMeta = ({ at, url, status, hash, bytes, reason }: Snapshot) => ({
  at,
  url,
  status,
  hash,
  bytes,
  reason,
});
const syndication = (row: FeedArticle) => ({
  url: row.url,
  source: row.source,
  title: row.title,
  description: row.description,
  published: row.published,
  updated: row.updated,
  field: row.field,
  byline: row.byline,
  section: row.section,
  kind: kind(row.source, row.url, row.section),
  wire: wire(row.source, row.byline, row.content),
  length: row.content.length,
  truncated: row.truncated,
  hash: hash(row.content),
});
async function feeds(
  get: Get,
  sources: Set<string>,
  includeBodies: Set<string>,
) {
  const documents = new Map<
    string,
    { row: FeedArticle; snapshot: ReturnType<typeof safeMeta> }
  >();
  const feeds = catalog.filter(
    (c) =>
      sources.has(c.id) && ["feed", "listing", "verification"].includes(c.kind),
  );
  const summaries = await byHost(feeds, async (c) => {
    const raw = await get(
      c.url,
      c.id,
      c.kind === "listing" ? "listing" : "feed",
    );
    const snapshot = { id: c.id, ...safeMeta(raw) };
    if (!raw.body) return snapshot;
    try {
      const { articles, valid, invalid } =
        c.kind === "listing"
          ? { articles: listing(raw.body, c.url), valid: null, invalid: 0 }
          : feed(raw.body, c.url, c.id);
      const counts = {
        ...snapshot,
        valid,
        invalid,
        rows: articles.length,
        beyondExcerpt: articles.filter((a) => a.content.length > 1500).length,
      };
      if (metadataOnly.has(c.id) || c.kind === "verification") return counts;
      for (const row of articles)
        if (includeBodies.has(row.url) && !documents.has(row.url))
          documents.set(row.url, { row, snapshot });
      return { ...counts, entries: articles.map(syndication) };
    } catch (e) {
      return { ...snapshot, reason: message(e) };
    }
  });
  summaries.sort((a, b) => a.url.localeCompare(b.url));
  return { summaries, documents };
}

// Discovery never automatically associates a headline with a case. The operator
// checks the event and date before adding an outlet to a private manifest.
export async function discover(ids: string[], read = limitedRead()) {
  const routes = catalog.filter(
    (c) =>
      ids.includes(c.id) &&
      ["feed", "listing", "verification"].includes(c.kind),
  );
  if (!routes.length || ids.some((id) => !routes.some((c) => c.id === id)))
    throw Error("Missing discovery route");
  const { get, policies } = await open(
    routes.map((c) => c.url),
    read,
  );
  const { summaries } = await feeds(get, new Set(ids), new Set());
  return { policies, summaries };
}

export async function collect(raw: unknown, read = limitedRead()) {
  const groups = fixture.array().min(1).max(60).parse(raw);
  if (new Set(groups.map((g) => g.id.toLowerCase())).size !== groups.length)
    throw Error("Duplicate cases");
  const jobs = groups.flatMap((g) => {
    if (g.extra.length || g.supplement.length)
      throw Error("Expected original clips without expansions");
    material(g, "media");
    return [...g.articles, ...g.additional].map((article, i) => {
      const path = publicUrl(article.url, article.source_id);
      if (
        path.search ||
        path.href !== article.url ||
        /%[0-7][a-f\d]/i.test(path.pathname)
      )
        throw Error("Ambiguous article URL");
      if (
        i >= g.articles.length &&
        (article.published_at === null ||
          kind(article.source_id, article.url, "") !== "reporting")
      )
        throw Error("Expected a dated news source");
      return { url: article.url, article, note: i + 1, group: g };
    });
  });
  if (jobs.length > 350 || new Set(jobs.map((j) => j.url)).size !== jobs.length)
    throw Error("Too many or repeated articles");
  const { get, policies } = await open(
    jobs.map((j) => j.url),
    read,
  );
  const selected = new Set(
    jobs.map((j) => j.article.source_id).filter((id) => !metadataOnly.has(id)),
  );
  const { summaries, documents } = await feeds(
    get,
    selected,
    new Set(jobs.map((j) => j.url)),
  );
  const audits = await byHost(jobs, async ({ article: a, note, group: g }) => {
    const source = a.source_id;
    const info = { id: g.id, note, source, url: a.url };
    if (metadataOnly.has(source)) return { ...info, reason: "Excerpt policy" };
    try {
      articleUrl(a.url, source);
    } catch {
      return { ...info, reason: "Excluded route" };
    }
    if (a.published_at === null) return { ...info, reason: "Missing date" };
    const input = {
      source,
      url: a.url,
      title: a.title,
      published: new Date(a.published_at).toISOString(),
    };
    const saved = documents.get(a.url);
    const page = await get(a.url, source, "article");
    const audit = { ...info, page: safeMeta(page), feed: saved?.snapshot };
    if (page.reason || !page.body)
      return { ...audit, reason: page.reason ?? "Empty page" };
    try {
      const visible = inspect(page, input);
      let chosen = visible;
      const feedMeta = saved?.row;
      const observed = {
        feedField: feedMeta?.field,
        feedLength: feedMeta?.content.length,
        feedTruncated: feedMeta?.truncated,
        feedDigest: feedMeta && hash(feedMeta.content),
        feedUpdated: feedMeta?.updated,
        feedPublished: feedMeta?.published,
      };
      // Do not fill a hidden remainder or recover from a restriction with a different channel.
      if (
        saved &&
        !saved.row.truncated &&
        saved.row.field !== "description" &&
        saved.row.field !== "listing"
      ) {
        const rss = inspectFeed(saved.row, input);
        if (
          rss.body.length >= 350 &&
          visible.body.includes(rss.body) &&
          rss.length >= visible.length * 0.95 &&
          (!rss.updated || Date.parse(rss.updated) <= g.cutoff) &&
          visible.genre === rss.genre
        ) {
          chosen = {
            ...rss,
            paragraphs: visible.paragraphs,
            wire: visible.wire ?? rss.wire,
            published: visible.published ?? rss.published,
            updated: visible.updated ?? rss.updated,
          };
        }
      }
      const { fragments, ...stage } = select(a, chosen, g.cutoff);
      if (fragments.length) {
        const row: Extra = {
          note,
          url: a.url,
          bodyHash: chosen.hash,
          method: chosen.method,
          fetched: chosen === visible ? page.at : saved!.snapshot.at,
          published: chosen.published,
          updated: chosen.updated,
          fragments,
          wire: chosen.wire,
        };
        (note <= g.articles.length ? g.extra : g.supplement).push(row);
      }
      const { body, ...meta } = chosen;
      return {
        ...audit,
        ...observed,
        ...stage,
        document: meta,
        selected: fragments.length,
      };
    } catch (e) {
      return { ...audit, reason: message(e) };
    }
  });
  const origins = groups.map((g) => {
    for (const rows of [g.extra, g.supplement])
      rows.sort((a, b) => a.note - b.note);
    const ev = material(g, "media");
    return {
      id: g.id,
      notes: ev.articles.map((a, i) => ({
        note: i + 1,
        source: a.source_id,
        origin: ev.origin[i],
        passages: ev.notes[i].passages.map(([id]) => id),
      })),
    };
  });
  return {
    groups,
    origins,
    policies,
    feeds: summaries.map((entry) => {
      if ("entries" in entry) {
        const { entries, ...meta } = entry;
        return meta;
      }
      return entry;
    }),
    audits: audits.sort((a, b) => a.id.localeCompare(b.id) || a.note - b.note),
  };
}

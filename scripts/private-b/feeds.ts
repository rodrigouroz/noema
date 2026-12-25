import { XMLParser, XMLValidator } from "fast-xml-parser";
import { decodeHTML } from "entities";
import { normalizeUrl } from "../../src/pipeline/rss";
import { articleCountry } from "../../src/sources/scope";
import { SOURCES } from "../../src/sources/catalog";
import { articleUrl, excerptOnly, publicUrl } from "./catalog";
import { ancestors, attr, document, hidden, plain, spaces, text } from "./html";
import { hash } from "./transport";

const parser = new XMLParser({
  transformTagName: (k) => k.replace(/^atom:/, ""),
  ignoreAttributes: false,
  parseTagValue: false,
  processEntities: false,
  maxNestedTags: 64,
  isArray: (k) => ["entry", "item", "link"].includes(k),
});
type Field = string | Record<string, string>;
type Item = Record<string, Field | Field[]>;
function value(v: Field | Field[] | undefined) {
  const first = Array.isArray(v) ? v[0] : v;
  const s =
    typeof first === "string" ? first : (first?.["#text"] ?? first?.["@_term"]);
  return typeof s === "string" ? decodeHTML(s) : "";
}
function field(v: Field | Field[] | undefined) {
  return plain(value(v));
}
export function date(raw: string) {
  // Reject local timestamps. Never supply the current date as a missing publication date.
  if (!/(?:Z|[+-][0-9]{2}:?[0-9]{2}|GMT|UTC)$/i.test(raw.trim())) return null;
  const t = Date.parse(raw);
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
}
export type FeedArticle = {
  source: string;
  url: string;
  title: string;
  description: string;
  content: string;
  field: "content:encoded" | "content" | "description" | "listing";
  section: string;
  byline: string;
  published: string | null;
  updated: string | null;
  truncated: boolean;
};
function readItem(
  item: Item,
  base: string,
  id: string,
): FeedArticle | undefined {
  const links = Array.isArray(item.link) ? item.link : [item.link];
  const link = links.find(
    (l) =>
      l && (typeof l === "string" || !l["@_rel"] || l["@_rel"] === "alternate"),
  );
  const raw =
    typeof link === "object" && link["@_href"]
      ? decodeHTML(link["@_href"])
      : value(link) || value(item.guid);
  if (!raw) return;
  const u = publicUrl(normalizeUrl(new URL(raw, base).href), id);
  const source = SOURCES.find((s) => s.id === id);
  if (source && articleCountry(source, u.href) !== "AR") return;
  const title = field(item.title);
  if (!title || title.length > 420) return;
  const description = field(item.description ?? item.summary);
  const key =
    !excerptOnly.has(id) && value(item["content:encoded"])
      ? "content:encoded"
      : !excerptOnly.has(id) && value(item.content)
        ? "content"
        : "description";
  const content = key === "description" ? description : field(item[key]);
  return {
    source: id,
    url: u.href,
    title,
    description: description.slice(0, 1500),
    content: content.slice(0, 60000),
    truncated: content.length > 60000,
    field: key,
    section: field(item.category).slice(0, 120),
    byline: field(item["dc:creator"] ?? item.author).slice(0, 120),
    published: date(value(item.pubDate ?? item.published ?? item["dc:date"])),
    updated: date(value(item.updated)),
  };
}
export function feed(xml: string, url: string, source: string) {
  publicUrl(url, source);
  if (
    xml.length > 5 * 1024 ** 2 ||
    /<!\s*(?:DOCTYPE|ENTITY)|<\s*(?:__proto__|prototype|constructor)\b/i.test(
      xml,
    )
  )
    throw Error("Unsafe XML");
  const valid = XMLValidator.validate(xml) === true;
  const items: Item[] = [];
  let invalid = 0;
  if (valid) {
    const doc = parser.parse(xml);
    const rows = doc.rss?.channel?.item ?? doc.feed?.entry;
    if (!Array.isArray(rows)) throw Error("No RSS or Atom");
    items.push(...rows.slice(0, 500));
  } else {
    // Recover only self-contained, individually valid RSS items. No repair of values.
    if (!/<rss\b/i.test(xml) || !/<channel\b/i.test(xml))
      throw Error("Invalid XML");
    const tokens = xml.matchAll(
      /<!\[CDATA\[[\s\S]*?\]\]>|<!--[\s\S]*?-->|<\/?item(?:\s[^>]{0,500})?>/gi,
    );
    let start: number | undefined;
    for (const m of tokens) {
      if (m[0].startsWith("<!")) continue;
      if (!m[0].startsWith("</")) {
        if (start !== undefined) throw Error("Ambiguous RSS");
        start = m.index;
      } else if (start !== undefined) {
        const fragment = xml.slice(start, m.index! + m[0].length);
        start = undefined;
        if (XMLValidator.validate(fragment) !== true) {
          invalid++;
          continue;
        }
        const row = parser.parse(fragment).item?.[0];
        if (row) items.push(row);
        if (items.length + invalid >= 500) break;
      }
    }
    if (!items.length) throw Error("Invalid RSS items");
  }
  const seen = new Set<string>(),
    articles: FeedArticle[] = [];
  for (const item of items) {
    try {
      const row = readItem(item, url, source);
      if (!row || seen.has(row.url)) {
        invalid++;
        continue;
      }
      seen.add(row.url);
      articles.push(row);
    } catch {
      invalid++;
    }
  }
  return { valid, invalid, articles, hash: hash(xml) };
}

export function listing(html: string, url: string) {
  const source = "palabras";
  publicUrl(url, source);
  const seen = new Set<string>(),
    articles: FeedArticle[] = [];
  for (const el of document(html).nodes) {
    if (el.tagName !== "a" || [el, ...ancestors(el)].some(hidden)) continue;
    const title = spaces(text(el));
    if (title.length < 25 || title.length > 380) continue;
    try {
      const u = articleUrl(
        normalizeUrl(new URL(attr(el, "href"), url).href),
        source,
      );
      if (seen.has(u.href)) continue;
      seen.add(u.href);
      articles.push({
        source,
        url: u.href,
        title,
        description: "",
        content: "",
        field: "listing",
        section: "",
        byline: "",
        published: null,
        updated: null,
        truncated: false,
      });
    } catch {
      continue;
    }
    if (articles.length === 60) break;
  }
  return articles;
}

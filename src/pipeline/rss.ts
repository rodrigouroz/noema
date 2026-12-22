import { readText } from "../read-text";
import { XMLParser } from "fast-xml-parser";
import { decodeHTML } from "entities";
const parser = new XMLParser({
  transformTagName: (name) => name.replace(/^atom:/, ""),
  ignoreAttributes: false,
  parseTagValue: false,
  processEntities: false,
  isArray: (key) => ["item", "entry", "link"].includes(key),
});
export function normalizeUrl(raw: string) {
  const u = new URL(raw);
  if (!["http:", "https:"].includes(u.protocol) || u.username || u.password)
    throw Error("Invalid URL");
  u.hash = "";
  for (const key of [...u.searchParams.keys()])
    if (/^(utm_.*|fbclid|gclid|ref)$/i.test(key)) u.searchParams.delete(key);
  u.searchParams.sort();
  return u.href;
}
export async function sha256(value: string) {
  const hash = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  return Array.from(new Uint8Array(hash), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}
type Field =
  | string
  | {
      "#text"?: string;
      "@_xml:base"?: string;
      "@_href"?: string;
      "@_term"?: string;
      "@_rel"?: string;
    };
type Item = Record<string, Field | Field[]> & { link?: Field[] };
function clean(value?: Field | Field[]) {
  const f = Array.isArray(value) ? value[0] : value;
  return decodeHTML(
    decodeHTML(
      typeof f === "string" ? f : (f?.["#text"] ?? f?.["@_term"] ?? ""),
    ).replace(/<[^>]*>/g, " "),
  )
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 1500);
}
export function parseFeedXml(
  xml: string,
  excerptOnly = false,
  feedUrl?: string,
) {
  const doc = parser.parse(xml.replace(/^\uFEFF/, ""));
  const items: Item[] = doc.rss?.channel?.item ?? doc.feed?.entry ?? [];
  return items.flatMap((item) => {
    const link = item.link?.find(
      (l) => typeof l === "string" || !l["@_rel"] || l["@_rel"] === "alternate",
    );
    const raw = decodeHTML(
      typeof link === "object"
        ? (link["@_href"] ?? clean(link))
        : link || clean(item.guid),
    );
    const title = clean(item.title);
    if (!title || !raw.trim()) return [];
    let url: string, normalizedUrl: string;
    try {
      let base = feedUrl;
      for (const node of [doc.rss, doc.rss?.channel, doc.feed, item, link]) {
        if (node?.["@_xml:base"])
          base = new URL(decodeHTML(node["@_xml:base"]), base).href;
      }
      url = new URL(raw, base).href;
      normalizedUrl = normalizeUrl(url);
    } catch {
      return [];
    }
    const date = Date.parse(
      clean(item.pubDate || item.published || item.updated || item["dc:date"]),
    );
    const description = clean(item.description || item.summary);
    return [
      {
        url,
        normalizedUrl,
        title,
        description,
        excerpt: excerptOnly
          ? description
          : clean(item["content:encoded"] || item.content) || description,
        section: clean(item.category),
        creator: clean(item["dc:creator"]),
        publishedAt: Number.isFinite(date)
          ? new Date(date).toISOString()
          : null,
      },
    ];
  });
}
// This text is also returned by the public sources API.
export function feedReason(error: unknown) {
  if (!(error instanceof Error)) return "Feed request failed";
  return (error.name + ": " + error.message)
    .replace(/https?:\/\/\S+/gi, "[url]")
    .replace(
      /(?:authorization|bearer|password|token|secret|api[-_ ]?key|cookie|credentials?)\b.*/gis,
      "[redacted]",
    )
    .replace(/\S+@\S+|[?&]\S+|[\w-]{32,}/g, "[redacted]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 200);
}
export async function fetchFeed(url: string, excerptOnly: boolean) {
  const response = await fetch(url, {
    headers: {
      Accept:
        "application/rss+xml, application/atom+xml, application/xml;q=0.9, text/xml;q=0.8, */*;q=0.1",
      "Accept-Language": "es-AR,es;q=0.9",
      "User-Agent": "Noema/1.0",
    },
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) {
    await response.body?.cancel().catch(() => {
      /* Preserve the original HTTP failure. */
    });
    throw Error(
      `HTTP ${response.status} ${response.statusText} (${response.headers.get("content-type") ?? "unknown"})`,
    );
  }
  const xml = await readText(response, 5 * 1024 * 1024);
  if (xml === null) throw Error("Feed too large");
  if (!/<(?:rss|(?:atom:)?feed)\b/i.test(xml)) throw Error("Invalid feed");
  try {
    return parseFeedXml(xml, excerptOnly, response.url || url);
  } catch {
    throw Error("Invalid feed XML");
  }
}

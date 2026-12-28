import { decodeHTML } from "entities";
import { z } from "zod";
import { readText } from "../read-text";
import { normalizeUrl, type parseFeedXml } from "./rss";

const payload = z.object({
  results: z.array(z.object({ url: z.string(), raw_content: z.unknown() })),
  failed_results: z.array(z.object({ url: z.string() })).default([]),
});

const header =
  /^(https:\/\/(?:www\.)?infobae\.com\/[^\s<]+?)(?:\1)?([A-Za-z]{3}, \d{1,2} [A-Za-z]{3} \d{4} \d\d:\d\d:\d\d [+-]\d{4})/;
const clean = (text: string) => text.replace(/\s+/g, " ").trim().slice(0, 1500);

export function parseTavilyFeed(
  markdown: string,
  excerptOnly = false,
  feedUrl?: string,
) {
  const items: ReturnType<typeof parseFeedXml> = [];
  const section = feedUrl?.match(/\/category\/([^/]+)\//)?.[1];
  for (const block of markdown.split("<![CDATA[").slice(1)) {
    const end = block.indexOf("]]>");
    if (end <= 0) continue;
    const title = clean(decodeHTML(block.slice(0, end)));
    const content = block.slice(end + 3);
    const match = header.exec(content);
    if (!title || !match) continue;
    const date = Date.parse(match[2]);
    if (!Number.isFinite(date)) continue;
    const url = decodeHTML(match[1]);
    let normalizedUrl: string, articleSection: string;
    try {
      normalizedUrl = normalizeUrl(url);
      articleSection = section ?? new URL(url).pathname.split("/")[1];
    } catch {
      continue;
    }
    const body = decodeHTML(content.slice(match[0].length))
      .split("]]>", 1)[0]
      .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
      .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/^#{1,6}[ \t]+/gm, "")
      .replace(/\*/g, "")
      .trim();
    const description = clean(body.split(/\r?\n\s*\n/, 1)[0]);
    items.push({
      url,
      normalizedUrl,
      title,
      description,
      excerpt: excerptOnly ? description : clean(body),
      section: articleSection,
      creator: "",
      publishedAt: new Date(date).toISOString(),
    });
  }
  if (!items.length) throw Error("Invalid Tavily feed markdown");
  return items;
}

function feedKey(raw: string) {
  try {
    const url = new URL(raw);
    url.searchParams.delete("_t");
    url.searchParams.sort();
    url.pathname = url.pathname.replace(/\/+$/, "");
    return url.href;
  } catch {
    return "";
  }
}

export async function fetchTavilyFeeds(
  feeds: string[],
  apiKey: string,
  now: number,
) {
  // Bare feed URLs can return a cached copy stripped of the item headers.
  const canonical = new Map(feeds.map((feed) => [feedKey(feed), feed]));
  const urls = feeds.map((feed) => {
    const url = new URL(feed);
    url.searchParams.set("_t", String(Math.floor(now / 1000)));
    return url.href;
  });
  const results = new Map<string, string | Error>();
  try {
    const response = await fetch("https://api.tavily.com/extract", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + apiKey,
        "Content-Type": "application/json",
      },
      signal: AbortSignal.timeout(20000),
      body: JSON.stringify({
        urls,
        format: "markdown",
        extract_depth: "basic",
      }),
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw Error();
    }
    const data = payload.parse(
      JSON.parse((await readText(response, 15 * 1024 * 1024)) ?? ""),
    );
    for (const result of data.results) {
      const feed = canonical.get(feedKey(result.url));
      if (feed && typeof result.raw_content === "string")
        results.set(feed, result.raw_content);
    }
    for (const failure of data.failed_results) {
      const feed = canonical.get(feedKey(failure.url));
      if (feed) results.set(feed, Error("Tavily extraction failed"));
    }
  } catch {
    // Transport errors and provider messages may contain credentials.
    for (const feed of feeds) results.set(feed, Error("Tavily request failed"));
  }
  return results;
}

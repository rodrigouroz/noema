import { SOURCES } from "../src/sources/catalog";
import { fetchFeed } from "../src/pipeline/rss";
import { filterNoise } from "../src/pipeline/noise-filter";
const seen = new Set<string>();
function row(
  source: string,
  status: string,
  fetched: number,
  kept: number,
  sample = "",
) {
  return {
    source,
    status,
    fetched,
    kept,
    dropped: fetched ? ((1 - kept / fetched) * 100).toFixed(1) + "%" : "—",
    sample: sample.slice(0, 60),
  };
}
const rows = await Promise.all(
  SOURCES.map(async (s) => {
    let fetched = 0,
      kept = 0,
      sample = "";
    const errors: string[] = [];
    for (const url of s.feedUrls) {
      try {
        for (const a of await fetchFeed(url, s.paywallExcerptOnly)) {
          fetched++;
          if (
            !filterNoise({ ...a, sourceId: s.id }).keep ||
            seen.has(a.normalizedUrl)
          )
            continue;
          seen.add(a.normalizedUrl);
          kept++;
          sample ||= a.title;
        }
      } catch (e) {
        errors.push(String(e));
        console.error(url, e);
        process.exitCode = 1;
      }
    }
    return row(s.name, errors.join(", ") || "OK", fetched, kept, sample);
  }),
);
console.table([
  ...rows,
  row(
    "TOTAL",
    "",
    rows.reduce((n, r) => n + r.fetched, 0),
    seen.size,
  ),
]);

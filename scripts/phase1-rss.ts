import { mkdirSync, writeFileSync } from "node:fs";
import { fetchFeed, feedReason } from "../src/pipeline/rss";
import { filterNoise } from "../src/pipeline/noise-filter";
import { SOURCES } from "../src/sources/catalog";
import { articleCountry } from "../src/sources/scope";
import { inputFor } from "../src/cards/model";

// Solo RSS público. Guardar localmente la entrada exacta, sin D1 ni inferencia.
const seen = new Set<string>();
const samples = [];
for (const s of SOURCES) {
  const feed = s.feedUrls[0];
  try {
    const rows = await fetchFeed(feed, s.paywallExcerptOnly);
    const fetched_at = Date.now();
    let kept = 0;
    for (const a of rows) {
      if (
        articleCountry(s, a.url) !== "AR" ||
        seen.has(a.normalizedUrl) ||
        !filterNoise({ ...a, sourceId: s.id }).keep
      )
        continue;
      const published_at = a.publishedAt
        ? Math.min(Date.parse(a.publishedAt), fetched_at)
        : fetched_at;
      if (published_at < fetched_at - 36 * 3600000) continue;
      seen.add(a.normalizedUrl);
      const input = inputFor({
        ...a,
        id: a.normalizedUrl,
        published_at,
        fetched_at,
      });
      samples.push({
        outlet: s.name,
        source_url: a.url,
        feed,
        published_at: a.publishedAt,
        fetched_at,
        input,
      });
      if (++kept === 2) break;
    }
    console.log(s.name, kept);
  } catch (error) {
    console.warn(s.name, feedReason(error));
  }
}
if (!samples.length) throw Error("Sin notas RSS");
mkdirSync(".wrangler", { recursive: true });
const file = ".wrangler/phase1-rss.json";
writeFileSync(file, JSON.stringify(samples, null, 2) + "\n");
console.log(file, samples.length, "notas. Inferencia pendiente.");

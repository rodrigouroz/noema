import { articleCountry, inScope } from "../sources/scope";
import { SOURCES } from "../sources/catalog";
import { fetchFeed, feedReason, sha256 } from "./rss";
import { filterNoise } from "./noise-filter";
import { WINDOW } from "./cluster";
import type { pipelineLease } from "./lease";

const FEED_CONCURRENCY = 4;
const due = `next_retry_at<=? AND EXISTS (SELECT 1 FROM sources s
 WHERE s.id=feed_state.source_id AND s.enabled=1 AND (consecutive_failures>0
 OR last_success_at=0 OR last_success_at+s.poll_interval_minutes*60000<=?))`;

export async function pollFeeds(
  { sql, write, run }: ReturnType<typeof pipelineLease>,
  admit: () => boolean,
  stats: { ok: number; failed: number; fetched: number; kept: number },
  errors: string[],
  scope: string,
) {
  const catalog = new Map<string, (typeof SOURCES)[number]>();
  for (const source of SOURCES)
    for (const url of source.feedUrls) {
      if (catalog.has(url) && catalog.get(url)?.id !== source.id)
        throw Error("Duplicate feed ownership");
      catalog.set(url, source);
    }
  await write([
    ...SOURCES.map((s) =>
      sql(
        `INSERT INTO sources(id,name,domain,feed_urls_json,poll_interval_minutes,paywall_excerpt_only)
VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,domain=excluded.domain,feed_urls_json=excluded.feed_urls_json,poll_interval_minutes=excluded.poll_interval_minutes,paywall_excerpt_only=excluded.paywall_excerpt_only`,
        s.id,
        s.name,
        s.domain,
        JSON.stringify(s.feedUrls),
        s.pollIntervalMinutes,
        +s.paywallExcerptOnly,
      ),
    ),

    ...Array.from(catalog, ([url, s]) =>
      sql(
        "INSERT INTO feed_state(feed_url,source_id) VALUES(?,?) ON CONFLICT(feed_url) DO NOTHING",
        url,
        s.id,
      ),
    ),
  ]);
  const time = Date.now();
  const { results } = await sql(
    `SELECT feed_url,source_id,consecutive_failures FROM feed_state WHERE ${due}`,
    time,
    time,
  ).all<{
    feed_url: string;
    source_id: string;
    consecutive_failures: number;
  }>();
  const queue = results
    .filter((f) => catalog.get(f.feed_url)?.id === f.source_id)
    .values();
  let stopped = false;
  async function worker() {
    try {
      for (const { feed_url: url, consecutive_failures } of queue) {
        if (stopped || !admit()) return;
        const s = catalog.get(url)!;
        let items;
        try {
          items = await fetchFeed(url, s.paywallExcerptOnly);
        } catch (error) {
          const reason = feedReason(error);
          const now = Date.now();
          const [outcome] = await write([
            sql(
              `UPDATE feed_state SET last_attempt_at=?, consecutive_failures=consecutive_failures+1,
 next_retry_at=?+MIN(21600000,900000*(1<<MIN(consecutive_failures,10))),last_error=?
 WHERE feed_url=? AND source_id=? AND ${due}`,
              now,
              now,
              reason,
              url,
              s.id,
              now,
              now,
            ),
          ]);
          if (outcome.meta.changes) {
            stats.failed++;
            errors.push(url + " " + reason);
            console.warn(
              JSON.stringify({
                event: "feed_error",
                run_id: run,
                source_id: s.id,
                feed_url: url,
                reason,
                consecutive_failures: consecutive_failures + 1,
              }),
            );
          }
          continue;
        }
        const now = Date.now();
        stats.fetched += items.length;
        const inserts = [];
        for (const a of items) {
          const published = a.publishedAt
            ? Math.min(now, Date.parse(a.publishedAt))
            : now;
          if (
            !inScope(scope, articleCountry(s, a.url)) ||
            !filterNoise({ ...a, sourceId: s.id }).keep ||
            published < now - WINDOW
          )
            continue;
          const hash = await sha256(a.normalizedUrl);
          inserts.push(
            sql(
              `INSERT INTO articles(id,source_id,url,normalized_url,url_hash,title,description,excerpt,published_at,fetched_at,section)
VALUES(?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(url_hash) DO NOTHING`,
              hash,
              s.id,
              a.url,
              a.normalizedUrl,
              hash,
              a.title,
              a.description,
              a.excerpt,
              published,
              now,
              a.section,
            ),
          );
        }
        while (inserts.length) {
          const results = await write(inserts.splice(0, 50));
          for (const r of results) stats.kept += r.meta.changes;
        }

        const end = Date.now();
        const [outcome] = await write([
          sql(
            `UPDATE feed_state SET last_success_at=?,last_attempt_at=?,consecutive_failures=0,next_retry_at=0,last_error=NULL
 WHERE feed_url=? AND source_id=? AND ${due}`,
            end,
            end,
            url,
            s.id,
            end,
            end,
          ),
        ]);
        stats.ok += outcome.meta.changes;
      }
    } catch (error) {
      stopped = true;
      throw error;
    }
  }
  // Drain all in-flight fetches before the caller releases the lease.
  const outcomes = await Promise.allSettled(
    Array.from({ length: FEED_CONCURRENCY }, worker),
  );
  const failure = outcomes.find((r) => r.status === "rejected");
  if (failure) throw failure.reason;
}

import { version as CARD_VERSION } from "../cards/model";
import { articleCountry, inScope } from "../sources/scope";
import { SOURCES } from "../sources/catalog";
import { fetchFeed, feedReason, sha256 } from "./rss";
import { fetchTavilyFeeds, parseTavilyFeed } from "./tavily";
import { filterNoise } from "./noise-filter";
import { WINDOW } from "./cluster";
import type { pipelineLease } from "./lease";
import { CARD_GENERATE_STAGE } from "./stages/cards";

const TAVILY_MIN_INTERVAL_MS = 60 * 60 * 1000;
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
  tavilyApiKey?: string,
) {
  const catalog = new Map<string, (typeof SOURCES)[number]>();
  for (const source of SOURCES)
    for (const url of source.feedUrls) {
      if (catalog.has(url) && catalog.get(url)?.id !== source.id)
        throw Error("Duplicate feed ownership");
      catalog.set(url, source);
    }
  const key = tavilyApiKey?.trim();
  const tavilyUrls = [...catalog.keys()].filter(
    (url) => catalog.get(url)!.fetchMode === "tavily",
  );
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

    ...Array.from(catalog)
      .filter(([, s]) => key || s.fetchMode !== "tavily")
      .map(([url, s]) =>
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
  const feeds = results.filter(
    (f) => catalog.get(f.feed_url)?.id === f.source_id,
  );
  const tavily = feeds.filter((f) => tavilyUrls.includes(f.feed_url));
  const queue = feeds.filter((f) => !tavilyUrls.includes(f.feed_url)).values();
  let stopped = false;

  async function processFeed(
    { feed_url: url, consecutive_failures }: (typeof results)[number],
    markdown?: string | Error,
  ) {
    const s = catalog.get(url)!;
    let items;
    try {
      if (markdown instanceof Error) throw markdown;
      items =
        markdown === undefined
          ? await fetchFeed(url, s.paywallExcerptOnly)
          : parseTavilyFeed(markdown, s.paywallExcerptOnly, url);
    } catch (error) {
      const reason = feedReason(error);
      const now = Date.now();
      const [outcome] = await write([
        sql(
          `UPDATE feed_state SET last_attempt_at=?, consecutive_failures=consecutive_failures+1,
 next_retry_at=?+MAX(?,MIN(21600000,900000*(1<<MIN(consecutive_failures,10)))),last_error=?
 WHERE feed_url=? AND source_id=? AND ${due}`,
          now,
          now,
          s.fetchMode === "tavily" ? TAVILY_MIN_INTERVAL_MS : 0,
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
      return;
    }
    const now = Date.now();
    stats.fetched += items.length;
    const pending: {
      insert: ReturnType<typeof sql>;
      enqueue: ReturnType<typeof sql>;
    }[] = [];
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
      pending.push({
        insert: sql(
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
        enqueue: sql(
          `INSERT OR IGNORE INTO stage_jobs(
             namespace, stage, subject_id, input_revision, algo_version,
             status, sort_key, priority, attempts, next_retry_at,
             claim_token, lease_until, last_error, output_ref,
             created_at, updated_at
           )
           SELECT 'live', ?, a.id, ?, ?, 'pending', -a.published_at, 0, 0, 0, NULL, 0, NULL, NULL, ?, ?
           FROM articles a
           WHERE a.id = ?
             AND NOT EXISTS (
               SELECT 1 FROM article_cards c
               WHERE c.article_id = a.id AND c.status IN ('ready', 'invalid')
             )`,
          CARD_GENERATE_STAGE,
          CARD_VERSION,
          CARD_VERSION,
          now,
          now,
          hash,
        ),
      });
    }
    while (pending.length) {
      const chunk = pending.splice(0, 25);
      const results = await write(
        chunk.flatMap((entry) => [entry.insert, entry.enqueue]),
      );
      // D1 meta.changes includes the track_article_insert trigger update on pipeline_log_head.
      for (let i = 0; i < chunk.length; i++) {
        if (results[i * 2].meta.changes > 0) stats.kept++;
      }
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

  async function batchTavily() {
    if (!key || !tavily.length) return;
    const last = await sql(
      `SELECT MAX(last_attempt_at) AS last FROM feed_state WHERE feed_url IN (${tavilyUrls.map(() => "?").join(",")})`,
      ...tavilyUrls,
    ).first<number>("last");
    const now = Date.now();
    if ((last && now - last < TAVILY_MIN_INTERVAL_MS) || stopped || !admit())
      return;
    const urls = tavily.map((f) => f.feed_url);
    // Reserve under the pipeline lease even if the run dies after the POST.
    await write(
      urls.map((url) =>
        sql(
          "UPDATE feed_state SET last_attempt_at=? WHERE feed_url=?",
          now,
          url,
        ),
      ),
    );
    const batch = await fetchTavilyFeeds(urls, key, now);
    for (const feed of tavily)
      await processFeed(
        feed,
        batch.get(feed.feed_url) ?? Error("Missing Tavily result"),
      );
  }

  async function worker() {
    try {
      for (const feed of queue) {
        if (stopped || !admit()) return;
        await processFeed(feed);
      }
    } catch (error) {
      stopped = true;
      throw error;
    }
  }
  // Drain all in-flight fetches before the caller releases the lease.
  const outcomes = await Promise.allSettled([
    batchTavily(),
    ...Array.from({ length: FEED_CONCURRENCY }, worker),
  ]);
  const failure = outcomes.find((r) => r.status === "rejected");
  if (failure) throw failure.reason;
}

import { isServicio } from "./servicio";
import { visible } from "./visibility";
import { assemble, type Member, type Story } from "./story";
import { toUint8Array } from "../shadow-cluster/vectors";
import { periodRange } from "./period";
import { fold, searchTerms, type Period } from "./search";
import type { ArticleCard, Card } from "./card";
import type { Article } from "./model";
import { WINDOW } from "../pipeline/cluster";

import { sqliteNow } from "../pipeline/lease";

export const MAX_CARD_RETRY_ATTEMPTS = 3;
export const CARD_STARTED_STALE_MS = 5 * 60_000;
export const CARD_RETRY_BASE_MS = 5 * 60_000;
export const MAX_CARD_AI_REQUESTS_PER_MINUTE = 10;

const reclaimable = `attempts < ? AND (
  (status='failed' AND next_retry_at <= ?) OR
  (status='started' AND started_at <= ?))`;
export const cardDue = `c.article_id IS NULL OR (${reclaimable})`;
export const retryParams = (now: number) => [
  MAX_CARD_RETRY_ATTEMPTS,
  now,
  now - CARD_STARTED_STALE_MS,
];

// D1 has no JS regex functions. Classify once per request, before grouping,
// pagination and counts, including members of previously cached stories.
export async function servicioIds(db: D1Database, since = 0) {
  const { results } = await db
    .prepare(
      "SELECT a.id,a.title FROM article_cards c JOIN articles a ON a.id=c.article_id WHERE c.status='ready' AND a.published_at>=?",
    )
    .bind(since)
    .all<{ id: string; title: string }>();
  return JSON.stringify(
    results.filter((r) => isServicio(r.title)).map((r) => r.id),
  );
}

const feedVisible = `${visible} AND f.id NOT IN (SELECT value FROM json_each(?))`;

export function cardStore(db: D1Database, excluded?: Promise<string>) {
  const exclusions = () => excluded ?? servicioIds(db);
  return {
    async pruneRequests() {
      await db.batch([
        db.prepare(
          `DELETE FROM card_ai_requests WHERE created_at < ${sqliteNow} - 120000`,
        ),
        db.prepare(
          `DELETE FROM card_ai_history WHERE created_at <= ${sqliteNow} - 3600000`,
        ),
      ]);
    },
    async reserveAiRequest() {
      const result = await db
        .prepare(
          `INSERT INTO card_ai_requests(created_at)
        SELECT ${sqliteNow} WHERE (
          SELECT count(*) FROM card_ai_requests WHERE created_at > ${sqliteNow} - 60000
        ) < ?`,
        )
        .bind(MAX_CARD_AI_REQUESTS_PER_MINUTE)
        .run();
      return result.meta.changes === 1;
    },
    async pending(nowMs = Date.now()) {
      return (
        await db
          .prepare(
            `SELECT a.id,title,description,excerpt,published_at,fetched_at FROM articles a
           LEFT JOIN article_cards c ON c.article_id=a.id
           WHERE published_at>=? AND (${cardDue})
           ORDER BY a.published_at DESC,a.id LIMIT 10`,
          )
          .bind(nowMs - WINDOW, ...retryParams(nowMs))
          .all<Article>()
      ).results;
    },
    async reserve(
      id: string,
      version: string,
      claimToken: string,
      nowMs = Date.now(),
    ) {
      const inserted = await db
        .prepare(
          `INSERT INTO article_cards(article_id,version,status,started_at,claim_token,updated_at)
         VALUES(?,?,'started',?,?,?) ON CONFLICT DO NOTHING`,
        )
        .bind(id, version, nowMs, claimToken, nowMs)
        .run();
      if (inserted.meta.changes !== 0) return inserted.meta.changes === 1;
      const reclaimed = await db
        .prepare(
          `UPDATE article_cards SET version=?,status='started',started_at=?,claim_token=?,updated_at=?
         WHERE article_id=? AND ${reclaimable}`,
        )
        .bind(version, nowMs, claimToken, nowMs, id, ...retryParams(nowMs))
        .run();
      return reclaimed.meta.changes === 1;
    },
    async finish(
      id: string,
      result: "invalid" | "failed" | Card,
      claimToken: string,
      nowMs = Date.now(),
      errorMsg?: string,
    ) {
      const fence = "WHERE article_id=? AND status='started' AND claim_token=?";
      const update =
        result === "failed"
          ? db
              .prepare(
                `UPDATE article_cards SET status='failed',attempts=attempts+1,
            next_retry_at=? + ? * CASE attempts WHEN 0 THEN 1 WHEN 1 THEN 3 ELSE 9 END,
            claim_token=NULL,last_error=?,updated_at=? ${fence}`,
              )
              .bind(
                nowMs,
                CARD_RETRY_BASE_MS,
                errorMsg?.slice(0, 200) ?? null,
                nowMs,
                id,
                claimToken,
              )
          : db
              .prepare(
                `UPDATE article_cards SET status=?,card=?,claim_token=NULL,last_error=NULL,updated_at=? ${fence}`,
              )
              .bind(
                result === "invalid" ? "invalid" : "ready",
                result === "invalid" ? null : JSON.stringify(result),
                nowMs,
                id,
                claimToken,
              );
      return (await update.run()).meta.changes === 1;
    },
    async latest() {
      return (await page(db, { limit: 100 }, await exclusions())).cards;
    },
    page: async (options: PageOptions) => page(db, options, await exclusions()),
    async categories() {
      const { results } = await db
        .prepare(
          `SELECT DISTINCT category FROM factual_cards f WHERE ${feedVisible} AND category IS NOT NULL ORDER BY category`,
        )
        .bind(await exclusions())
        .all<{ category: string }>();
      return results.map((row) => row.category);
    },
    async categoryCounts() {
      const { results } = await db
        .prepare(
          `SELECT category, COUNT(*) AS count FROM factual_cards f WHERE ${feedVisible} GROUP BY category ORDER BY category`,
        )
        .bind(await exclusions())
        .all<{ category: string | null; count: number }>();
      return results;
    },
  };
}

export type Cursor = Pick<ArticleCard, "published_at" | "id">;
type PageOptions = {
  limit: number;
  cursor?: Cursor;
  categories?: string[];
  periodo?: Period;
  q?: string;
};

type Row = Cursor & { outlet: string; source_url: string; card: string };
function note({
  id,
  published_at,
  outlet,
  source_url,
  card,
}: Row): ArticleCard {
  return {
    content_type: "news",
    ...JSON.parse(card),
    id,
    published_at,
    outlet,
    source_url,
  };
}

// Keep the Spanish accent folding of the original search. Only IDs go back
// into SQL so an old match can select the entire story before pagination.
async function matchingIds(db: D1Database, tokens: string[], excluded: string) {
  const rows = await db
    .prepare(
      `SELECT f.id,f.published_at,f.outlet,f.source_url,f.card,a.title FROM factual_cards f
 JOIN articles a ON a.id=f.id WHERE ${feedVisible}`,
    )
    .bind(excluded)
    .all<Row & { title: string }>();
  return rows.results.flatMap((row) => {
    const c = note(row);
    const text = fold(
      [
        c.neutral_headline,
        ...c.facts,
        ...c.attributions,
        ...c.entities,
        c.outlet,
        c.category,
        row.title,
      ].join(" "),
    );
    return tokens.every((t) => text.includes(t)) ? [c.id] : [];
  });
}

async function page(
  db: D1Database,
  { limit, cursor, categories = [], periodo = "todo", q = "" }: PageOptions,
  excluded: string,
) {
  const tokens = searchTerms(q);
  const args: (string | number)[] = [];
  let match = "1";
  if (tokens.length) {
    const ids = await matchingIds(db, tokens, excluded);
    if (!ids.length)
      return {
        cards: [],
        next: undefined,
        total: 0,
        archive: 0,
        allCats: 0,
        today: 0,
      };
    match = "f.id IN (SELECT value FROM json_each(?))";
    args.push(JSON.stringify(ids));
  }
  args.push(excluded);
  // Pick the category during grouping, without rescanning eligible per story.
  // Mirror updated: newest novelty, then last_fact, then earliest publication.
  // At that timestamp assemble takes the first member by added DESC, id.
  const byCategory = categories.length
    ? `(json_group_array(category ORDER BY
         CASE WHEN added>0 THEN 0 WHEN published_at=last_fact THEN 1 ELSE 2 END,
         CASE WHEN added>0 THEN published_at END DESC, published_at, added DESC, id
       ) ->> 0) IN (SELECT value FROM json_each(?))`
    : "1";
  if (categories.length) args.push(JSON.stringify(categories));
  const now = Date.now();
  const range = periodRange(periodo, now);
  if (range) args.push(...range);
  const offerToday = periodo === "6h" && !categories.length && !tokens.length;
  if (offerToday) args.push(...periodRange("hoy", now)!);
  if (cursor) args.push(cursor.published_at, cursor.published_at, cursor.id);
  args.push(limit + 1);
  // Page logical keys first. Novelty is the same publication timeline
  // maintained by the shadow writer, restricted to still-visible members.
  // Match the writer's ordered visible IDs even if a hidden member didn't
  // affect the timestamp. Return one row per hit, all members per miss.
  const sql = `WITH eligible AS MATERIALIZED (
 SELECT s.id AS cluster_id,f.id,f.category,f.published_at,coalesce('story:'||s.id,f.id) AS key,
 m.is_syndicated_copy AS copy,m.new_fact_count AS added,s.last_new_fact_at AS last_fact,(${match}) AS hit
 FROM factual_cards f
 LEFT JOIN shadow_cluster_members m ON m.article_id=f.id
 LEFT JOIN shadow_clusters s ON s.id=m.cluster_id AND s.status='active' AND s.independent_outlet_count>=2
 WHERE ${feedVisible}
 ), grouped AS (
 SELECT key,cluster_id,min(id) AS first_id,${byCategory} AS in_cat,coalesce(max(published_at) FILTER (WHERE added>0),
   max(published_at) FILTER (WHERE published_at=last_fact),min(published_at)) AS updated,count(*) AS size
 FROM eligible GROUP BY key HAVING max(hit)
 ), matches AS MATERIALIZED (
 SELECT g.*, ${range ? "updated>=? AND updated<?" : "1"} AS in_period FROM grouped g
 ), totals AS (
 SELECT count(*) FILTER (WHERE in_cat AND in_period) AS total,
 count(*) FILTER (WHERE in_cat) AS archive, count(*) FILTER (WHERE in_period) AS allCats,
 ${offerToday ? "count(*) FILTER (WHERE updated>=? AND updated<?)" : "0"} AS today FROM matches
 ), entries AS (
 SELECT * FROM matches WHERE in_cat AND in_period
 ), batch AS (
 SELECT * FROM entries ${cursor ? "WHERE updated < ? OR (updated=? AND key>?)" : ""}
 ORDER BY updated DESC,key LIMIT ?
 ), page_rows AS MATERIALIZED (
 SELECT b.*,st.payload_json
 FROM batch b
 LEFT JOIN shadow_clusters cl ON cl.id=b.cluster_id AND cl.status='active' AND cl.story_dirty=0
 LEFT JOIN stories st ON st.cluster_id=cl.id AND st.namespace='live' AND st.status='live'
   AND st.cluster_ver=cl.cluster_ver AND st.updated_at=b.updated
   AND st.visible_ids=(SELECT json_group_array(x.id ORDER BY x.published_at,x.added DESC,x.id)
                       FROM eligible x WHERE x.key=b.key)
 ), hits AS (
 SELECT b.key,b.updated,e.copy,b.payload_json,f.id,f.published_at,f.outlet,f.source_url,f.card,
 a.source_id,CASE WHEN b.size>1 THEN coalesce(a.description,a.excerpt,'') ELSE '' END AS summary,v.fact_vectors,v.vec_orig_title_summary,e.added
 FROM page_rows b JOIN eligible e ON e.key=b.key AND (b.payload_json IS NULL OR e.id=b.first_id)
 JOIN factual_cards f ON f.id=e.id
 JOIN articles a ON a.id=f.id
 LEFT JOIN shadow_card_vectors v ON b.payload_json IS NULL AND b.size>1 AND v.article_id=f.id
 )
 SELECT * FROM totals LEFT JOIN hits ON true
 ORDER BY updated DESC,key,published_at,added DESC,id`;
  const rows = await db
    .prepare(sql)
    .bind(...args)
    .all<
      Row & {
        key: string;
        payload_json: string | null;
        updated: number;
        copy: number;
        source_id: string;
        summary: string;
        fact_vectors: unknown;
        vec_orig_title_summary: unknown;
        total: number;
        archive: number;
        allCats: number;
        today: number;
      }
    >();
  const entries = new Map<
    string,
    { updated: number; members: Member[]; cached?: ArticleCard | Story }
  >();
  for (const row of rows.results) {
    if (row.key === null) continue; // totals without a page
    if (row.payload_json !== null) {
      entries.set(row.key, {
        updated: row.updated,
        members: [],
        cached: JSON.parse(row.payload_json),
      });
      continue;
    }
    if (!entries.has(row.key))
      entries.set(row.key, { updated: row.updated, members: [] });
    entries.get(row.key)!.members.push({
      note: note(row),
      copy: !!row.copy,
      source: row.source_id,
      summary: row.summary,
      vectors: toUint8Array(row.fact_vectors ?? []),
      original: toUint8Array(row.vec_orig_title_summary ?? []),
    });
  }
  const cards: (ArticleCard | Story)[] = [];
  let last: Cursor | undefined;
  for (const [id, { members, updated, cached }] of entries) {
    if (cards.length === limit) break;
    cards.push(
      cached ??
        (members.length === 1
          ? members[0].note
          : assemble(id.slice(6), members, updated)),
    );
    last = { id, published_at: updated };
  }
  return {
    cards,
    next: entries.size > limit ? last : undefined,
    total: rows.results[0].total,
    archive: rows.results[0].archive,
    allCats: rows.results[0].allCats,
    today: rows.results[0].today,
  };
}

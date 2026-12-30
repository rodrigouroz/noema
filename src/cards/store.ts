import { assemble, type Member, type Story } from "./story";
import { toUint8Array } from "../shadow-cluster/vectors";
import { fold, searchTerms } from "./search";
import type { ArticleCard, Card } from "./card";
import type { Article } from "./model";
import { WINDOW } from "../pipeline/cluster";

export function cardStore(db: D1Database) {
  return {
    async pending() {
      return (
        await db
          .prepare(
            `SELECT id,title,description,excerpt,published_at,fetched_at FROM articles a
 WHERE published_at>=? AND NOT EXISTS (SELECT 1 FROM article_cards WHERE article_id=a.id)
 ORDER BY published_at DESC,id LIMIT 10`,
          )
          .bind(Date.now() - WINDOW)
          .all<Article>()
      ).results;
    },
    async reserve(id: string, version: string) {
      return (
        (
          await db
            .prepare(
              "INSERT INTO article_cards(article_id,version,status) VALUES(?,?,'started') ON CONFLICT DO NOTHING",
            )
            .bind(id, version)
            .run()
        ).meta.changes === 1
      );
    },
    async finish(id: string, result: "invalid" | "failed" | Card) {
      const [status, card] =
        typeof result === "string"
          ? [result, null]
          : ["ready", JSON.stringify(result)];
      await db
        .prepare(
          "UPDATE article_cards SET status=?,card=? WHERE article_id=? AND status='started'",
        )
        .bind(status, card, id)
        .run();
    },
    async latest() {
      return (await page(db, { limit: 100 })).cards;
    },
    page: (options: PageOptions) => page(db, options),
    async categories() {
      const { results } = await db
        .prepare(
          `SELECT DISTINCT category FROM factual_cards f WHERE ${visible} AND category IS NOT NULL ORDER BY category`,
        )
        .all<{ category: string }>();
      return results.map((row) => row.category);
    },
    async categoryCounts() {
      const { results } = await db
        .prepare(
          `SELECT category, COUNT(*) AS count FROM factual_cards f WHERE ${visible} GROUP BY category ORDER BY category`,
        )
        .all<{ category: string | null; count: number }>();
      return results;
    },
  };
}

const visible =
  "COALESCE(json_extract(f.card, '$.content_type'), 'news') != 'evergreen' AND COALESCE(json_array_length(f.card, '$.facts'), 0) > 0";
export type Cursor = Pick<ArticleCard, "published_at" | "id">;
type PageOptions = {
  limit: number;
  cursor?: Cursor;
  category?: string;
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
async function matchingIds(
  db: D1Database,
  tokens: string[],
  category?: string,
) {
  const rows = await db
    .prepare(
      `SELECT f.id,f.published_at,f.outlet,f.source_url,f.card,a.title FROM factual_cards f
 JOIN articles a ON a.id=f.id WHERE ${visible} ${category ? "AND f.category=?" : ""}`,
    )
    .bind(...(category ? [category] : []))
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
  { limit, cursor, category, q = "" }: PageOptions,
) {
  const tokens = searchTerms(q);
  const args: (string | number)[] = [];
  let match = "1";
  if (tokens.length) {
    const ids = await matchingIds(db, tokens, category);
    if (!ids.length) return { cards: [], next: undefined, total: 0 };
    match = "f.id IN (SELECT value FROM json_each(?))";
    args.push(JSON.stringify(ids));
  } else if (category) {
    match = "f.category=?";
    args.push(category);
  }
  if (cursor) args.push(cursor.published_at, cursor.published_at, cursor.id);
  args.push(limit + 1);
  // Page logical keys first. Novelty is the same publication timeline
  // maintained by the shadow writer, restricted to still-visible members.
  const sql = `WITH eligible AS MATERIALIZED (
 SELECT f.id,f.published_at,coalesce('story:'||s.id,f.id) AS key,
 m.is_syndicated_copy AS copy,m.new_fact_count AS added,s.last_new_fact_at AS last_fact,(${match}) AS hit
 FROM factual_cards f
 LEFT JOIN shadow_cluster_members m ON m.article_id=f.id
 LEFT JOIN shadow_clusters s ON s.id=m.cluster_id AND s.status='active' AND s.independent_outlet_count>=2
 WHERE ${visible}
 ), entries AS MATERIALIZED (
 SELECT key,coalesce(max(published_at) FILTER (WHERE added>0),
   max(published_at) FILTER (WHERE published_at=last_fact),min(published_at)) AS updated,count(*) AS size
 FROM eligible GROUP BY key HAVING max(hit)
 ), batch AS (
 SELECT * FROM entries ${cursor ? "WHERE updated < ? OR (updated=? AND key>?)" : ""}
 ORDER BY updated DESC,key LIMIT ?
 )
 SELECT b.key,b.updated,e.copy,f.id,f.published_at,f.outlet,f.source_url,f.card,
 a.source_id,CASE WHEN b.size>1 THEN coalesce(a.description,a.excerpt,'') ELSE '' END AS summary,v.fact_vectors,v.vec_orig_title_summary,
 (SELECT count(*) FROM entries) AS total
 FROM batch b JOIN eligible e ON e.key=b.key JOIN factual_cards f ON f.id=e.id
 JOIN articles a ON a.id=f.id
 LEFT JOIN shadow_card_vectors v ON b.size>1 AND v.article_id=f.id
 ORDER BY b.updated DESC,b.key,e.published_at,e.added DESC,e.id`;
  const rows = await db
    .prepare(sql)
    .bind(...args)
    .all<
      Row & {
        key: string;
        updated: number;
        copy: number;
        source_id: string;
        summary: string;
        fact_vectors: unknown;
        vec_orig_title_summary: unknown;
        total: number;
      }
    >();
  const entries = new Map<string, { updated: number; members: Member[] }>();
  for (const row of rows.results) {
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
  for (const [id, { members, updated }] of entries) {
    if (cards.length === limit) break;
    cards.push(
      members.length === 1
        ? members[0].note
        : assemble(id.slice(6), members, updated),
    );
    last = { id, published_at: updated };
  }
  return {
    cards,
    next: entries.size > limit ? last : undefined,
    total: rows.results[0]?.total ?? 0,
  };
}

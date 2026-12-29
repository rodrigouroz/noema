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
  };
}

const visible =
  "COALESCE(json_extract(f.card, '$.content_type'), 'news') != 'evergreen'";
export type Cursor = Pick<ArticleCard, "published_at" | "id">;
type PageOptions = {
  limit: number;
  cursor?: Cursor;
  category?: string;
  q?: string;
};

function fold(value: string) {
  return value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

async function page(
  db: D1Database,
  { limit, cursor, category, q = "" }: PageOptions,
) {
  const tokens = fold(q.trim().slice(0, 100)).split(/\s+/).filter(Boolean);
  const search = tokens.length > 0;
  const values: (string | number)[] = [];
  let sql = `SELECT f.id,f.outlet,f.source_url,f.published_at,f.card${search ? ",a.title" : ""}
    FROM factual_cards f ${search ? "JOIN articles a ON a.id=f.id" : ""}
    WHERE ${visible}`;
  if (category) {
    sql += " AND f.category = ?";
    values.push(category);
  }
  if (!search && cursor) {
    sql += " AND (f.published_at < ? OR (f.published_at = ? AND f.id > ?))";
    values.push(cursor.published_at, cursor.published_at, cursor.id);
  }
  sql += " ORDER BY f.published_at DESC,f.id ASC";
  if (!search) {
    sql += " LIMIT ?";
    values.push(limit + 1);
  }

  const { results } = await db
    .prepare(sql)
    .bind(...values)
    .all<
      Cursor & {
        outlet: string;
        source_url: string;
        card: string;
        title?: string;
      }
    >();
  const cards: ArticleCard[] = [];
  let total = 0;
  let next: ArticleCard | undefined;
  for (const { card, title, ...origin } of results) {
    const item: ArticleCard = {
      content_type: "news",
      ...JSON.parse(card),
      ...origin,
    };
    // SQLite's built-in case folding doesn't cover Spanish accents.
    if (search) {
      const text = fold(
        [
          item.neutral_headline,
          ...item.facts,
          ...item.attributions,
          ...item.entities,
          item.outlet,
          item.category,
          title,
        ].join(" "),
      );
      if (!tokens.every((token) => text.includes(token))) continue;
      total++;
      if (
        cursor &&
        (item.published_at > cursor.published_at ||
          (item.published_at === cursor.published_at && item.id <= cursor.id))
      )
        continue;
    }
    if (cards.length === limit) {
      next = cards[limit - 1];
      if (!search) break;
      continue;
    }
    cards.push(item);
  }
  if (!search) {
    const countValues: string[] = [];
    let countSql = `SELECT COUNT(*) AS total FROM factual_cards f WHERE ${visible}`;
    if (category) {
      countSql += " AND f.category = ?";
      countValues.push(category);
    }
    const row = await db
      .prepare(countSql)
      .bind(...countValues)
      .first<{ total: number }>();
    return { cards, next, total: row?.total ?? cards.length };
  }
  return { cards, next, total };
}

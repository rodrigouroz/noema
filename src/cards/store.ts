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
    async latest(): Promise<ArticleCard[]> {
      const { results } = await db
        .prepare(
          "SELECT id,outlet,source_url,published_at,card FROM factual_cards WHERE COALESCE(json_extract(card, '$.content_type'), 'news') != 'evergreen' ORDER BY published_at DESC,id LIMIT 100",
        )
        .all<{
          card: string;
          id: string;
          outlet: string;
          source_url: string;
          published_at: number;
        }>();
      return results.map(({ card, ...origin }) => ({
        content_type: "news" as const,
        ...JSON.parse(card),
        ...origin,
      }));
    },
  };
}

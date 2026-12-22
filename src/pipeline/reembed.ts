import { embeddingInput, WINDOW } from "./cluster";
import type { pipelineLease } from "./lease";

type Row = {
  id: string;
  title: string;
  description: string | null;
  published_at: number;
  cluster_id: string;
  first_seen_at: number;
};

export async function repairVectors(
  { sql, write }: ReturnType<typeof pipelineLease>,
  ai: Ai,
  index: VectorizeIndex,
  now: number,
  admit: () => boolean,
  indexed: string[],
  counts: { recomputed: number; regrouped: number; merged: number },
) {
  const since = now - WINDOW;
  let remaining = 40;
  const select = `SELECT a.id,title,description,published_at,cluster_id,c.first_seen_at
    FROM articles a JOIN cluster_articles ca ON ca.article_id=a.id JOIN clusters c ON c.id=ca.cluster_id
    WHERE published_at>=? AND is_hard_news=1 AND vector_indexed=1`;
  async function embed(rows: Row[]) {
    const result = await ai.run("@cf/baai/bge-m3", {
      text: rows.map((a) => embeddingInput(a.title, a.description)),
    });
    return rows.map((a, i) => {
      const values = "data" in result && result.data?.[i];
      if (!values) throw Error("Embedding failed");
      return {
        id: a.id,
        values,
        metadata: { cluster: a.cluster_id, time: a.published_at },
      };
    });
  }
  const ids = (rows: Row[]) => JSON.stringify(rows.map((a) => a.id));
  const legacy = await sql(
    `${select} AND embedding_version=1 ORDER BY published_at,a.id LIMIT ?`,
    since,
    remaining,
  ).all<Row>();
  if (legacy.results.length) {
    for (let i = 0; i < legacy.results.length && admit(); i += 20) {
      const batch = legacy.results.slice(i, i + 20);
      await index.upsert(await embed(batch));
      await write([
        sql(
          "UPDATE articles SET embedding_version=2 WHERE id IN (SELECT value FROM json_each(?))",
          ids(batch),
        ),
      ]);
      counts.recomputed += batch.length;
    }
    return;
  }

  const fresh = new Map<string, VectorizeVector>();
  // Reuse only this run's embeddings. A stale read during metadata refresh
  // could otherwise overwrite a fresh replay vector.
  async function embedMissing(rows: Row[]) {
    const missing = rows.filter((a) => !fresh.has(a.id));
    if (!missing.length) return;
    for (const v of await embed(missing)) fresh.set(v.id, v);
  }
  // A merge can move already-regrouped members. Resume their refresh even
  // when replaying the original match would now find a single cluster.
  async function refresh() {
    while (remaining && admit()) {
      const { results: rows } = await sql(
        `${select} AND metadata_pending=1 LIMIT ?`,
        since,
        Math.min(20, remaining),
      ).all<Row>();
      if (!rows.length) return true;
      await embedMissing(rows);
      await index.upsert(
        rows.map((a) => ({
          ...fresh.get(a.id)!,
          metadata: { cluster: a.cluster_id, time: a.published_at },
        })),
      );
      await write([
        sql(
          "UPDATE cluster_articles SET metadata_pending=0 WHERE article_id IN (SELECT value FROM json_each(?))",
          ids(rows),
        ),
      ]);
      remaining -= rows.length;
    }
    return false;
  }
  if (!(await refresh())) return;
  // Give asynchronous Vectorize writes from this run time to become visible.
  const replay = await sql(
    `${select} AND embedding_version=2
    AND a.id NOT IN (SELECT value FROM json_each(?))
    ORDER BY published_at,a.id LIMIT ?`,
    since,
    JSON.stringify(indexed),
    remaining,
  ).all<Row>();
  // Only live clusters can merge, so eligibility is stable for this run.
  async function match(a: Row) {
    const vector = fresh.get(a.id)!;
    // Earlier matches in the batch may have moved this article.
    a.cluster_id = (await sql(
      "SELECT cluster_id FROM cluster_articles WHERE article_id=?",
      a.id,
    ).first<string>("cluster_id"))!;
    await index.upsert([
      {
        ...vector,
        metadata: { cluster: a.cluster_id, time: a.published_at },
      },
    ]);
    const { matches } = await index.query(vector.values, {
      topK: 10,
      returnMetadata: "none",
      filter: { time: { $gte: since } },
    });
    const candidates = matches
      .filter((m) => m.id !== a.id && m.score >= 0.82)
      .sort((x, y) => y.score - x.score)
      .map((m) => m.id);
    const target =
      candidates.length &&
      (await sql(
        `SELECT ca.cluster_id FROM json_each(?) m
         JOIN cluster_articles ca ON ca.article_id=m.value
         JOIN clusters current ON current.id=ca.cluster_id
         WHERE ca.cluster_id<>? AND current.first_seen_at>=?
         ORDER BY m.key LIMIT 1`,
        JSON.stringify(candidates),
        a.cluster_id,
        since,
      ).first<string>("cluster_id"));
    if (target) {
      // The survivor already has the minimum first_seen_at.
      const {
        results: [{ id: keep }, { id: drop }],
      } = await sql(
        "SELECT id FROM clusters WHERE id IN (?,?) ORDER BY first_seen_at,id",
        a.cluster_id,
        target,
      ).all<{ id: string }>();
      await write([
        sql(
          "UPDATE cluster_articles SET cluster_id=?,metadata_pending=1 WHERE cluster_id=?",
          keep,
          drop,
        ),
        sql(
          "UPDATE OR IGNORE votes SET cluster_id=? WHERE cluster_id=?",
          keep,
          drop,
        ),
        sql("DELETE FROM votes WHERE cluster_id=?", drop),
        sql("UPDATE reports SET cluster_id=? WHERE cluster_id=?", keep, drop),
        sql(
          `UPDATE clusters SET canonical_headline=d.canonical_headline,
            shared_facts_json=d.shared_facts_json,attributed_claims_json=d.attributed_claims_json,
            status=d.status,prompt_version=d.prompt_version,
            synthesized_source_count=d.synthesized_source_count,synthesized_at=d.synthesized_at,
            synthesis_attempts=0,next_synthesis_at=0
          FROM clusters d WHERE clusters.id=? AND clusters.status<>'ready' AND d.id=? AND d.status='ready'`,
          keep,
          drop,
        ),
        sql(
          `WITH counts AS (SELECT COUNT(DISTINCT a.source_id) AS n FROM articles a
            JOIN cluster_articles ca ON ca.article_id=a.id WHERE ca.cluster_id=?)
          UPDATE clusters SET revision=revision+1,updated_at=?,
            votes_count=(SELECT COUNT(*) FROM votes WHERE cluster_id=?),source_count=counts.n,
            status=CASE WHEN status='failed' AND counts.n>source_count THEN 'pending' ELSE status END,
            synthesis_attempts=CASE WHEN counts.n>source_count THEN 0 ELSE synthesis_attempts END,
            next_synthesis_at=CASE WHEN counts.n>source_count THEN 0 ELSE next_synthesis_at END
          FROM counts WHERE clusters.id=?`,
          keep,
          now,
          keep,
          keep,
        ),
        sql(
          "UPDATE clusters SET source_count=0,votes_count=0 WHERE id=?",
          drop,
        ),
      ]);
      counts.merged++;
      return refresh();
    }
    return true;
  }
  for (let i = 0; i < replay.results.length && remaining && admit(); i += 20) {
    const batch = replay.results.slice(i, i + Math.min(20, remaining));
    await embedMissing(batch.filter((a) => a.first_seen_at >= since));
    for (const a of batch) {
      if (!remaining || !admit()) return;
      remaining--;
      if (a.first_seen_at >= since && !(await match(a))) return;
      await write([
        sql("UPDATE articles SET embedding_version=3 WHERE id=?", a.id),
      ]);
      counts.regrouped++;
    }
  }
}

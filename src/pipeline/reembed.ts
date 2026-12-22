import { embeddingInput, WINDOW } from "./cluster";
import type { pipelineLease } from "./lease";

type Row = {
  id: string;
  title: string;
  description: string | null;
  published_at: number;
  cluster_id: string;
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
  const select = `SELECT a.id,title,description,published_at,cluster_id
    FROM articles a JOIN cluster_articles ca ON ca.article_id=a.id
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
    `${select} AND embedding_version=1 ORDER BY published_at,id LIMIT ?`,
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
      const stored = await index.getByIds(rows.map((a) => a.id));
      const vectors = new Map(stored.map((v) => [v.id, v]));
      const missing = rows.filter((a) => !vectors.has(a.id));
      if (missing.length)
        for (const v of await embed(missing)) vectors.set(v.id, v);
      await index.upsert(
        rows.map((a) => ({
          ...vectors.get(a.id)!,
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
  for (const a of replay.results) {
    if (!remaining || !admit()) break;
    remaining--;
    const [stored] = await index.getByIds([a.id]);
    // Previous iterations may have moved either side of this match.
    a.cluster_id = (await sql(
      "SELECT cluster_id FROM cluster_articles WHERE article_id=?",
      a.id,
    ).first<string>("cluster_id"))!;
    const vector = stored ?? (await embed([a]))[0];
    if (!stored || stored.metadata?.cluster !== a.cluster_id)
      await index.upsert([
        {
          ...vector,
          metadata: { cluster: a.cluster_id, time: a.published_at },
        },
      ]);
    const { matches } = await index.query(vector.values, {
      topK: 10,
      returnMetadata: "all",
      filter: { time: { $gte: since } },
    });
    const candidates = matches
      .filter(
        (m) =>
          m.id !== a.id &&
          m.score >= 0.82 &&
          typeof m.metadata?.cluster === "string",
      )
      .sort((x, y) => y.score - x.score)
      .map((m) => [m.id, m.metadata!.cluster]);
    const target =
      candidates.length &&
      (await sql(
        `SELECT ca.cluster_id FROM json_each(?) m
         JOIN clusters original ON original.id=json_extract(m.value,'$[1]')
         JOIN cluster_articles ca ON ca.article_id=json_extract(m.value,'$[0]')
         JOIN clusters current ON current.id=ca.cluster_id
         WHERE original.first_seen_at>=? AND current.first_seen_at>=?
         ORDER BY m.key LIMIT 1`,
        JSON.stringify(candidates),
        since,
        since,
      ).first<string>("cluster_id"));
    if (target && target !== a.cluster_id) {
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
          `UPDATE clusters SET revision=revision+1,updated_at=?,
          votes_count=(SELECT COUNT(*) FROM votes WHERE cluster_id=?),
          source_count=(SELECT COUNT(DISTINCT source_id) FROM articles a JOIN cluster_articles ca ON ca.article_id=a.id WHERE cluster_id=?)
          WHERE id=?`,
          now,
          keep,
          keep,
          keep,
        ),
        sql(
          "UPDATE clusters SET source_count=0,votes_count=0 WHERE id=?",
          drop,
        ),
      ]);
      counts.merged++;
      if (!(await refresh())) return;
    }
    await write([
      sql("UPDATE articles SET embedding_version=3 WHERE id=?", a.id),
    ]);
    counts.regrouped++;
  }
}

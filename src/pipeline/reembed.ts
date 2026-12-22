import { cosineSimilarity, embeddingInput, WINDOW } from "./cluster";
import type { pipelineLease } from "./lease";

type Row = {
  id: string;
  title: string;
  description: string | null;
  published_at: number;
  cluster_id: string;
  first_seen_at: number;
};

export class RepairProviderError extends Error {}

async function provider<T>(operation: () => Promise<T>) {
  try {
    return await operation();
  } catch (cause) {
    throw new RepairProviderError(String(cause), { cause });
  }
}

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
  // A legacy member can share a group with an on-mode decision. Neither
  // side of a replay merge may contain such a decision, even outside the window.
  const unprotectedGroup = `NOT EXISTS (
    SELECT 1 FROM cluster_articles m JOIN articles v ON v.id=m.article_id
    WHERE m.cluster_id=ca.cluster_id AND v.embedding_version>=4)`;
  const select = `SELECT a.id,title,description,published_at,cluster_id,c.first_seen_at
    FROM articles a JOIN cluster_articles ca ON ca.article_id=a.id JOIN clusters c ON c.id=ca.cluster_id
    WHERE published_at>=? AND is_hard_news=1 AND vector_indexed=1 AND embedding_version<4`;
  async function embed(rows: Row[]) {
    const text = rows.map((a) => embeddingInput(a.title, a.description));
    const result = await provider(() => ai.run("@cf/baai/bge-m3", { text }));
    return rows.map((a, i) => {
      const values = "data" in result && result.data?.[i];
      if (!values) throw new RepairProviderError("Embedding failed");
      return {
        id: a.id,
        values,
        metadata: { cluster: a.cluster_id, time: a.published_at },
      };
    });
  }
  const upsert = (vectors: VectorizeVector[]) =>
    provider(() => index.upsert(vectors));
  const ids = (rows: Row[]) => JSON.stringify(rows.map((a) => a.id));
  const legacy = await sql(
    `${select} AND (embedding_version=1 OR (embedding_version=2 AND embedding IS NULL))
     ORDER BY published_at,a.id LIMIT ?`,
    since,
    remaining,
  ).all<Row>();
  if (legacy.results.length) {
    for (let i = 0; i < legacy.results.length && admit(); i += 20) {
      const batch = legacy.results.slice(i, i + 20);
      const vectors = await embed(batch);
      await upsert(vectors);
      await write(
        vectors.map(({ id, values }) =>
          sql(
            "UPDATE articles SET embedding_version=2,embedding=? WHERE id=?",
            JSON.stringify(values),
            id,
          ),
        ),
      );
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
      if (!admit()) return false;
      await embedMissing(rows);
      await upsert(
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
  // Defer newly indexed articles as replay subjects until the next run.
  const replay = await sql(
    `${select} AND embedding_version=2 AND ${unprotectedGroup}
    AND a.id NOT IN (SELECT value FROM json_each(?))
    ORDER BY published_at,a.id LIMIT ?`,
    since,
    JSON.stringify(indexed),
    remaining,
  ).all<Row>();
  if (!replay.results.length) return;

  // Decode one page at a time. 1,200 x 1,024 doubles occupy about 10 MB.
  const candidates = new Map<string, { cluster: string; values: number[] }>();
  let cursor = "";
  while (true) {
    if (!admit()) return;
    const { results } = await sql(
      `SELECT a.id,ca.cluster_id,a.embedding FROM articles a
       JOIN cluster_articles ca ON ca.article_id=a.id JOIN clusters c ON c.id=ca.cluster_id
       WHERE a.published_at>=? AND a.is_hard_news=1 AND a.vector_indexed=1
         AND ${unprotectedGroup} AND a.embedding IS NOT NULL AND c.first_seen_at>=? AND a.id>?
       ORDER BY a.id LIMIT 100`,
      since,
      since,
      cursor,
    ).all<{ id: string; cluster_id: string; embedding: string }>();
    for (const row of results) {
      candidates.set(row.id, {
        cluster: row.cluster_id,
        values: JSON.parse(row.embedding),
      });
      cursor = row.id;
    }
    if (results.length < 100) break;
  }
  const mark = (a: Row) =>
    sql("UPDATE articles SET embedding_version=3 WHERE id=?", a.id);
  async function match(a: Row) {
    const vector = fresh.get(a.id)!;
    a.cluster_id = candidates.get(a.id)!.cluster;
    await upsert([
      {
        ...vector,
        metadata: { cluster: a.cluster_id, time: a.published_at },
      },
    ]);
    const values = Array.from(vector.values);
    let best = 0,
      target = "";
    for (const candidate of candidates.values()) {
      if (candidate.cluster === a.cluster_id) continue;
      const score = cosineSimilarity(values, candidate.values);
      if (score >= 0.82 && score > best) {
        best = score;
        target = candidate.cluster;
      }
    }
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
        mark(a),
      ]);
      // Later comparisons in this run must use the committed membership.
      for (const candidate of candidates.values())
        if (candidate.cluster === drop) candidate.cluster = keep;
      counts.merged++;
    }
    return !!target;
  }
  // Reserve the whole batch before refreshes consume the remaining quota.
  // Finish admitted subjects even if embedding crosses the deadline. Moved
  // members still awaiting refresh are durably tracked by metadata_pending.
  const batchSize = 10;
  for (
    let i = 0;
    i < replay.results.length && remaining && admit();
    i += batchSize
  ) {
    const batch = replay.results.slice(i, i + Math.min(batchSize, remaining));
    remaining -= batch.length;
    await embedMissing(batch.filter((a) => a.first_seen_at >= since));
    for (const a of batch) {
      const merged = a.first_seen_at >= since && (await match(a));
      if (!merged) await write([mark(a)]);
      counts.regrouped++;
      if (merged) await refresh();
    }
  }
}

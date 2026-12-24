import type { Env } from "../env";
export const WINDOW = 36 * 3600000;
export function cosineSimilarity(a: number[], b: number[]) {
  if (a.length !== b.length) throw Error("Dimension mismatch");
  const norm = Math.hypot(...a) * Math.hypot(...b);
  return norm ? a.reduce((sum, x, i) => sum + x * b[i], 0) / norm : 0;
}
type Candidate = { id: string; vector: number[]; time: number };
export function assignToCluster(
  vector: number[],
  candidates: Candidate[],
  now: number,
  threshold = 0.82,
) {
  let best = { id: "", score: 0 };
  for (const c of candidates) {
    if (c.time < now - WINDOW) continue;
    const score = cosineSimilarity(vector, c.vector);
    if (score >= threshold && score > best.score) best = { id: c.id, score };
  }
  return best;
}
export function embeddingInput(
  title: string,
  description?: string | null,
  full = false,
) {
  const clean = (s: string) => s.replace(/\s+/g, " ").trim();
  const key = (s: string) =>
    s
      .toLowerCase()
      .normalize("NFD")
      .replace(/[^\p{L}\p{N}]/gu, "");
  const headline = clean(title).slice(0, 400).trimEnd();
  let snippet = clean(description ?? "");
  const prefix = key(headline),
    body = key(snippet);
  if (headline.length >= 399 || prefix.includes(body)) return headline;
  if (prefix && body.startsWith(prefix)) {
    // Count normalized characters but slice at the original UTF-16 offset.
    let offset = 0,
      length = 0;
    for (const char of snippet) {
      offset += char.length;
      length += key(char).length;
      if (length >= prefix.length) break;
    }
    snippet = snippet.slice(offset).replace(/^[\p{M}\s–—:.-]+/u, "");
  }
  const limit = Math.min(240, 399 - headline.length);
  if (!full && snippet.length > limit)
    snippet = snippet.slice(0, snippet.lastIndexOf(" ", limit) + 1).trimEnd();
  return snippet ? headline + "\n" + snippet : headline;
}
function localVector(title: string) {
  const vector = Array<number>(1024).fill(0);
  for (const word of title.toLowerCase().match(/\p{L}{4,}/gu) ?? []) {
    let hash = 0;
    for (const ch of word)
      hash = (31 * hash + ch.charCodeAt(0)) % vector.length;
    vector[hash]++;
  }
  return vector;
}
export async function clusterer(env: Env, now: number) {
  const recent: Candidate[] = [];
  const { AI, VECTORIZE } = env;
  if (!AI || !VECTORIZE) {
    const { results } = await env.DB.prepare(
      "SELECT c.id,a.title,a.description,c.first_seen_at FROM clusters c JOIN cluster_articles ca ON c.id=ca.cluster_id JOIN articles a ON a.id=ca.article_id WHERE c.first_seen_at>=?",
    )
      .bind(now - WINDOW)
      .all<{
        id: string;
        title: string;
        description: string | null;
        first_seen_at: number;
      }>();
    for (const c of results)
      recent.push({
        id: c.id,
        time: c.first_seen_at,
        vector: localVector(embeddingInput(c.title, c.description)),
      });
  }
  return async (
    title: string,
    articleId: string,
    existingCluster?: string,
    publishedAt = now,
  ) => {
    let vector: number[];
    if (AI && VECTORIZE) {
      const result = await AI.run("@cf/baai/bge-m3", { text: [title] });
      if (!("data" in result) || !result.data?.[0])
        throw Error("Embedding failed");
      vector = result.data[0];
    } else vector = localVector(title);
    let best = existingCluster
      ? { id: existingCluster, score: 0 }
      : assignToCluster(vector, recent, now);
    if (!existingCluster && AI && VECTORIZE) {
      const { matches } = await VECTORIZE.query(vector, {
        topK: 20,
        filter: { time: { $gte: now - WINDOW } },
      });
      // Vectorize may still rank legacy vectors first. Validate the shortlist
      // in one read using current membership and the stored fresh embeddings.
      if (matches.length) {
        const { results } = await env.DB.prepare(
          `SELECT c.id,a.embedding,c.first_seen_at FROM articles a
           JOIN cluster_articles ca ON ca.article_id=a.id
           JOIN clusters c ON c.id=ca.cluster_id
           WHERE a.id IN (SELECT value FROM json_each(?))
             AND a.embedding_version>=2 AND a.embedding IS NOT NULL
             AND c.first_seen_at>=? AND c.source_count>0`,
        )
          .bind(JSON.stringify(matches.map((m) => m.id)), now - WINDOW)
          .all<{ id: string; embedding: string; first_seen_at: number }>();
        const validated = assignToCluster(
          vector,
          results.map((row) => ({
            id: row.id,
            vector: JSON.parse(row.embedding),
            time: row.first_seen_at,
          })),
          now,
        );
        if (validated.score > best.score) best = validated;
      }
    }
    const id = best.id || articleId;
    return {
      id,
      score: best.score,
      vector,
      async index() {
        recent.push({ id, vector, time: publishedAt });
        if (AI && VECTORIZE)
          await VECTORIZE.upsert([
            {
              id: articleId,
              values: vector,
              metadata: { cluster: id, time: publishedAt },
            },
          ]);
      },
    };
  };
}

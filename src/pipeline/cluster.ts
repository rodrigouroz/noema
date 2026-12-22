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
      "SELECT id,canonical_headline,first_seen_at FROM clusters WHERE first_seen_at>=?",
    )
      .bind(now - WINDOW)
      .all<{ id: string; canonical_headline: string; first_seen_at: number }>();
    for (const c of results)
      recent.push({
        id: c.id,
        time: c.first_seen_at,
        vector: localVector(c.canonical_headline),
      });
  }
  return async (title: string, articleId: string, existingCluster?: string) => {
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
        topK: 5,
        returnMetadata: "all",
        filter: { time: { $gte: now - WINDOW } },
      });
      for (const m of matches) {
        const id = m.metadata?.cluster;
        if (
          typeof id === "string" &&
          m.score >= 0.82 &&
          m.score > best.score &&
          (await env.DB.prepare(
            "SELECT id FROM clusters WHERE id=? AND first_seen_at>=?",
          )
            .bind(id, now - WINDOW)
            .first())
        )
          best = { id, score: m.score };
      }
    }
    const id = best.id || articleId;
    return {
      id,
      score: best.score,
      async index() {
        recent.push({ id, vector, time: now });
        if (AI && VECTORIZE)
          await VECTORIZE.upsert([
            {
              id: articleId,
              values: vector,
              metadata: { cluster: id, time: now },
            },
          ]);
      },
    };
  };
}

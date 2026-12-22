import { vi } from "vitest";
import { cosineSimilarity } from "../src/pipeline/cluster";

export function fakeVectorize() {
  const vectors = new Map<string, VectorizeVector>();
  const upsert = vi.fn(async (batch: VectorizeVector[]) => {
    for (const v of batch) vectors.set(v.id, v);
  });
  const getByIds = vi.fn(async (ids: string[]) =>
    ids.flatMap((id) => vectors.get(id) ?? []),
  );
  const query = vi.fn(
    async (
      values: number[],
      options: { topK: number; filter: { time: { $gte: number } } },
    ) => ({
      matches: [...vectors.values()]
        .filter((v) => Number(v.metadata?.time) >= options.filter.time.$gte)
        .map((v) => ({
          ...v,
          score: cosineSimilarity(values, Array.from(v.values)),
        }))
        .sort((a, b) => b.score - a.score)
        .slice(0, options.topK),
    }),
  );
  return {
    vectors,
    upsert,
    getByIds,
    query,
    VECTORIZE: { upsert, getByIds, query } as unknown as VectorizeIndex,
  };
}

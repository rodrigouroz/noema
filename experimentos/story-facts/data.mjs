import { readFileSync } from "node:fs";
import {
  quantizeInt8,
  packFactVectors,
  l2Normalize,
} from "../../src/shadow-cluster/vectors.ts";
import { computeClusterMetrics } from "../../src/shadow-cluster/metrics.ts";
const dir = process.env.EVAL_DIR ?? "/workspace/noema-clustering-eval";
const read = (file) => readFileSync(dir + "/" + file);
const json = (file) => JSON.parse(read(file));
export const cards = json("snapshot-2026-12-29.json").cards;
const vectors = (name) =>
  new Float32Array(read("shared/emb-" + name + ".f32").buffer);
const orig = vectors("original_title_summary"),
  raw = vectors("facts");
const slice = (v, i) => v.subarray(i * 1024, (i + 1) * 1024);
const byId = new Map(
  cards.map((c, i) => [c.article_id, { ...c, index: i, rows: [] }]),
);
export const facts = json("shared/emb-facts-index.json").rows.map(
  ([id, k], i) => {
    const c = byId.get(id);
    c.rows[k] = i;
    const float = l2Normalize(slice(raw, i));
    return {
      id,
      text: c.metadata.card.facts[k],
      float,
      vector: quantizeInt8(float, false),
    };
  },
);
export const clusters = json("astra/methods/event.json").clusters.map(
  (ids, n) => {
    const members = ids
      .map((id) => {
        const c = byId.get(id);
        return {
          c,
          card: {
            article_id: id,
            published_at: Date.parse(c.published_at),
            source_id: c.source.id,
            summary: c.summary,
            facts: c.metadata.card.facts,
          },
          vectors: {
            vec_orig_title_summary: quantizeInt8(slice(orig, c.index)),
            fact_count: c.rows.length,
            fact_vectors: packFactVectors(c.rows.map((i) => facts[i].vector)),
          },
        };
      })
      .sort(
        (a, b) =>
          a.card.published_at - b.card.published_at ||
          a.c.article_id.localeCompare(b.c.article_id),
      );
    const metrics = computeClusterMetrics(members, Date.now());
    return { n, members, metrics };
  },
);

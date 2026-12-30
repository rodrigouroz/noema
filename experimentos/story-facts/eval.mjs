// npx tsx experimentos/story-facts/eval.mjs
import { clusters, facts } from "./data.mjs";
import { sample, cosine } from "./sample.mjs";
import labels from "./labels.json" with { type: "json" };
import { groupFacts } from "../../src/cards/facts.ts";
const groups = clusters.map(({ members }) =>
  groupFacts(
    members.flatMap((m) => m.c.rows.map((i) => ({ ...facts[i], i }))),
  ).map((g) => ({ key: g.key, rows: g.items.map((x) => x.i) })),
);
for (const method of ["cosine", "grouped"]) {
  let tp = 0,
    fp = 0,
    fn = 0;
  sample.forEach(({ a, b, n }, i) => {
    const yes = labels.positive.includes(i);
    if (yes === labels.negative.includes(i))
      throw Error("missing or duplicate label");
    const predicted =
      method === "cosine"
        ? cosine(a, b) >= 0.8
        : groups[n].some((g) => g.rows.includes(a) && g.rows.includes(b));
    if (predicted && yes) tp++;
    else if (predicted) fp++;
    else if (yes) fn++;
    if (predicted !== yes)
      console.log(method, i, predicted ? "FP" : "FN", cosine(a, b).toFixed(3));
  });
  console.log({
    method,
    tp,
    fp,
    fn,
    precision: tp / (tp + fp),
    recall: tp / (tp + fn),
  });
}
// Reproduce Kai's greedy max-link baseline, including compound bullets.
const baseline = [];
for (const m of clusters[574].members)
  for (const i of m.c.rows) {
    let best = 0.8,
      target;
    for (const g of baseline) {
      const s = Math.max(...g.map((j) => cosine(i, j)));
      if (s >= best) {
        best = s;
        target = g;
      }
    }
    if (target) target.push(i);
    else baseline.push([i]);
  }
const travel = groups[574].filter((g) => g.key === "travel").map((g) => g.rows);
for (const gs of [baseline, travel])
  console.log(
    "Travel mentions by group",
    gs
      .map((g) => g.filter((i) => labels.travel.includes(i)))
      .filter((g) => g.length),
  );

const event = clusters[574];
const mentioned = new Set(travel.flat().map((i) => facts[i].id));
console.log(
  "Independent originals explicitly mentioning travel",
  event.metrics.members.filter(
    (m) => !m.is_syndicated_copy && mentioned.has(m.article_id),
  ).length,
);

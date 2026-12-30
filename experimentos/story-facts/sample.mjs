import { clusters, facts } from "./data.mjs";
export function cosine(a, b) {
  let s = 0;
  for (let i = 0; i < 1024; i++) s += facts[a].float[i] * facts[b].float[i];
  return s;
}
let seed = 29;
const bins = [[], [], [], []];
for (const { n, members, metrics } of clusters) {
  if (metrics.independent_outlet_count < 2) continue;
  const rows = members
    .filter((_, i) => !metrics.members[i].is_syndicated_copy)
    .flatMap((m) => m.c.rows);
  for (const a of rows)
    for (const b of rows) {
      if (a >= b || facts[a].id === facts[b].id) continue;
      const s = cosine(a, b);
      if (s >= 0.6)
        bins[s < 0.7 ? 0 : s < 0.8 ? 1 : s < 0.87 ? 2 : 3].push({
          a,
          b,
          n,
          r: (seed = (seed * 16807) % 2147483647),
        });
    }
}
export const sample = bins.flatMap((bin) =>
  bin.sort((a, b) => a.r - b.r).slice(0, 12),
);
if (process.argv[1].endsWith("sample.mjs")) {
  sample.forEach(({ a, b }, i) =>
    console.log(i, facts[a].text, "|", facts[b].text),
  );
  for (const m of clusters[574].members)
    for (const i of m.c.rows)
      if (/salir|salida|país/.test(facts[i].text))
        console.log(i, facts[i].text);
}

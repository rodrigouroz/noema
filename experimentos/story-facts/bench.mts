// Comprehensive benchmark runner for fact grouping on:
// - 240-pair dataset (dev / heldout / heldout-stratified / adorni)
// - Independent 84-pair sample (/workspace/noema-fact-eval/sample.json + labels-kai.json)
// - Adorni cluster 574 travel-ban grouping
// - Story-level duplicate estimate across 111 multi-outlet clusters
// Run: npx tsx experimentos/story-facts/bench.mts
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { clusters, facts } from "./data.mjs";
import { groupFacts } from "../../src/cards/facts.ts";
import { fold } from "../../src/cards/search.ts";

const BASE_REV = "7f3b5df";
async function loadBaseGroupFacts(): Promise<typeof groupFacts> {
  const src = execFileSync("git", ["show", `${BASE_REV}:src/cards/facts.ts`], {
    encoding: "utf8",
  })
    .replace(
      "../shadow-cluster/vectors",
      resolve("src/shadow-cluster/vectors.ts"),
    )
    .replace("./search", resolve("src/cards/search.ts"));
  const dir = mkdtempSync(join(tmpdir(), "noema-base-facts-"));
  const file = join(dir, "facts-base.ts");
  writeFileSync(file, src, "utf8");
  try {
    const mod = await import(pathToFileURL(file).href);
    return mod.groupFacts;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const sample240 = JSON.parse(
  readFileSync("experimentos/story-facts/sample-240.json", "utf8"),
);
const labels240 = JSON.parse(
  readFileSync("experimentos/story-facts/labels-240.json", "utf8"),
);
const pos240 = new Set<number>(labels240.positive);
const neg240 = new Set<number>(labels240.negative);
if (pos240.size + neg240.size !== sample240.length) {
  throw new Error(
    `Label mismatch: ${pos240.size} + ${neg240.size} !== ${sample240.length}`,
  );
}
for (const sid of pos240) {
  if (neg240.has(sid)) throw new Error(`Duplicate label for #${sid}`);
}

const sample84 = JSON.parse(
  readFileSync("/workspace/noema-fact-eval/sample.json", "utf8"),
);
const lab84 = JSON.parse(
  readFileSync("/workspace/noema-fact-eval/labels-kai.json", "utf8"),
);
const pos84 = new Set<number>(lab84.positive);
const idxRows: [string, number][] = JSON.parse(
  readFileSync(
    "/workspace/noema-clustering-eval/shared/emb-facts-index.json",
    "utf8",
  ),
).rows;
const rowOf = new Map<string, number>();
idxRows.forEach(([id, k], i) => rowOf.set(`${id}:${k}`, i));

function scoreSet(
  pairs: { yes: boolean; pred: boolean }[],
): { tp: number; fp: number; fn: number; tn: number; P: number; R: number; F1: number } {
  let tp = 0,
    fp = 0,
    fn = 0,
    tn = 0;
  for (const { yes, pred } of pairs) {
    if (pred && yes) tp++;
    else if (pred) fp++;
    else if (yes) fn++;
    else tn++;
  }
  const P = tp + fp ? +((tp / (tp + fp)) * 100).toFixed(1) : 0;
  const R = tp + fn ? +((tp / (tp + fn)) * 100).toFixed(1) : 0;
  const F1 = P + R ? +((2 * P * R) / (P + R)).toFixed(1) : 0;
  return { tp, fp, fn, tn, P, R, F1 };
}

function evalGrouper(
  name: string,
  grouper: typeof groupFacts,
  verbose = false,
) {
  const groupsByCluster = new Map<number, { key: string; rows: number[] }[]>();
  const singleGroupsByCluster = new Map<number, { rows: number[] }[]>();
  const confirmedGroupsByCluster = new Map<number, { rows: number[] }[]>();

  for (const { n, members, metrics } of clusters) {
    if (metrics.independent_outlet_count < 2) continue;
    const outletOf = new Map<string, string>();
    members.forEach((m: any, i: number) => {
      if (!metrics.members[i].is_syndicated_copy) {
        outletOf.set(m.c.article_id, m.c.source.name);
      }
    });
    const input = members.flatMap((m: any) =>
      m.c.rows.map((i: number) => ({ ...facts[i], i })),
    );
    const gs = grouper(input);
    groupsByCluster.set(
      n,
      gs.map((g: any) => ({ key: g.key, rows: g.items.map((x: any) => x.i) })),
    );
    const confirmed: { rows: number[] }[] = [];
    const single: { rows: number[] }[] = [];
    for (const g of gs) {
      const outlets = new Set(
        g.items
          .map((x: any) => outletOf.get(x.id))
          .filter((v: string | undefined): v is string => Boolean(v)),
      );
      const rows = g.items.map((x: any) => x.i);
      if (outlets.size >= 2) confirmed.push({ rows });
      else if (outlets.size === 1) single.push({ rows });
    }
    confirmedGroupsByCluster.set(n, confirmed);
    singleGroupsByCluster.set(n, single);
  }

  const pairPred = (cluster: number, rowA: number, rowB: number) =>
    (groupsByCluster.get(cluster) ?? []).some(
      (g) => g.rows.includes(rowA) && g.rows.includes(rowB),
    );

  const dev = sample240
    .filter((p: any) => p.split === "dev")
    .map((p: any) => ({
      p,
      yes: pos240.has(p.sid),
      pred: pairPred(p.cluster, p.rowA, p.rowB),
    }));
  const held = sample240
    .filter((p: any) => p.split === "heldout")
    .map((p: any) => ({
      p,
      yes: pos240.has(p.sid),
      pred: pairPred(p.cluster, p.rowA, p.rowB),
    }));
  const heldStrat = held.filter((x: any) => x.p.slice === "stratified");
  const adorni = held.filter((x: any) => x.p.slice === "adorni");

  const s84 = sample84.map((p: any) => {
    const a = rowOf.get(`${p.a}:${p.ka}`)!;
    const b = rowOf.get(`${p.b}:${p.kb}`)!;
    const cIdx = clusters.findIndex((cl: any) =>
      cl.members.some((m: any) => m.c.article_id === p.a),
    );
    return { p, yes: pos84.has(p.sid), pred: pairPred(cIdx, a, b) };
  });

  // Check Adorni cluster 574 travel-ban grouping
  const travelRows = [3078, 3184, 3247, 3300, 3332, 3342, 3383, 3440, 3475, 3485, 3698, 3734];
  const g574 = groupsByCluster.get(574) ?? [];
  const travelGroups = g574
    .map((g) => g.rows.filter((r) => travelRows.includes(r)))
    .filter((r) => r.length > 0);
  const largestTravelGroup = travelGroups.reduce(
    (best, cur) => (cur.length > best.length ? cur : best),
    [] as number[],
  );

  // Story-level duplicate proxy: count single-outlet facts that have high cosine
  // (>= 0.84) with at least one confirmed fact in the same story, OR share a
  // confirmed fact's normalized text. (Also track total confirmed & single facts.)
  let totalConfirmed = 0;
  let totalSingle = 0;
  let dupAt80 = 0;
  let dupAt84 = 0;
  const dotFloat = (a: number, b: number) => {
    let s = 0;
    for (let i = 0; i < 1024; i++) s += facts[a].float[i] * facts[b].float[i];
    return s;
  };
  for (const [n, single] of singleGroupsByCluster) {
    const confirmed = confirmedGroupsByCluster.get(n) ?? [];
    totalSingle += single.length;
    totalConfirmed += confirmed.length;
    const confRows = confirmed.flatMap((g) => g.rows);
    for (const s of single) {
      let maxCos = 0;
      for (const r of s.rows) {
        for (const cr of confRows) {
          const c = dotFloat(r, cr);
          if (c > maxCos) maxCos = c;
        }
      }
      if (maxCos >= 0.80) dupAt80++;
      if (maxCos >= 0.84) dupAt84++;
    }
  }

  console.log(`\n=== ${name} ===`);
  console.log("  dev (138):        ", scoreSet(dev));
  console.log("  heldout (102):    ", scoreSet(held));
  console.log("  held-strat (78):  ", scoreSet(heldStrat));
  console.log("  adorni (24):      ", scoreSet(adorni));
  console.log("  sample-84 (Kai):  ", scoreSet(s84));
  console.log("  adorni-travel:    ", {
    groups: travelGroups.length,
    sizes: travelGroups.map((g) => g.length),
    covered: largestTravelGroup.length + "/12",
  });
  console.log("  story-level:      ", {
    confirmed: totalConfirmed,
    single: totalSingle,
    singleDupCos80: dupAt80,
    singleDupCos84: dupAt84,
  });

  if (verbose) {
    console.log("  --- dev errors:");
    for (const { p, yes, pred } of dev) {
      if (yes !== pred) {
        console.log(
          `    ${pred ? "FP" : "FN"} #${p.sid} [${p.band}/${p.cos}] c${p.cluster} | ${p.fa.slice(0, 75)} || ${p.fb.slice(0, 75)}`,
        );
      }
    }
  }
}

const baseGroupFacts = await loadBaseGroupFacts();
evalGrouper(`BASE (${BASE_REV})`, baseGroupFacts, false);
evalGrouper("HEAD (current src/cards/facts.ts)", groupFacts, true);

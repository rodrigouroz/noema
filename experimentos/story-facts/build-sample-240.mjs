// Build a stratified >=200-pair cross-article fact-pair evaluation dataset
// from /workspace/noema-clustering-eval/ (snapshot-2026-12-29.json + astra/methods/event.json).
// Run: npx tsx experimentos/story-facts/build-sample-240.mjs
import { readFileSync, writeFileSync } from "node:fs";
import { clusters, facts } from "./data.mjs";

function cosine(a, b) {
  let s = 0;
  for (let i = 0; i < 1024; i++) s += facts[a].float[i] * facts[b].float[i];
  return s;
}

// Exclude exact pairs already in the independent 84-pair sample.
const oldSample = JSON.parse(
  readFileSync("/workspace/noema-fact-eval/sample.json", "utf8"),
);
const idxRows = JSON.parse(
  readFileSync(
    "/workspace/noema-clustering-eval/shared/emb-facts-index.json",
    "utf8",
  ),
).rows;
const rowOf = new Map();
idxRows.forEach(([id, k], i) => rowOf.set(`${id}:${k}`, i));
const excluded = new Set();
for (const p of oldSample) {
  const a = rowOf.get(`${p.a}:${p.ka}`);
  const b = rowOf.get(`${p.b}:${p.kb}`);
  if (a !== undefined && b !== undefined) {
    excluded.add(a < b ? `${a}:${b}` : `${b}:${a}`);
  }
}

let seed = 20261229;
function rand() {
  seed = (seed * 16807) % 2147483647;
  return seed / 2147483647;
}
function shuffle(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

const bands = [
  { name: "<0.50", min: -1, max: 0.5, target: 10 },
  { name: "0.50-0.60", min: 0.5, max: 0.6, target: 20 },
  { name: "0.60-0.70", min: 0.6, max: 0.7, target: 45 },
  { name: "0.70-0.80", min: 0.7, max: 0.8, target: 55 },
  { name: "0.80-0.87", min: 0.8, max: 0.87, target: 50 },
  { name: ">=0.87", min: 0.87, max: 2, target: 36 },
];

const pools = bands.map(() => []);
for (const { n, members, metrics } of clusters) {
  if (metrics.independent_outlet_count < 2) continue;
  if (n === 574) continue; // Adorni cluster handled as dedicated held-out slice
  const rows = members
    .filter((_, i) => !metrics.members[i].is_syndicated_copy)
    .flatMap((m) => m.c.rows);
  for (let i = 0; i < rows.length; i++) {
    for (let j = i + 1; j < rows.length; j++) {
      const a = rows[i];
      const b = rows[j];
      if (facts[a].id === facts[b].id) continue;
      const key = a < b ? `${a}:${b}` : `${b}:${a}`;
      if (excluded.has(key)) continue;
      const c = cosine(a, b);
      const bi = bands.findIndex((b) => c >= b.min && c < b.max);
      if (bi >= 0) pools[bi].push({ a, b, n, cos: +c.toFixed(4), band: bands[bi].name });
    }
  }
}

// Pick up to target per band, capping pairs per cluster inside each band for story diversity.
const chosen = [];
bands.forEach((band, bi) => {
  const pool = shuffle(pools[bi]);
  const perCluster = new Map();
  let count = 0;
  for (const passCap of [2, 4, 999]) {
    for (const p of pool) {
      if (count >= band.target) break;
      if (chosen.some((x) => x.a === p.a && x.b === p.b)) continue;
      const used = perCluster.get(p.n) ?? 0;
      if (used >= passCap) continue;
      perCluster.set(p.n, used + 1);
      chosen.push({ ...p, slice: "stratified" });
      count++;
    }
  }
});

// Deterministic cluster-level 60/40 dev/held-out split on stratified clusters.
const clusterIds = [...new Set(chosen.map((p) => p.n))].sort((a, b) => a - b);
shuffle(clusterIds);
const heldoutClusters = new Set(
  clusterIds.slice(0, Math.round(clusterIds.length * 0.4)),
);
for (const p of chosen) {
  p.split = heldoutClusters.has(p.n) ? "heldout" : "dev";
}

// Dedicated Adorni (cluster 574) pairs, placed in heldout so tuning on dev never sees them.
const adorniTravelStandalone = [3247, 3383, 3332, 3485, 3440, 3342];
const adorniTravelCompound = [3078, 3184, 3300, 3475, 3734, 3698];
const adorniAssetsOnly = [3077, 3183, 3246, 3382, 3330, 3439, 3340, 3468];
const adorniRecessOnly = [3079, 3478];
const adorniPairs = [
  // Standalone vs standalone (positive)
  [3247, 3332], [3247, 3485], [3332, 3440], [3485, 3342],
  // Standalone vs compound (positive: shared concrete claim allowing extra clause)
  [3247, 3078], [3247, 3184], [3332, 3300], [3485, 3475],
  [3440, 3734], [3342, 3698], [3247, 3300], [3485, 3734],
  // Compound vs compound (positive: shared travel ban claim)
  [3078, 3184], [3078, 3300], [3184, 3475], [3300, 3734], [3475, 3698],
  // Compound travel+assets vs assets-only (positive: shared asset-freeze claim)
  [3300, 3077], [3475, 3246], [3734, 3468],
  // Travel-only vs assets-only (negative)
  [3247, 3077], [3485, 3468],
  // Travel-only vs recess-only (negative)
  [3332, 3079], [3440, 3478],
];
for (const [a, b] of adorniPairs) {
  const c = cosine(a, b);
  const bi = bands.findIndex((bd) => c >= bd.min && c < bd.max);
  chosen.push({
    a,
    b,
    n: 574,
    cos: +c.toFixed(4),
    band: bands[bi].name,
    slice: "adorni",
    split: "heldout",
  });
}

// Attach stable sid, article ids, outlets, and texts.
const dataset = chosen.map((p, i) => {
  const [ida, ka] = idxRows[p.a];
  const [idb, kb] = idxRows[p.b];
  return {
    sid: i + 1,
    split: p.split,
    slice: p.slice,
    cluster: p.n,
    band: p.band,
    cos: p.cos,
    rowA: p.a,
    rowB: p.b,
    a: ida,
    ka,
    b: idb,
    kb,
    fa: facts[p.a].text,
    fb: facts[p.b].text,
  };
});

writeFileSync(
  "experimentos/story-facts/sample-240.json",
  JSON.stringify(dataset, null, 2),
);

const bySplit = { dev: 0, heldout: 0 };
const byBand = {};
for (const d of dataset) {
  bySplit[d.split]++;
  byBand[d.band] = (byBand[d.band] ?? 0) + 1;
}
console.log("Saved experimentos/story-facts/sample-240.json:", {
  total: dataset.length,
  clusters: new Set(dataset.map((d) => d.cluster)).size,
  bySplit,
  byBand,
});

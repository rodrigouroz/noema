// Sweep candidate fact-grouping options.
// Options are designed from dev-split errors only; heldout and sample-84 are reported for evaluation.
// Run: npx tsx experimentos/story-facts/sweep.mts
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { clusters, facts } from "./data.mjs";
import { coverageNoise, type Evidence } from "../../src/cards/facts.ts";
import { fold } from "../../src/cards/search.ts";
import { dotQuantized } from "../../src/shadow-cluster/vectors.ts";

const BASE_REV = "7f3b5df";
async function loadBaseGroupFacts() {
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
const baselineGroupFacts = await loadBaseGroupFacts();

const sample240 = JSON.parse(
  readFileSync("experimentos/story-facts/sample-240.json", "utf8"),
);
const labels240 = JSON.parse(
  readFileSync("experimentos/story-facts/labels-240.json", "utf8"),
);
const pos240 = new Set<number>(labels240.positive);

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

const STOP = new Set(
  "para como sobre entre este esta estos estas desde hasta contra durante tambien tras segun porque tiene fueron sido estaba estan habia pero mas menos muy solo unos unas todo toda todos todas otro otra otros otras donde cuando quien cual cuales mismo misma mismos mismas cada tras ante bajo cabe hacia mediante salvo sino aunque luego despues antes aqui alli esto esos esas aquel aquella".split(
    " ",
  ),
);

function tokenize(s: string): Set<string> {
  const out = new Set<string>();
  const matches = s.match(/[a-z]{4,}/g);
  if (!matches) return out;
  for (const w of matches) {
    if (!STOP.has(w)) out.add(w.slice(0, 6));
  }
  return out;
}

function charNgrams(s: string, n = 4): Set<string> {
  const clean = s.replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
  const out = new Set<string>();
  for (let i = 0; i <= clean.length - n; i++) out.add(clean.slice(i, i + n));
  return out;
}

function containment(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let shared = 0;
  for (const x of a) if (b.has(x)) shared++;
  return shared / Math.min(a.size, b.size);
}

function idfContainment(
  a: Set<string>,
  b: Set<string>,
  idf: Map<string, number>,
): number {
  if (!a.size || !b.size) return 0;
  let sharedW = 0,
    wA = 0,
    wB = 0;
  for (const x of a) {
    const w = idf.get(x) ?? 1;
    wA += w;
    if (b.has(x)) sharedW += w;
  }
  for (const x of b) wB += idf.get(x) ?? 1;
  return sharedW / Math.min(wA, wB);
}

// Parse numbers and tag whether each number is a significant quantitative figure
// (money or percentage) vs contextual (age, date, time, decree/address id).
function extractNumbers(raw: string) {
  const s = fold(raw);
  // Normalize Argentine thousands separators: 1.605 -> 1605, 1.407.651 -> 1407651
  const norm = s.replace(/\b(\d{1,3}(?:\.\d{3})+)\b/g, (m) =>
    m.replace(/\./g, ""),
  );
  const all: string[] = [];
  const quant: string[] = []; // percentages & money
  const re =
    /((?:us\$|u\$s|usd|\$)\s*)?(\d+(?:[.,]\d+)?)(?:\s*(%|por ciento|millones?|billones?|mil\b|anos?|hs?\b|horas?\b))?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(norm))) {
    const prefix = m[1]?.trim() ?? "";
    const numRaw = m[2].replace(",", ".");
    const numVal = Number(numRaw);
    const suffix = (m[3] ?? "").trim();
    if (!Number.isFinite(numVal)) continue;
    // Skip obvious years / decree numbers from quant
    const isAge = /^anos?$/.test(suffix);
    const isTime = /^(?:hs?|horas?)$/.test(suffix);
    const isPercent = suffix === "%" || suffix === "por ciento";
    const isMoney = prefix.length > 0;
    const isScaled = /^(?:millones?|billones?|mil)$/.test(suffix);
    const key = String(numVal);
    if (!isAge && !isTime) all.push(key);
    if (isPercent || isMoney || isScaled) {
      let val = numVal;
      if (/^millon/.test(suffix)) val *= 1e6;
      else if (/^billon/.test(suffix)) val *= 1e12;
      else if (/^mil$/.test(suffix)) val *= 1e3;
      const tag = isPercent ? "%" : isMoney ? "$" : "Q";
      quant.push(`${tag}:${val}`);
    }
  }
  return { all, quant };
}

function quantCompatible(a: string[], b: string[]): boolean {
  if (!a.length || !b.length) return true;
  // Require every shared tag type (%, $, Q) to have at least one close match (within 2% for rounding like 19.700 vs 19.797 or 32 vs 32.5).
  for (const tag of ["%", "$", "Q"]) {
    const va = a.filter((x) => x.startsWith(tag + ":")).map((x) => Number(x.slice(2)));
    const vb = b.filter((x) => x.startsWith(tag + ":")).map((x) => Number(x.slice(2)));
    if (!va.length || !vb.length) continue;
    const hasMatch = va.some((x) =>
      vb.some((y) => {
        if (x === y) return true;
        const denom = Math.max(Math.abs(x), Math.abs(y), 1);
        return Math.abs(x - y) / denom <= 0.025;
      }),
    );
    if (!hasMatch) return false;
  }
  return true;
}

// Detect incompatible decision stage (e.g. proposal/request/upcoming-vote vs ruling/approval)
function stageTag(s: string): "request" | "pending_vote" | "enacted" | "neutral" {
  // Pending vote/debate that hasn't happened yet
  if (/\b(?:votar[ae]|debatir[ae]|tratar[ae]|analizara|evaluara|podria)\b/.test(s)) {
    return "pending_vote";
  }
  // Request / demand (fiscalía pidió, defensa solicitó)
  if (/\b(?:pidio|solicito|reclamo|exigio|propuso|presento un proyecto|presentaron un proyecto)\b/.test(s) &&
      !/\b(?:prohibio|inhibio|ordeno|dispuso|aprobo|sanciono|condeno|rechazo|desestimo|confirmo)\b/.test(s)) {
    return "request";
  }
  // Enacted decision / outcome
  if (/\b(?:aprobo|sanciono|promulgo|dicto|ordeno|prohibio|inhibio|condeno|rechazo|desestimo|confirmo)\b/.test(s)) {
    return "enacted";
  }
  return "neutral";
}

function stagesConflict(a: ReturnType<typeof stageTag>, b: ReturnType<typeof stageTag>) {
  if (a === "pending_vote" && b === "enacted") return true;
  if (b === "pending_vote" && a === "enacted") return true;
  if (a === "request" && b === "enacted") return true;
  if (b === "request" && a === "enacted") return true;
  return false;
}

// General compound clause check (no Adorni-specific keys):
// Splits sentences on strong multi-clause separators to measure best sub-clause containment.
function clausesOf(s: string): string[] {
  const parts = s
    .split(/\s+(?:y (?:le |les |tambien )?|; |,\s*y\s+)/)
    .map((p) => p.trim())
    .filter((p) => p.length >= 20);
  return parts.length > 1 ? parts : [s];
}

// Court-order keys (same as baseline) for A/B comparison
function courtKeys(s: string): string[] {
  const keys: string[] = [];
  const order = s.split(/ y (?:pidio|habilito) | para (?:que |evitar )/)[0];
  if (!/\b(no|nego|levanto|revoco|pidio|solicito|rechazo)\b/.test(order)) {
    if (
      /\bprohib(?:io|icion|ieron|e)\b/.test(s) &&
      /\b(?:salir|salida|salgan?) de(?:l pais| la argentina)\b/.test(s)
    )
      keys.push("travel");
    if (
      /\binhib(?:io|icion|ieron|e|ir)\b.{0,30}\bbienes\b/.test(s) &&
      !/(impide|implica|significa|consiste)/.test(s)
    )
      keys.push("assets");
    if (/\bhabilit(?:o|aron) la feria judicial\b/.test(s)) keys.push("recess");
  }
  return keys;
}

type Opts = {
  name: string;
  hiCos: number;
  loCos: number;
  lexMin: number;
  lexSharedMin?: number;
  useIdf?: boolean;
  useCharNgram?: number; // threshold or 0
  tenseVeto: boolean;
  stageVeto: boolean;
  numMode: "all_disjoint" | "quant_only" | "ignore_age_time";
  negMode: "baseline" | "off";
  courtKeys: boolean;
  compoundClauseMatch?: number; // token containment threshold for sub-clause vs standalone
  linkage: "best" | "avg";
  groupVeto: boolean;
};

function makeGrouper(opts: Opts) {
  return function grouper<T extends Evidence>(input: T[]) {
    const filtered = input.filter((item) => !coverageNoise(item.text));
    // Precompute cluster IDF
    const df = new Map<string, number>();
    const pre = filtered.map((item) => {
      const s = fold(item.text);
      const words = tokenize(s);
      for (const w of words) df.set(w, (df.get(w) ?? 0) + 1);
      const nums = extractNumbers(item.text);
      const planned = /\b[a-zñ]+r(?:á|án)(?=\s|[.,])/u.test(item.text + " ");
      const stage = stageTag(s);
      const cgrams = opts.useCharNgram ? charNgrams(s, 4) : new Set<string>();
      const keys = opts.courtKeys ? courtKeys(s) : [];
      const clauses = opts.compoundClauseMatch
        ? clausesOf(s).map((c) => tokenize(c))
        : [];
      const neg = /\bno (?:fue|se|es|hubo|sera)\b/.test(s);
      return { item, s, words, nums, planned, stage, cgrams, keys, clauses, neg };
    });
    const N = Math.max(filtered.length, 1);
    const idf = new Map<string, number>();
    for (const [w, c] of df) idf.set(w, Math.log((N + 1) / (c + 0.5)) + 1);

    const expanded = pre.flatMap((p) => {
      const ks = p.keys.length ? p.keys : [""];
      return ks.map((key) => ({
        ...p,
        key,
        compound:
          p.keys.length > 1 || / y (?:pidio|habilito) /.test(p.s),
      }));
    });

    type ClaimItem = (typeof expanded)[number];

    function sim(a: ClaimItem, b: ClaimItem): number {
      if (opts.courtKeys && a.key !== b.key) return 0;
      if (a.s === b.s) return 1;
      if (opts.tenseVeto && a.planned !== b.planned) return -1;
      if (opts.stageVeto && stagesConflict(a.stage, b.stage)) return -1;
      if (opts.numMode === "all_disjoint") {
        const na = a.s.match(/\d+(?:[.,]\d+)?/g) ?? [];
        const nb = b.s.match(/\d+(?:[.,]\d+)?/g) ?? [];
        if (na.length && nb.length && !na.some((n) => nb.includes(n))) return -1;
      } else if (opts.numMode === "ignore_age_time") {
        if (
          a.nums.all.length &&
          b.nums.all.length &&
          !a.nums.all.some((n) => b.nums.all.includes(n))
        )
          return -1;
      } else {
        if (!quantCompatible(a.nums.quant, b.nums.quant)) return -1;
      }
      if (opts.negMode === "baseline" && !a.key && a.neg !== b.neg) return -1;
      if (opts.courtKeys && a.key) return 1;
      if (!a.item.vector || !b.item.vector) return 0;
      const cos = dotQuantized(a.item.vector, b.item.vector);
      if (cos >= opts.hiCos) return cos;
      if (opts.compoundClauseMatch && cos >= 0.55) {
        for (const ca of a.clauses) {
          for (const cb of b.clauses) {
            if (ca.size >= 3 && cb.size >= 3) {
              const sc = opts.useIdf
                ? idfContainment(ca, cb, idf)
                : containment(ca, cb);
              if (sc >= opts.compoundClauseMatch) return Math.max(cos, 0.72);
            }
          }
        }
      }
      if (cos < opts.loCos) return 0;
      const lex = opts.useIdf
        ? idfContainment(a.words, b.words, idf)
        : containment(a.words, b.words);
      let shared = 0;
      for (const w of a.words) if (b.words.has(w)) shared++;
      if (shared >= (opts.lexSharedMin ?? 2) && lex >= opts.lexMin) return cos;
      if (opts.useCharNgram && containment(a.cgrams, b.cgrams) >= opts.useCharNgram) {
        return cos;
      }
      return 0;
    }

    const groups: ClaimItem[][] = [];
    for (const c of expanded) {
      let best = 0;
      let target: ClaimItem[] | undefined;
      for (const group of groups) {
        let sum = 0;
        let max = 0;
        let veto = false;
        for (const prev of group) {
          if (prev.item.id === c.item.id) {
            veto = true;
            break;
          }
          const s = sim(c, prev);
          if (opts.groupVeto && s < 0) {
            veto = true;
            break;
          }
          if (s > 0) {
            max = Math.max(max, s);
            sum += s;
          }
        }
        if (veto || max === 0) continue;
        const score = opts.linkage === "avg" ? sum / group.length : max;
        if (score > best) {
          best = score;
          target = group;
        }
      }
      if (target) target.push(c);
      else groups.push([c]);
    }
    return groups.map((group) => {
      const rep = group.reduce((a, b) =>
        a.compound !== b.compound
          ? a.compound
            ? b
            : a
          : a.s.length >= b.s.length
            ? a
            : b,
      );
      return { key: rep.key, text: rep.item.text, items: group.map((c) => c.item) };
    });
  };
}

function scoreSet(pairs: { yes: boolean; pred: boolean }[]) {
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
  const P = tp + fp ? (tp / (tp + fp)) * 100 : 0;
  const R = tp + fn ? (tp / (tp + fn)) * 100 : 0;
  const F1 = P + R ? (2 * P * R) / (P + R) : 0;
  return { P: +P.toFixed(1), R: +R.toFixed(1), F1: +F1.toFixed(1), tp, fp, fn };
}

function run(name: string, grouper: typeof baselineGroupFacts) {
  const groupsByCluster = new Map<number, { rows: number[] }[]>();
  for (const { n, members, metrics } of clusters) {
    if (metrics.independent_outlet_count < 2) continue;
    const input = members.flatMap((m: any) =>
      m.c.rows.map((i: number) => ({ ...facts[i], i })),
    );
    const gs = grouper(input);
    groupsByCluster.set(
      n,
      gs.map((g: any) => ({ rows: g.items.map((x: any) => x.i) })),
    );
  }
  const pred = (c: number, a: number, b: number) =>
    (groupsByCluster.get(c) ?? []).some(
      (g) => g.rows.includes(a) && g.rows.includes(b),
    );
  const dev = scoreSet(
    sample240
      .filter((p: any) => p.split === "dev")
      .map((p: any) => ({ yes: pos240.has(p.sid), pred: pred(p.cluster, p.rowA, p.rowB) })),
  );
  const held = scoreSet(
    sample240
      .filter((p: any) => p.split === "heldout")
      .map((p: any) => ({ yes: pos240.has(p.sid), pred: pred(p.cluster, p.rowA, p.rowB) })),
  );
  const s84 = scoreSet(
    sample84.map((p: any) => {
      const a = rowOf.get(`${p.a}:${p.ka}`)!;
      const b = rowOf.get(`${p.b}:${p.kb}`)!;
      const cIdx = clusters.findIndex((cl: any) =>
        cl.members.some((m: any) => m.c.article_id === p.a),
      );
      return { yes: pos84.has(p.sid), pred: pred(cIdx, a, b) };
    }),
  );
  const travelRows = [3078, 3184, 3247, 3300, 3332, 3342, 3383, 3440, 3475, 3485, 3698, 3734];
  const tg = (groupsByCluster.get(574) ?? [])
    .map((g) => g.rows.filter((r) => travelRows.includes(r)))
    .filter((r) => r.length > 0);
  const maxTg = Math.max(0, ...tg.map((g) => g.length));
  console.log(
    `${name.padEnd(30)} | dev ${dev.P}/${dev.R}/${dev.F1} (${dev.fp}fp) | held ${held.P}/${held.R}/${held.F1} (${held.fp}fp) | s84 ${s84.P}/${s84.R}/${s84.F1} (${s84.fp}fp) | trv ${maxTg}/12 (${tg.length}g)`,
  );
}

console.log("Option                         | dev P/R/F1          | held P/R/F1         | s84 P/R/F1          | Adorni");
console.log("-".repeat(108));
run("0. baseline", baselineGroupFacts);

const configs: Opts[] = [
  { name: "1. stage+quant (keep .84/.70)", hiCos: 0.84, loCos: 0.70, lexMin: 0.35, tenseVeto: false, stageVeto: true, numMode: "quant_only", negMode: "off", courtKeys: true, linkage: "best", groupVeto: true },
  { name: "2. +hi=.80 lo=.70 lex=.35", hiCos: 0.80, loCos: 0.70, lexMin: 0.35, tenseVeto: false, stageVeto: true, numMode: "quant_only", negMode: "off", courtKeys: true, linkage: "best", groupVeto: true },
  { name: "3. +hi=.78 lo=.68 lex=.35", hiCos: 0.78, loCos: 0.68, lexMin: 0.35, tenseVeto: false, stageVeto: true, numMode: "quant_only", negMode: "off", courtKeys: true, linkage: "best", groupVeto: true },
  { name: "4. +hi=.80 lo=.68 lex=.30", hiCos: 0.80, loCos: 0.68, lexMin: 0.30, tenseVeto: false, stageVeto: true, numMode: "quant_only", negMode: "off", courtKeys: true, linkage: "best", groupVeto: true },
  { name: "5. +IDF hi=.80 lo=.68 lex=.30", hiCos: 0.80, loCos: 0.68, lexMin: 0.30, useIdf: true, tenseVeto: false, stageVeto: true, numMode: "quant_only", negMode: "off", courtKeys: true, linkage: "best", groupVeto: true },
  { name: "6. +IDF hi=.78 lo=.65 lex=.35", hiCos: 0.78, loCos: 0.65, lexMin: 0.35, useIdf: true, tenseVeto: false, stageVeto: true, numMode: "quant_only", negMode: "off", courtKeys: true, linkage: "best", groupVeto: true },
  { name: "7. +IDF+ngram.45 hi=.80 lo=.65", hiCos: 0.80, loCos: 0.65, lexMin: 0.35, useIdf: true, useCharNgram: 0.45, tenseVeto: false, stageVeto: true, numMode: "quant_only", negMode: "off", courtKeys: true, linkage: "best", groupVeto: true },
  { name: "8. no-court hi=.78 lo=.65 IDF", hiCos: 0.78, loCos: 0.65, lexMin: 0.35, useIdf: true, tenseVeto: false, stageVeto: true, numMode: "quant_only", negMode: "off", courtKeys: false, linkage: "best", groupVeto: true },
  { name: "9. no-court+clause.70 hi=.78", hiCos: 0.78, loCos: 0.65, lexMin: 0.35, useIdf: true, tenseVeto: false, stageVeto: true, numMode: "quant_only", negMode: "off", courtKeys: false, compoundClauseMatch: 0.70, linkage: "best", groupVeto: true },
  { name: "10. no-court+clause.65 hi=.78", hiCos: 0.78, loCos: 0.65, lexMin: 0.35, useIdf: true, tenseVeto: false, stageVeto: true, numMode: "quant_only", negMode: "off", courtKeys: false, compoundClauseMatch: 0.65, linkage: "best", groupVeto: true },
  { name: "11. avg-link hi=.78 lo=.65 IDF", hiCos: 0.78, loCos: 0.65, lexMin: 0.35, useIdf: true, tenseVeto: false, stageVeto: true, numMode: "quant_only", negMode: "off", courtKeys: true, linkage: "avg", groupVeto: true },
  { name: "12. ignore-age hi=.78 lo=.65 IDF", hiCos: 0.78, loCos: 0.65, lexMin: 0.35, useIdf: true, tenseVeto: false, stageVeto: true, numMode: "ignore_age_time", negMode: "off", courtKeys: true, linkage: "best", groupVeto: true },
  { name: "13. hi=.80 lo=.68 IDF.35 court", hiCos: 0.80, loCos: 0.68, lexMin: 0.35, useIdf: true, tenseVeto: false, stageVeto: true, numMode: "quant_only", negMode: "off", courtKeys: true, linkage: "best", groupVeto: true },
  { name: "14. hi=.77 lo=.68 IDF.40 court", hiCos: 0.77, loCos: 0.68, lexMin: 0.40, useIdf: true, tenseVeto: false, stageVeto: true, numMode: "quant_only", negMode: "off", courtKeys: true, linkage: "best", groupVeto: true },
  { name: "15. hi=.76 lo=.65 IDF.45 court", hiCos: 0.76, loCos: 0.65, lexMin: 0.45, useIdf: true, tenseVeto: false, stageVeto: true, numMode: "quant_only", negMode: "off", courtKeys: true, linkage: "best", groupVeto: true },
  { name: "16. hi=.78 lo=.68 IDF.38 nocourt", hiCos: 0.78, loCos: 0.68, lexMin: 0.38, useIdf: true, tenseVeto: false, stageVeto: true, numMode: "quant_only", negMode: "off", courtKeys: false, compoundClauseMatch: 0.70, linkage: "best", groupVeto: true },
];

for (const cfg of configs) run(cfg.name, makeGrouper(cfg));

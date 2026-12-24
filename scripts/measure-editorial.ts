// Offline paired comparison. Never sends source text or requests inference.
// Use only after replaying the saved evaluation with scripts/evaluate.ts.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  copied,
  prepareEvidence,
  type SourceArticle,
} from "../src/prompts/evidence";
import type { Edition } from "../src/prompts/neutral-synthesis";

const directory = process.argv[2];
if (!directory)
  throw Error("Usage: tsx scripts/measure-editorial.ts <corpus capture>");
const root = "experimentos/sintesis-astra";
function read<T>(file: string): T {
  return JSON.parse(readFileSync(file, "utf8"));
}
function lines<T>(file: string): T[] {
  return readFileSync(file, "utf8")
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((row) => JSON.parse(row));
}
const cases = new Set(
  lines<{ caso: string }>(join(root, "piloto-fase1/llamadas.jsonl")).map(
    (a) => a.caso,
  ),
);
const { articles } = read<{
  articles: (SourceArticle & { cluster_id: string })[];
}>(join(root, "prod-clusters-3plus.json"));
const baseline = read<
  {
    archivo: string;
    caso: string;
    intento: number;
    ms: number;
    razon: string;
  }[]
>(join(root, "medicion-sintesis/evaluacion.json")).filter(
  (a) => a.archivo.startsWith("70b-") && a.intento === 0 && cases.has(a.caso),
);
if (
  cases.size !== 16 ||
  baseline.length !== 16 ||
  new Set(baseline.map((a) => a.caso)).size !== 16
)
  throw Error("Incomplete baseline");
const rows = baseline.map((b) => {
  const notes = articles.filter((a) => a.cluster_id.startsWith(b.caso));
  const capture = join(directory, b.caso + ".json");
  const { edition, reason, retries } = read<{
    edition?: Edition;
    reason?: string;
    retries: string[];
  }>(capture);
  const calls = lines<{ ms: number; usage?: { neurons?: number } }>(
    capture + "l",
  );
  const data = prepareEvidence(notes);
  const text = edition
    ? [
        edition.headline,
        ...edition.sharedFacts.map((f) => f.text),
        ...edition.attributedClaims.map((v) => v.claim),
      ]
    : [];
  return {
    id: b.caso,
    articles: notes.length,
    base: b.razon,
    baseMs: b.ms,
    decision: reason ?? "OK",
    ms: calls.reduce((total, c) => total + c.ms, 0),
    calls: calls.length,
    neurons: calls.reduce((total, c) => total + (c.usage?.neurons ?? 0), 0),
    repairs: retries.length,
    covered: edition?.articles.length ?? 0,
    facts: edition?.sharedFacts.length ?? 0,
    claims: edition?.attributedClaims.length ?? 0,
    overlap12: text.filter((sentence) => copied(sentence, data, 12)).length,
  };
});
const total = (
  key:
    | "articles"
    | "calls"
    | "neurons"
    | "repairs"
    | "covered"
    | "facts"
    | "claims"
    | "overlap12",
) => rows.reduce((sum, r) => sum + r[key], 0);
if (total("articles") !== 103) throw Error("Unexpected number of articles");
function latency(key: "baseMs" | "ms") {
  const values = rows.map((r) => r[key]).sort((a, b) => a - b);
  return {
    p50: (values[7] + values[8]) / 2,
    max: values.at(-1),
    over45s: values.filter((t) => t > 45000).length,
  };
}
console.log(
  JSON.stringify(
    {
      cases: rows.length,
      articles: total("articles"),
      baseline: {
        accepted: rows.filter((r) => r.base === "OK").length,
        latency: latency("baseMs"),
      },
      candidate: {
        accepted: rows.filter((r) => r.decision === "OK").length,
        latency: latency("ms"),
        calls: total("calls"),
        neurons: total("neurons"),
        repairs: total("repairs"),
        covered: total("covered"),
        facts: total("facts"),
        claims: total("claims"),
        overlap12: total("overlap12"),
      },
      rows,
    },
    null,
    2,
  ),
);

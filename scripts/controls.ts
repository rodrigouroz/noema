import { readFileSync } from "node:fs";
import {
  prepareEvidence,
  type SourceArticle,
  type Passage,
} from "../src/prompts/evidence";
import {
  validateNarrative,
  synthesisReason,
  type Draft,
} from "../src/prompts/neutral-synthesis";

// Frozen pilot, adjudicated in experimentos/sintesis-astra/ARBITRAJE-kai.md.
// Use the original note and fragment boundaries. Do not repair the citations
// or generate the missing outlet analyses just to make an old output pass.
const root = "experimentos/sintesis-astra/";
const read = (file: string) => JSON.parse(readFileSync(root + file, "utf8"));
const severe = new Set([
  2, 3, 7, 9, 10, 22, 24, 36, 41, 45, 48, 50, 51, 52, 58,
]);
type Reference = { nota: number; fragmento: number };
type Original = {
  titular: string;
  hechos: { texto: string; referencias: Reference[] }[];
  versiones: (Reference & { texto: string; vocero: string })[];
};
type Input = {
  mapa: { id: string }[];
  notas: { nota: number; medio: string; fragmentos: Record<string, string> }[];
};
export function controls(all = false) {
  const known = read("prod-clusters-3plus.json").articles as SourceArticle[];
  const inputs = read("piloto-fase1/entradas.json") as Record<string, Input>;
  const plan = read("piloto-fase1/plan.json") as { n: number; caso: string }[];
  return plan
    .filter(({ n }) => all || n === 5 || severe.has(n))
    .map(({ n, caso }) => {
      const key = String(n).padStart(2, "0");
      const data = read("piloto-fase1/crudos/" + key + ".txt");
      const raw = data.result.choices[0].message.content;
      const original = JSON.parse(
        raw.replace(/^\s*\x60\x60\x60(?:json)?|\x60\x60\x60\s*$/g, ""),
      ) as Original;
      const { notas, mapa } = inputs[caso];
      const articles = mapa.map(({ id }) => known.find((a) => a.id === id)!);
      const input = prepareEvidence(articles);
      input.passages = [];
      const refs = new Map<string, number>();
      for (const note of notas) {
        for (const [index, text] of Object.entries(note.fragmentos)) {
          const field: Passage["field"] = index === "1" ? "título" : "extracto";
          const id = input.passages.length + 1;
          input.passages.push({ id, note: note.nota, field, text });
          refs.set(note.nota + "." + index, id);
        }
      }
      const ref = (r: Reference) => refs.get(r.nota + "." + r.fragmento) ?? 0;
      const draft: Draft = {
        titular: original.titular,
        hechos: (original.hechos ?? []).map((h) => ({
          texto: h.texto,
          pasajes: (h.referencias ?? []).map(ref),
        })),
        versiones: (original.versiones ?? []).map((v) => {
          const label = notas[v.nota - 1]?.medio;
          const vocero =
            v.vocero?.toLowerCase() === label ? "" : (v.vocero ?? "");
          return {
            tipo: vocero ? "declaracion" : "dato",
            texto: v.texto,
            pasaje: ref(v),
            vocero,
          };
        }),
        enfoques: [],
      };
      let failure: string | undefined;
      try {
        validateNarrative(draft, input);
      } catch (e) {
        failure = synthesisReason(e);
      }
      return {
        id: "control-" + key,
        articles,
        control: { draft, input, failure, severe: severe.has(n) },
      };
    });
}

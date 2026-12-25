import { normalize, passage, type Evidence } from "../../src/prompts/evidence";
import { structured, type Ledger, type GenerateB } from "./structured";
const escape = (str: string) => str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const outletTag = (n: string) => normalize(n).replace(/[^\p{L}\p{N}]/gu, "");
export const mentions = (text: string, medium: string) =>
  medium.length <= 4
    ? new RegExp(
        "(?<![\\p{L}\\p{N}])" + escape(medium) + "(?![\\p{L}\\p{N}])",
        "iu",
      ).test(text)
    : outletTag(text).includes(outletTag(medium));
const key = (s: string) =>
  normalize(s)
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
const proper = (s: string): string[] =>
  s.match(/(?<!\p{L})(?:\p{Lu}{2,}|\p{Lu}\p{Ll}{2,})(?!\p{L})/gu) ?? [];
const omit =
  /^(?:los|las|unos|unas|una|con|del|por|para|sus|sin|entre|que|desde|hasta|pese|quien|habia|sobre|como|tras|segun|ante|esta|este|otra|otro|luego|durante|cuando|hacia|aunque|eso|asi|donde|mientras|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|mas|menos)$/;
function coreAnchors(text: string, ev: Evidence, mode: Mode) {
  // Explicit legacy mode reproduces the historical rejection when a name contains "ars".
  const currency =
    mode === "phase1"
      ? /(?:US\$|U\$S|USD|ARS|€)/giu
      : /(?<!\p{L})(?:US\$|U\$S|USD|ARS|€)(?!\p{L})/giu;
  const possible = proper(text.replace(currency, ""));
  // Si la primera palabra también figura como nombre dentro de un pasaje, cuenta como entidad.
  const candidates = possible.filter(
    (w) =>
      !omit.test(key(w)) &&
      (!text.startsWith(w) ||
        w.toUpperCase() === w ||
        ev.passages.some((p) => proper(p.text.slice(1)).includes(w))),
  );
  const anchors = new Set(candidates.map(key));
  for (const a of key(text).match(
    /\b(?:ultim[oas]*|primer[oa]?s?|unico|unica|definitiv[ao]|presunt[ao]s?)\b/g,
  ) ?? [])
    anchors.add(a);
  return [...anchors];
}
const has = (s: string, a: string) => {
  const words = key(s).split(" ");
  if (words.includes(a)) return true;
  return false;
};
export function verifyAttribution(
  text: string,
  sources: string[],
  cited: string,
) {
  const lines = key(text);
  for (const name of sources) {
    if (!mentions(text, name)) continue;
    const label = key(name);
    const via = new RegExp(
      "\\b(?:(?:aseguro|informo|dijo|confirmo|declaro|afirmo|explico|anticipo|revelo|senal[oó]|anuncio|conto|asegura|dice|declara|explica|revela|declaraciones) a|(?:dialogo|entrevista|conversacion|comunicacion|hablo|converso) (?:con|a|en)) (?:el |la |al )?" +
        escape(label) +
        "\\b",
    );
    if (via.test(lines) && !via.test(key(cited)))
      return "Se atribuye un contacto directo sin respaldo con " + name;
  }
}
export type Mode = "current" | "phase1" | "selection";
export async function evaluate(
  ev: Evidence,
  generate: GenerateB,
  mode: Mode = "current",
) {
  return finalize(
    await structured(ev, generate, mode === "selection"),
    ev,
    mode,
  );
}
export function finalize(result: Ledger, ev: Evidence, mode: Mode = "current") {
  if (!("edition" in result)) return result;
  const edition = structuredClone(result.edition);
  const core = edition.facts[0],
    checks: Record<string, unknown>[] = [];
  const reject = (reason: string) => {
    const { edition, ...data } = result;
    return { ...data, original: edition, checks, reason };
  };
  const anchors = coreAnchors(core.text, ev, mode);
  const sources = edition.media.map((m) => m.name);
  const keep = [];
  for (const group of core.support) {
    const missing = anchors.filter(
      (a) => !has(group.map((p) => p.quote).join(" "), a),
    );
    if (!missing.length) {
      keep.push(group);
      continue;
    }
    const same = ev.passages.filter(
      (p) =>
        p.note === group[0].note &&
        group.some((q) => Math.abs(q.id - p.id) <= 1) &&
        !group.some((q) => q.id === p.id),
    );
    const beside = same.find(
      (p) =>
        missing.every((a) => has(p.text, a)) &&
        key(core.text)
          .split(" ")
          .filter((x) => x.length >= 4 && has(p.text, x)).length >= 2,
    );
    // Selection must never append a citation after the semantic check.
    if (mode !== "selection" && beside && group.length < 3) {
      const p = passage(ev, beside.id);
      keep.push([
        ...group,
        { ...group[0], id: p.id, field: p.field, quote: p.text },
      ]);
      checks.push({
        type: "antecedente literal contiguo",
        missing,
        passage: p.id,
        note: p.note,
      });
    } else
      checks.push({ type: "respaldo omitido", missing, note: group[0].note });
  }
  if (keep.length < 2)
    return reject("Núcleo con nombre o alcance sin dos respaldos explícitos");
  if (core.kind === "version" && keep.length < core.support.length)
    return reject("Declaración sin todas las coberturas identificadas");
  core.support = keep;
  for (const f of edition.facts) {
    const excerpt = f.support
      .flat()
      .map((p) => p.quote)
      .join(" ");
    const issue = verifyAttribution(f.text, sources, excerpt);
    if (issue) return reject(issue);
  }
  if (mode === "selection") {
    for (const m of edition.media) {
      if (!m.focus) continue;
      const error = verifyAttribution(
        m.focus,
        sources,
        m.evidence.map((e) => e.quote).join(" "),
      );
      if (error) {
        checks.push({ type: "enfoque omitido", source: m.name, reason: error });
        m.focus = null;
        m.evidence = [];
      }
    }
    if (edition.media.filter((m) => m.focus).length < 2)
      return reject("Faltan enfoques con atribución verificada");
  }
  return { ...result, edition, checks };
}

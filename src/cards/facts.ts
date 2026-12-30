import { dotQuantized } from "../shadow-cluster/vectors";
import { fold } from "./search";

export type Evidence = { text: string; vector?: Uint8Array; id: string };

export function coverageNoise(text: string) {
  return /^(?:la (?:medida|noticia|informacion)|el (?:hecho|caso)) (?:fue|ha sido) (?:informad[ao]|publicad[ao]|difundid[ao]) por (?:el (?:medio|diario) )?[\w .áéíóúñ/]+$/i.test(
    fold(text),
  );
}

const stop = new Set(
  "para como sobre entre este esta estos estas desde hasta contra durante tambien tras segun porque tiene fueron sido estaba estan habia pero mas menos muy solo unos unas todo toda todos todas otro otra otros otras donde cuando quien cual cuales mismo misma mismos mismas cada ante bajo cabe hacia mediante salvo sino aunque luego despues antes aqui alli esto esos esas aquel aquella".split(
    " ",
  ),
);

type Quant = { tag: "%" | "$" | "Q"; value: number };

// Extract money, percentage, and scaled figures (ignoring ages, dates, times,
// street numbers, and decree IDs) after normalizing Argentine thousands dots.
function extractQuant(s: string): Quant[] {
  const norm = s.replace(/\b(\d{1,3}(?:\.\d{3})+)\b/g, (m) =>
    m.replace(/\./g, ""),
  );
  const out: Quant[] = [];
  const re =
    /((?:us\$|u\$s|usd|\$)\s*)?(\d+(?:[.,]\d+)?)(?:\s*(%|por ciento|millones?|billones?|mil\b|anos?|hs?\b|horas?\b))?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(norm))) {
    const prefix = m[1]?.trim() ?? "";
    const numVal = Number(m[2].replace(",", "."));
    const suffix = (m[3] ?? "").trim();
    if (!Number.isFinite(numVal)) continue;
    const isPercent = suffix === "%" || suffix === "por ciento";
    const isMoney = prefix.length > 0;
    const isScaled = /^(?:millones?|billones?|mil)$/.test(suffix);
    if (!isPercent && !isMoney && !isScaled) continue;
    let value = numVal;
    if (/^millon/.test(suffix)) value *= 1e6;
    else if (/^billon/.test(suffix)) value *= 1e12;
    else if (/^mil$/.test(suffix)) value *= 1e3;
    out.push({ tag: isPercent ? "%" : isMoney ? "$" : "Q", value });
  }
  return out;
}

function quantCompatible(a: Quant[], b: Quant[]) {
  if (!a.length || !b.length) return true;
  for (const tag of ["%", "$", "Q"] as const) {
    const va = a.filter((x) => x.tag === tag).map((x) => x.value);
    const vb = b.filter((x) => x.tag === tag).map((x) => x.value);
    if (!va.length || !vb.length) continue;
    const matched = va.some((x) =>
      vb.some((y) => {
        if (x === y) return true;
        const denom = Math.max(Math.abs(x), Math.abs(y), 1);
        return Math.abs(x - y) / denom <= 0.025;
      }),
    );
    if (!matched) return false;
  }
  return true;
}

// Distinguish mutually incompatible decision stages without splitting future vs
// present/past wording of the same scheduled event (e.g. recibirá vs se reúne).
type Stage = "request" | "pending_vote" | "enacted" | "neutral";
function stageTag(s: string): Stage {
  if (/\b(?:votar[ae]|debatir[ae]|tratar[ae]|analizara|evaluara|podria)\b/.test(s))
    return "pending_vote";
  const enacted =
    /\b(?:aprobo|sanciono|promulgo|dicto|ordeno|prohibio|inhibio|condeno|rechazo|desestimo|confirmo)\b/.test(
      s,
    );
  if (
    !enacted &&
    /\b(?:pidio|solicito|reclamo|exigio|propuso|presento un proyecto|presentaron un proyecto)\b/.test(
      s,
    )
  )
    return "request";
  return enacted ? "enacted" : "neutral";
}

function stagesConflict(a: Stage, b: Stage) {
  return (
    (a === "enacted" && (b === "pending_vote" || b === "request")) ||
    (b === "enacted" && (a === "pending_vote" || a === "request"))
  );
}

// A single bullet can report two independent court orders. Give each
// corroboration separately, preferring a standalone version for display.
function claims<T extends Evidence>(item: T) {
  const s = fold(item.text);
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
  const words = new Set(
    s
      .match(/[a-z]{4,}/g)
      ?.filter((w) => !stop.has(w))
      .map((w) => w.slice(0, 6)),
  );
  const quant = extractQuant(s);
  const stage = stageTag(s);
  return (keys.length ? keys : [""]).map((key) => ({
    item,
    key,
    s,
    words,
    quant,
    stage,
    compound: keys.length > 1 || / y (?:pidio|habilito) /.test(s),
  }));
}

type Claim = ReturnType<typeof claims>[number];
function similarity(a: Claim, b: Claim) {
  if (a.key !== b.key) return 0;
  if (a.s === b.s) return 1;
  if (stagesConflict(a.stage, b.stage)) return -1;
  if (!quantCompatible(a.quant, b.quant)) return -1;
  if (a.key) return 1;
  if (!a.item.vector || !b.item.vector) return 0;
  const cos = dotQuantized(a.item.vector, b.item.vector);
  if (cos >= 0.8) return cos;
  if (cos < 0.68) return 0;
  let shared = 0;
  for (const w of a.words) if (b.words.has(w)) shared++;
  return shared >= 2 && shared >= 0.3 * Math.min(a.words.size, b.words.size)
    ? cos
    : 0;
}

export function groupFacts<T extends Evidence>(input: T[]) {
  const groups: ReturnType<typeof claims<T>>[] = [];
  for (const item of input) {
    if (coverageNoise(item.text)) continue;
    for (const c of claims(item)) {
      let best = 0,
        target: (typeof groups)[number] | undefined;
      for (const group of groups) {
        // Link to the best paraphrase, but veto incompatible details anywhere in the group.
        let score = 0;
        for (const prev of group) {
          const s = similarity(c, prev);
          if (s < 0 || prev.item.id === item.id) {
            score = 0;
            break;
          }
          score = Math.max(score, s);
        }
        if (score > best) {
          best = score;
          target = group;
        }
      }
      if (target) target.push(c);
      else groups.push([c]);
    }
  }
  return groups.map((group) => {
    const representative = group.reduce((a, b) =>
      a.compound !== b.compound
        ? a.compound
          ? b
          : a
        : a.s.length >= b.s.length
          ? a
          : b,
    );
    return {
      key: representative.key,
      text: representative.item.text,
      items: group.map((c) => c.item),
    };
  });
}

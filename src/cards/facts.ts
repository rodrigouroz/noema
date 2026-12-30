import { dotQuantized } from "../shadow-cluster/vectors";
import { fold } from "./search";

export type Evidence = { text: string; vector?: Uint8Array; id: string };

export function coverageNoise(text: string) {
  return /^(?:la (?:medida|noticia|informacion)|el (?:hecho|caso)) (?:fue|ha sido) (?:informad[ao]|publicad[ao]|difundid[ao]) por (?:el (?:medio|diario) )?[\w .áéíóúñ/]+$/i.test(
    fold(text),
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
  // Avoid treating a future plan as corroboration of a completed action.
  const planned = /\b[a-zñ]+r(?:á|án)(?=\s|[.,])/u.test(item.text + " ");
  const words = new Set(
    s
      .match(/[a-z]{4,}/g)
      ?.filter((w) => !stop.has(w))
      .map((w) => w.slice(0, 6)),
  );
  const numbers: string[] = s.match(/\d+(?:[.,]\d+)?/g) ?? [];
  return (keys.length ? keys : [""]).map((key) => ({
    item,
    key,
    s,
    words,
    numbers,
    planned,
    compound: keys.length > 1 || / y (?:pidio|habilito) /.test(s),
  }));
}
const stop = new Set(
  "para como sobre entre este esta estos desde hasta contra durante tambien tras segun porque tiene fueron".split(
    " ",
  ),
);
type Claim = ReturnType<typeof claims>[number];
function similarity(a: Claim, b: Claim) {
  if (a.key !== b.key) return 0;
  if (a.s === b.s) return 1;
  if (a.planned !== b.planned) return -1;

  if (
    a.numbers.length &&
    b.numbers.length &&
    !a.numbers.some((n) => b.numbers.includes(n))
  )
    return -1;
  if (
    !a.key &&
    /\bno (?:fue|se|es|hubo|sera)\b/.test(a.s) !==
      /\bno (?:fue|se|es|hubo|sera)\b/.test(b.s)
  )
    return -1;
  if (a.key) return 1;
  if (!a.item.vector || !b.item.vector) return 0;
  const cos = dotQuantized(a.item.vector, b.item.vector);
  if (cos < 0.7) return 0;
  let shared = 0;
  for (const w of a.words) if (b.words.has(w)) shared++;
  return cos >= 0.84 ||
    (shared >= 2 && shared >= 0.35 * Math.min(a.words.size, b.words.size))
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

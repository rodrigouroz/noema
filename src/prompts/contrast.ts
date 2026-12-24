import {
  type Evidence,
  EvidenceError,
  normalize,
  passage,
  quantityLimit,
} from "./evidence";

// A difference is a reason to attribute both reports, never proof of a
// contradiction. The event, time and units must be assessed separately.
const counts = [
  "cero",
  "uno",
  "dos",
  "tres",
  "cuatro",
  "cinco",
  "seis",
  "siete",
  "ocho",
  "nueve",
  "diez",
  "once",
  "doce",
  "trece",
  "catorce",
  "quince",
  "dieciseis",
  "diecisiete",
  "dieciocho",
  "diecinueve",
  "veinte",
];
const countPattern = new RegExp(
  "\\b(" +
    counts.join("|") +
    "|un|una|\\d+)\\s+(?:personas?\\s+)?(herid[ao]s?|fallecid[ao]s?|muert[ao]s?|detenid[ao]s?|desaparecid[ao]s?|victimas?|lesionad[ao]s?|despedid[ao]s?|votos?|escanos?|bancas?|diputad[ao]s?|senador[ae]s?|hospitalizad[ao]s?|evacuad[ao]s?)\\b",
  "g",
);
function labels(text: string) {
  const found: { key: string; value: string; words: string; limit?: string }[] =
    [];
  const normalized = normalize(text);
  for (const match of normalized.matchAll(countPattern)) {
    const [words, count, unit] = match;
    const limit = quantityLimit(normalized.slice(0, match.index));
    const value = String(
      /^\d+$/.test(count)
        ? Number(count)
        : /^(?:un|una)$/.test(count)
          ? 1
          : counts.indexOf(count),
    );
    found.push({
      key: "count:" + unit.replace(/[oa]s?$/, "").replace(/s$/, ""),
      value,
      words,
      limit,
    });
  }
  // Match calendar differences only on a shared event noun close to
  // a month, such as "la votación ... en mayo". The year and time of
  // the forecast can still differ, so attribute both without adjudicating.
  for (const m of normalized.matchAll(
    /\b(?:en|para) (enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre)\b/g,
  )) {
    const before = normalized.slice(0, m.index).trim();
    const event = [...before.matchAll(/\b(?:el|la|su|una?) ([a-z]{4,})\b/g)].at(
      -1,
    );
    if (!event || before.slice(event.index).split(/\s+/).length > 6) continue;
    found.push({
      key: "month:" + event[1],
      value: m[1],
      words: before.slice(event.index) + " " + m[0],
    });
  }
  // Parallel named lists are common in coverage of causes, places or parties.
  // Detect A + B vs A + C without inventing either missing side.
  for (const [words, head, other] of text.matchAll(
    /(?<!\p{L})(\p{Lu}\p{Ll}{2,})\s+(?:y|e)\s+(?:(?:el|la|los|las)\s+)?(\p{Lu}\p{Ll}{2,})(?!\p{L})/gu,
  )) {
    found.push({
      key: "list:" + normalize(head),
      value: normalize(other),
      words,
    });
  }
  return found;
}
// Two non-exhaustive lists can both be true. The same holds for a
// qualified count and a different estimate. Attribute the observations
// without presenting the difference as a proven contradiction.
export function uncertainDifference(a: string, b: string) {
  const right = labels(b);
  return labels(a).some((left) =>
    right.some(
      (r) =>
        r.key === left.key &&
        r.value !== left.value &&
        (left.key.startsWith("month:") ||
          left.limit ||
          r.limit ||
          (left.key.startsWith("list:") &&
            !/\b(solo|unicamente|exclusivamente|no|excepto)\b/.test(
              normalize(a + " " + b),
            ))),
    ),
  );
}

// Keep the counted object attached to its number, including when a
// cardinal is spelled out. A lower bound cannot become an exact count.
export function checkCounts(text: string, source: string, id: number) {
  const from = labels(source);
  for (const l of labels(text)) {
    if (!l.key.startsWith("count:")) continue;
    if (
      !from.some(
        (s) => s.key === l.key && s.value === l.value && s.limit === l.limit,
      )
    )
      throw new EvidenceError("Unsupported quantity or limit #" + id);
  }
}

export function contrasts(input: Evidence) {
  const byKey = new Map<
    string,
    {
      note: number;
      origin: number;
      source: string;
      id: number;
      words: string;
      value: string;
    }[]
  >();
  for (const p of input.passages) {
    if (p.field !== "título") continue;
    const n = input.notes[p.note - 1];
    for (const l of labels(p.text)) {
      const group = byKey.get(l.key) ?? [];
      group.push({
        note: p.note,
        origin: n.origin,
        source: n.source,
        id: p.id,
        words: l.words,
        value: l.value,
      });
      byKey.set(l.key, group);
    }
  }
  return [...byKey].flatMap(([key, sides]) => {
    // A wire update is still worth attributing. Independence is mandatory for
    // corroborating a fact, not for disclosing a difference between outlets.
    return sides.some((a) =>
      sides.some((b) => a.value !== b.value && a.source !== b.source),
    )
      ? [{ key, sides }]
      : [];
  });
}
export function requireContrasts(
  input: Evidence,
  versions: { pasaje: number; texto: string }[],
) {
  for (const { key, sides } of contrasts(input)) {
    const represented = new Set<string>();
    for (const v of versions) {
      const note = passage(input, v.pasaje).note;
      for (const l of labels(v.texto)) {
        if (
          l.key === key &&
          sides.some((s) => s.note === note && s.value === l.value)
        )
          represented.add(l.value);
      }
    }
    if (sides.some((s) => !represented.has(s.value)))
      throw new EvidenceError("Missing attributed difference");
  }
}

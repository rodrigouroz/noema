import {
  identifiers,
  normalize,
  passage,
  quantities,
  type Evidence,
} from "../../src/prompts/evidence";

const rank = {
  actor: 0,
  estado: 0,
  tiempo: 0,
  lugar: 0,
  alcance: 0,
  cifra: 0,
  disputa: 1,
  consecuencia: 2,
  motivo: 3,
  contexto: 3,
  incognita: 4,
};
export type Role = keyof typeof rank;
export type Candidate = {
  kind: string;
  text: string;
  refs: number[][];
  role?: Role;
  // Stable within one proposal, including rows rejected during verification.
  block?: number;
};
type Audit = Record<string, unknown>[];
const clean = (s: string) =>
  normalize(s)
    .replace(/[^\p{L}\d]+/gu, " ")
    .trim();
const terms = (s: string) =>
  new Set(
    clean(s)
      .split(" ")
      .filter(
        (w) =>
          w.length > 2 &&
          !/^(?:las|los|una|del|que|por|con|como|ante|para|desde|este|esta|sobre|sus|tras|entre|ese|esa|segun)$/.test(
            w,
          ),
      ),
  );
export function roleOf(hint: unknown, kind: unknown): Role {
  if (kind === "diferencia") return "disputa";
  const role = typeof hint === "string" ? clean(hint) : "";
  return role !== "disputa" && Object.hasOwn(rank, role)
    ? (role as Role)
    : "contexto";
}

// Never deduplicate on one shared number. A period, population, negation
// or bound can distinguish two statements with the same value.
function redundant(a: Candidate, b: Candidate, pairs: unknown) {
  const x = terms(a.text),
    y = terms(b.text);
  const sameValues = (v: string) =>
    JSON.stringify(
      quantities(v).map((t) => [t.number, t.currency, t.unit, t.limit]),
    );
  if (sameValues(a.text) !== sameValues(b.text)) return false;
  if (clean(a.text) === clean(b.text)) return true;
  if (a.kind === "diferencia" || b.kind === "diferencia") return false;
  const shared = [...x].filter((t) => y.has(t)).length;
  // Treat the semantic review as a hint. Both blocks must have passed in
  // their own right, and a changed period, modality or scope may be material.
  const boundaries = (s: string) =>
    clean(s)
      .match(
        /\b(?:no|sin|solo|nunca|aproximadamente|hasta|excepto|salvo|menor|mayor|inicial|final|parcial|mensual|anual|interanual|trimestr\w*|semestr\w*|enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre|pendiente|posible|presunt\w*|podri\w*|habri\w*)\b/g,
      )
      ?.sort()
      .join(" ");
  if (boundaries(a.text) !== boundaries(b.text)) return false;
  const subjects = (s: string) =>
    (s.match(/(?<!\p{L})\p{Lu}\p{L}*/gu) ?? [])
      .filter((w) => !s.startsWith(w) || w === w.toUpperCase())
      .join(" ");
  if (subjects(a.text) !== subjects(b.text)) return false;
  return !!(
    a.block &&
    b.block &&
    shared >= 3 &&
    Array.isArray(pairs) &&
    pairs.some(
      (p) =>
        Array.isArray(p) &&
        p.length === 2 &&
        p[0] === a.block &&
        p[1] === b.block,
    )
  );
}

// Run this on verified rows. A malformed, rejected or repeated candidate
// cannot consume a slot. Keep both sides of a dispute as a separate unit.
export function prioritize(facts: Candidate[], audit: Audit, pairs?: unknown) {
  const [lead, ...details] = facts;
  const covered = new Set<Role>();
  const ordered = details.map((row, i) => ({
    row,
    i,
    role: row.role ?? roleOf(null, row.kind),
  }));
  const chosen: Candidate[] = [lead];
  let ordinary = 0;
  while (ordered.length) {
    // Prefer the first verified contribution to a missing central dimension
    // over a further detail of a dimension already represented.
    const priority = (role: Role) =>
      rank[role] || (covered.has(role) ? 0.5 : 0);
    ordered.sort((a, b) => priority(a.role) - priority(b.role) || a.i - b.i);
    const { row, role, i } = ordered.shift()!;
    const duplicate = chosen.findIndex((other) => redundant(row, other, pairs));
    const reason =
      duplicate >= 0
        ? "dato repetido"
        : role !== "disputa" && ordinary >= 8
          ? "límite de detalles"
          : null;
    audit.push({
      type: "selección",
      candidate: row.block ?? i + 2,
      role,
      text: row.text,
      refs: row.refs,
      ...(reason
        ? { reason, ...(duplicate >= 0 ? { duplicateOf: duplicate + 1 } : {}) }
        : { position: chosen.length + 1 }),
    });
    if (reason) continue;
    chosen.push(row);
    covered.add(role);
    if (role !== "disputa") ordinary++;
  }
  return chosen;
}

const pending =
  /\b(?:pendiente de confirmacion|a confirmar|sin confirmar|resta (?:la )?confirmacion|confirmacion (?:\w+ ){0,5}pendiente|aun (?:no se confirmo|se investiga)|todavia (?:no se confirmo|se investiga)|no (?:se )?(?:ha |habia )?confirmad[oa]|sujeto a confirmacion)\b/;
const certain =
  /\b(?:confirmar(?:on)?|confirmo|confirmad[oa]s?|confirmacion definitiva|ratifico)\b/;
const tentative =
  /\b(?:pendiente|resta|presunt[oa]s?|probable|posible|sospech\w*|sin confirmar|no (?:se )?confirm\w*|preliminar|provis\w*|podria\w*|habria\w*|a confirmar)\b/;
const qualifier =
  /\b(?:unicamente|exclusivamente|siempre que|solo (?:a|para|en)|no (?:alcanza|incluye|implica|se aplica|puede|corresponde)|excepto|excluid[oa]|provisional|condicionad[oa]|pendiente|confirmacion definitiva|a diferencia de|rectifico|aclaro|anterior|antecedente|el ano pasado|otro caso|en aquel|en esa causa|sin embargo|aunque)\b/;
const uncertainVerb = /\b\p{L}{2,}rían?\b/gu;
const dependsOnPrevious =
  /^(?:para (?:eso|ello|tal fin)|por (?:ese|aquel) (?:hecho|caso|motivo|delito)|con (?:esa|esta) condicion|en (?:ese|aquel) (?:supuesto|caso|juicio)|bajo (?:esa|esta) condicion)\b/;
const negative = /\b(?:no|nunca|tampoco|niega|nego|desmintio|descarto)\b/;
const normalizedProof = (ev: Evidence, ids: number[]) =>
  ids.map((id) => passage(ev, id).text).join(" ");
// Outlet labels and acronyms may appear in the proposed text even when
// another outlet's quote was used. Never borrow their identity across rows.
function attributionIssue(
  ev: Evidence,
  first: number,
  text: string,
  raw: string,
) {
  const owner = passage(ev, first).article;
  const whole = (s: string, part: string) =>
    (" " + clean(s) + " ").includes(" " + clean(part) + " ");
  for (const a of ev.articles) {
    if (
      a.source_id !== owner.source_id &&
      text.includes(a.name) &&
      whole(text, a.name) &&
      !whole(raw, a.name)
    )
      return "atribución a otro medio sin respaldo de esa nota";
  }
  for (const symbol of text.match(
    /(?<!\p{L})\p{Lu}[\p{L}]*\p{Lu}[\p{L}]*(?!\p{L})/gu,
  ) ?? []) {
    if (
      !/^(?:US|USD|ARS)$/.test(symbol) &&
      !whole(raw + " " + owner.name, symbol)
    )
      return "sigla ausente en la nota citada";
  }
  return null;
}

const cardinals = [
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
function countWords(text: string, digits = false) {
  const result = new Set<number>(
    digits ? quantities(text).map((q) => Number(q.number)) : [],
  );
  for (const w of clean(text).split(" ")) {
    const pos = cardinals.indexOf(w);
    if (pos > 1) result.add(pos);
    if (w === "ambos" || w === "ambas") result.add(2);
  }
  return result;
}
export function contextFor(ev: Evidence, ids: number[]) {
  const { note } = passage(ev, ids[0]);
  const list = ev.passages.filter((p) => p.note === note);
  const cited = list
    .map((p, i) => (ids.includes(p.id) ? i : -1))
    .filter((i) => i >= 0);
  // The window follows the order within this article, even for appended passages.
  return list
    .filter(
      (p, i) =>
        !ids.includes(p.id) &&
        cited.some((k) => Math.abs(i - k) <= 2) &&
        (qualifier.test(clean(p.text)) ||
          pending.test(clean(p.text)) ||
          cited.includes(i + 1)),
    )
    .map((p) => p.text)
    .slice(0, 3);
}
export function warnings(ev: Evidence) {
  return ev.passages
    .filter((p) => pending.test(clean(p.text)) || qualifier.test(clean(p.text)))
    .slice(0, 10)
    .map((p) => [p.note, p.id, p.text]);
}
export function precisionIssue(
  ev: Evidence,
  ids: number[],
  text: string,
  core = false,
) {
  const raw = normalizedProof(ev, ids),
    proof = clean(raw),
    claim = clean(text);
  const issue = attributionIssue(ev, ids[0], text, raw);
  if (issue) return issue;
  const counts = countWords(raw, true);
  if ([...countWords(text)].some((n) => n > 1 && n <= 20 && !counts.has(n)))
    return "cantidad en letras sin respaldo";
  const labels = identifiers(raw);
  if (
    identifiers(text).some(
      ({ key, letter }) =>
        !labels.some((v) => v.key === key && v.letter === letter),
    )
  )
    return "categoría o identificador sin respaldo";
  if (
    quantities(text).length &&
    /\b(?:solo para|unicamente para|exclusivamente para|no se aplica a|salvo para)\b/.test(
      proof,
    ) &&
    !/\b(?:solo|unicamente|exclusivamente|no se aplica|salvo|excepto|limitad\w*)\b/.test(
      claim,
    )
  )
    return "cifra sin restricción de alcance";
  // Selected snippets are not necessarily contiguous in the original.
  // A backward pointer cannot by itself establish the scope of a rule.
  if (dependsOnPrevious.test(proof))
    return "falta el antecedente de la condición o del episodio";
  if (
    /\b(?:dijeron|declararon|afirmaron|dijo|declaro|afirmo) haber(?:se)?\b/.test(
      proof,
    ) &&
    !/\b(?:segun|dij\w*|declar\w*|afirm\w*|sost\w*|asegur\w*|relat\w*|manifest\w*|version)\b/.test(
      claim,
    ) &&
    [...proof.matchAll(/\bhaber(?:se)? (\p{L}{3,})[ai]do\b/gu)].some(
      ([, stem]) =>
        claim
          .split(" ")
          .some((w) => w.startsWith(stem) && w.length >= stem.length + 1),
    )
  )
    return "la acción solo consta en la versión de un declarante";
  if (certain.test(claim) && !tentative.test(claim)) {
    const surrounding = core
      ? ev.passages.map((p) => p.text)
      : contextFor(ev, ids);
    if (
      [proof, ...surrounding.map(clean)].some(
        (p) =>
          pending.test(p) &&
          [...terms(claim)].some((t) => t.length > 4 && terms(p).has(t)),
      )
    )
      return "confirmación pendiente en el material";
  }
  // Keep chronological direction for regular future verbs. A publication
  // timestamp does not turn a scheduled action into an accomplished one.
  for (const [, stem] of raw
    .toLowerCase()
    .matchAll(/\b(\p{L}{4,}?)[aei]rán?(?!\p{L})/gu)) {
    const past = new RegExp(
      "\\b" + stem + "(?:ó|ió|aron|ieron)(?!\\p{L})",
      "iu",
    );
    if (past.test(text) && !past.test(raw))
      return "acción futura presentada como cumplida";
  }
  // Reject a conditional turned into an assertion of the same action.
  if (!tentative.test(claim) && !negative.test(claim)) {
    const words = new Set(claim.split(" "));
    for (const word of raw.toLowerCase().match(uncertainVerb) ?? []) {
      const verb = normalize(word).replace(/rian?$/, "");
      const root = verb.slice(0, -1);
      if (
        verb.length >= 4 &&
        [
          verb + "n",
          verb,
          root + "o",
          root + "io",
          verb + "ron",
          root + "ieron",
          verb + "ba",
          verb + "ban",
          root + "ia",
          root + "ian",
        ].some((s) => words.has(s))
      )
        return "se perdió el condicional de la fuente";
    }
    for (const neg of proof.matchAll(
      /\b(?:no|nunca|tampoco) (?:se )?(?:ha |han )?([\p{L}]{4,})\b/gu,
    ))
      if (
        words.has(neg[1]) &&
        !/^(?:solo|obstante|puede|existe|hubo)$/.test(neg[1])
      )
        return "se perdió la negación de la fuente";
  }
  return null;
}

// A long common sequence across cited passages is one textual witness even
// if it occurs in the middle of an article or straddles two fragments.
export function sharedText(ev: Evidence, a: number[], b: number[]) {
  const chunks = (ids: number[]) => {
    const tokens = clean(normalizedProof(ev, ids)).split(" ");
    const result = new Set<string>();
    for (let i = 0; i + 20 <= tokens.length; i++)
      result.add(tokens.slice(i, i + 20).join(" "));
    return result;
  };
  const first = chunks(a);
  return first.size > 0 && [...chunks(b)].some((t) => first.has(t));
}

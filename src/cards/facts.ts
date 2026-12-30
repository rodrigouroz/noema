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
type Count = { tag: "casualty" | "people" | "vote" | "score" | "scoreline"; value: string };
type EventDate = { d?: number; m?: string; y?: number; wd?: string };

// Extract money, percentage, and scaled figures (ignoring ages, dates, times,
// street numbers, and decree IDs) after normalizing Argentine thousands dots.
function extractQuant(s: string): Quant[] {
  const norm = s.replace(/\b(\d{1,3}(?:\.\d{3})+)\b/g, (m) =>
    m.replace(/\./g, ""),
  );
  const out: Quant[] = [];
  const re =
    /((?:us\$|u\$s|usd|\$)\s*)?(\d+(?:[.,]\d+)?)(?:\s*(%|por ciento|millon(?:es)?|billon(?:es)?|mil\b|anos?|hs?\b|horas?\b))?/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(norm))) {
    const prefix = m[1]?.trim() ?? "";
    const numVal = Number(m[2].replace(",", "."));
    const suffix = (m[3] ?? "").trim();
    if (!Number.isFinite(numVal)) continue;
    const isPercent = suffix === "%" || suffix === "por ciento";
    const isMoney = prefix.length > 0;
    const isScaled = /^(?:millon(?:es)?|billon(?:es)?|mil)$/.test(suffix);
    if (!isPercent && !isMoney && !isScaled) continue;
    let value = numVal;
    if (/^millon/.test(suffix)) value *= 1e6;
    else if (/^billon/.test(suffix)) value *= 1e12;
    else if (/^mil$/.test(suffix)) value *= 1e3;
    out.push({ tag: isPercent ? "%" : isMoney ? "$" : "Q", value });
  }
  return out;
}

const COUNT_RE =
  /\b(\d+(?:\.\d{3})*)\s+(muertos?|fallecidos?|victimas?|heridos?|lesionados?|detenidos?|arrestados?|demorados?|desaparecidos?|evacuados?|contagiados?|casos?|internados?|hospitalizados?|pasajeros?|personas?|trabajadores?|empleados?|alumnos?|estudiantes?|hinchas?|manifestantes?|agentes?|efectivos?|policias?|soldados?|civiles?|familias?|usuarios?|clientes?|socios?|votantes?|senadores?|diputados?|legisladores?|jueces?|ministros?|funcionarios?|menores?|ninos?|ninas?|jovenes?|adultos?|bebes?|mujeres?|hombres?|ocupantes?|tripulantes?|vecinos?|pacientes?|votos?|afirmativos?|negativos?|abstenciones?|bancas?|escanos?|goles?|tantos?|puntos?|sets?|medallas?)\b/g;

function countTag(noun: string): Count["tag"] {
  if (
    /^(?:muert|fallecid|victim|herid|lesionad|detenid|arrestad|demorad|desaparecid|evacuad|contagiad|caso|internad|hospitalizad)/.test(
      noun,
    )
  )
    return "casualty";
  if (/^(?:voto|afirmativ|negativ|abstencion|banca|escano)/.test(noun))
    return "vote";
  if (/^(?:gol|tanto|punto|set|medalla)/.test(noun)) return "score";
  return "people";
}

const VERB_CASUALTY_RE =
  /\b(?:murio|murieron|fallecio|fallecieron|resulto\s+herid[oa]|resultaron\s+herid[oa]s|detuvieron|arrestaron|internaron|evacuaron)\s+(?:a\s+|unos?\s+|unas?\s+|al\s+menos\s+|mas\s+de\s+)?(\d+(?:\.\d{3})*)\b/g;

const IMPLICIT_VOTE_RE =
  /\b(\d+(?:\.\d{3})*)\s+(?:a favor|en contra)\b/g;

function extractCounts(s: string): Count[] {
  const norm = s.replace(/\b(\d{1,3}(?:\.\d{3})+)\b/g, (m) =>
    m.replace(/\./g, ""),
  );
  const out: Count[] = [];
  let m: RegExpExecArray | null;
  COUNT_RE.lastIndex = 0;
  while ((m = COUNT_RE.exec(norm))) {
    out.push({ tag: countTag(m[2]), value: String(Number(m[1])) });
  }
  VERB_CASUALTY_RE.lastIndex = 0;
  while ((m = VERB_CASUALTY_RE.exec(norm))) {
    out.push({ tag: "casualty", value: String(Number(m[1])) });
  }
  IMPLICIT_VOTE_RE.lastIndex = 0;
  while ((m = IMPLICIT_VOTE_RE.exec(norm))) {
    out.push({ tag: "vote", value: String(Number(m[1])) });
  }
  const scoreRe = /\b(\d{1,3})\s*(?:a|-)\s*(\d{1,3})\b/g;
  while ((m = scoreRe.exec(norm))) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    // Skip measurement/time ranges (e.g. "de 6 a 12 hs", "entre 30 y 70 mm").
    const after = norm.slice(scoreRe.lastIndex, scoreRe.lastIndex + 12);
    if (
      /^\s*(?:hs?\b|horas?\b|anos?\b|dias?\b|meses?\b|minutos?\b|%|mm\b|cm\b|km\b|grados?\b|mil\b|millon)/.test(
        after,
      )
    )
      continue;
    const before = norm.slice(Math.max(0, m.index - 16), m.index);
    if (/(?:entre|rango\s+de|plazo\s+de|lapso\s+de|desde)\s+$/.test(before))
      continue;
    if (/-\d/.test(norm.slice(scoreRe.lastIndex, scoreRe.lastIndex + 2)))
      continue;
    if (/\d-$/.test(norm.slice(Math.max(0, m.index - 2), m.index))) continue;
    out.push({ tag: "scoreline", value: `${a}-${b}` });
  }
  return out;
}

const MONTHS =
  "enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre";
const WEEKDAYS = "lunes|martes|miercoles|jueves|viernes|sabado|domingo";
const DATE_RE = new RegExp(
  `\\b(${WEEKDAYS})(?:\\s+(\\d{1,2})(?:\\s+de\\s+(${MONTHS})(?:\\s+de\\s+((?:19|20)\\d{2}))?)?)?\\b` +
    `|\\b(\\d{1,2})\\s+de\\s+(${MONTHS})(?:\\s+de\\s+((?:19|20)\\d{2}))?\\b` +
    `|\\b(${MONTHS})\\s+de\\s+((?:19|20)\\d{2})\\b` +
    `|\\b((?:19|20)\\d{2})\\b`,
  "g",
);

function extractDates(s: string): EventDate[] {
  const out: EventDate[] = [];
  let m: RegExpExecArray | null;
  DATE_RE.lastIndex = 0;
  while ((m = DATE_RE.exec(s))) {
    // Ignore incidental historical comparisons/starting points (e.g. "desde el 17 de diciembre",
    // "máximo desde diciembre de 2025", "desaparecido desde el domingo 27", "creado en 2022").
    const before = s.slice(Math.max(0, m.index - 28), m.index);
    if (
      /\b(?:desde|(?:cread|fundad|iniciad|lanzad)[oa]s?\s+en)\s+(?:el\s+|la\s+)?$/.test(
        before,
      )
    )
      continue;
    if (m[1] !== undefined) {
      const wd = m[1];
      const d = m[2] !== undefined ? Number(m[2]) : undefined;
      const month = m[3] === "setiembre" ? "septiembre" : m[3];
      const y = m[4] ? Number(m[4]) : undefined;
      if (d === undefined || (d >= 1 && d <= 31))
        out.push({ wd, d, m: month, y });
    } else if (m[5] !== undefined) {
      const d = Number(m[5]);
      const month = m[6] === "setiembre" ? "septiembre" : m[6];
      const y = m[7] ? Number(m[7]) : undefined;
      if (d >= 1 && d <= 31) out.push({ d, m: month, y });
    } else if (m[8] !== undefined) {
      const month = m[8] === "setiembre" ? "septiembre" : m[8];
      out.push({ m: month, y: Number(m[9]) });
    } else if (m[10] !== undefined) {
      // Skip decree/resolution IDs like "1540/2026".
      if (before.endsWith("/")) continue;
      out.push({ y: Number(m[10]) });
    }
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

function countsCompatible(a: Count[], b: Count[]) {
  if (!a.length || !b.length) return true;
  for (const tag of ["casualty", "people", "vote", "score", "scoreline"] as const) {
    const va = a.filter((x) => x.tag === tag).map((x) => x.value);
    const vb = b.filter((x) => x.tag === tag).map((x) => x.value);
    if (!va.length || !vb.length) continue;
    if (!va.some((x) => vb.includes(x))) return false;
  }
  return true;
}

function datesCompatible(a: EventDate[], b: EventDate[]) {
  if (!a.length || !b.length) return true;
  const ay = a.filter((x) => x.y !== undefined).map((x) => x.y!);
  const by = b.filter((x) => x.y !== undefined).map((x) => x.y!);
  if (ay.length && by.length && !ay.some((y) => by.includes(y))) return false;
  const ad = a.filter((x) => x.d !== undefined);
  const bd = b.filter((x) => x.d !== undefined);
  if (
    ad.length &&
    bd.length &&
    !ad.some((x) =>
      bd.some(
        (y) =>
          x.d === y.d &&
          (!x.m || !y.m || x.m === y.m) &&
          (!x.y || !y.y || x.y === y.y),
      ),
    )
  )
    return false;
  const am = a.filter((x) => x.m !== undefined && x.y !== undefined);
  const bm = b.filter((x) => x.m !== undefined && x.y !== undefined);
  if (
    am.length &&
    bm.length &&
    !am.some((x) => bm.some((y) => x.m === y.m && x.y === y.y))
  )
    return false;
  const aw = a.filter((x) => x.wd !== undefined).map((x) => x.wd!);
  const bw = b.filter((x) => x.wd !== undefined).map((x) => x.wd!);
  if (aw.length && bw.length && !aw.some((w) => bw.includes(w))) return false;
  return true;
}

const ANY_NEG_RE =
  /\b(?:no(?:\s+(?:se|le|les|lo|la|los|las))?|nunca|jamas)\s+([a-z]{3,})\b/g;

const NEG_CUE =
  /\bno\s+(?:se\s+)?(?:aplica\w*|rige\w*|alcanza\w*|corresponde\w*|permite\w*|incluye\w*|establece\w*|fue|fueron|es|son|esta|estan|hubo|habra|habia|sera|seran|existe\w*|tiene\w*|puede\w*|debe\w*|hay|logro|lograron|confirmo|confirmaron|aprobo|aprobaron|rechazo|rechazaron|correspondia|ve|ven)\b|\bnunca\b|\bjamas\b/;

const COMPAT_NEG_PAIRS: [RegExp, RegExp][] = [
  [
    /\bno\s+(?:fue|era|es)\s+intencional\b/,
    /\b(?:accidental|involuntari\w*|sin intencion|fortuit\w*)\b/,
  ],
  [
    /\bno\s+descart\w*\b/,
    /\b(?:evalua\w*|analiza\w*|posibl\w*|considera\w*)\b/,
  ],
  [
    /\bno\s+ve\s+como\s+(?:algo\s+)?segur\w*\b/,
    /\b(?:duda\w*|incertidumbre|en duda)\b/,
  ],
];

function clauseWords(clause: string) {
  return new Set(
    clause
      .match(/[a-z]{4,}/g)
      ?.filter((w) => !stop.has(w))
      .map((w) => w.slice(0, 6)),
  );
}

function negatedStems(s: string): Set<string> {
  const out = new Set<string>();
  ANY_NEG_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = ANY_NEG_RE.exec(s))) {
    const word = m[1];
    if (stop.has(word) || word.length < 4) continue;
    out.add(word.slice(0, 6));
  }
  return out;
}

function positiveStems(s: string, negStems: Set<string>): Set<string> {
  const stripped = s.replace(ANY_NEG_RE, " ");
  const out = new Set<string>();
  for (const w of stripped.match(/[a-z]{4,}/g) ?? []) {
    if (stop.has(w)) continue;
    const stem = w.slice(0, 6);
    if (!negStems.has(stem)) out.add(stem);
  }
  return out;
}

function hasCompatParaphrase(negText: string, posText: string) {
  return COMPAT_NEG_PAIRS.some(
    ([negRe, compatRe]) => negRe.test(negText) && compatRe.test(posText),
  );
}

function hasAsymmetricNegation(negText: string, posText: string, posWords: Set<string>) {
  const clauses = negText.split(/[:;.]+/);
  for (const clause of clauses) {
    if (!NEG_CUE.test(clause)) continue;
    if (hasCompatParaphrase(clause, posText)) continue;
    const cWords = clauseWords(clause);
    let shared = 0;
    for (const w of cWords) if (posWords.has(w)) shared++;
    if (shared >= 2) return true;
  }
  return false;
}

function polarityConflict(a: Claim, b: Claim) {
  const aNegStems = negatedStems(a.s);
  const bNegStems = negatedStems(b.s);
  // First, check whether the same action is negated on one side and affirmed on the other.
  if (aNegStems.size || bNegStems.size) {
    const aPos = positiveStems(a.s, aNegStems);
    const bPos = positiveStems(b.s, bNegStems);
    for (const stem of aNegStems) {
      if (bPos.has(stem) && !hasCompatParaphrase(a.s, b.s)) return true;
    }
    for (const stem of bNegStems) {
      if (aPos.has(stem) && !hasCompatParaphrase(b.s, a.s)) return true;
    }
  }
  // If both sides contain negation (e.g. "no pertenecer" vs "no tiene"), avoid
  // splitting paraphrases when no shared action flips polarity.
  if (aNegStems.size > 0 && bNegStems.size > 0) return false;
  if (aNegStems.size === 0 && bNegStems.size === 0) return false;
  return aNegStems.size > 0
    ? hasAsymmetricNegation(a.s, b.s, b.words)
    : hasAsymmetricNegation(b.s, a.s, a.words);
}

// Distinguish mutually incompatible decision stages without splitting future vs
// present/past wording of the same scheduled event (e.g. recibirá vs se reúne).
type Stage = "request" | "pending_vote" | "enacted" | "neutral";
const ENACTED_RE =
  /\b(?:aprobo|aprobaron|sanciono|sancionaron|promulgo|promulgaron|dicto|dictaron|ordeno|ordenaron|prohibio|prohibieron|inhibio|inhibieron|condeno|condenaron|rechazo|rechazaron|desestimo|desestimaron|confirmo|confirmaron|dispuso|dispusieron|ratifico|ratificaron|derogo|derogaron|hizo lugar|hicieron lugar|acordo|acordaron|concedio|concedieron|otorgo|otorgaron|resolvio|resolvieron)\b|\b(?:fue|fueron|ha sido|han sido|quedo|quedaron|resulto|resultaron)\s+(?:aprobad[oa]s?|sancionad[oa]s?|promulgad[oa]s?|dictad[oa]s?|ordenad[oa]s?|prohibid[oa]s?|inhibid[oa]s?|condenad[oa]s?|rechazad[oa]s?|desestimad[oa]s?|confirmad[oa]s?|dispuest[oa]s?|ratificad[oa]s?|derogad[oa]s?)\b/;
const PENDING_VOTE_RE =
  /\b(?:votara|votaran|debatira|debatiran|tratara|trataran|analizara|analizaran|evaluara|evaluaran|definira|definiran|decidira|decidiran|discutira|discutiran|aprobara|aprobaran|sancionara|sancionaran|rechazara|rechazaran|buscara|buscaran|intentara|intentaran)\b|\b(?:sera|seran)\s+(?:votad[oa]s?|debatid[oa]s?|tratad[oa]s?|analizad[oa]s?|evaluad[oa]s?|definid[oa]s?|decidid[oa]s?|aprobad[oa]s?|sancionad[oa]s?|rechazad[oa]s?)\b|\b(?:va|van)\s+a\s+(?:votar|debatir|tratar|analizar|evaluar|aprobar|sancionar|rechazar|definir|decidir)\b|\b(?:podria|podrian|debe|deben|debera|deberan|preve|preven|planea|planean)\s+(?:votar|debatir|tratar|analizar|evaluar|aprobar|sancionar|rechazar|definir|decidir)\b|\bqued[oa]\s+en\s+manos\b/;
const REQUEST_RE =
  /\b(?:pidio|pidieron|solicito|solicitaron|reclamo|reclamaron|exigio|exigieron|propuso|propusieron|presento un proyecto|presentaron un proyecto|impulsa un proyecto|impulsan un proyecto)\b/;

const REPORTING_RE =
  /\b(?:confirmo|confirmaron|informo|informaron|anuncio|anunciaron|adelanto|adelantaron|dijo|dijeron|aseguro|aseguraron|senalo|senalaron|indico|indicaron|anticipo|anticiparon|sostuvo|sostuvieron|comunico|comunicaron)\s+que\s+(.*)$/;

function stageTag(s: string): Stage {
  // If a reporting verb introduces a "que ..." clause, classify the governed action.
  const rep = REPORTING_RE.exec(s);
  const main = rep
    ? rep[1]
    : s.replace(/,?\s*\b(?:lo\s+)?que\s+podrian?\b.*$/, "");
  if (PENDING_VOTE_RE.test(main)) return "pending_vote";
  if (ENACTED_RE.test(main)) return "enacted";
  if (REQUEST_RE.test(main)) return "request";
  return "neutral";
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
  const counts = extractCounts(s);
  const dates = extractDates(s);
  const stage = stageTag(s);
  return (keys.length ? keys : [""]).map((key) => ({
    item,
    key,
    s,
    words,
    quant,
    counts,
    dates,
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
  if (!countsCompatible(a.counts, b.counts)) return -1;
  if (!datesCompatible(a.dates, b.dates)) return -1;
  if (!a.key && polarityConflict(a, b)) return -1;
  if (a.key) return 1;
  if (!a.item.vector || !b.item.vector) return 0;
  const cos = dotQuantized(a.item.vector, b.item.vector);
  if (cos >= 0.8) return cos;
  if (cos < 0.7) return 0;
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
        // Prevent single-link chaining when joining a group of 2+ members:
        // require average cosine >= 0.71 and minimum pairwise cosine >= 0.65
        // across non-keyed members, while vetoing incompatible details anywhere.
        let vetoed = false;
        let matched = false;
        let minCos = Infinity;
        let sumCos = 0;
        for (const prev of group) {
          const s = similarity(c, prev);
          if (s < 0 || prev.item.id === item.id || prev.key !== c.key) {
            vetoed = true;
            break;
          }
          if (s > 0) matched = true;
          const cos = c.key
            ? 1
            : c.s === prev.s
              ? 1
              : c.item.vector && prev.item.vector
                ? dotQuantized(c.item.vector, prev.item.vector)
                : 0;
          if (cos < minCos) minCos = cos;
          sumCos += cos;
        }
        if (vetoed || !matched) continue;
        const avg = sumCos / group.length;
        if (!c.key && group.length >= 2 && (avg < 0.71 || minCos < 0.65))
          continue;
        if (avg > best) {
          best = avg;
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

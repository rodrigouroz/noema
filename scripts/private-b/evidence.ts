import {
  normalize,
  prepareEvidence,
  type Evidence,
  type SourceArticle,
  type Passage,
} from "../../src/prompts/evidence";
import { suspicious, wire, type inspect } from "./article";
import { hash } from "./transport";
export type Document = ReturnType<typeof inspect>;
export type Fragment = {
  text: string;
  start: number;
  end: number;
  hash: string;
};
export type Extra = {
  note: number;
  url: string;
  bodyHash: string;
  method: string;
  fetched: string;
  published: string | null;
  updated: string | null;
  fragments: Fragment[];
  wire: string | null;
};
const normalized = (s: string) =>
  normalize(s)
    .replace(/[^\p{L}\d]+/gu, " ")
    .trim();
const words = (s: string) =>
  normalized(s)
    .split(" ")
    .filter((x) => x.length > 3);
const limit = { sentences: 6, chars: 1300, perSentence: 440 };
const sentence = new Intl.Segmenter("es", { granularity: "sentence" });

export function select(article: SourceArticle, doc: Document, cutoff: number) {
  const original = prepareEvidence([article]).passages;
  const seen = original.map((p) => normalized(p.text));
  const body = normalized(doc.body);
  const same = original.filter(
    (p) => p.field === "extracto" && body.includes(normalized(p.text)),
  );
  const matches = same.length;
  const compared = original.filter((p) => p.field === "extracto").length;
  const status = {
    matches,
    compared,
    candidates: 0,
    skipped: 0,
    unknownUpdate: !doc.updated,
  };
  const reject = (reason: string) => ({
    ...status,
    reason,
    fragments: [] as Fragment[],
  });
  if (
    !Number.isFinite(cutoff) ||
    article.published_at === null ||
    article.published_at > cutoff ||
    [doc.published, doc.updated].some(
      (d) => d && (!Number.isFinite(Date.parse(d)) || Date.parse(d) > cutoff),
    )
  )
    return reject("After cutoff");
  if (
    doc.updated &&
    doc.published &&
    Date.parse(doc.updated) < Date.parse(doc.published)
  )
    return reject("Invalid chronology");
  if (
    doc.published &&
    Math.abs(Date.parse(doc.published) - article.published_at) > 12 * 3600000
  )
    return reject("Publication mismatch");
  if (normalized(article.title) !== normalized(doc.title))
    return reject("Changed headline");
  if (compared && !matches) return reject("No shared excerpt");
  if (doc.genre !== "reporting") return reject("Not a news report");
  if (
    suspicious(doc.body) ||
    doc.length !== doc.body.length ||
    hash(doc.body) !== doc.hash
  )
    return reject("Unverified body");
  const anchors = new Set(
    words(article.title + " " + (article.description ?? "")),
  );
  const raw: { text: string; start: number; score: number }[] = [];
  const existing = seen.join(" ");
  for (const { index, segment } of sentence.segment(doc.body)) {
    const text = segment.trim(),
      key = normalized(text);
    status.candidates++;
    if (
      text.length < 40 ||
      text.length > limit.perSentence ||
      !/[.!?][”»"’)]?$/.test(text) ||
      /(?:…|\.{3})[”»"’)]?$/.test(text) ||
      /(?:>>|►|→|https?:|le[eé] (?:m[aá]s|tambi[eé]n)\s*:|segu[ií] leyendo|suscribite|publicidad|hac[eé] clic|breaking news)/iu.test(
        text,
      ) ||
      /^\p{Ll}/u.test(text) ||
      existing.includes(key) ||
      seen.some((s) => s.length > 35 && key.includes(s)) ||
      suspicious(text)
    ) {
      status.skipped++;
      continue;
    }
    const distinctive = words(text);
    const shared = new Set(distinctive.filter((w) => anchors.has(w))).size;
    const precise =
      /\d/.test(text) ||
      /\b(?:según|indicó|precisó|informó|explicó|agregó|confirmó|anunció)\b/i.test(
        text,
      );
    const start = index + segment.indexOf(text);
    raw.push({
      text,
      start,
      score:
        2 * Math.min(3, shared) +
        Number(precise) * 2 +
        Math.max(0, 3 - Math.floor(start / 900)),
    });
    seen.push(key);
  }
  // Bound downstream disclosure. Retain a portion of the original even for short pieces.
  const fragments: Fragment[] = [];
  let remaining = Math.min(limit.chars, Math.floor(doc.body.length * 0.45));
  for (const t of raw.sort((a, b) => b.score - a.score || a.start - b.start)) {
    if (t.text.length > remaining) continue;
    fragments.push({
      text: t.text,
      start: t.start,
      end: t.start + t.text.length,
      hash: hash(t.text),
    });
    remaining -= t.text.length;
    if (fragments.length === limit.sentences) break;
  }
  if (!fragments.length) return reject("No eligible new sentence");
  return {
    ...status,
    reason: null,
    fragments: fragments.sort((a, b) => a.start - b.start),
  };
}

function union(origins: number[], i: number, j: number) {
  const from = origins[j],
    to = origins[i];
  for (let k = 0; k < origins.length; k++)
    if (origins[k] === from) origins[k] = to;
}

// A named interview or report reused from another outlet is not independent
// evidence of its substance. Keep both URLs for the outlet comparison.
function credits(text: string, outlet: string) {
  const name = normalized(outlet);
  if (name.length < 2) return false;
  const source = " " + normalized(text) + " ";
  return [
    "en dialogo con",
    "en entrevista con",
    "en declaraciones a",
    "segun informo",
    "segun publico",
    "segun revelo",
    "informacion de",
    "publicada por",
    "publicado por",
    "difundida por",
    "difundido por",
    "fuente",
    "via",
    "citando a",
  ].some((verb) =>
    [
      "",
      "el diario ",
      "el medio ",
      "el portal ",
      "la agencia ",
      "la cadena ",
    ].some((prefix) => source.includes(" " + verb + " " + prefix + name + " ")),
  );
}

// Append IDs after every original passage, including when extra outlets are added.
// Recompute shared-copy signals on the input available to this particular arm.
export function evidence(
  articles: SourceArticle[],
  extra: Extra[] = [],
  additional: SourceArticle[] = [],
  supplement: Extra[] = [],
): Evidence {
  const ev = prepareEvidence([...articles]);
  if (!extra.length && !additional.length && !supplement.length) return ev;
  function addPassage(note: number, field: Passage["field"], text: string) {
    const id = ev.passages.length + 1;
    ev.passages.push({ id, note, field, text });
    ev.notes[note - 1].passages.push([id, field, text]);
  }
  function append(rows: Extra[]) {
    const done = new Set<number>();
    for (const row of rows) {
      const article = ev.articles[row.note - 1];
      if (
        !article ||
        article.url !== row.url ||
        done.has(row.note) ||
        row.fragments.length > limit.sentences
      )
        throw Error("Invalid source map");
      done.add(row.note);
      let end = 0,
        total = 0;
      for (const p of row.fragments) {
        if (
          !Number.isInteger(p.start) ||
          p.start < end ||
          p.end - p.start !== p.text.length ||
          hash(p.text) !== p.hash ||
          p.text.length > limit.perSentence ||
          suspicious(p.text) ||
          (total += p.text.length) > limit.chars
        )
          throw Error("Invalid fragment");
        end = p.end;
        addPassage(row.note, "extracto", p.text);
      }
    }
  }
  append(extra);
  const known = new Set(articles.map((a) => a.source_id));
  for (const a of additional) {
    if (known.has(a.source_id) || ev.articles.length >= 12)
      throw Error("Repeated or extra outlet");
    known.add(a.source_id);
    const base = prepareEvidence([a]);
    const note = ev.articles.push(a);
    ev.notes.push({ ...base.notes[0], note, passages: [] });
    ev.origin.push(note);
    base.passages.forEach((p) => addPassage(note, p.field, p.text));
  }
  append(supplement);
  const enriched = ev.articles.map((a, i) => ({
    ...a,
    excerpt: ev.passages
      .filter((p) => p.note === i + 1 && p.field !== "título")
      .map((p) => p.text)
      .join(" "),
  }));
  const detected = prepareEvidence(enriched).origin;
  const agencies = enriched.map(
    (a, i) =>
      [...extra, ...supplement].find((r) => r.note === i + 1)?.wire ??
      wire(a.source_id, "", a.excerpt),
  );
  for (let i = 0; i < ev.articles.length; i++)
    for (let j = i + 1; j < ev.articles.length; j++) {
      if (
        detected[i] === detected[j] ||
        (agencies[i] && agencies[i] === agencies[j]) ||
        credits(enriched[i].excerpt, enriched[j].name) ||
        credits(enriched[j].excerpt, enriched[i].name)
      )
        union(ev.origin, i, j);
    }
  for (const n of ev.notes) n.origin = ev.origin[n.note - 1];
  return ev;
}

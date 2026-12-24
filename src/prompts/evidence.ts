// A source is a publication, an origin is the reporting behind it. Preserve
// every URL for comparison even when two outlets syndicate the same dispatch.
export type SourceArticle = {
  id: string;
  source_id: string;
  name: string;
  url: string;
  title: string;
  description?: string | null;
  excerpt: string;
  published_at: number;
};

export type Passage = {
  id: number;
  note: number;
  field: "título" | "bajada" | "extracto";
  text: string;
};
export const normalize = (s: string) =>
  s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const words = (s: string): string[] =>
  normalize(s).match(/[\p{L}\p{N}]+/gu) ?? [];

export function cleanText(s: string | null | undefined) {
  return (s ?? "")
    .replace(/\(function\(i,s,o,g,r,a,m\)[\s\S]*$/i, "")
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/(?:Le[eé] tambi[eé]n|Leer m[aá]s)\s*:?.*$/i, "")
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function agency(text: string) {
  const match = normalize(text).match(
    /(?:\((na|reuters|afp|ap|efe|telam)\)\s*[-–—.:]|(?:agencia|fuente:|segun|via|con informacion de|informo)\s+(?:la agencia\s+)?(noticias argentinas|reuters|afp|associated press|ap|efe|telam)\b)/u,
  );
  const key = match?.[1] ?? match?.[2];
  return key === "noticias argentinas"
    ? "na"
    : key === "associated press"
      ? "ap"
      : key;
}

function shingles(text: string) {
  // Long attributed quotes are often the event itself, not shared copy.
  const tokens = words(text.replace(/[“"][^”"]+[”"]/g, " "));
  const grams = new Set<string>();
  for (let i = 7; i <= tokens.length; i++)
    grams.add(tokens.slice(i - 7, i).join(" "));
  return grams;
}
function repeated(a: Set<string>, b: Set<string>) {
  const length = Math.min(a.size, b.size);
  if (length < 10) return false;
  let equal = 0;
  for (const phrase of a) if (b.has(phrase)) equal++;
  return equal / length >= 0.55;
}
function closeHeadlines(a: string, b: string) {
  const left = a.split(" ").filter((w) => w.length >= 4),
    right = b.split(" ").filter((w) => w.length >= 4);
  if (Math.min(left.length, right.length) < 7) return false;
  const common = left.filter((w) => right.includes(w));
  return (
    common.length >= Math.max(left.length, right.length) - 1 &&
    common.length >= 7
  );
}
function origins(articles: SourceArticle[]) {
  const notes = articles.map((a, i) => {
    const body = cleanText(a.excerpt) || cleanText(a.description);
    return {
      group: i,
      agency:
        agency(cleanText(a.description)) ??
        agency(body) ??
        (["na", "reuters", "afp", "efe", "ap", "telam"].includes(a.source_id)
          ? a.source_id
          : undefined),
      lead: words(body).length >= 10 ? words(body).join(" ") : "",
      title: words(a.title).join(" "),
      body: shingles(body),
    };
  });
  for (const [i, a] of notes.entries()) {
    for (const b of notes.slice(0, i)) {
      if (
        (a.agency && a.agency === b.agency) ||
        (a.title &&
          (a.title === b.title || closeHeadlines(a.title, b.title))) ||
        (a.lead && a.lead === b.lead) ||
        repeated(a.body, b.body)
      ) {
        const old = a.group;
        for (const n of notes) if (n.group === old) n.group = b.group;
      }
    }
  }
  return notes.map((n) => n.group + 1);
}
export function prepareEvidence(articles: SourceArticle[]) {
  const origin = origins(articles);
  const passages: Passage[] = [];
  const notes = articles.map((article, i) => {
    const note = i + 1;
    const seen = new Set<string>();
    function add(field: Passage["field"], s: string) {
      const text = s.trim();
      const key = words(text).join(" ");
      if (!key || seen.has(key)) return;
      seen.add(key);
      passages.push({ id: passages.length + 1, note, field, text });
    }
    add("título", article.title);
    for (const [field, raw] of [
      ["bajada", article.description],
      ["extracto", article.excerpt],
    ] as const) {
      const text = cleanText(raw);
      for (const part of text.split(/(?<=[.!?])\s+(?=[«“"¿¡A-ZÁÉÍÓÚÑ0-9])/u)) {
        // A feed field cut at the parser limit is not an intact final sentence.
        if (raw?.length === 1500 && text.endsWith(part) && !/[.!?]$/.test(part))
          continue;
        add(field, part);
      }
    }
    return {
      note,
      source: article.source_id,
      origin: origin[i],
      date: new Date(article.published_at).toISOString(),
      passages: passages
        .filter((p) => p.note === note)
        .map((p) => [p.id, p.field, p.text]),
    };
  });
  return { articles, notes, passages, origin };
}
export type Evidence = ReturnType<typeof prepareEvidence>;

export class EvidenceError extends Error {}

export function passage(input: Evidence, id: number) {
  const p = input.passages[id - 1];
  if (!p || p.id !== id) throw new EvidenceError("Unknown passage");
  return {
    ...p,
    article: input.articles[p.note - 1],
    origin: input.origin[p.note - 1],
  };
}

// A one-letter identifier is meaningful only with its label. An isolated
// "B" elsewhere in the article is not evidence for "línea B".
function identifiers(text: string) {
  return [
    ...text.matchAll(
      /\b(?:[Ll][íi]nea|[Rr]amal|[Ss]ubte|[Tt]erminal|[Ss]ector|[Gg]rupo|[Ss]erie|[Cc]ategor[íi]a)\s+([A-ZÑ]|\d{1,4})(?![\p{L}\p{N}])/gu,
    ),
  ].map(([phrase, letter]) => ({
    phrase,
    letter,
    key: normalize(phrase.split(/\s+/)[0]),
  }));
}

export function titleIdentifier(text: string, p: Passage, title?: string) {
  const local = identifiers(p.text);
  let support: string | undefined;
  for (const { key, letter } of identifiers(text)) {
    const matches = local.filter((v) => v.key === key);
    if (matches.length && matches.every((v) => v.letter === letter)) continue;
    const heads = identifiers(title ?? "").filter((v) => v.key === key);
    // A heading may identify the subject but never override a different
    // identifier. Leave actions, names, quantities and dates in the passage.
    if (
      matches.length ||
      heads.length !== 1 ||
      heads[0].letter !== letter ||
      support ||
      p.field === "título"
    )
      throw new EvidenceError("Unsupported identifier #" + p.id);
    support = heads[0].phrase;
  }
  return support;
}

const numberPattern =
  /(?:us\s*\$|u\$s|usd|ars|\$|€)?\s*\d+(?:[.,]\d+)*(?:\s*%|\s*por ciento|\s*(?:millones?|billones?|mil)?(?:\s+de)?\s+(?:dólares|pesos|euros)|\s+(?:millones?|billones?|mil)\b)?/giu;
function quantities(s: string) {
  return [...s.matchAll(numberPattern)].map(([raw]) => {
    const value = normalize(raw)
      .replace(/\s/g, "")
      .replace(/porciento/g, "%");
    const digits = value.match(/\d+(?:[.,]\d+)*/)?.[0] ?? "";
    const number = digits
      .replace(/\.(?=\d{3}(?:\D|$))/g, "")
      .replace(",", ".")
      .replace(/\.0+$/, "");
    const currency = /us\$|u\$s|usd|dolares/.test(value)
      ? "usd"
      : /ars|\$|pesos/.test(value)
        ? "ars"
        : /€|euros/.test(value)
          ? "eur"
          : "";
    const unit = value.match(/millones?|billones?|mil|%/)?.[0] ?? "";
    return { number, currency, unit };
  });
}

const uncertainty =
  /\b(podria\w*|podran|preve\w*|pronosti\w*|estima\w*|proyectan|proyecta|proyeccion\w*|permitiria\w*|habria\w*|posib\w*|eventual\w*|anticip\w*|advier\w*|espera\w*|debera\w*|seria\w*|sujeto a cambios)\b/;
const speech =
  /\b(dijo|afirmo|aseguro|anuncio|advirtio|adelanto|declaro|segun|prometio|propuso|manifesto|informo|sostuvo|preve|estimo|explico|comunico|atribuyo|denuncio|indico|confirmo|argumento|senalo|expreso|celebro|detallo|admitio|sugirio|preciso)\b/;
const negative =
  /\b(no|nunca|jamas|nego|rechazo|desmintio|descarto|impidio|impide|impedir|prohibio)\b/;
const forecast = (s: string) =>
  uncertainty.test(normalize(s)) ||
  /\b\p{L}{2,}(?:aría|arían|ería|erían|iría|irían|ará|arán|erá|erán|irá|irán)(?!\p{L})/iu.test(
    s.replace(
      /\b(?:secretaría|subsecretaría|maría|mayoría|minoría|ingeniería|minería|policía|cancillería|librería)\b/giu,
      "",
    ),
  );
const days =
  /\b(?:lunes|martes|miercoles|jueves|viernes|sabado|domingo|enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre)\b/g;

export function speakerSupported(speaker: string, text: string) {
  const raw = normalize(text),
    key = normalize(speaker);
  if (
    !key ||
    !(" " + words(raw).join(" ") + " ").includes(
      " " + words(key).join(" ") + " ",
    )
  )
    return false;
  const offset = raw.indexOf(key);
  if (offset < 0) return false;
  const near = raw.slice(Math.max(0, offset - 65), offset + key.length + 65);
  return speech.test(near) || (/[“«”»"]/.test(near) && raw.includes(key + ":"));
}

function sameAmount(
  a: ReturnType<typeof quantities>[number],
  b: ReturnType<typeof quantities>[number],
) {
  return (
    a.number === b.number && a.unit === b.unit && a.currency === b.currency
  );
}

export function marketTime(text: string) {
  const v = normalize(text);
  if (/\b(cierre|cerr[oó]|al final de la jornada)\b/.test(v)) return "close";
  if (/\b(apertura|abrio|a primera hora|al comienzo de la jornada)\b/.test(v))
    return "open";
  return v.match(
    /\b(?:a las |hora )?([012]?\d[:.][0-5]\d)\s*(?:hs?|horas?)\b/,
  )?.[1];
}

// Coordinated actions often slip into an otherwise correct summary. Check
// explicit infinitives independently of the proper names in the sentence.
function checkActions(text: string, source: string, id: number) {
  for (const match of text.matchAll(
    /\b(?:a|para|de|sin|poder|puede|podria|decidio|busca|quiere|ordeno|y) ([a-z]{3,})(ar|er|ir)\b/g,
  )) {
    const [full, stem] = match;
    if (
      /\b(?:poder|lugar|partir|mujer|mayor|menor|cualquier|ayer|taller|motor|dolar|titular|militar|popular|sector)$/.test(
        full,
      )
    )
      continue;
    const verb = new RegExp(
      "\\b" +
        stem +
        "(?:ar|er|ir|aron|an|a|o|e|ia|en|emos|ian|io|ieron|ido|ado|ada|iendo|ando|ara|eran|ara[n]?|ira|era)\\b",
    );
    if (verb.test(source)) continue;
    const payment =
      /\b(?:cubrir|pagar|cubri\w+|cancelar|saldar|afrontar|financiar)\b/;
    if (payment.test(full) && payment.test(source)) continue;
    throw new EvidenceError("Unsupported action #" + id);
  }
}

// Additional actions, locations and relative time clauses each need
// evidence. A matching number alone cannot substantiate the entire sentence.
function checkDetails(written: string, source: string, p: Passage) {
  const details = written
    .split(
      /\s+(?:y|e|tras|luego de|despues de|durante|en (?:el|la|las|los)|debido a)\s+/,
    )
    .slice(1);
  if (!details.length) return;
  const stop = new Set([
    "para",
    "unos",
    "unas",
    "sobre",
    "desde",
    "hasta",
    "entre",
    "como",
    "ante",
    "menos",
    "todos",
    "todas",
    "esta",
    "este",
    "esto",
    "cada",
    "dicho",
    "otra",
    "otros",
    "millones",
    "pesos",
    "dolares",
  ]);
  const support = words(source).map((w) => w.slice(0, 5));
  for (const detail of details) {
    const terms = words(detail).filter((w) => w.length >= 4 && !stop.has(w));
    if (!terms.length || terms.some((w) => support.includes(w.slice(0, 5))))
      continue;
    // A title can disambiguate an acronym in the name of an entity.
    if ("article" in p) {
      const { title } = (p as Passage & { article: SourceArticle }).article;
      const acronyms =
        title.match(/\b(?=\p{L}*[A-Z]\p{L}*[A-Z])\p{L}{3,}\b/gu) ?? [];
      if (acronyms.some((abbr) => terms.includes(normalize(abbr)))) continue;
    }
    throw new EvidenceError("Unsupported qualifier #" + p.id);
  }
}

function checkScope(written: string, source: string, id: number) {
  // A report on a live broadcast may describe an event that has ended.
  const ongoing =
    /\b(realizan?|brindan?|transmiten?|mantienen?|participan?|entrevistan? a|estan? en (?:vivo|directo))\b/;
  if (
    /\ben (?:vivo|directo)\b/.test(written) &&
    ongoing.test(written) &&
    !ongoing.test(source)
  )
    throw new EvidenceError("Unsupported live status #" + id);
  // An accusation about an agency does not substantiate a specific piece
  // of evidence ("por los audios de ...") mentioned in a different note.
  for (const [, object] of written.matchAll(
    /\b(?:por|sobre|tras|ante) (?:el|la|los|las) ([a-z]{4,}) (?:de|del) /g,
  )) {
    if (!words(source).some((word) => word.slice(0, 5) === object.slice(0, 5)))
      throw new EvidenceError("Unsupported object #" + id);
  }
  // Keep the population of a partial claim attached to its qualifier.
  const subset =
    /\b(?:una parte|un sector|una porcion|una fraccion|la mayoria|una minoria) (?:del |de (?:la |los |las )?)([a-z]{4,})\b/g;
  for (const [phrase, population] of source.matchAll(subset)) {
    if (words(written).includes(population) && !written.includes(phrase))
      throw new EvidenceError("Lost scope #" + id);
  }
  // A municipal or provincial institution must not turn into an
  // unqualified national one in the abstract or the headline.
  for (const [, body, scope] of source.matchAll(
    /\b(consejo de la magistratura|ministerio de [a-z]+|camara de [a-z]+|gobierno|legislatura|justicia) de la (ciudad|provincia)\b/g,
  )) {
    if (written.includes(body) && !words(written).includes(scope))
      throw new EvidenceError("Lost jurisdiction #" + id);
  }
}

function requiredQualifier(source: string, text: string) {
  for (const qualifier of [
    "hasta",
    "mas de",
    "menos de",
    "al menos",
    "como maximo",
    "cerca de",
    "alrededor de",
  ]) {
    const segment = source
      .split(new RegExp("\\b" + qualifier + "\\b"))
      .slice(1);
    for (const part of segment) {
      if (!/^\s*(?:(?:us|u|ars)\s*)?\$?s?\s*\d/.test(part)) continue;
      const amount = quantities(part)[0];
      if (
        amount &&
        quantities(text).some((q) => sameAmount(q, amount)) &&
        !text.includes(qualifier)
      )
        throw new EvidenceError("Lost limit");
    }
  }
}

// A proper name, place or acronym in the neutral account has to occur
// in EACH cited passage. Never assemble a name from adjacent articles.
function namedDetails(text: string, p: Passage) {
  const source = words(p.text);
  const title =
    "article" in p
      ? words((p as Passage & { article: SourceArticle }).article.title)
      : [];
  // A generic "la compañía" can be resolved through an initialism in
  // its own heading. Require each letter of any expansion to match.
  const company = /\b(empresa|compania|firma|sociedad)\b/.test(
    normalize(p.text),
  );
  const identity = new Set<string>();
  if (company)
    for (const [, name] of text.matchAll(/\(([\p{L}]{3,10})\)/gu)) {
      const initials = normalize(name);
      if (!title.includes(initials)) continue;
      const prefix = words(text.split("(" + name + ")")[0]).slice(
        -initials.length,
      );
      if (prefix.map((w) => w[0]).join("") !== initials) continue;
      identity.add(initials);
      for (const w of prefix) identity.add(w);
    }
  const terms = text.match(/[\p{L}\p{N}]+/gu) ?? [];
  const stop = new Set([
    "el",
    "la",
    "un",
    "una",
    "los",
    "las",
    "del",
    "al",
    "con",
    "por",
    "para",
    "en",
    "tras",
    "segun",
    "este",
    "esta",
    "us",
    "usd",
    "ars",
  ]);
  for (const [i, term] of terms.entries()) {
    if (term.length < 2 || !/^\p{Lu}/u.test(term)) continue;
    const v = normalize(term);
    if (stop.has(v) || source.includes(v) || identity.has(v)) continue;
    if (v === "gobierno" && /\bel estado\b/.test(normalize(p.text))) continue;
    // The first capital is often a verb. Initialisms remain significant.
    if (i === 0 && !/^\p{Lu}{2}/u.test(term) && !/\p{Lu}.*\p{Lu}/u.test(term))
      continue;
    if (/^\p{Lu}\p{L}*\p{Lu}\p{L}*$/u.test(term) && term.length <= 7) {
      const letters = source.map((s) => s[0]).join("");
      if (letters.includes(v)) continue;
    }
    throw new EvidenceError("Unsupported name #" + p.id);
  }
}
export function checkText(
  text: string,
  p: Passage,
  field: "fact" | "version" | "focus" | "headline",
) {
  const raw = p.text;
  const source = normalize(raw),
    written = normalize(text);
  if (
    (field === "fact" || field === "headline") &&
    /\b(leyenda|legendari[oa]|icono|pol[eé]mic[oa]|dramatic[oa]|brutal|insolit[oa]|insuperable|escandalos[oa]|sorprendente|demoledor|alarmante|impactante|contundente|destroz[oa])\b/.test(
      written,
    )
  )
    throw new EvidenceError("Subjective wording");
  const values = quantities(raw);
  for (const q of quantities(text)) {
    if (!values.some((v) => sameAmount(q, v)))
      throw new EvidenceError("Unsupported quantity in " + field + " #" + p.id);
  }
  if (field === "focus") {
    titleIdentifier(text, p);
    if (
      /\b(el medio|el titular|el diario|la nota|el periodista|la cobertura)\b.{0,30}\b(pretende|quiere|busca|intenta|oculta|manipula|defiende|ataca)\b|^(pretende|busca|quiere|intenta|oculta|manipula|defiende|ataca)\b|\b(propaganda|intencion (?:editorial|del medio|del autor)|sesgo)\b/.test(
        written,
      )
    )
      throw new EvidenceError("Speculative focus");
    return;
  }
  if (field === "fact" || field === "version") namedDetails(text, p);
  titleIdentifier(
    text,
    p,
    field === "fact" && "article" in p
      ? (p as Passage & { article: SourceArticle }).article.title
      : undefined,
  );
  checkScope(written, source, p.id);
  const ratio = /\b(proporcion|porcentaje|participacion|tasa|por ciento)\b|%/;
  const count = /\b(cantidad|numero|total)\b/;
  if (
    (ratio.test(written) && count.test(source) && !ratio.test(source)) ||
    (count.test(written) && ratio.test(source) && !count.test(source))
  )
    throw new EvidenceError("Different measure #" + p.id);
  for (const day of written.match(days) ?? [])
    if (!source.includes(day))
      throw new EvidenceError("Unsupported date #" + p.id);
  if (
    /\b(ordeno|dispuso|aprobo|autorizo)\b/.test(written) &&
    !/\b(orden\w*|disp\w*|aprob\w*|aprueb\w*|autoriz\w*|confirm\w*|resolv\w*|decret\w*)\b/.test(
      source,
    )
  )
    throw new EvidenceError("Unsupported decision #" + p.id);
  requiredQualifier(source, written);
  if (field === "headline") return; // The reviewer checks meaning against the separate facts.
  if (
    negative.test(written) !== negative.test(source) &&
    words(source).length <= 35
  )
    throw new EvidenceError("Polarity mismatch #" + p.id);
  // A sentence may include an enacted measure and a separate forecast.
  // Only use a complete leading clause if it contains all the written
  // content words. The rest cannot be used to borrow numbers or conditions.
  const leading = raw.split(
    /,\s+(?:con|mientras|aunque|pero|según)\b|\s+y\s+(?=\p{L}+(?:ará|erá|irá)\b)/iu,
  )[0];
  const allInLead =
    leading !== raw &&
    words(text)
      .filter((w) => w.length >= 4)
      .every((w) => words(leading).includes(w));
  if (
    forecast(allInLead ? leading : raw) &&
    !forecast(text) &&
    !speech.test(written)
  )
    throw new EvidenceError("Lost modality #" + p.id);
  const report =
    /\b(dijo|aseguro|prometio|afirmo|advirtio|sostuvo|declaro|informo|anuncio|comunico|estimo|confirmo)\b(?! inconstitucional)/;
  if (
    speech.test(written.replace(/declaro (?:in)?constitucional/g, "")) &&
    !speech.test(source) &&
    !/[“«"]/.test(raw)
  )
    throw new EvidenceError("Unsupported speech #" + p.id);
  if (
    (/^[“«"]/.test(raw) || report.test(source)) &&
    !speech.test(written) &&
    field === "fact"
  )
    throw new EvidenceError("Unattributed statement #" + p.id);
  if (
    /\b(recibio|cobro|desembolso|concreto|reunio|aseguro|pago|obtuvo|giro|activo)\b/.test(
      written,
    ) &&
    /\b(previst\w*|aprobad\w*|anunci\w*|recibira|desembolsara|permitiria\w*|identificad\w*)\b/.test(
      source,
    ) &&
    !/\b(recibio|cobro|desembolso|concreto|reunio|pago|obtuvo|giro|activo)\b/.test(
      source,
    )
  )
    throw new EvidenceError("Unconfirmed completion #" + p.id);
  checkActions(written, source, p.id);
  checkDetails(written, source, p);
  for (const action of [
    /\b(rea(?:br|per)\w*|vuelv\w* a funcionar|volvio a funcionar)\b/,
    /\b(almorz\w*|almuerz\w*)\b/,
    /\b(causas? naturales?)\b/,
    /\b(conden\w*|sentenci\w*|culpable)\b/,
    /\b(aprobo|aprueb\w*|sancion\w*|convert\w* en ley|convirt\w* en ley)\b/,
    /\b(renunci\w*|dimiti\w*)\b/,
    /\b(derog\w*|abol\w*)\b/,
    /\b(extranjer\w*)\b/,
  ])
    if (action.test(written) && !action.test(source))
      throw new EvidenceError("Unsupported detail #" + p.id);
  // Mentioning an age or a person is not evidence of their death.
  if (
    /\b(murio|murieron|fallecio|fallecieron|muerte)\b/.test(written) &&
    !/\b(muri[oer]\w*|muere\w*|murio|muerte|fallec\w*|deceso|perdio la vida)\b/.test(
      source,
    )
  )
    throw new EvidenceError("Unsupported event #" + p.id);
}

// Models sometimes point at a headline instead of the sentence they used.
// Only realign a failed citation within that very same article, with strong
// lexical support, then send the actual replacement to independent review.
export function alignPassage(input: Evidence, id: number, text: string) {
  const chosen = passage(input, id);
  try {
    checkText(text, chosen, "fact");
    return id;
  } catch (error) {
    if (!(error instanceof EvidenceError)) throw error;
  }
  const terms = (s: string) =>
    new Set(
      words(s)
        .filter((w) => w.length > 3)
        .map((w) => w.slice(0, 5)),
    );
  const expected = terms(text);
  if (expected.size < 4) return id;
  const matches = input.passages.filter((p) => {
    if (p.note !== chosen.note || p.id === id) return false;
    const available = terms(p.text);
    const ratio =
      [...expected].filter((t) => available.has(t)).length / expected.size;
    if (ratio < 0.7) return false;
    try {
      checkText(text, p, "fact");
      return true;
    } catch (error) {
      if (!(error instanceof EvidenceError)) throw error;
      return false;
    }
  });
  return matches.length === 1 ? matches[0].id : id;
}

// Rank likely pairs to help the editor locate the same event. This is a
// retrieval aid only. A high lexical score never counts as verification.
export function evidencePairs(input: Evidence) {
  const candidates = input.passages
    .filter((p) => p.text.length >= 25)
    .map((p) => ({
      ...p,
      terms: new Set(
        words(p.text)
          .filter((t) => t.length >= 5 || /^\d+$/.test(t))
          .map((t) => t.slice(0, 6)),
      ),
      source: input.articles[p.note - 1].source_id,
      origin: input.origin[p.note - 1],
    }));
  const pairs: { left: number; right: number; score: number }[] = [];
  for (const [i, a] of candidates.entries()) {
    for (let j = i + 1; j < candidates.length; j++) {
      const b = candidates[j];
      if (a.origin === b.origin || a.source === b.source) continue;
      let common = 0;
      for (const t of a.terms) if (b.terms.has(t)) common++;
      if (common < 3) continue;
      const score = (2 * common) / (a.terms.size + b.terms.size);
      pairs.push({ left: a.id, right: b.id, score });
    }
  }
  return pairs
    .sort((a, b) => b.score - a.score || a.left - b.left)
    .slice(0, 5)
    .map(({ left, right }) => [left, right]);
}

export function copied(text: string, input: Evidence, length: number) {
  const w = words(text);
  if (w.length < length) return false;
  const haystacks = input.passages.map(
    (p) => " " + words(p.text).join(" ") + " ",
  );
  for (let i = length; i <= w.length; i++) {
    const key = " " + w.slice(i - length, i).join(" ") + " ";
    if (haystacks.some((s) => s.includes(key))) return true;
  }
  return false;
}

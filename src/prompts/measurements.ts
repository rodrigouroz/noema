import { EvidenceError, normalize, quantities, type Passage } from "./evidence";
import type { Claim } from "./claims";

// The period being measured, its cutoff and the date an article was
// published are different coordinates. Never infer one from another.
const month =
  /\b(?:enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre)\b/;
const year = /\b(?:19|20)\d\d\b/;
const date =
  /\b(?:[0-3]?\d de (?:[a-z]+)(?: de 20\d\d)?|lunes|martes|miercoles|jueves|viernes|sabado|domingo|ayer|hoy)\b/;
const cut =
  /\b(?:al cierre|en la apertura|en lo que va de|a fines de|a principios de|al \d{1,2} de|hasta el \d{1,2} de|durante|al finalizar|a lo largo de)\b/;
const threshold =
  /\b(?:super(?:a|o|an|aron|ando|aba)|rebas\w*|sobrepas\w*|exced\w*)\b/;
const movement =
  /\b(?:compr(?:a|as|an|aron|o|aba|ar|ado)|vend(?:e|io|ieron|er)|ventas?|acumul\w*|recaud\w*|desembols\w*|ingresaron|export(?:a|o|aron|aciones)|import(?:a|o|aron|aciones))\b/;
const correction =
  /\b(?:rectific\w*|corrig\w*|correccion|subsan\w*|fe de erratas|recuento definitivo)\b/;
export const rectifies = (s: string) => correction.test(normalize(s));
export function eligibility(text: string) {
  return /\b(?:exclu[sy]\w*|excluy\w*|deja\w* (?:por )?fuera|dejando fuera|amplia (?:su |el )?alcance|incluy\w*|alcanza (?:a|tambien)|unicamente|solo para|excepto|quedan fuera)\b/.test(
    normalize(text),
  );
}

function measureKind(c: Claim) {
  const action = normalize(c.action),
    object = normalize(c.object);
  const label = normalize([c.actor, c.action, c.object, c.scope].join(" "));
  if (
    /\b(?:meta|objetivo|prevision|proyeccion|estimacion|presupuesto)\b/.test(
      object,
    ) &&
    !threshold.test(action)
  )
    return "meta";
  if (/\b(?:votos?|abstenciones?|sufragios?|bancas?)\b/.test(label))
    return "recuento";
  if (
    /\b(?:inversion|piso|minimo|umbral|tope)\b/.test(label) &&
    /\b(?:minimo|umbral|piso|tope)\b/.test(label)
  )
    return "limite";
  if (
    /\b(?:interanual|variacion|porcentual|retroced\w*|aument\w*|disminuy\w*|subi\w*|cayo|bajo)\b/.test(
      label,
    ) ||
    (/^(?:trep|escal|aument)/.test(action) && !/^(?:hasta|a |en )/.test(object))
  )
    return "variacion";
  if (
    movement.test(action) ||
    movement.test(object) ||
    movement.test(normalize(c.scope))
  )
    return "flujo";
  if (
    /\b(?:reserva\w*|saldo|existencias|stock|nivel|depositos?|activos?|pasivos?)\b/.test(
      label,
    )
  )
    return "nivel";
  return "otro";
}
export function coordinates(c: Claim) {
  const kind = measureKind(c);
  const linkedPeriod = c.links?.find((l) => l.role === "period")?.value ?? "";
  // A target year can differ from the date when the target was set.
  // A comparison baseline ("since ...") is not a closing date.
  const periodText = normalize(
    // A four-digit amount such as USD 2025 is not a year.
    c.object
      .split(/\bdesde\b/i)[0]
      .replace(
        /(?:us\s*\$|u\$s|usd|ars|\$|€)\s*\d+(?:[.,]\d+)*|\d+(?=\s*(?:millones|dólares|pesos|%))/giu,
        "",
      ) +
      " " +
      c.time +
      " " +
      linkedPeriod,
  );
  const when = normalize(c.time);
  const periodYear = periodText.match(year)?.[0];
  const periodMonth = periodText.match(month)?.[0];
  const day =
    when.match(/\b[0-3]?\d de [a-z]+(?: de 20\d\d)?\b/)?.[0] ??
    when.match(date)?.[0];
  const basis = /\binteranual/.test(periodText)
    ? "interanual"
    : /\b(?:intermensual|mes anterior|mes previo)\b/.test(periodText)
      ? "intermensual"
      : undefined;
  const span = day
    ? "dia"
    : /\b(?:trimestre|trimestral)\b/.test(periodText)
      ? "trimestre"
      : /\b(?:semestre|semestral)\b/.test(periodText)
        ? "semestre"
        : /\b(?:mes|mensual)\b/.test(periodText) || periodMonth
          ? "mes"
          : /\b(?:anual|ano)\b/.test(periodText) || periodYear
            ? "ano"
            : undefined;
  const cutoff = day || (cut.test(when) ? c.time : undefined);
  const partial =
    /\b(?:en lo que (?:va|iba) de|hasta el|al cierre del|al \d{1,2} de)\b/.test(
      when,
    );
  const ratio = normalize(c.object + " " + c.scope).match(
    /\b(?:por|cada) (proyecto|persona|unidad|empresa|familia|habitante|cliente|vehiculo|mes|ano)\b/,
  )?.[1];
  const comparison = threshold.test(normalize(c.action))
    ? "above"
    : /\b(?:debajo de|inferior a|menos de)\b/.test(normalize(c.object))
      ? "below"
      : undefined;
  const tally = votes(c.object + " " + c.scope);
  const amounts = c.figures
    .flatMap(quantities)
    .filter((q) => q.currency || q.unit);
  return {
    kind,
    span,
    year: periodYear,
    month: periodMonth,
    basis,
    cutoff,
    partial,
    ratio,
    comparison,
    tally,
    amounts,
  };
}
function votes(raw: string) {
  const positions: Record<string, string> = {};
  for (const [, count, side] of normalize(raw).matchAll(
    /\b(\d+)\s+(?:votos?\s+)?(a favor|positivos?|afirmativos?|en contra|negativos?|abstenciones|abstencion)\b/g,
  )) {
    const position = /^(?:a favor|positiv|afirmativ)/.test(side)
      ? "yes"
      : /^absten/.test(side)
        ? "abstain"
        : "no";
    positions[position] = count;
  }
  return Object.keys(positions).length ? positions : undefined;
}
function conflict(left: Record<string, string>, right: Record<string, string>) {
  return Object.entries(left).some(([k, n]) => k in right && right[k] !== n);
}
function incompatibleActor(a: Claim, b: Claim) {
  const keys = (c: Claim) =>
    new Set(
      normalize(
        [
          c.actor,
          ...(c.links ?? [])
            .filter((k) => k.role === "alias")
            .map((k) => k.value),
        ].join(" "),
      )
        .match(/[a-z]{3,}/g)
        ?.filter(
          (s) =>
            !/^(?:los|las|del|sus|con|por|una|para|entidad|esta|ese|este|mismo|organismo|autoridad|gobierno|agencia|ministerio|provincia|municipio|empresa|banco|ciudad|presidente|ministro)$/.test(
              s,
            ),
        ),
    );
  const x = keys(a),
    y = keys(b);
  return x.size > 0 && y.size > 0 && ![...x].some((t) => y.has(t));
}
type Amount = ReturnType<typeof quantities>[number];
function equal(a: Amount, b: Amount) {
  return (
    a.currency === b.currency &&
    a.unit === b.unit &&
    a.number === b.number &&
    a.limit === b.limit
  );
}
export function periodReference(
  p: Passage,
  previous: Passage | undefined,
  action: string,
  time: string,
) {
  // A new subject, new metric, or ambiguous year breaks the link. The
  // associated reporting date stays unknown if the publisher omitted it.
  if (
    !previous ||
    previous.note !== p.note ||
    previous.field !== p.field ||
    time ||
    !/^(?:la entidad|el organismo|la institucion|la empresa|el indicador|el banco|la firma)\b/.test(
      normalize(p.text),
    ) ||
    !movement.test(normalize(action)) ||
    !movement.test(normalize(previous.text))
  )
    return;
  const hits = [...previous.text.matchAll(/\b(?:19|20)\d\d\b/g)];
  if (
    hits.length !== 1 ||
    !/\b(?:cerro|termino|finalizo|en el ano|durante|anual|todo el ano)\b/.test(
      normalize(previous.text),
    )
  )
    return;
  return {
    passage: previous.id,
    field: previous.field,
    role: "period" as const,
    phrase: hits[0][0],
    value: hits[0][0],
  };
}
export function incompatible(a: Claim, b: Claim) {
  const x = a.measure ?? coordinates(a),
    y = b.measure ?? coordinates(b);
  if (x.tally && y.tally && conflict(x.tally, y.tally))
    return "Different tally";
  if (x.kind !== "otro" && y.kind !== "otro" && x.kind !== y.kind)
    return "Different magnitude";
  if (x.span && y.span && x.span !== y.span) return "Different period";
  if (x.year && y.year && x.year !== y.year) return "Different year";
  if (x.month && y.month && x.month !== y.month) return "Different month";
  if (x.basis && y.basis && x.basis !== y.basis) return "Different comparison";
  if (x.cutoff && y.cutoff && x.span === "dia" && x.cutoff !== y.cutoff)
    return "Different cutoff";
  if (x.amounts.length && y.amounts.length) {
    if (x.ratio !== y.ratio) return "Different unit scope";
    if (x.comparison !== y.comparison) return "Different comparator";
    if (x.kind === "flujo" || y.kind === "flujo") {
      if (x.year !== y.year || x.month !== y.month) return "Missing period";
      if (x.cutoff !== y.cutoff) return "Different cutoff";
    }
    if (incompatibleActor(a, b)) return "Different actor";
  }
  if (
    x.amounts.length &&
    y.amounts.length &&
    !x.amounts.some((p) => y.amounts.some((q) => equal(p, q)))
  ) {
    // Different precise observations can be attributed separately. Never
    // promote one to a common amount based on an estimate or a bound.
    return "Different amount or limit";
  }
  if (
    x.kind === "flujo" &&
    y.kind === "flujo" &&
    x.span !== y.span &&
    (x.amounts.length || y.amounts.length)
  )
    return "Missing period";
}

// A single sentence can give a monthly flow, an annual flow and a closing
// balance. A matching amount elsewhere in that sentence is not a witness.
export function verifyMeasurement(text: string, c: Claim) {
  const m = c.measure ?? coordinates(c);
  const written = normalize(text);
  const amounts = quantities(text).filter((q) => q.currency || q.unit);
  const fail = (why: string) => {
    throw new EvidenceError(why + " #" + c.passage);
  };
  const record = votes(text);
  if (m.tally && record && conflict(m.tally, record))
    fail("Tally position changed");
  if (m.amounts.length && amounts.length) {
    const per = written.match(
      /\b(?:por|cada) (proyecto|persona|unidad|empresa|familia|habitante|cliente|vehiculo|mes|ano)\b/,
    )?.[1];
    if (m.ratio !== per) fail("Changed unit scope");
    if (
      m.comparison === "above" &&
      !threshold.test(written) &&
      !/\b(?:mas de|por encima de)\b/.test(written)
    )
      fail("Lost threshold");
    if (m.kind === "nivel" && !m.comparison && threshold.test(written))
      fail("Invented threshold");
  }
  if (
    m.amounts.length &&
    amounts.some((a) => !m.amounts.some((b) => equal(a, b)))
  )
    fail("Amount outside relation");
  if (m.kind === "flujo" && amounts.length) {
    if (
      m.partial &&
      !/\b(?:en lo que (?:va|iba) de|hasta el|al cierre del|al \d{1,2} de)\b/.test(
        written,
      )
    )
      fail("Lost partial period");
    if (m.year && !written.includes(m.year)) fail("Lost measurement year");
    if (m.month && !written.includes(m.month)) fail("Lost measurement month");
    if (m.span === "mes" && !m.month && !/\b(?:mes|mensual)\b/.test(written))
      fail("Lost measurement period");
    if (m.span === "ano" && !m.year && !/\b(?:ano|anual)\b/.test(written))
      fail("Lost measurement period");
    if (m.span === "dia" && m.cutoff && !written.includes(m.cutoff))
      fail("Lost measurement cutoff");
  }
  if (
    m.kind === "meta" &&
    amounts.length &&
    !/\b(?:meta|objetivo|prevision|proyeccion|estimacion|presupuesto|proyect\w*)\b/.test(
      written,
    )
  )
    fail("Lost target");
  if (
    m.kind === "nivel" &&
    amounts.length &&
    movement.test(written) &&
    !movement.test(normalize(c.action))
  )
    fail("Level as flow");
  if (
    m.kind === "flujo" &&
    amounts.length &&
    /\b(?:cerraron|nivel de|saldo de|reservas (?:eran|sumaban|alcanzaron))\b/.test(
      written,
    )
  )
    fail("Flow as level");
}

export function scopeIn(p: Passage, object: string) {
  const within = object.match(
    /\b(?:para (?:su|los|las|el|la)|a (?:su|los|las)|por (?:empresa|proyecto|persona|unidad)|en (?:todo|toda|el mercado)|de forma exclusiva|a sectores|a partir de)\s+[^,.;]{1,135}/iu,
  )?.[0];
  if (within && !/^a (?:los|las) (?:u\$s|usd|us\$|\$|\d)/i.test(within))
    return within;
  // If the unit is explicit in the predicate, carry it separately.
  return (
    object.match(/\bpor (?:empresa|proyecto|persona|unidad)\b/iu)?.[0] ??
    (eligibility(p.text) && eligibility(object) && object.length <= 140
      ? object
      : "")
  );
}

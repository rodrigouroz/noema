import { periodRange } from "./period";
import { fold } from "./search";

type Source = {
  id: string;
  title: string;
  description: string | null;
  excerpt: string | null;
  facts: string | null;
  published_at: number;
};

export type Dato = {
  id: string;
  tipo: "dolar" | "pronostico" | "alerta" | "pagos";
  titulo: string;
  valor: string;
  actualizado: string;
  resumen: string;
};

const pesos = new Intl.NumberFormat("es-AR");
const amount = String.raw`(\d{1,3}(?:\.\d{3})+|\d+)(,\d{1,2})?(?!\d|[.,]\d)`;
const side = String.raw`\s*,?\s*\(?\s*(?:(?:para|en|de|a) (?:la |el )?|al )?(?:tipo |punta |valor )?`;
const bid = new RegExp("^" + side + String.raw`compra(?:dora?)?\b\)?`);
const ask = new RegExp("^" + side + String.raw`(?:venta|vendedora?)\b`);
const pair = new RegExp(String.raw`^\s*(?:y\s*\$|[-–—/]\s*\$?)\s*` + amount);
const incompletePair = /^\s*(?:[-–—/]|y\s*\$)/;
const anotherCurrency =
  /^\s*(?:del |(?:para |en |de )?(?:el |la )?)(?:dolar |divisa )?(?:blue|paralelo|oficial|mep|ccl|cripto|mayorista|tarjeta|euro|real)\b/;

function price(lines: string[], kind: "oficial" | "blue") {
  const label =
    kind === "blue" ? "(?:dolar |divisa |el )blue" : "(?:dolar|divisa) oficial";
  const quote = new RegExp(
    String.raw`\b` +
      label +
      String.raw`\s*(?:(?:opera|opero|cotiza|cotizo|cerro(?: la ronda cambiaria)?|lo hizo|se ofrecio|se ubica|se vende|esta)\s*)?(?:a|en|:)?\s*(?:los\s*)?\$\s*` +
      amount,
  );
  for (const line of lines) {
    const first = quote.exec(line);
    if (!first) continue;
    const tail = line.slice(first.index + first[0].length);
    const buyer = bid.exec(tail);
    const rest = tail.slice(buyer?.[0].length ?? 0);
    const second = pair.exec(rest);
    let match = first;
    if (second) {
      const after = rest.slice(second[0].length);
      // A conjunction can introduce a different currency. Only an explicit
      // sale label disambiguates it as the ask of this quote.
      if (anotherCurrency.test(after.replace(ask, ""))) {
        if (buyer) continue;
      } else {
        if (/^\s*y/.test(rest) && !ask.test(after)) continue;
        if (bid.test(after) || incompletePair.test(after)) continue;
        match = second;
      }
    } else if (buyer || incompletePair.test(rest)) continue;
    const value = Number(
      match[1].replaceAll(".", "") + (match[2] ?? "").replace(",", "."),
    );
    if (value > 0 && Number.isFinite(value)) return "$" + pesos.format(value);
  }
}

const month = new Intl.DateTimeFormat("es-AR", {
  month: "long",
  timeZone: "UTC",
});
const weekdays = [
  "domingo",
  "lunes",
  "martes",
  "miercoles",
  "jueves",
  "viernes",
  "sabado",
].map((name) => new RegExp(`\\b${name}\\b`));
function otherDay(text: string, published: number) {
  const day = new Date(published - 3 * 3600000);
  return (
    /\b(manana|ayer|extendido|fin de semana)\b/.test(text) ||
    weekdays.some(
      (weekday, i) => i !== day.getUTCDay() && weekday.test(text),
    ) ||
    [
      ...text.matchAll(
        /\b(\d{1,2})°? de (enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre)\b/g,
      ),
    ].some((m) => +m[1] !== day.getUTCDate() || m[2] !== month.format(day))
  );
}

const provinces = new Map(
  [
    "Buenos Aires",
    "CABA",
    "Catamarca",
    "Chaco",
    "Chubut",
    "Córdoba",
    "Corrientes",
    "Entre Ríos",
    "Formosa",
    "Jujuy",
    "La Pampa",
    "La Rioja",
    "Mendoza",
    "Misiones",
    "Neuquén",
    "Río Negro",
    "Salta",
    "San Juan",
    "San Luis",
    "Santa Cruz",
    "Santa Fe",
    "Santiago del Estero",
    "Tierra del Fuego",
    "Tucumán",
  ].map((name) => [fold(name), name]),
);
const list = new Intl.ListFormat("es");

const warning =
  /\balerta ((?:amarilla|naranja|roja)(?: y (?:amarilla|naranja|roja))?) por ((?:tormentas?|lluvias?|vientos?|nevadas?|calor|frio)\b(?: y (?:tormentas?|lluvias?|vientos?|nevadas?|calor|frio)\b)?)(.*)/;
const inactive = /\b(levanto|ceso|finalizo|sin alerta)\b/;

function alertPlaces(rest: string) {
  const scope = rest.split(/[.:]/)[0].trimEnd();
  const places = scope.match(
    /^(?: fuertes?)?(?: para (?:este |el )?[^,]+? de [a-z]+)? (?:en|para) (?:sectores de )?(.+)$/,
  )?.[1];
  if (!places) return [];
  const names = places.split(/,\s*| y (?:en )?/).map((name) => {
    if (name === "la ciudad de buenos aires") return "CABA";
    return provinces.get(name.replace(/^la (?:provincia|ciudad) de /, ""));
  });
  // A city followed by its explicit province (e.g. Posadas, Misiones).
  if (names.length === 2 && !names[0] && names[1] && /^[a-z ]+,/.test(places))
    return [names[1]];
  return names.every((name): name is string => !!name) ? names : [];
}

function alertSummary(bulletins: RegExpMatchArray[]) {
  const groups = new Map<
    string,
    { places: Set<string>; incomplete: boolean }
  >();
  const levels = new Set<string>();
  const events = new Set<string>();
  for (const [, level, event, rest] of bulletins) {
    const colors = [...new Set(level.split(" y "))].sort();
    const phenomena = [
      ...new Set(
        event
          .replace(/\bvientos\b/g, "viento")
          .replace(/\bfrio\b/g, "frío")
          .split(" y "),
      ),
    ].sort();
    for (const color of colors) levels.add(color);
    for (const item of phenomena) events.add(item);
    const key = list.format(colors) + " por " + list.format(phenomena);
    const group = groups.get(key) ?? {
      places: new Set<string>(),
      incomplete: false,
    };
    // A combined warning need not assign both levels to each province.
    const names = colors.length === 1 ? alertPlaces(rest) : [];
    if (!names.length) group.incomplete = true;
    for (const name of names) group.places.add(name);
    groups.set(key, group);
  }
  const sorted = [...groups].sort(([a], [b]) => a.localeCompare(b, "es"));
  const result = sorted
    .map(([key, group]) => {
      const where = group.incomplete
        ? ""
        : " en " + list.format([...group.places].sort());
      return key[0].toUpperCase() + key.slice(1) + where + ".";
    })
    .join(" ");
  if (groups.size <= 3 && result.length <= 200) return result;

  // Summarize the day's reports and give a scoped, non-exhaustive example.
  const colors = [...levels].sort();
  const label =
    colors.length === 1
      ? "Alerta " + colors[0]
      : "Alertas " + list.format(colors.map((color) => color + "s"));
  const summary = label + " por " + list.format([...events].sort()) + ".";
  const example = sorted
    .filter(([, group]) => group.places.size)
    .sort(([, a], [, b]) => b.places.size - a.places.size)[0];
  if (!example) return summary;
  const [key, group] = example;
  const where = list.format([...group.places].sort().slice(0, 4));
  const detail =
    summary +
    " Por ejemplo, se emitió una alerta " +
    key +
    " en zonas de " +
    where +
    ".";
  return detail.length <= 200 ? detail : summary;
}

export function extractDatos(notes: Source[]) {
  const alerts: RegExpMatchArray[] = [];
  const rows = new Map<Dato["tipo"], Dato>();
  // Input is newest first. Keep both dollar quotes from the same report.
  for (const note of notes) {
    const title = fold(note.title);
    const lines: string[] = [
      note.title,
      note.description,
      note.excerpt,
      ...JSON.parse(note.facts ?? "[]"),
    ].filter(Boolean);
    const add = (
      tipo: Dato["tipo"],
      titulo: string,
      valor: string,
      resumen: string,
    ) => {
      if (!rows.has(tipo))
        rows.set(tipo, {
          id: note.id,
          tipo,
          titulo,
          valor,
          resumen,
          actualizado: new Date(note.published_at).toISOString(),
        });
    };
    if (/\bdolar\b/.test(title)) {
      const quotes = lines
        .map(fold)
        .filter(
          (line) =>
            !/\b(manana|previo|anterior|ayer)\b/.test(line) ||
            (/\b(referencia|ultimo dia habil)\b/.test(line) &&
              /\bcierres? de ayer\b/.test(line)),
        );
      const official = price(quotes, "oficial");
      const blue = price(quotes, "blue");
      if (official || blue)
        add(
          "dolar",
          "Dólar",
          [official && "Oficial " + official, blue && "blue " + blue]
            .filter(Boolean)
            .join(" · "),
          official ? "Dólar " + official : "Blue " + blue,
        );
    }
    if (
      /\balerta\b/.test(title) &&
      !otherDay(title, note.published_at) &&
      !inactive.test(title)
    ) {
      let selected: RegExpMatchArray | undefined;
      for (const line of lines) {
        const t = fold(line);
        const bulletin = t.match(warning);
        if (!bulletin || inactive.test(t) || otherDay(t, note.published_at))
          continue;
        // A fact may locate the same warning more precisely than the headline.
        selected ??= bulletin;
        if (
          selected[1] === bulletin[1] &&
          selected[2] === bulletin[2] &&
          alertPlaces(bulletin[3]).length
        ) {
          selected = bulletin;
          break;
        }
      }
      if (selected) {
        alerts.push(selected);
        add("alerta", "Alertas", "", "alertas");
      }
    }
    for (const line of lines) {
      const t = fold(line);
      if (
        /\b(amba|area metropolitana de buenos aires)\b/.test(title) &&
        /\b(pronostico|clima en)\b/.test(title) &&
        !otherDay(title + " " + t, note.published_at)
      ) {
        const high =
          t.match(
            /\bmaxima(?: del \d{1,2} de [a-z]+)?(?: sera| seria| prevista)?(?: de|:)?\s*(-?\d{1,2})\s*(?:°|grados)/,
          )?.[1] ?? t.match(/(-?\d{1,2})\s*(?:°|grados) de maxima/)?.[1];
        if (high && Number(high) <= 55 && Number(high) >= -20)
          add(
            "pronostico",
            "Pronóstico AMBA",
            "Máxima " + high + "°",
            "AMBA " + high + "°",
          );
      }
      if (
        /\banses\b/.test(title) &&
        /\b(calendario|cronograma|fechas) de (pagos?|cobro)\b/.test(t) &&
        !/\b(auh|asignaciones|jubilados|jubilaciones|pensiones|pensionados|pnc)\b/.test(
          t,
        )
      ) {
        const range = line.match(
          /\bdel (\d{1,2}) al (\d{1,2}) de (enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre)(?: (?:de )?(\d{4}))?\b/i,
        );
        if (
          range &&
          +range[1] >= 1 &&
          +range[1] <= +range[2] &&
          +range[2] <= 31
        ) {
          const [, start, end, month, year] = range;
          const period = month.toLowerCase() + (year ? ` de ${year}` : "");
          add(
            "pagos",
            "Pagos ANSES",
            `Calendario de ${period}: del ${start} al ${end}`,
            "ANSES",
          );
        }
      }
    }
  }
  const alert = rows.get("alerta");
  if (alert) alert.valor = alertSummary(alerts);
  return [
    rows.get("dolar"),
    rows.get("pronostico"),
    rows.get("alerta"),
    rows.get("pagos"),
  ].filter((r): r is Dato => !!r);
}

export async function datosHoy(db: D1Database, ids: string, now = Date.now()) {
  if (ids === "[]") return [];
  const { results } = await db
    .prepare(
      `SELECT a.id,a.title,a.description,a.excerpt,a.published_at,json_extract(c.card,'$.facts') AS facts
     FROM articles a JOIN article_cards c ON c.article_id=a.id
     WHERE a.id IN (SELECT value FROM json_each(?)) AND a.published_at>=? AND a.published_at<?
     ORDER BY a.published_at DESC,a.id`,
    )
    .bind(ids, ...periodRange("hoy", now)!)
    .all<Source>();
  return extractDatos(results);
}

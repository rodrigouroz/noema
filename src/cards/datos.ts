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
const pair = new RegExp(
  String.raw`^\s*(?:(?:para la |de )?\(?compra\)?\s*)?(?:y\s*\$|[-–—/]\s*\$?)\s*` +
    amount,
);
const bidOrIncompletePair =
  /^\s*(?:\(?\s*(?:para (?:la )?|de |a la )?compra|[-–—/]|y\s*\$)/;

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
    // Locally paired prices follow compra/venta order. Never cross into
    // another currency label or treat a lone compra as a quote.
    const second = pair.exec(tail);
    if (bidOrIncompletePair.test(second ? tail.slice(second[0].length) : tail))
      continue;
    const match = second ?? first;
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
];
function otherDay(text: string, published: number) {
  const day = new Date(published - 3 * 3600000);
  return (
    /\b(manana|ayer|extendido|fin de semana)\b/.test(text) ||
    weekdays.some((name, i) => i !== day.getUTCDay() && text.includes(name)) ||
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

function alertSummary(bulletins: RegExpMatchArray[]) {
  // A null scope means we can't reliably enumerate the affected provinces.
  const groups = new Map<string, Set<string> | null>();
  for (const [, level, event, rest] of bulletins) {
    const phenomenon = event
      .replace(/\bvientos\b/g, "viento")
      .replace(/\bfrio\b/g, "frío");
    const key = level[0].toUpperCase() + level.slice(1) + " por " + phenomenon;
    const scope = rest.split(":")[0].replace(/\.$/, "");
    const places = scope.match(
      /^(?: para (?:este |el )?[^,]+? de [a-z]+)? (?:en|para) (?:la provincia de )?(.+)$/,
    )?.[1];
    const group = groups.get(key);
    if (group === null) continue;
    const names = places
      ?.split(/, | y (?:en )?/)
      .map((name) => provinces.get(name));
    if (
      !names ||
      !names.every((name): name is string => !!name) ||
      level.includes(" y ")
    ) {
      groups.set(key, null);
    } else {
      groups.set(key, new Set([...(group ?? []), ...names]));
    }
  }
  const parts = [...groups]
    .sort(([a], [b]) => a.localeCompare(b, "es"))
    .map(
      ([key, group]) =>
        key + (group ? " en " + list.format([...group].sort()) : "") + ".",
    );
  const result = parts.join(" ");
  return result.length <= 200 ? result : [...groups.keys()].join(". ") + ".";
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
      for (const line of lines) {
        const t = fold(line);
        const bulletin = t.match(warning);
        if (!bulletin || inactive.test(t) || otherDay(t, note.published_at))
          continue;
        alerts.push(bulletin);
        add("alerta", "Alertas", "", "alertas");
        break;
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
          /\bdel (\d{1,2}) al (\d{1,2}) de (enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre)(?: (?:de )?\d{4})?\b/i,
        );
        if (
          range &&
          +range[1] >= 1 &&
          +range[1] <= +range[2] &&
          +range[2] <= 31
        )
          add("pagos", "Pagos ANSES", range[0], "ANSES");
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

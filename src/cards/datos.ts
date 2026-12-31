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
function price(text: string, kind: "oficial" | "blue") {
  // Require an explicit currency label in the same clause. Never use a bid.
  const match = text.match(
    new RegExp(
      String.raw`\b(?:dolar|divisa) ${kind}\s*(?:(?:opera|cotiza|se ubica|se vende|esta)\s*)?(?:a|en|:)?\s*(?:los\s*)?\$\s*(\d{1,3}(?:\.\d{3})+|\d+)(,\d{1,2})?(?!\d|[.,]\d)(?!\s*(?:para la |de )?compra)`,
    ),
  );
  if (!match) return;
  const amount = Number(
    match[1].replaceAll(".", "") + (match[2] ?? "").replace(",", "."),
  );
  if (amount > 0 && Number.isFinite(amount)) return "$" + pesos.format(amount);
}

function extractDatos(notes: Source[]) {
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
      const text = lines
        .map(fold)
        .filter((line) => !/\b(ayer|previo|anterior|manana)\b/.test(line))
        .join(" | ");
      const official = price(text, "oficial");
      const blue = price(text, "blue");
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
    for (const line of lines) {
      const t = fold(line);
      if (
        /\b(amba|area metropolitana de buenos aires)\b/.test(title + " " + t) &&
        /\b(pronostico|clima en)\b/.test(title) &&
        !/\b(manana|ayer|extendido)\b/.test(title + " " + t)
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
        /\balerta (amarilla|naranja|roja) por (tormentas?|lluvias?|vientos?|nevadas?|calor|frio)/.test(
          t,
        ) &&
        /\b(en|para) [a-z]/.test(t) &&
        !/\b(levanto|ceso|finalizo|sin alerta|ayer)\b/.test(t) &&
        line.length <= 200
      ) {
        add("alerta", "Alertas", line, "alertas");
      }
      if (/\banses\b/.test(title) && /\b(pagos|cobro|cobran)\b/.test(t)) {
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

import { z } from "zod";
import { hash } from "./transport";

const day = z.iso.date();
const bcraSeries = z.object({
  idVariable: z.number().int(),
  descripcion: z.string(),
  unidadExpresion: z.string(),
  tipoSerie: z.string(),
  periodicidad: z.string(),
  ultFechaInformada: day,
  ultValorInformado: z.number(),
});
const primaryPoint = z.object({
  idVariable: z.number().int(),
  detalle: z.array(z.object({ fecha: day, valor: z.number() })).length(1),
});
const one = <T>(rows: T[]) => {
  if (rows.length !== 1) throw Error("Ambiguous series");
  return rows[0];
};

// Specific contracts, not a guess from a series name. A stock does not establish flows.
export function reserveStock(
  catalog: unknown,
  reply: unknown,
  requested: string,
) {
  const meta = one(
    z
      .object({
        status: z.literal(200),
        results: z.array(bcraSeries.passthrough().partial()),
      })
      .parse(catalog)
      .results.filter((r) => r.idVariable === 1),
  );
  const series = bcraSeries.parse(meta);
  const point = one(
    z
      .object({ status: z.literal(200), results: z.array(primaryPoint) })
      .parse(reply).results,
  );
  if (
    series.descripcion !== "Reservas internacionales" ||
    series.unidadExpresion !== "En millones de USD" ||
    series.tipoSerie !== "Saldos" ||
    series.periodicidad !== "D" ||
    point.idVariable !== series.idVariable ||
    series.ultFechaInformada !== requested ||
    point.detalle[0].fecha !== requested ||
    point.detalle[0].valor !== series.ultValorInformado
  )
    throw Error("Series, date, unit or value mismatch");
  return {
    source: "BCRA",
    id: series.idVariable,
    measure: series.descripcion,
    scope: series.tipoSerie,
    period: requested,
    unit: series.unidadExpresion,
    value: point.detalle[0].valor,
    hash: hash(JSON.stringify(reply)),
  };
}
const datos = z.object({
  data: z.array(z.tuple([day, z.number()])),
  meta: z.tuple([
    z.object({ frequency: z.string() }),
    z.object({
      dataset: z.object({ source: z.string() }),
      field: z.object({
        id: z.string(),
        units: z.string().min(1),
        description: z.string().min(1),
        is_updated: z.string(),
        time_index_end: day,
      }),
    }),
  ]),
});
export function officialSeries(
  reply: unknown,
  expected: {
    id: string;
    unit: string;
    source: string;
    description: string;
    frequency: string;
    period: string;
  },
) {
  const table = datos.parse(reply);
  const { dataset, field } = table.meta[1];
  if (
    field.id !== expected.id ||
    dataset.source !== expected.source ||
    field.units !== expected.unit ||
    field.description !== expected.description ||
    table.meta[0].frequency !== expected.frequency
  )
    throw Error("Series or scope mismatch");
  if (
    field.is_updated.toLowerCase() !== "true" ||
    field.time_index_end < day.parse(expected.period)
  )
    throw Error("Stale series");
  const [period, value] = one(
    table.data.filter(([t]) => t === expected.period),
  );
  return {
    source: dataset.source,
    id: field.id,
    measure: field.description,
    period,
    unit: field.units,
    value,
    hash: hash(JSON.stringify(reply)),
  };
}

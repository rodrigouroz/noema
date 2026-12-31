import { expect, it } from "vitest";
import { extractDatos } from "../src/cards/datos";

function note(title: string, description = "", facts: string[] = []) {
  return {
    id: title,
    title,
    description,
    excerpt: null,
    facts: JSON.stringify(facts),
    published_at: Date.parse("2026-12-31T09:50Z"),
  };
}

const dollar = "Dólar hoy y dólar blue, EN VIVO";
it("uses the last business close quoted as today's reference from description or facts alone", () => {
  const description =
    "Al no haber mercados financieros hoy, se toman como referencia los cierres de ayer, último día hábil; la divisa oficial operó a $1655 para la venta, mientras que el blue lo hizo a $1715 para la misma operación";
  const facts = [
    "El dólar oficial cerró la ronda cambiaria a $1605 para la compra y $1655 para la venta.",
    "El dólar blue cerró a $1715.",
  ];
  for (const report of [note(dollar, description), note(dollar, "", facts)])
    expect(extractDatos([report])).toMatchObject([
      { valor: "Oficial $1.655 · blue $1.715" },
    ]);
});

it.each([
  "$1.605 (compra) y $1.655 (venta)",
  "$1.605-$1.655",
  "$1.605 / $1.655",
  "$1605 para la compra y $1655 para la venta",
])("takes the ask in %s", (pair) => {
  expect(
    extractDatos([note(dollar, "El dólar oficial cotizó a " + pair)]),
  ).toMatchObject([{ valor: "Oficial $1.655" }]);
});
it.each(["$1605 para la compra", "$1605 (compra)", "$1605 /", "$1605 ayer"])(
  "omits incomplete or historical quotes %s",
  (price) => {
    expect(
      extractDatos([note(dollar, "El dólar oficial cotiza a " + price)]),
    ).toEqual([]);
  },
);

it("groups and deduplicates today's bulletins by level and phenomenon", () => {
  const titles = ["Salta", "Misiones", "Formosa", "Salta"].map(
    (p) =>
      "Hay alerta amarilla por tormentas para este jueves 31 de diciembre en " +
      p +
      ": las zonas afectadas",
  );
  titles.push(
    "Hay alerta amarilla por viento para este jueves 31 de diciembre en Tierra del Fuego: las zonas afectadas",
    "Alerta amarilla por viento en Santa Cruz",
    "Alerta naranja por tormentas en Chaco",
    "Alerta roja por tormentas para el viernes en Mendoza",
  );
  expect(extractDatos(titles.map((t) => note(t)))).toMatchObject([
    {
      valor:
        "Amarilla por tormentas en Formosa, Misiones y Salta. Amarilla por viento en Santa Cruz y Tierra del Fuego. Naranja por tormentas en Chaco.",
    },
  ]);
});
it("doesn't imply that one named province is the whole warning", () => {
  expect(
    extractDatos([
      note("Alerta amarilla por viento en Salta"),
      note(
        "Alerta amarilla por viento en Buenos Aires y otras cuatro provincias",
      ),
    ]),
  ).toMatchObject([{ valor: "Amarilla por viento." }]);
});
it("rejects another city's maximum, future forecasts and benefit-specific payment windows", () => {
  expect(
    extractDatos([
      note(
        "Pronóstico del tiempo en Córdoba",
        "Máxima de 30 grados. En el AMBA estará fresco.",
      ),
      note("Pronóstico AMBA", "El viernes se espera una máxima de 30 grados."),
      note(
        "Calendario ANSES",
        "El calendario de pagos de AUH va del 10 al 18 de enero.",
      ),
    ]),
  ).toEqual([]);
});

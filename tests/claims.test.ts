import { expect, it } from "vitest";
import {
  checkRelation,
  literal,
  readClaims,
  readPlan,
  type Claim,
} from "../src/prompts/claims";
import {
  readAccount,
  readLead,
  visibleSupport,
  restatesHeadline,
} from "../src/prompts/account";
import {
  checkText,
  figureSpans,
  forecast,
  prepareEvidence,
  repeatedLead,
  type Passage,
} from "../src/prompts/evidence";
import {
  validateNarrative,
  validateSynthesisOutput,
} from "../src/prompts/neutral-synthesis";

const articles = (...titles: string[]) =>
  titles.map((title, i) => ({
    id: String(i),
    source_id: "medio-" + i,
    name: "Medio " + i,
    title,
    published_at: Date.UTC(2026, 11, 23, 10 + i),
    url: "https://example.org/" + i,
    excerpt: "",
  }));
const sample = (text: string): Passage => ({
  id: 1,
  note: 1,
  text,
  field: "extracto",
});
const row = (changes: Partial<Claim> = {}): Claim => ({
  id: 1,
  note: 1,
  source: "uno",
  origin: 1,
  passage: 1,
  published: null,
  field: "extracto",
  actor: "La agencia",
  action: "publicó",
  object: "el informe",
  mode: "hecho",
  time: "",
  scope: "",
  figures: [],
  text: "La agencia publicó el informe.",
  ...changes,
});

it("keeps several atomic actions and coordinates from one note, with figures scoped to each object", () => {
  const text =
    "El Ministerio aprobó hasta cerca de US$ 332 millones y pagó $32 millones el lunes a los municipios.";
  const input = prepareEvidence(articles(text));
  const claims = readClaims(
    {
      lecturas: [
        [1, 1, "El Ministerio", "aprobó", "US$ 332 millones", "", "hecho", ""],
        [
          1,
          1,
          "El Ministerio",
          "pagó",
          "$32 millones",
          "el lunes",
          "hecho",
          "a los municipios",
        ],
        [1, 1, "La autoridad", "pagó", "$32 millones", "el lunes", "hecho", ""],
      ],
    },
    input,
    input.notes,
  );
  expect(claims).toHaveLength(2);
  expect(claims[0]).toMatchObject({
    field: "título",
    passage: 1,
    origin: 1,
    text,
    action: "aprobó",
    figures: ["hasta cerca de US$ 332 millones"],
    published: "2026-12-23T10:00:00.000Z",
  });
  expect(claims[1]).toMatchObject({
    id: 2,
    passage: 1,
    text,
    action: "pagó",
    object: "$32 millones",
    time: "el lunes",
    scope: "a los municipios",
    figures: ["$32 millones"],
  });
  expect(figureSpans("El 2 pagó 332 millones", ["332 millones"])).toEqual([
    "332 millones",
  ]);
  expect(() =>
    checkText(
      "El Ministerio aprobó hasta US$ 332 millones.",
      sample(text),
      "fact",
    ),
  ).toThrow("quantity");
});

it("distinguishes an outlet angle from a reordered headline", () => {
  const title = "El Congreso aprobó la reforma tributaria de las empresas";
  expect(
    restatesHeadline(
      "Informa que la reforma tributaria de las empresas la aprobó el Congreso.",
      title,
    ),
  ).toBe(true);
  expect(
    restatesHeadline(
      "Detalla las excepciones para las empresas pequeñas.",
      title,
    ),
  ).toBe(false);
});
it("shows the qualifying clause from the same source under the focus", () => {
  const p = sample(
    "La organización recordó que según el Acuerdo de 1998, este tipo de actividades en sectores con delimitación pendiente deben informarse con anticipación, condición que no se cumplió.",
  );
  const short = "según el Acuerdo de 1998, este tipo de actividades";
  const long = visibleSupport(
    p,
    short,
    "Relaciona el reclamo con el Acuerdo de 1998 sobre aviso anticipado.",
  );
  expect(long).toBe(
    short +
      " en sectores con delimitación pendiente deben informarse con anticipación",
  );
  expect(p.text).toContain(long);
});
it("does not let another note supply a citation or infer a missing date", () => {
  const notes = articles("Ana envió el documento", "Luis envió un correo");
  const input = prepareEvidence(
    notes.map((a) => ({ ...a, published_at: null })),
  );
  const lectura = [1, 1, "Ana", "envió", "el documento", "", "hecho", ""];
  const c = readClaims(
    { lecturas: [lectura] },
    input,
    input.notes.slice(0, 1),
  )[0];
  expect(c.published).toBeNull();
  expect(() =>
    readClaims({ lecturas: [[2, ...lectura.slice(1)]] }, input, input.notes),
  ).toThrow("Incorrect note");
  expect(literal("US$332 millones", "32 millones")).toBe("");
  expect(literal("La agencia “Norte”", '"norte"')).toBe("“Norte”");
  expect(literal("El actor declaró", "declaro")).toBe("");
});

it("does not turn the counter into a person or reverse who published it", () => {
  const input = prepareEvidence(
    articles(
      'El contador que publicó Gelatina de las veces que Milei dijo "digamos"',
    ),
  );
  const claims = readClaims(
    {
      lecturas: [
        [1, 1, "El contador", "publicó", "Gelatina", "", "hecho", ""],
        [1, 1, "Gelatina", "publicó", "El contador", "", "hecho", ""],
      ],
    },
    input,
    input.notes,
  );
  expect(claims.map((c) => c.actor)).toEqual(["Gelatina"]);
  expect(() =>
    checkRelation("El contador publicó Gelatina.", claims[0]),
  ).toThrow("Reversed roles");
  expect(() =>
    checkRelation("Gelatina publicó el contador.", claims[0]),
  ).not.toThrow();
  expect(() =>
    checkRelation("Milei dijo la frase.", row({ mode: "pregunta" })),
  ).toThrow("Unasserted");
});

it("separates the FMI obligation from the confirmed transfer and preserves the date source", () => {
  const input = prepareEvidence(
    articles(
      "El Gobierno deberá pagarle US$ 332 millones al FMI.",
      "Gordo de Navidad: el Gobierno pagó US$ 332 millones al FMI",
      "El Gobierno le pagó U$S 332 millones al FMI antes de Navidad",
    ),
  );
  const claims = readClaims(
    {
      lecturas: [
        [
          1,
          1,
          "El Gobierno",
          "deberá pagarle",
          "US$ 332 millones al FMI",
          "",
          "hecho",
          "",
        ],
        [
          2,
          2,
          "el Gobierno",
          "pagó",
          "US$ 332 millones al FMI",
          "",
          "hecho",
          "",
        ],
        [
          3,
          3,
          "El Gobierno",
          "le pagó",
          "U$S 332 millones al FMI",
          "antes de Navidad",
          "hecho",
          "",
        ],
      ],
    },
    input,
    input.notes,
  );
  expect(claims[0].mode).toBe("obligacion");
  expect(() =>
    checkRelation("El Gobierno pagó US$ 332 millones al FMI.", claims[0]),
  ).toThrow("Lost obligation");
  const plan = readPlan(
    {
      coinciden: [
        [1, 2],
        [2, 3],
      ],
      contexto: [1],
      diferencias: [],
    },
    input,
    claims,
  );
  expect(plan.coinciden).toEqual([[2, 3]]);
  expect(plan.contexto).toEqual([]);
  expect(() =>
    checkText(
      "El pago se concretó antes de Navidad.",
      input.passages[1],
      "version",
    ),
  ).toThrow("Unsupported sequence");
  expect(() =>
    checkText(
      "El pago se concretó antes de Navidad.",
      input.passages[2],
      "version",
    ),
  ).not.toThrow();
});

it("keeps a monetary authority's decision for staff separate from an invitation", () => {
  const input = prepareEvidence(
    articles(
      "El Banco Central dispuso asueto para su personal e invitó a los bancos a adoptar una medida similar.",
      "El Directorio del Banco Central resolvió otorgar asueto a su personal e invitó a los bancos a adoptar similar medida.",
      "El Banco Central dispuso asueto para bancos y entidades financieras",
    ),
  );
  const claims = readClaims(
    {
      lecturas: [
        [
          1,
          1,
          "El Banco Central",
          "dispuso",
          "asueto",
          "",
          "hecho",
          "para su personal",
        ],
        [
          1,
          1,
          "El Banco Central",
          "invitó",
          "a los bancos",
          "",
          "hecho",
          "a adoptar una medida similar",
        ],
        [
          2,
          2,
          "El Directorio del Banco Central",
          "resolvió otorgar",
          "asueto",
          "",
          "hecho",
          "a su personal",
        ],
        [
          2,
          2,
          "El Directorio del Banco Central",
          "invitó",
          "a los bancos",
          "",
          "invitacion",
          "a adoptar similar medida",
        ],
        [
          3,
          3,
          "El Banco Central",
          "dispuso",
          "asueto",
          "",
          "hecho",
          "para bancos y entidades financieras",
        ],
      ],
    },
    input,
    input.notes,
  );
  const plan = readPlan(
    {
      coinciden: [
        [5, 1],
        [2, 4],
      ],
      contexto: [],
      diferencias: [],
    },
    input,
    claims,
  );
  expect(plan.coinciden[0].slice().sort()).toEqual([1, 3]);
  expect(plan.coinciden[1]).toEqual([2, 4]);
  expect(claims[1].mode).toBe("invitacion");
  expect(() =>
    checkRelation("Los bancos adhirieron a la medida.", claims[1]),
  ).toThrow("Lost invitation");
  const validate = (d: Parameters<typeof validateNarrative>[0]) =>
    validateNarrative(d, input);
  const broad =
    "El Banco Central dispuso asueto para todo el sistema financiero.";
  expect(() =>
    readLead(
      { titular: broad, texto: broad, nucleo: broad },
      claims,
      plan,
      validate,
    ),
  ).toThrow("authority");
  const limited = "El Banco Central dispuso asueto para su personal.";
  const opening = readLead(
    { titular: broad, texto: limited, nucleo: limited },
    claims,
    plan,
    validate,
  );
  expect(opening.titular).toBe(limited);
  const invitation =
    "El Banco Central invitó a los bancos a adoptar una medida similar.";
  const article = readAccount(
    { hechos: [{ par: 2, texto: invitation }], versiones: [] },
    claims,
    plan,
    opening,
    validate,
  );
  expect(article.hechos).toHaveLength(2);
  expect(article.hechos[1].pasajes.slice().sort()).toEqual([1, 2]);
});

it.each([
  ["no independent outlet", "same", 2],
  ["no independent origin", "other", 1],
])("blocks a pair with %s", (_, source, origin) => {
  const input = prepareEvidence(
    articles(
      "El club dio asueto a su personal",
      "La institución dio asueto este viernes",
    ),
  );
  const selected = [
    row({ source: "same", action: "dio", object: "asueto" }),
    row({
      id: 2,
      note: 2,
      passage: 2,
      source,
      origin,
      action: "dio",
      object: "asueto",
    }),
  ];
  expect(() =>
    readPlan(
      { coinciden: [[1, 2]], contexto: [], diferencias: [] },
      input,
      selected,
    ),
  ).toThrow("No independent relation");
});
it("does not treat a repeated wire sentence in different bodies as two witnesses", () => {
  const line =
    "La cooperativa abrió dos oficinas en el sur de la provincia el lunes.";
  expect(
    repeatedLead(sample(line), {
      ...sample("Según el cable, " + line),
      field: "bajada",
    }),
  ).toBe(true);
  const input = prepareEvidence(
    articles("El gremio dio marcha atrás", "El gremio dio asueto"),
  );
  const claims = readClaims(
    {
      lecturas: [
        [1, 1, "El gremio", "dio", "marcha atrás", "", "hecho", ""],
        [2, 2, "El gremio", "dio", "asueto", "", "hecho", ""],
      ],
    },
    input,
    input.notes,
  );
  expect(() =>
    readPlan(
      { coinciden: [[1, 2]], contexto: [], diferencias: [] },
      input,
      claims,
    ),
  ).toThrow("No independent relation");
});

it("distinguishes an objective, report, possibility and plan from a completed event", () => {
  const goal = row({
    text: "Los trabajos apuntaron a mejorar la iluminación.",
    action: "apuntaron a mejorar",
  });
  expect(() =>
    checkRelation("Los trabajos mejoraron la iluminación.", goal),
  ).toThrow("Unconfirmed outcome");
  expect(() =>
    checkRelation("Los trabajos apuntaron a mejorar la iluminación.", goal),
  ).not.toThrow();
  expect(() =>
    checkRelation(
      "La empresa pagó la deuda.",
      row({ mode: "declaracion", action: "anunció" }),
    ),
  ).toThrow("Unattributed");
  expect(() =>
    checkRelation(
      "La estación reabrió.",
      row({ mode: "previsto", action: "reabre" }),
    ),
  ).toThrow("Lost schedule");
  expect(() =>
    checkRelation(
      "El gobierno pagó la deuda.",
      row({ mode: "posible", action: "pagaría" }),
    ),
  ).toThrow("Lost possibility");
  expect(forecast("Pagaría en enero.")).toBe(true);
  expect(forecast("Gendarmería participó del operativo.")).toBe(false);
  expect(() =>
    checkText(
      "El club pagó la deuda.",
      sample("El club anunció que pagaría la deuda."),
      "version",
    ),
  ).toThrow();
});

it("requires the two sides of material disagreements but never invents an opposing account", () => {
  const claims = [
    row(),
    row({ id: 2, note: 2, origin: 2, passage: 2 }),
    row({ id: 3, passage: 3 }),
    row({ id: 4, passage: 4 }),
  ];
  const lead = {
    titular: "El informe se publicó",
    hecho: {
      texto: "La agencia publicó su informe sobre los comicios legislativos.",
      pasajes: [1, 2],
    },
  };
  const data = {
    id: 3,
    texto: "La comisión contabilizó 30 votos favorables en el primer recuento.",
    tipo: "discrepancia",
    vocero: "",
  };
  const other = {
    ...data,
    id: 4,
    texto: "El tribunal contabilizó 28 votos a favor en el primer recuento.",
  };
  const first = { hechos: [], versiones: [data] };
  const validate = () => {};
  const plan = {
    coinciden: [[1, 2] as [number, number]],
    contexto: [3],
    diferencias: [],
  };
  const conflict = {
    ...plan,
    diferencias: [[3, 4, "incompatible"] as [number, number, "incompatible"]],
  };
  expect(() => readAccount(first, claims, plan, lead, validate)).toThrow(
    "Incorrect discrepancy",
  );
  expect(() => readAccount(first, claims, conflict, lead, validate)).toThrow(
    "Missing attributed difference",
  );
  expect(
    readAccount(
      { ...first, versiones: [data, other] },
      claims,
      conflict,
      lead,
      validate,
    ).versiones,
  ).toHaveLength(2);
  expect(
    readAccount(
      { ...first, versiones: [{ ...data, tipo: "dato" }] },
      claims,
      plan,
      lead,
      validate,
    ).versiones[0].tipo,
  ).toBe("dato");
});

it("keeps dates unknown on private fragments and mandatory for the live pipeline", () => {
  const notes = articles(
    "El club abrió su sede",
    "La sede que el club abrió",
    "La apertura fue el martes",
  );
  const input = prepareEvidence(
    notes.map((a) => ({ ...a, published_at: null })),
  );
  const draft = {
    titular: "El club abrió su sede",
    hechos: [{ texto: "El club abrió su sede.", pasajes: [1, 2] }],
    versiones: [],
    enfoques: notes.map((a, i) => ({
      nota: i + 1,
      enfoque: "Identifica el tema.",
      apoyo: a.title,
      pasaje: i + 1,
    })),
  };
  expect(() => validateSynthesisOutput(draft, input)).toThrow(
    "Incomplete article",
  );
  const candidate = validateSynthesisOutput(draft, input, "undated-fragments");
  expect(candidate.articles.every((a) => a.published_at === null)).toBe(true);
});

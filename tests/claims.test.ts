import { expect, it } from "vitest";
import {
  checkRelation,
  literal,
  readClaims,
  readPlan,
  type Claim,
  type SelectionAudit,
  documentedNames,
} from "../src/prompts/claims";
import {
  coordinates,
  incompatible,
  verifyMeasurement,
  periodReference,
} from "../src/prompts/measurements";
import {
  readAccount,
  accountPrompt,
  focusChoices,
  readLead,
  visibleSupport,
  retainContribution,
  restatesHeadline,
} from "../src/prompts/account";
import {
  checkText,
  figureSpans,
  forecast,
  prepareEvidence,
  passage,
  repeatedLead,
  type Passage,
} from "../src/prompts/evidence";
import {
  verifyEdition,
  originalQuote,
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

it("rejects a monthly flow against an annual one, retaining the full year and the reason", () => {
  const input = prepareEvidence(
    articles(
      "El Banco compró US$ 613 millones en lo que va de diciembre.",
      "En todo 2026 el Banco acumuló más de US$ 17.000 millones en el mercado.",
    ),
  );
  const logs: SelectionAudit[] = [];
  const claims = readClaims(
    {
      lecturas: [
        [
          1,
          1,
          "El Banco",
          "compró",
          "US$ 613 millones",
          "en lo que va de diciembre",
          "hecho",
          "",
        ],
        [
          2,
          2,
          "el Banco",
          "acumuló",
          "más de US$ 17.000 millones",
          "En todo 2026",
          "hecho",
          "en el mercado",
        ],
      ],
    },
    input,
    input.notes,
    0,
    logs,
  );
  expect(claims[0].measure).toMatchObject({
    kind: "flujo",
    span: "mes",
    month: "diciembre",
  });
  expect(claims[1].measure).toMatchObject({
    kind: "flujo",
    span: "ano",
    year: "2026",
  });
  expect(() =>
    readPlan(
      { coinciden: [[1, 2]], contexto: [], diferencias: [] },
      input,
      claims,
      logs,
    ),
  ).toThrow("No independent relation");
  expect(logs).toContainEqual(
    expect.objectContaining({
      step: "pair",
      status: "excluded",
      reason: "Different period",
      passage: 1,
      other: 2,
    }),
  );
  expect(() =>
    verifyMeasurement(
      "El Banco acumuló más de US$ 17.000 millones.",
      claims[1],
    ),
  ).toThrow("Lost measurement year");
  expect(() =>
    verifyMeasurement(
      "El Banco acumuló más de US$ 17.000 millones en todo 2026.",
      claims[1],
    ),
  ).not.toThrow();
  expect(() =>
    verifyMeasurement(
      "El Banco compró US$ 613 millones en lo que va de noviembre.",
      claims[0],
    ),
  ).toThrow("Lost measurement month");
  expect(() =>
    verifyMeasurement(
      "El Banco compró US$ 613 millones en diciembre.",
      claims[0],
    ),
  ).toThrow("Lost partial period");
});
it("separates units, roles, stock, target, change, basis, bounds and reporting cutoffs", () => {
  const x = row({
    actor: "Ministerio de Salud",
    action: "compró",
    object: "US$ 44 millones",
    time: "el 12 de marzo de 2026",
    figures: ["US$ 44 millones"],
  });
  expect(incompatible(x, { ...x, time: "el 13 de marzo de 2026" })).toBe(
    "Different cutoff",
  );
  expect(incompatible(x, { ...x, time: "el 12 de marzo de 2025" })).toBe(
    "Different year",
  );
  expect(incompatible(x, { ...x, actor: "Ministerio de Cultura" })).toBe(
    "Different actor",
  );
  expect(incompatible(x, { ...x, scope: "por proyecto" })).toBe(
    "Different unit scope",
  );
  expect(incompatible(x, { ...x, figures: ["más de US$ 44 millones"] })).toBe(
    "Different amount or limit",
  );
  expect(incompatible(x, { ...x, time: "" })).toBe("Missing period");
  const stock = {
    ...x,
    actor: "Las reservas",
    action: "cerraron",
    object: "en US$ 44 millones",
  };
  expect(incompatible(x, stock)).toBe("Different magnitude");
  expect(incompatible(stock, { ...stock, action: "superaron" })).toBe(
    "Different comparator",
  );
  expect(() =>
    verifyMeasurement("Las reservas cerraron en US$ 44 millones.", {
      ...stock,
      action: "superaron",
    }),
  ).toThrow("Lost threshold");
  expect(() =>
    verifyMeasurement(
      "El Ministerio compró US$ 44 millones por proyecto el 12 de marzo de 2026.",
      x,
    ),
  ).toThrow("unit scope");
  const goal = {
    ...x,
    action: "definió",
    object: "una meta de compras de US$ 44 millones para 2026",
    time: "a fines de 2025",
  };
  expect(coordinates(goal)).toMatchObject({
    year: "2026",
    cutoff: "a fines de 2025",
    kind: "meta",
  });
  expect(() =>
    verifyMeasurement(
      "El Ministerio de Salud compró US$ 44 millones en 2026.",
      goal,
    ),
  ).toThrow("Lost target");
  const change = {
    ...x,
    action: "aumentó",
    object: "un 4% interanual",
    figures: ["4%"],
  };
  expect(
    incompatible(change, { ...change, object: "un 4% intermensual" }),
  ).toBe("Different comparison");
  expect(
    coordinates({ ...x, time: "", object: "USD 2025" }).year,
  ).toBeUndefined();
});
it("preserves each side of a tally and orders corrections as updates, never as two unresolved results", () => {
  const notes = articles(
    "El Congreso aprobó el proyecto y lo convirtió en ley por 134 votos a favor, 96 en contra y 5 abstenciones.",
    "La Cámara convirtió en ley el proyecto con 133 votos a favor, 97 en contra y 5 abstenciones.",
  );
  notes[1].excerpt = "La diputada rectificó su voto.";
  const input = prepareEvidence(notes);
  const claims = readClaims(
    {
      lecturas: [
        [
          1,
          1,
          "El Congreso",
          "convirtió en ley",
          "el proyecto",
          "",
          "hecho",
          "",
        ],
        [2, 2, "La Cámara", "convirtió en ley", "el proyecto", "", "hecho", ""],
        [
          1,
          1,
          "El Congreso",
          "aprobó",
          "el proyecto",
          "",
          "hecho",
          "134 votos a favor, 96 en contra y 5 abstenciones",
        ],
        [
          2,
          2,
          "La Cámara",
          "convirtió en ley",
          "el proyecto",
          "",
          "hecho",
          "133 votos a favor, 97 en contra y 5 abstenciones",
        ],
        [2, 3, "La diputada", "rectificó", "su voto", "", "hecho", ""],
      ],
    },
    input,
    input.notes,
  );
  const plan = readPlan(
    {
      coinciden: [
        [1, 2],
        [3, 4],
      ],
      contexto: [],
      diferencias: [[3, 4, "incompatible"]],
    },
    input,
    claims,
  );
  expect(plan.coinciden).toEqual([[1, 2]]);
  expect(plan.diferencias).toEqual([[3, 4, "actualizacion"]]);
  expect(plan.required?.map((c) => c.kind)).toEqual([
    "recuento",
    "recuento",
    "rectificacion",
    "resultado",
  ]);
  expect(() =>
    verifyMeasurement(
      "Hubo 97 votos a favor, 133 en contra y 5 abstenciones.",
      claims[3],
    ),
  ).toThrow("Tally position");
});
it("uses only a documented name from the same article and leaves unnamed actors absent", () => {
  const a = articles(
    "La Cámara convirtió en ley el Régimen de Desarrollo Regional.",
    "La Cámara aprobó el RDR.",
  );
  a[0].excerpt =
    "El Congreso sancionó el Régimen de Desarrollo Regional (“RDR”). Se aprobó definitivamente el proyecto.";
  const input = prepareEvidence(a);
  const links = documentedNames(input, input.passages[0]);
  expect(links).toEqual([
    {
      passage: 2,
      field: "extracto",
      role: "alias",
      phrase: "Régimen de Desarrollo Regional (“RDR”)",
      value: "RDR",
    },
  ]);
  const audit: SelectionAudit[] = [];
  const claims = readClaims(
    {
      lecturas: [
        [
          1,
          1,
          "La Cámara",
          "convirtió en ley",
          "el Régimen de Desarrollo Regional",
          "",
          "hecho",
          "",
        ],
        [1, 3, "", "Se aprobó definitivamente", "el proyecto", "", "hecho", ""],
        [2, 4, "La Cámara", "aprobó", "el RDR", "", "hecho", ""],
      ],
    },
    input,
    input.notes,
    0,
    audit,
  );
  expect(claims[1].actor).toBe("");
  expect(audit).toContainEqual(
    expect.objectContaining({
      status: "missing",
      passage: 3,
      reason: "No explicit actor",
    }),
  );
  expect(audit).toContainEqual(
    expect.objectContaining({
      status: "missing",
      passage: 2,
      reason: "Passage not extracted",
    }),
  );
  expect(documentedNames(input, { ...input.passages[0], note: 2 })).toEqual([]);
  const lead = {
    titular: "La Cámara aprobó el RDR",
    hechos: [{ texto: "La Cámara aprobó el RDR.", pasajes: [1, 4] }],
    versiones: [],
    enfoques: [],
  };
  const verified = validateNarrative(lead, input);
  expect(verified.sharedFacts[0].evidence[0].aliasContext).toEqual(links[0]);
  a[0].excerpt = "";
  expect(() =>
    validateNarrative(
      { ...lead, hechos: [{ ...lead.hechos[0], pasajes: [1, 2] }] },
      prepareEvidence(a),
    ),
  ).toThrow("Unsupported name");
});
it("logs exact links and omissions and blocks importing a figure from the previous sentence", async () => {
  const a = articles("El informe se difundió", "La agencia publicó su informe");
  a[0].excerpt =
    "Las reservas de la entidad superaron los US$ 50 millones. Según el informe, cerraron en US$ 51 millones. El organismo terminó 2026 con compras de divisas. La entidad acumuló más de US$ 18 millones en el mercado.";
  const input = prepareEvidence(a);
  const audit: SelectionAudit[] = [];
  const claims = readClaims(
    {
      lecturas: [
        [
          1,
          3,
          "Las reservas de la entidad",
          "cerraron",
          "en US$ 51 millones",
          "",
          "hecho",
          "",
        ],
        [
          1,
          5,
          "La entidad",
          "acumuló",
          "más de US$ 18 millones",
          "",
          "hecho",
          "en el mercado",
        ],
        [1, 3, "El banco", "cerraron", "en US$ 51 millones", "", "hecho", ""],
      ],
    },
    input,
    input.notes.slice(0, 1),
    0,
    audit,
  );
  expect(audit).toContainEqual(
    expect.objectContaining({
      status: "linked",
      reason: "actor",
      passage: 3,
      other: 2,
    }),
  );
  expect(audit).toContainEqual(
    expect.objectContaining({
      status: "excluded",
      reason: "Nonliteral actor",
      passage: 3,
    }),
  );
  expect(claims[1].measure?.year).toBe("2026");
  expect(
    periodReference(
      input.passages[4],
      { ...input.passages[3], note: 2 },
      "acumuló",
      "",
    ),
  ).toBeUndefined();
  const v = {
    tipo: "dato" as const,
    texto: "La entidad acumuló más de US$ 18 millones en 2026.",
    pasaje: 5,
    vocero: "",
    antecedente: { pasaje: 4, funcion: "period" as const, dato: "2026" },
  };
  const draft = {
    titular: "El informe se difundió",
    hechos: [{ texto: "El informe se difundió.", pasajes: [1, 6] }],
    versiones: [v],
    enfoques: [],
  };
  const make = (change: Partial<typeof v>) => ({
    ...draft,
    versiones: [{ ...v, ...change }],
  });
  const output = validateNarrative(draft, input);
  expect(output.attributedClaims[0].evidence).toMatchObject({
    context: { passage: 4, role: "period", phrase: "2026" },
  });
  expect(() =>
    validateNarrative(make({ antecedente: undefined }), input),
  ).toThrow("Unsupported quantity");
  expect(() =>
    validateNarrative(
      make({ antecedente: { ...v.antecedente, pasaje: 2 } }),
      input,
    ),
  ).toThrow("Unsupported antecedent");
  expect(() =>
    validateNarrative(
      make({ texto: "La entidad acumuló más de US$ 50 millones en 2026." }),
      input,
    ),
  ).toThrow("Unsupported quantity");
  const checks = [
    {
      titular: true,
      hechos: [a[0].title, a[1].title],
      versiones: ["La entidad acumuló"],
      enfoques: [],
      conflictoOmitido: false,
    },
    { cita: a[0].title, faltan: [] },
    { cita: a[1].title, faltan: [] },
    { cita: "La entidad acumuló", faltan: [] },
  ];
  await expect(
    verifyEdition(draft, input, async () => checks.shift()),
  ).rejects.toThrow("Incomplete proof #5");
});
it("never uses a prior obligation or a lower bound to prove a payment, nor keeps a stale alternative", () => {
  const input = prepareEvidence(
    articles(
      "El Gobierno debe pagarle más de US$330 millones al FMI.",
      "El Gobierno pagó US$ 332 millones al FMI",
      "El Gobierno le pagó U$S 332 millones al FMI antes del feriado",
      "El Gobierno debe pagarle más de US$330 millones al BID.",
    ),
  );
  const claims = readClaims(
    {
      lecturas: [
        [
          1,
          1,
          "El Gobierno",
          "debe pagarle",
          "más de US$330 millones",
          "",
          "obligacion",
          "al FMI",
        ],
        [
          2,
          2,
          "El Gobierno",
          "pagó",
          "US$ 332 millones",
          "",
          "hecho",
          "al FMI",
        ],
        [
          3,
          3,
          "El Gobierno",
          "le pagó",
          "U$S 332 millones",
          "",
          "hecho",
          "al FMI",
        ],
        [
          4,
          4,
          "El Gobierno",
          "debe pagarle",
          "más de US$330 millones",
          "",
          "obligacion",
          "al BID",
        ],
      ],
    },
    input,
    input.notes,
  );
  claims[3].published = claims[0].published;
  const audit: SelectionAudit[] = [];
  const plan = readPlan(
    {
      coinciden: [
        [1, 2],
        [2, 3],
      ],
      contexto: [4],
      diferencias: [[1, 2, "incierta"]],
    },
    input,
    claims,
    audit,
  );
  expect(plan.coinciden).toEqual([[2, 3]]);
  expect(plan.diferencias).toEqual([]);
  expect(plan.contexto).toEqual([4]);
  expect(audit).toContainEqual(
    expect.objectContaining({ reason: "Superseded by completion", passage: 1 }),
  );
});
it("offers the writer only contiguous excerpts from each original", () => {
  const notes = articles("El Concejo aprobó una excepción");
  notes[0].excerpt =
    "La decisión rige para su personal. La entidad invitó a las empresas a adoptar una medida similar, pero mantuvo sus servicios esenciales durante el receso de invierno en todo el territorio de la provincia.";
  const input = prepareEvidence(notes);
  const choices = focusChoices(input, []);
  expect(choices[0].opciones.length).toBeGreaterThan(1);
  for (const option of choices[0].opciones) {
    expect(option).toHaveProperty("apoyo");
    if ("apoyo" in option)
      expect(input.passages[option.pasaje - 1].text).toContain(option.apoyo);
  }
});

it("distinguishes a definitive decision before the colon from its expected effect", () => {
  const text = "Es ley la reforma escolar: prevé beneficios para los alumnos";
  expect(() =>
    checkText("Es ley la reforma escolar.", sample(text), "fact"),
  ).not.toThrow();
  expect(() =>
    checkText("Los alumnos recibieron beneficios.", sample(text), "fact"),
  ).toThrow();
});
it("retains a long exact citation including its qualifications and the original spaces", () => {
  const a = articles("El Concejo votó el plan");
  const text =
    "La Cámara aceptó los cambios introducidos en el Senado y convirtió en ley el régimen de desarrollo regional para las pequeñas empresas del sur.";
  a[0].excerpt = text.replace("Senado y", "Senado  y");
  const p = passage(prepareEvidence(a), 2);
  expect(originalQuote(p, text)).toBe(a[0].excerpt.slice(0, -1));
  expect(originalQuote(p, text.replace("sur", "norte"))).toBeUndefined();
});
it("prioritizes the enacted result over intermediate steps and keeps other pairs available beside mandatory context", () => {
  const notes = articles(
    "La Cámara convirtió en ley el Régimen de Desarrollo Regional.",
    "Es ley el RDR: prevé beneficios para las pymes.",
    "La Cámara dio curso al trámite de la norma.",
  );
  notes[0].excerpt =
    "El Congreso sancionó el Régimen de Desarrollo Regional (“RDR”). La reforma garantiza estabilidad por 20 años.";
  notes[1].excerpt = "Contempla estabilidad fiscal por 20 años.";
  const input = prepareEvidence(notes);
  const claims = readClaims(
    {
      lecturas: [
        [
          1,
          1,
          "La Cámara",
          "convirtió en ley",
          "el Régimen de Desarrollo Regional",
          "",
          "hecho",
          "",
        ],
        [
          1,
          3,
          "La reforma",
          "garantiza",
          "estabilidad por 20 años",
          "",
          "hecho",
          "",
        ],
        [2, 4, "", "Es ley", "el RDR", "", "hecho", ""],
        [
          2,
          5,
          "",
          "Contempla",
          "estabilidad fiscal",
          "por 20 años",
          "hecho",
          "",
        ],
        [
          3,
          6,
          "La Cámara",
          "dio curso",
          "al trámite de la norma",
          "",
          "hecho",
          "",
        ],
      ],
    },
    input,
    input.notes,
  );
  const selected = readPlan(
    { coinciden: [[2, 4]], contexto: [], diferencias: [] },
    input,
    claims,
  );
  expect(selected.coinciden).toEqual([
    [1, 3],
    [2, 4],
  ]);
  const lead = {
    titular: "Es ley el RDR",
    hecho: { texto: "Es ley el RDR.", pasajes: [1, 4] },
  };
  const prompt = accountPrompt(
    input,
    claims,
    {
      ...selected,
      required: [1, 2, 3, 4].map((id) => ({ id, kind: "alcance" as const })),
    },
    lead,
  );
  expect(prompt).toContain('"par":2,"A":');
  expect(() =>
    checkText(
      "Se contempla estabilidad fiscal por 20 años.",
      input.passages[2],
      "fact",
    ),
  ).toThrow("Unsupported measure qualifier");
  const news = readAccount(
    {
      hechos: [
        {
          par: 2,
          texto:
            "El régimen establece la estabilidad por 20 años en el marco de la ley.",
        },
      ],
      versiones: [],
    },
    claims,
    selected,
    lead,
    () => {},
  );
  expect(news.hechos).toHaveLength(2);
});
it("finds an explicit past event named after the verb without counting its scheduled version", () => {
  const notes = articles(
    "La estación Norte del tren reabrió sus puertas.",
    "Este lunes reabre Norte después de las obras.",
    "Ciudad: reabrió la estación Norte del tren y aún hay obras.",
  );
  const input = prepareEvidence(notes);
  const claims = readClaims(
    {
      lecturas: [
        [
          1,
          1,
          "La estación Norte del tren",
          "reabrió",
          "sus puertas",
          "",
          "hecho",
          "",
        ],
        [2, 2, "", "reabre", "Norte", "Este lunes", "hecho", ""],
        [3, 3, "", "reabrió", "la estación Norte del tren", "", "hecho", ""],
      ],
    },
    input,
    input.notes,
  );
  expect(
    readPlan(
      { coinciden: [[1, 2]], contexto: [], diferencias: [] },
      input,
      claims,
    ).coinciden,
  ).toEqual([[1, 3]]);
  expect(claims[2].actor).toBe("");
});
it("keeps the past subjunctive in an explicit sequence distinct from a scheduled or conditional act", () => {
  const statement = "El Concejo convalidó los cambios el 22 de agosto.";
  expect(() =>
    checkText(
      statement,
      sample(
        "La medida es ley luego de que el Concejo convalidara los cambios el 22 de agosto.",
      ),
      "version",
    ),
  ).not.toThrow();
  for (const s of [
    "El Concejo convalidará los cambios el 22 de agosto.",
    "El gobierno podría avanzar después de que el Concejo convalidara los cambios el 22 de agosto.",
    "Se espera que el Concejo convalidara los cambios el 22 de agosto.",
  ])
    expect(() => checkText(statement, sample(s), "version")).toThrow();
});
it("links the monthly figure and its contiguous annual total only when both fit the displayed evidence", () => {
  const quote = "La entidad compró US$ 613 millones en lo que va de diciembre";
  const source =
    quote + ", y acumula en todo 2026 un total de US$ 17.095 millones.";
  const p = sample("Según el informe de la entidad, " + source);
  expect(
    visibleSupport(
      p,
      quote,
      "Cuantifica las compras de diciembre y el acumulado del año.",
    ),
  ).toBe(source);
  expect(visibleSupport(p, quote, "Cuantifica las compras de diciembre.")).toBe(
    quote,
  );
});

it("does not equate a contribution in a subperiod with the total that reached a target", () => {
  const p = sample(
    "Las ventas de julio permitieron superar el objetivo anual.",
  );
  for (const field of ["focus", "version", "fact"] as const) {
    expect(() =>
      checkText("Las ventas de julio superaron el objetivo anual.", p, field),
    ).toThrow("Contribution as total");
  }
  expect(() =>
    checkText(
      "Explica cómo las ventas de julio permitieron superar el objetivo anual.",
      p,
      "focus",
    ),
  ).not.toThrow();
  expect(() =>
    checkText(
      "Las ventas superaron el objetivo anual.",
      sample("Las ventas superaron el objetivo anual."),
      "fact",
    ),
  ).not.toThrow();
});

it("restores a dropped governing verb only for a matching subject, result and number", () => {
  const support =
    "Las ventas realizadas durante julio permitieron superar el objetivo anual.";
  const proposal =
    "Señala que las ventas de julio superaron el objetivo anual.";
  const corrected = retainContribution(proposal, support);
  expect(corrected).toBe(
    "Señala que las ventas de julio permitieron superar el objetivo anual.",
  );
  expect(() => checkText(corrected, sample(support), "focus")).not.toThrow();
  for (const unsafe of [
    proposal.replace("julio", "junio"),
    proposal.replace("superaron", "alcanzaron"),
    proposal.replace("superaron", "superó"),
    proposal.replace("superaron", "no superaron"),
    proposal.replace("las ventas", "solo las ventas"),
    proposal.replace("objetivo anual", "límite máximo"),
  ]) {
    expect(retainContribution(unsafe, support)).toBe(unsafe);
    expect(() => checkText(unsafe, sample(support), "focus")).toThrow();
  }
});

it("distinguishes continuing an existing operation from authorizing the whole operation", () => {
  const p = sample("El decreto autorizó la continuación de las obras.");
  expect(() =>
    checkText("El decreto autorizó las obras.", p, "version"),
  ).toThrow("Lost continuation");
  expect(() =>
    checkText(
      "El decreto autorizó la continuación de las obras.",
      p,
      "version",
    ),
  ).not.toThrow();
});

it("names the source of an unattributed quotation without inventing its speaker", () => {
  const notes = articles(
    "El club abrió el estadio luego de las obras.",
    "Tras los trabajos, el club abrió el estadio.",
    "La renovación del estadio",
  );
  notes[2].name = "La Ciudad";
  notes[2].excerpt = "“La obra incluyó un jardín de invierno”.";
  const s = "El club abrió el estadio.";
  const report = validateNarrative(
    {
      titular: s,
      hechos: [{ texto: s, pasajes: [1, 2] }],
      versiones: [
        {
          tipo: "dato",
          vocero: "",
          texto: "Según la cita, la obra incluyó un jardín de invierno.",
          pasaje: 4,
        },
      ],
      enfoques: [],
    },
    prepareEvidence(notes),
  );
  expect(report.attributedClaims[0]).toMatchObject({
    source: "La Ciudad",
    sourceUrl: notes[2].url,
    claim:
      "Según una cita publicada por La Ciudad, la obra incluyó un jardín de invierno.",
    kind: "dato",
  });
});

it("expands a short quote to the SAME intact sentence when another date is required", () => {
  const a = articles("Apertura del centro de salud");
  a[0].excerpt =
    "El centro abrió el 14 de abril tras permanecer cerrado desde el 5 de enero. Otro centro sigue en obras.";
  const p = passage(prepareEvidence(a), 2);
  const fragment = "abrió el 14 de abril";
  expect(
    originalQuote(
      p,
      fragment,
      "El centro permaneció cerrado desde el 5 de enero.",
    ),
  ).toBe(p.text);
  expect(originalQuote(p, fragment, "Abrió el 14 de abril.")).toBe(fragment);
  expect(
    originalQuote(
      p,
      "Otro centro sigue en obras",
      "El centro permaneció cerrado desde el 5 de enero.",
    ),
  ).toBeUndefined();
});

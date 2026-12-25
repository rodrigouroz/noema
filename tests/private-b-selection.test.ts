import { describe, expect, it } from "vitest";
import { prepareEvidence, type SourceArticle } from "../src/prompts/evidence";
import { evaluate } from "../scripts/private-b/review";
import {
  type GenerateB,
  validateWitness,
  independent,
} from "../scripts/private-b/structured";
import {
  contextFor,
  precisionIssue,
  prioritize,
  roleOf,
  sharedText,
  type Candidate,
  type Role,
} from "../scripts/private-b/selection";

const row = (text: string, id: number, role: Role = "contexto"): Candidate => ({
  text,
  refs: [[id]],
  role,
  block: id,
  kind: role === "disputa" ? "diferencia" : "contexto",
});
const core = row("La cooperativa acordó una nueva escala.", 1, "estado");
const note = (
  id: number,
  excerpt: string,
  title = "La cooperativa acordó una nueva escala.",
): SourceArticle => ({
  id: String(id),
  source_id: "medio" + id,
  name: "Editor " + id,
  title,
  excerpt,
  url: "https://example.org/" + id,
  published_at: 1700000000000,
});
const data = prepareEvidence([
  note(1, "El convenio abarca la zona norte."),
  note(
    2,
    "El nuevo esquema regirá desde marzo.",
    "Los socios de la cooperativa acordaron una nueva escala.",
  ),
  note(
    3,
    "Las negociaciones duraron cinco meses.",
    "El acuerdo fue aprobado por los socios.",
  ),
]);
const detail = [
  "contexto",
  "El convenio abarca la zona norte.",
  [2],
  "alcance",
];
const frames = [
  [1, "Precisa que el convenio abarca la zona norte.", [2]],
  [2, "Destaca la vigencia del nuevo esquema desde marzo.", [4]],
  [3, "Describe las negociaciones que duraron cinco meses.", [6]],
];
function run(
  datos: unknown[],
  options: {
    frames?: unknown;
    nucleo?: unknown;
    errors?: Record<string, string>;
    repetidos?: unknown;
  } = {},
) {
  const mock: GenerateB = async ({ stage, input }) => {
    if (stage === "selection")
      return structuredClone({
        nucleo: options.nucleo ?? ["hecho", core.text, [1, 3]],
        datos,
      });
    if (stage === "coverage") return { medios: options.frames ?? frames };
    const { pruebas } = JSON.parse(
      input.messages[0].content.split("\nDATOS\n").at(-1)!,
    );
    expect(pruebas.v1).toMatchObject({ nota: 1, bloque: 1, entorno: [] });
    return {
      titulo: "ok",
      diferencias: "ok",
      pruebas: {
        ...Object.fromEntries(Object.keys(pruebas).map((k) => [k, "ok"])),
        ...options.errors,
      },
      repetidos: options.repetidos,
    };
  };
  return evaluate(data, mock, "selection");
}

describe("reserved selector, independent from the historical B control", () => {
  it("uses one verified lead, discards invalid and repeated details before applying the budget, and keeps both disputed accounts", async () => {
    const result = await run([
      ["contexto", "Una fila sin referencia.", [900], "tiempo"],
      ...Array(5).fill(detail),
      [
        "diferencia",
        "Editor 1 cita el convenio para la zona norte.",
        [2],
        "disputa",
      ],
      [
        "diferencia",
        "Editor 2 menciona que el esquema regirá desde marzo.",
        [4],
        "disputa",
      ],
      ["contexto", "El nuevo esquema regirá desde marzo.", [4], "tiempo"],
      ["contexto", "Las negociaciones duraron cinco meses.", [6], "contexto"],
    ]);
    if (!("edition" in result)) throw Error(result.reason);
    const { headline, facts, media } = result.edition;
    expect(headline).toBe(core.text.slice(0, -1));
    expect(facts.map((f) => f.kind)).toEqual([
      "hecho",
      "contexto",
      "contexto",
      "diferencia",
      "diferencia",
      "contexto",
    ]);
    expect(facts[1].support[0][0].quote).toBe(data.articles[0].excerpt);
    expect(facts[2].text).toContain("marzo");
    expect(
      result.audit.filter((a) => a.reason === "dato repetido"),
    ).toHaveLength(4);
    expect(media.map((m) => m.evidence[0].note)).toEqual([1, 2, 3]);
  });
  it("keeps distinct dimensions and every disagreement even with a full ordinary budget", () => {
    const quantities = Array.from({ length: 9 }, (_, i) =>
      row("Hubo " + (i + 1) + " pedidos.", i + 2, "cifra"),
    );
    const other = [
      row("Comienza en abril.", 11, "tiempo"),
      row("Se limita al sur.", 12, "alcance"),
    ];
    const versions = [
      row("Un medio reportó seis casos.", 13, "disputa"),
      row("Otro informó siete casos.", 14, "disputa"),
    ];
    const audit: Record<string, unknown>[] = [];
    const selected = prioritize(
      [core, ...quantities, ...versions, ...other],
      audit,
    );
    expect(selected.slice(1, 4)).toEqual([quantities[0], ...other]);
    expect(selected.slice(-2)).toEqual(versions);
    expect(audit.filter((a) => a.reason === "límite de detalles")).toHaveLength(
      3,
    );
    expect(roleOf("disputa", "contexto")).toBe("contexto");
    expect(roleOf("cifra", "diferencia")).toBe("disputa");
  });
  it("does not equate repeated values with the same fact or let a failed proof suppress the good one", async () => {
    const choices = [
      core,
      row("La tarifa subió 8% en marzo.", 2),
      row("La tarifa subió 8% en abril.", 3),
      row("La tarifa no subió 8% en marzo.", 4),
      row("La tarifa subió $8 en marzo.", 5),
    ];
    expect(
      prioritize(
        choices,
        [],
        [
          [3, 2],
          [4, 2],
          [5, 2],
        ],
      ),
    ).toEqual(choices);
    const repeat = row("Durante marzo la tarifa subió 8%.", 6);
    expect(prioritize([...choices, repeat], [], [[6, 2]])).toEqual(choices);
    const result = await run(
      [
        detail,
        ["contexto", "El convenio incluye la zona norte.", [2], "alcance"],
      ],
      { errors: { v3: "sin respaldo" }, repetidos: [[3, 2]] },
    );
    if (!("edition" in result)) throw Error(result.reason);
    expect(result.edition.facts[1].text).toContain("incluye");
  });
  it("never counts a repeated lead, a copied wire, or another article from the same outlet twice", () => {
    const wire =
      "La asociación presentó la documentación completa ante los representantes del consejo de administración para solicitar una revisión integral de todas las actuaciones.";
    const a = note(1, "Una apertura distinta. " + wire + " Es la segunda vez.");
    const b = note(2, "El debate seguirá mañana. " + wire + " Nadie votó.");
    const ev = prepareEvidence([a, b]);
    const ids = (n: number) =>
      ev.passages.filter((t) => t.note === n).map((t) => t.id);
    expect(sharedText(ev, ids(1), ids(2))).toBe(true);
    const same = prepareEvidence([a, { ...b, source_id: a.source_id }]);
    expect(independent(same, [1], [ids(2)[0]], core.text)).toBe(false);
  });
  it("rejects a single side or two sides from the same outlet, even if the model approves", async () => {
    const version = [
      "diferencia",
      "El convenio abarca la zona norte.",
      [2],
      "disputa",
    ];
    expect(await run([detail, version])).toMatchObject({
      reason: expect.stringContaining("Una sola versión"),
    });
    const other = [
      "diferencia",
      "La cooperativa llegó a un acuerdo sobre la escala.",
      [1],
      "disputa",
    ];
    expect(await run([version, other])).toMatchObject({
      reason: expect.stringContaining("Disputa sin medios"),
    });
    expect(
      await run([version, ["diferencia", "Falta el respaldo.", [500]]]),
    ).toMatchObject({ reason: expect.stringContaining("inválida") });
  });
  it("keeps the link but omits an outlet focus that mixes articles", async () => {
    const result = await run([detail], {
      frames: [
        ...frames.slice(0, 2),
        [3, "Vincula la negociación con el acuerdo.", [2, 6]],
      ],
    });
    if (!("edition" in result)) throw Error(result.reason);
    expect(result.edition.media[2]).toMatchObject({
      focus: null,
      evidence: [],
      articles: [{ note: 3, url: data.articles[2].url }],
    });
  });
});

describe("scope, chronology, testimony and modality", () => {
  it("does not attribute multiple voices or unsupported acronyms to one witness", () => {
    expect(
      precisionIssue(
        data,
        [2],
        "Editor 1 y Editor 2 sitúan el convenio en la zona norte.",
      ),
    ).toContain("otro medio");
    expect(
      precisionIssue(
        data,
        [2],
        "Los representantes de UMC y USB acordaron una escala.",
      ),
    ).toContain("sigla");
    expect(
      precisionIssue(data, [2], "El convenio abarca tres zonas."),
    ).toContain("cantidad en letras");
    expect(
      precisionIssue(
        prepareEvidence([note(1, "Se abrieron 10 escuelas.")]),
        [2],
        "Se abrieron diez escuelas.",
      ),
    ).toBeNull();
  });
  it.each([
    ["No cerró la escuela.", "Cerró la escuela.", "negación"],
    [
      "El gobierno firmaría el contrato.",
      "El gobierno firmó el contrato.",
      "condicional",
    ],
    [
      "Prevén que el gobierno firmará el contrato.",
      "El gobierno firmó el contrato.",
      "futura",
    ],
    [
      "El bono de $500 es solo para jubilados.",
      "El bono es de $500.",
      "alcance",
    ],
    [
      "Se trata de trabajadores de la categoría A.",
      "El convenio incluye a la categoría B.",
      "categoría",
    ],
    [
      "Para eso, el interesado deberá registrarse en diez días.",
      "El plazo de inscripción es de diez días.",
      "antecedente",
    ],
    [
      "Los viajeros dijeron haberse alojado en un hotel.",
      "Los viajeros se alojaron en un hotel.",
      "declarante",
    ],
    [
      "Por ese hecho, fue condenado a cuatro años.",
      "Fue condenado a cuatro años.",
      "antecedente",
    ],
  ])(
    "rejects %s when the qualification disappears",
    (proof, text, expected) => {
      expect(
        precisionIssue(prepareEvidence([note(1, proof)]), [2], text),
      ).toContain(expected);
    },
  );
  it("does not turn a preliminary result into final confirmation or reuse adjacent context as a citation", () => {
    const input = prepareEvidence([
      note(
        1,
        "El análisis dio positivo, aunque resta la confirmación definitiva de la muestra.",
        "Confirmaron el resultado de la muestra",
      ),
    ]);
    expect(
      precisionIssue(
        input,
        [1],
        "Confirmaron el resultado de la muestra.",
        true,
      ),
    ).toContain("pendiente");
    expect(
      precisionIssue(
        input,
        [2],
        "El resultado es preliminar y la confirmación sigue pendiente.",
      ),
    ).toBeNull();
    expect(contextFor(input, [1])).toEqual([input.articles[0].excerpt]);
    expect(
      validateWitness(input, [1], "El resultado fue confirmado en 2027."),
    ).toContain("cifra");
  });
});

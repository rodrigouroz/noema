import { readFileSync } from "node:fs";
import { it, expect, vi } from "vitest";
import { controls } from "../scripts/controls";
import { recoveryPair } from "../src/prompts/recovery";
import {
  contrasts,
  requireContrasts,
  checkCounts,
} from "../src/prompts/contrast";
import {
  checkText,
  cleanText,
  copied,
  prepareEvidence,
  speakerSupported,
  alignPassage,
  evidencePairs,
  passage,
  type SourceArticle,
} from "../src/prompts/evidence";
import {
  EDITORIAL,
  inference,
  ProviderError,
  synthesizeCluster,
  titleSpans,
  validateSynthesisOutput,
  validateNarrative,
  verifyEdition,
  type Draft,
  type Inference,
} from "../src/prompts/neutral-synthesis";
import {
  within,
  ProviderTimeout,
  TimeBudgetExhausted,
} from "../src/pipeline/deadline";

const articles: SourceArticle[] = [
  "El Congreso aprobó la reforma tributaria",
  "El Congreso aprobó la reforma de los impuestos",
  "Reforma tributaria aprobada en el Congreso",
].map((title, i) => ({
  id: String(i),
  source_id: String(i),
  name: "Medio " + i,
  title,
  url: "https://medio" + i + ".ar/nota",
  published_at: 1700000000000,
  excerpt: "",
}));
const input = prepareEvidence(articles);
const facts = [
  { texto: "El Congreso aprobó la reforma tributaria.", pasajes: [1, 2] },
];
const draft = {
  titular: "El Congreso aprobó la reforma tributaria",
  hechos: facts,
  versiones: [],
};
const proposal = {
  titular: draft.titular,
  hecho: facts[0],
  primera: null,
  segunda: null,
};
const reading = {
  lecturas: articles.map((_, i) => [i + 1, i + 1, "hecho"]),
};
const fichas = articles.map((a, i) => ({
  nota: i + 1,
  enfoque: "Destaca la reforma tributaria.",
  apoyo: a.title.split(" ").slice(0, 3).join(" "),
}));
const selections = { fichas: fichas.map((f) => ({ ...f, apoyo: 1 })) };
const valid: Draft = { ...draft, enfoques: fichas };
const review = {
  titular: true,
  hechos: [
    "El Congreso aprobó la reforma",
    "El Congreso aprobó la reforma de los impuestos",
  ],
  versiones: [],
  enfoques: [true, true, true],
  conflictoOmitido: false,
};
const verified = { cita: "El Congreso aprobó", faltan: [] };
const check = (
  text: string,
  raw: string,
  kind: "version" | "fact" | "focus" = "fact",
) => checkText(text, { field: "extracto", text: raw, id: 1, note: 1 }, kind);
it("cross-checks secondary claims on their own passages and verifies each citation in isolation", async () => {
  const notes = articles.map((a, i) => ({
    ...a,
    description: [
      "El proyecto obtuvo 80 votos.",
      "En la Cámara el proyecto obtuvo 80 votos.",
      "",
    ][i],
  }));
  const extra = { texto: "El proyecto obtuvo 80 votos.", pasajes: [2, 4] };
  const primary = { ...facts[0], pasajes: [1, 3] };
  const lecturas = prepareEvidence(notes).passages.map((p) => [
    p.note,
    p.id,
    "hecho",
  ]);
  const generate = vi.fn(async ({ stage, input }: Inference) => {
    const prompt = (input.messages as { content: string }[])[0].content;
    if (stage === "extract") return { lecturas };
    if (stage === "draft") {
      for (const r of prepareEvidence(notes).passages)
        expect(prompt).toContain(
          JSON.stringify({
            nota: r.note,
            medio: notes[r.note - 1].source_id,
            origen: r.note,
            tipo: "hecho",
            pasaje: r.id,
            texto: r.text,
          }),
        );
      return { ...proposal, hecho: primary, complemento: extra };
    }
    if (stage === "coverage") return selections;
    if (stage === "review")
      return {
        ...review,
        hechos: [
          ...review.hechos,
          "El proyecto obtuvo 80 votos",
          "el proyecto obtuvo 80 votos",
        ],
      };
    if (stage === "proof") {
      const { pasaje } = JSON.parse(prompt.split("\n").at(-1)!);
      return { cita: pasaje, faltan: [] };
    }
    throw Error("Unexpected stage " + stage);
  });
  const result = await synthesizeCluster(notes, generate);
  expect(
    result.sharedFacts.map((f) => f.evidence.map((p) => p.passage)),
  ).toEqual([
    [1, 3],
    [2, 4],
  ]);
  expect(
    generate.mock.calls.filter(([req]) => req.stage === "proof"),
  ).toHaveLength(4);
});
it.each([
  ["missing", reading.lecturas.slice(1), "Missing coverage"],
  ["foreign", [...reading.lecturas, [1, 2, "hecho"]], "Incorrect note"],
  [
    "repeat",
    [...reading.lecturas, reading.lecturas[1]],
    "Duplicate or excess readings",
  ],
] as const)(
  "rejects %s extraction before drafting",
  async (_, lecturas, reason) => {
    const generate = vi.fn(async ({ stage }: Inference) => {
      expect(stage).toBe("extract");
      return { lecturas };
    });
    await expect(synthesizeCluster(articles, generate)).rejects.toThrow(reason);
    expect(generate).toHaveBeenCalledTimes(2);
  },
);
it("rejects excessive selections and never infers corroboration from same-note citations", async () => {
  const notes = articles.map((a, i) =>
    i === 0
      ? {
          ...a,
          excerpt:
            "Uno completo. Dos completos. Tres completos. Cuatro completos. Cinco completos. Seis completos.",
        }
      : a,
  );
  const lecturas = prepareEvidence(notes).passages.map((p) => [
    p.note,
    p.id,
    "hecho",
  ]);
  await expect(
    synthesizeCluster(notes, async () => ({ lecturas })),
  ).rejects.toThrow("Duplicate or excess readings");
});
it("retains successful batches and retries only the incomplete extraction with global passage IDs", async () => {
  const notes = Array.from({ length: 6 }, (_, i) => ({
    ...articles[i % 3],
    id: String(i),
    source_id: String(i),
    title: "La reforma tributaria y el debate " + i,
  }));
  const batches: number[][] = [];
  const generate = vi.fn(async ({ stage, input }: Inference) => {
    if (stage !== "extract") throw Error("draft reached");
    const notes = JSON.parse(
      (input.messages as { content: string }[])[0].content
        .split("\n")
        .find((line) => line.startsWith("[{"))!,
    );
    batches.push(notes.map((n: { note: number }) => n.note));
    return {
      lecturas:
        batches.length === 2
          ? []
          : notes.map(
              (n: { note: number; passages: [number, string, string][] }) => [
                n.note,
                n.passages[0][0],
                "hecho",
              ],
            ),
    };
  });
  await expect(synthesizeCluster(notes, generate)).rejects.toThrow(
    "draft reached",
  );
  expect(batches).toEqual([[1, 2, 3, 4, 5], [6], [6]]);
});
it("binds compound precision to the relevant number and preserves dates and units", () => {
  const raw =
    "Las obras costarán hasta aproximadamente $400 millones y el estudio hasta $10 millones.";
  check("Las obras costarán hasta aproximadamente $400 millones.", raw);
  expect(() =>
    check(
      "El aumento fue de hasta un 8%.",
      "El aumento fue de hasta cerca de un 8%.",
    ),
  ).toThrow("quantity");
  for (const phrase of [
    "hasta $400 millones",
    "aproximadamente $400 millones",
    "$400 millones",
    "hasta aproximadamente $10 millones",
  ]) {
    expect(() => check("Las obras costarán " + phrase + ".", raw)).toThrow(
      "quantity",
    );
  }
  expect(() =>
    check(
      "La cosecha alcanzó hasta cerca de 200 toneladas.",
      "La cosecha alcanzó hasta 200 toneladas.",
    ),
  ).toThrow("quantity");
  expect(() =>
    checkCounts(
      "Hubo cerca de seis heridos.",
      "Hubo hasta cerca de seis heridos.",
      2,
    ),
  ).toThrow("limit");
  checkCounts(
    "Hubo hasta cerca de seis heridos.",
    "Hubo hasta cerca de seis heridos.",
    2,
  );
});
it("distinguishes a measure for own staff from invitations to other institutions", () => {
  const raw =
    "La universidad dispuso un receso para su propio personal e invitó a los colegios a adherir.";
  expect(() => check("Receso para los colegios.", raw)).toThrow("authority");
  check("La universidad dispuso un receso para su personal.", raw);
  expect(() =>
    check("La universidad dispuso un receso para los colegios.", raw),
  ).toThrow("authority");
  expect(() =>
    check(
      "La universidad dispuso un receso para su personal y los colegios.",
      raw,
    ),
  ).toThrow("authority");
  expect(() => check("Los colegios adhirieron al receso.", raw)).toThrow(
    "participation",
  );
  expect(() =>
    check(
      "El receso se concretó en enero.",
      "El receso se verá reflejado en enero.",
    ),
  ).toThrow();
});
it("does not present a metaphor about an inferred intention as supporting context", () => {
  const line = "El equipo buscó ahogar la frustración en la fiesta.";
  expect(() => check(line, line, "version")).toThrow("motivation");
});

it("does not promote a single outlet’s context to the shared headline", () => {
  const input = prepareEvidence([
    { ...articles[0], title: articles[0].title + " en medio de protestas" },
    ...articles.slice(1),
  ]);
  expect(() =>
    validateNarrative(
      {
        ...valid,
        titular: "El Congreso aprobó la reforma en medio de protestas",
      },
      input,
    ),
  ).toThrow("Unsupported headline detail");
});
it("requires evidence for the narrower kind of an event, even when the generic action matches", () => {
  const input = prepareEvidence([
    {
      ...articles[0],
      title: "El Congreso aprobó la reforma tributaria en diciembre",
    },
    {
      ...articles[1],
      title: "El Congreso aprobó la reforma en la sesión final",
    },
    articles[2],
  ]);
  expect(() => validateNarrative(valid, input)).toThrow(
    "Unsupported precision #2",
  );
});
it("requires more than two shared opening clauses when the bodies are distinct", () => {
  const first = "El Congreso aprobó la reforma tributaria luego del debate";
  const records = [
    {
      ...articles[0],
      title: first + " de todos los bloques",
      description: "El Congreso aprobó la reforma tributaria por mayoría.",
    },
    {
      ...articles[1],
      title: first + " que se extendió durante horas",
      description: "Se aprobaron los cambios después de la sesión.",
    },
    articles[2],
  ];
  const input = prepareEvidence(records);
  expect(input.origin[0]).not.toBe(input.origin[1]);
  expect(() =>
    validateNarrative(
      { ...valid, hechos: [{ ...facts[0], pasajes: [1, 3] }] },
      input,
    ),
  ).toThrow("Repeated lead");
  expect(() =>
    validateNarrative(
      { ...valid, hechos: [{ ...facts[0], pasajes: [2, 3] }] },
      input,
    ),
  ).not.toThrow();
  expect(recoveryPair(input, facts[0].texto)?.map((p) => p.id)).not.toEqual([
    1, 3,
  ]);
});
it("prefers an action with matching inflections over an incidental list of officials", () => {
  const data = prepareEvidence([
    {
      ...articles[0],
      title: "La asamblea aprobó el proyecto de becas",
      description:
        "La decisión fue de los integrantes del Consejo Nacional de Educación.",
    },
    {
      ...articles[1],
      title: "Los docentes aprobaron el proyecto de becas",
      description: "La decisión del Consejo Nacional de Educación fue unánime.",
    },
    articles[2],
  ]);
  const pair = recoveryPair(
    data,
    "El Consejo Nacional de Educación aprobó el proyecto de becas.",
  );
  expect(pair?.map((p) => p.id)).toEqual([1, 3]);
});
it("retitles only from the first fact, preserving all references and verification", async () => {
  const generate = vi
    .fn()
    .mockResolvedValueOnce(reading)
    .mockResolvedValueOnce({
      ...proposal,
      titular: "El Congreso aprobó la reforma con 99 votos",
    })
    .mockResolvedValueOnce(selections)
    .mockResolvedValueOnce(review)
    .mockResolvedValueOnce(verified)
    .mockResolvedValueOnce(verified);
  const retry = vi.fn();
  const result = await synthesizeCluster(articles, generate, retry);
  expect(result.headline).toBe(facts[0].texto);
  expect(result.sharedFacts[0].evidence.map((p) => p.passage)).toEqual([1, 2]);
  expect(generate.mock.calls.map(([r]) => r.stage)).toEqual([
    "extract",
    "draft",
    "coverage",
    "review",
    "proof",
    "proof",
  ]);
  expect(retry).toHaveBeenCalledOnce();
});
it("uses a literal headline on the last attempt without losing an attributed claim", async () => {
  const generate = vi
    .fn()
    .mockResolvedValueOnce(reading)
    .mockResolvedValueOnce("invalid json")
    .mockResolvedValueOnce({
      ...proposal,
      titular: "El Congreso aprobó una reforma sugestiva",
      primera: {
        tipo: "dato",
        texto: "El Congreso aprobó la reforma de los impuestos.",
        pasaje: 2,
        vocero: "",
      },
    })
    .mockResolvedValueOnce(selections)
    .mockResolvedValueOnce({
      ...review,
      versiones: ["El Congreso aprobó la reforma"],
    })
    .mockResolvedValueOnce(verified)
    .mockResolvedValueOnce(verified)
    .mockResolvedValueOnce(verified);
  const retry = vi.fn();
  const result = await synthesizeCluster(articles, generate, retry);
  expect(result.headline).toBe(facts[0].texto);
  expect(result.attributedClaims[0].evidence.passage).toBe(2);
  expect(retry).toHaveBeenCalledOnce();
  expect(generate.mock.calls.map(([request]) => request.stage)).toEqual([
    "extract",
    "draft",
    "repair",
    "coverage",
    "review",
    "proof",
    "proof",
    "proof",
  ]);
});
it("uses the exact first fact after a reviewer flags the title and submits it for fresh review", async () => {
  const generate = vi
    .fn()
    .mockResolvedValueOnce(reading)
    .mockResolvedValueOnce(proposal)
    .mockResolvedValueOnce(selections)
    .mockResolvedValueOnce({ ...review, titular: false })
    .mockResolvedValueOnce(review)
    .mockResolvedValueOnce(verified)
    .mockResolvedValueOnce(verified);
  const result = await synthesizeCluster(articles, generate);
  expect(result.headline).toBe(facts[0].texto);
  expect(generate.mock.calls.map(([request]) => request.stage)).toEqual([
    "extract",
    "draft",
    "coverage",
    "review",
    "review",
    "proof",
    "proof",
  ]);
});
it.each([
  "El Congreso aprobó la sugestiva reforma tributaria.",
  "El Congreso ya aprobó la reforma tributaria con 50 votos.",
])("never selects an invalid first fact as a title %#", async (texto) => {
  const generate = vi
    .fn()
    .mockResolvedValueOnce(reading)
    .mockResolvedValueOnce("invalid json")
    .mockResolvedValueOnce({
      ...proposal,
      titular: "El Congreso aprobó la reforma con 99 votos",
      hecho: { texto, pasajes: [1, 2] },
    });
  await expect(synthesizeCluster(articles, generate)).rejects.toThrow(
    /Subjective wording|Unsupported quantity/,
  );
  expect(generate).toHaveBeenCalledTimes(3);
});
it("keeps a bad secondary claim from slipping through a repaired headline", async () => {
  const generate = vi
    .fn()
    .mockResolvedValueOnce(reading)
    .mockResolvedValueOnce({
      ...proposal,
      titular: "El Congreso aprobó la reforma con 99 votos",
      primera: {
        tipo: "dato",
        texto: "El Congreso obtuvo 57 votos.",
        pasaje: 1,
        vocero: "",
      },
    });
  await expect(synthesizeCluster(articles, generate)).rejects.toThrow(
    "Unsupported quantity in version",
  );
});
it("blocks details taken only from contextual headlines or another outlet", () => {
  const sources = prepareEvidence([
    {
      ...articles[0],
      title: "Aprobación de la reforma provincial",
      description: articles[0].title,
    },
    ...articles.slice(1),
  ]);
  expect(() =>
    validateNarrative(
      {
        ...draft,
        titular: "El Congreso aprobó la reforma provincial",
        hechos: [{ ...facts[0], pasajes: [2, 3] }],
        enfoques: [],
      },
      sources,
    ),
  ).toThrow("headline detail");
  expect(() =>
    check("El informe llegó por Z.", "El informe llegó por correo."),
  ).toThrow("identifier");
  check("El informe llegó por Z.", "El informe llegó por Z.");
});
it("preserves the time window of a record, even when the claim contains no digits", () => {
  const line =
    "El parque registró el mayor flujo de visitantes en lo que va del año.";
  expect(() =>
    check("El parque registró el mayor flujo de visitantes.", line),
  ).toThrow("comparison period");
  expect(() =>
    check("El parque registró el mayor flujo de visitantes del verano.", line),
  ).toThrow("comparison period");
  check("El parque registró el mayor flujo de visitantes del año.", line);
  expect(() =>
    check(
      "La producción marcó un máximo.",
      "La producción marcó un máximo desde 2017.",
    ),
  ).toThrow("comparison period");
});
it("does not treat a product description or a planned release as a completed launch", () => {
  expect(() =>
    check(
      "Lanzaron el primer sistema.",
      "El primer sistema sirve para viajes.",
    ),
  ).toThrow("action");
  expect(() =>
    check(
      "Lanzaron el primer sistema.",
      "El lanzamiento del primer sistema está a pocos días.",
    ),
  ).toThrow("action");
  check(
    "Lanzaron el primer sistema.",
    "El primer sistema fue lanzado en julio.",
  );
});
it("keeps indexed title spans literal, including accents and internal spaces", () => {
  const title =
    "¿La industria  creció tres meses seguidos? La capital registró una caída";
  const choices = titleSpans(title);
  expect(choices).toHaveLength(2);
  expect(choices[0]).toContain("industria  creció");
  expect(choices.every((phrase) => title.includes(phrase))).toBe(true);
  expect(titleSpans("Una espera")).toEqual(["Una espera"]);
  expect(
    titleSpans(
      'Una medida en la capital: "Habrá obras en más de 40 estaciones"',
    ),
  ).toEqual([
    "Una medida en la capital",
    '"Habrá obras en más de 40 estaciones"',
  ]);
  expect(
    titleSpans(
      "¿Se aprobaron los cambios? La discusión en la Cámara de Diputados",
    ),
  ).toEqual([
    "¿Se aprobaron los cambios?",
    "La discusión en la Cámara de Diputados",
  ]);
});
it("labels an indirect question without implying the headline answers it", () => {
  const data = prepareEvidence(
    articles.map((a, i) =>
      i === 2
        ? {
            ...a,
            title:
              "Reforma tributaria en el Congreso: qué cambia para los trabajadores",
          }
        : a,
    ),
  );
  const result = validateSynthesisOutput(
    {
      ...valid,
      enfoques: fichas.map((f, i) =>
        i === 2
          ? {
              ...f,
              apoyo: "qué cambia para los trabajadores",
              enfoque: "Pregunta por los cambios para los trabajadores.",
            }
          : f,
      ),
    },
    data,
  );
  expect(result.articles[2].headline_tone).toBe("pregunta");
});
it("rejects a reference outside the available title spans", async () => {
  const generate = vi
    .fn()
    .mockResolvedValueOnce(reading)
    .mockResolvedValueOnce(proposal)
    .mockResolvedValue({
      fichas: selections.fichas.map((f, i) =>
        i === 1 ? { ...f, apoyo: 2 } : f,
      ),
    });
  await expect(synthesizeCluster(articles, generate)).rejects.toThrow(
    "Unsupported focus #2",
  );
});
it("derives URLs, sources and framing from the frozen notes, in order", async () => {
  const generate = vi.fn(async ({ stage }: Inference) =>
    stage === "proof"
      ? verified
      : stage === "extract"
        ? reading
        : stage === "review"
          ? review
          : stage === "coverage"
            ? selections
            : proposal,
  );
  const result = await synthesizeCluster(articles, generate);
  expect(generate.mock.calls.map(([req]) => req.stage)).toEqual([
    "extract",
    "draft",
    "coverage",
    "review",
    "proof",
    "proof",
  ]);
  const proofs = generate.mock.calls
    .filter(([r]) => r.stage === "proof")
    .map(([r]) => (r.input.messages as { content: string }[])[0].content);
  expect(proofs[0]).toContain(articles[0].title);
  expect(proofs[0]).not.toContain(articles[1].title);
  expect(proofs[1]).not.toContain(articles[0].name);
  expect(proofs[1]).toContain(articles[1].title);
  for (const [{ input }] of generate.mock.calls)
    expect(input.temperature).toBe(0);
  expect(result.sharedFacts[0].urls).toEqual(
    articles.slice(0, 2).map((a) => a.url),
  );
  expect(result.articles.map((a) => a.focusEvidence.url)).toEqual(
    articles.map((a) => a.url),
  );
});
it.each([
  { hechos: [] },
  { hechos: [{ ...facts[0], pasajes: [1, 1] }] },
  { hechos: [{ ...facts[0], pasajes: [1, 999] }] },
  { hechos: [{ ...facts[0], texto: "x".repeat(321) }] },
  { hechos: [{ ...facts[0], urls: ["https://injected.ar"] }] },
  { titular: "x".repeat(181) },
  { titular: "," },
  { titular: "El Gobierno y la" },
  { titular: "La reforma tributaria obtuvo 79 votos" },
  { versiones: [{ texto: "Una afirmación sin fuente" }] },
  {
    versiones: [
      { tipo: "dato", texto: "Una afirmación", vocero: "Ministro", pasaje: 1 },
    ],
  },
  {
    versiones: [
      { tipo: "dato", texto: "x".repeat(321), vocero: "", pasaje: 1 },
    ],
  },
  {
    versiones: [
      { tipo: "discrepancia", texto: "Una afirmación", vocero: "", pasaje: 1 },
    ],
  },
  { enfoques: ["Falta una nota"] },
  {
    enfoques: fichas.map((f) => ({
      ...f,
      enfoque: "El medio busca manipular al lector.",
    })),
  },
  { enfoques: fichas.map((f) => ({ ...f, apoyo: "Un dato inventado" })) },
])("rejects unsupported or incomplete editions %#", (change) => {
  expect(() =>
    validateSynthesisOutput({ ...valid, ...change }, input),
  ).toThrow();
});
it("keeps an exclusive detail distinct from a pair of conflicting accounts", () => {
  const one = {
    tipo: "dato",
    texto: "La reforma tributaria obtuvo aprobación.",
    vocero: "",
    pasaje: 1,
  };
  const unique = validateSynthesisOutput({ ...valid, versiones: [one] }, input);
  expect(unique.attributedClaims[0]).toMatchObject({
    kind: "dato",
    source: articles[0].name,
    sourceUrl: articles[0].url,
  });
  const amounts = [
    "Se registraron 36 votos a favor.",
    "Se registraron 34 votos a favor.",
  ];
  const conflicting = prepareEvidence(
    articles.map((a, i) => ({ ...a, excerpt: amounts[i] ?? "" })),
  );
  const claims = amounts.map((texto, i) => ({
    ...one,
    pasaje: i ? 4 : 2,
    tipo: "discrepancia",
    texto,
  }));
  const both = validateSynthesisOutput(
    { ...valid, hechos: [{ ...facts[0], pasajes: [1, 3] }], versiones: claims },
    conflicting,
  );
  expect(both.attributedClaims.map((c) => [c.kind, c.source])).toEqual(
    articles.slice(0, 2).map((a) => ["discrepancia", a.name]),
  );
});
it.each([
  ["Crecieron el Paraná y el Uruguay.", "Crecieron el Paraná y Paraguay."],
  ["Confirmaron al menos cuatro heridos.", "Confirmaron cinco heridos."],
])(
  "attributes compatible reports without claiming a contradiction %#",
  (left, right) => {
    const prices = [left, right];
    const evidence = prepareEvidence(
      articles.map((a, i) => ({ ...a, excerpt: prices[i] ?? "" })),
    );
    const result = validateSynthesisOutput(
      {
        ...valid,
        hechos: [{ ...facts[0], pasajes: [1, 3] }],
        versiones: prices.map((texto, i) => ({
          texto,
          pasaje: i ? 4 : 2,
          vocero: "",
          tipo: "discrepancia",
        })),
      },
      evidence,
    );
    expect(result.attributedClaims.map((v) => v.kind)).toEqual([
      "dato",
      "dato",
    ]);
    expect(result.attributedClaims.map((v) => v.claim)).toEqual(prices);
  },
);
it("does not label opening and closing prices as a contradiction", () => {
  const prices = [
    "El dólar cotizó a $1500 en la apertura.",
    "El dólar cotizó a $1600 al cierre.",
  ];
  const market = prepareEvidence(
    articles.map((a, i) => ({ ...a, excerpt: prices[i] ?? "" })),
  );
  const claims = prices.map((texto, i) => ({
    texto,
    pasaje: i ? 4 : 2,
    vocero: "",
    tipo: "dato",
  }));
  const base = {
    ...valid,
    hechos: [{ ...facts[0], pasajes: [1, 3] }],
    versiones: claims,
  };
  expect(
    validateSynthesisOutput(base, market).attributedClaims.map((v) => v.kind),
  ).toEqual(["dato", "dato"]);
  expect(() =>
    validateSynthesisOutput(
      {
        ...base,
        versiones: claims.map((v) => ({ ...v, tipo: "discrepancia" })),
      },
      market,
    ),
  ).toThrow("Different or unknown market times");
});
it("requires the named speaker in the same passage", () => {
  const source = "El ministro anunció que habrá un aumento.";
  const quoted = prepareEvidence([
    { ...articles[0], excerpt: source },
    ...articles.slice(1),
  ]);
  const read = (vocero: string) =>
    validateSynthesisOutput(
      {
        ...valid,
        hechos: [{ ...facts[0], pasajes: [1, 3] }],
        versiones: [{ texto: source, pasaje: 2, vocero, tipo: "declaracion" }],
      },
      quoted,
    );
  expect(() => read("")).toThrow("Unsupported speaker");
  expect(() => read("El presidente")).toThrow("Unsupported speaker");
  expect(read("El ministro").attributedClaims[0].source).toBe("El ministro");
});
it("rejects subjective wording even when the original uses it", () => {
  const claim = "Hubo una polémica reforma.";
  expect(() => check(claim, claim)).toThrow("Subjective wording");
});
it("requires distinct outlets even when the two reports have different origins and the group has four outlets", () => {
  const reports = [
    ...articles,
    {
      ...articles[0],
      source_id: "3",
      name: "Medio 3",
      id: "3",
      url: "https://medio3.ar/otra",
      title: "También se debatió el presupuesto",
    },
    {
      ...articles[2],
      id: "4",
      url: "https://medio2.ar/otra",
      title:
        "El Congreso aprobó la reforma tributaria tras una sesión especial",
    },
  ];
  const data = prepareEvidence(reports);
  expect(new Set(reports.map((a) => a.source_id)).size).toBe(4);
  expect(data.origin[2]).not.toBe(data.origin[4]);
  const fake = {
    ...valid,
    hechos: [{ ...facts[0], pasajes: [3, 5] }],
    enfoques: reports.map((a, i) => ({
      ...fichas[0],
      nota: i + 1,
      apoyo: a.title,
    })),
  };
  expect(() => validateSynthesisOutput(fake, data)).toThrow(
    "Insufficient sources",
  );
  expect(() =>
    validateSynthesisOutput({ ...fake, hechos: facts }, data),
  ).not.toThrow();
  for (const [a, b] of evidencePairs(data)) {
    expect(passage(data, a).article.source_id).not.toBe(
      passage(data, b).article.source_id,
    );
    expect(passage(data, a).origin).not.toBe(passage(data, b).origin);
  }
  const pair = recoveryPair(data, facts[0].texto)!;
  expect(pair[0].source).not.toBe(pair[1].source);
  expect(pair[0].origin).not.toBe(pair[1].origin);
});
it("never counts two URLs from the same outlet or two copies of the same wire", () => {
  const oneOutlet = prepareEvidence([
    articles[0],
    { ...articles[1], source_id: articles[0].source_id },
    articles[2],
  ]);
  expect(() => validateSynthesisOutput(valid, oneOutlet)).toThrow(
    "Insufficient coverage",
  );
  const original =
    "La medida fue definida en las primeras horas de la mañana por el director del organismo luego de una larga reunión con las distintas autoridades nacionales.";
  for (const [a, b] of [
    [original, original + " Distinto cierre."],
    ["Según Reuters los datos son oficiales.", "Fuente: Reuters. Otro texto."],
  ]) {
    const shared = prepareEvidence([
      { ...articles[0], excerpt: a },
      { ...articles[1], excerpt: b },
      articles[2],
    ]);
    expect(shared.origin[0]).toBe(shared.origin[1]);
    expect(() =>
      validateSynthesisOutput(
        { ...valid, hechos: [{ ...facts[0], pasajes: [1, 3] }] },
        shared,
      ),
    ).toThrow("Shared origin");
  }
  const dataset = JSON.parse(
    readFileSync(
      "experimentos/sintesis-astra/prod-clusters-3plus.json",
      "utf8",
    ),
  );
  const wire = prepareEvidence(
    dataset.articles.filter((a: { cluster_id: string }) =>
      a.cluster_id.startsWith("2bc5ea1c"),
    ),
  );
  expect(wire.notes.find((n) => n.source === "tiempoar")!.origin).toBe(
    wire.notes.find((n) => n.source === "na")!.origin,
  );
});
it("rechecks a unique strong alternative in the same note only", () => {
  const details = "El Congreso aprobó la reforma tributaria con 123 votos.";
  const same = prepareEvidence([
    { ...articles[0], excerpt: details },
    articles[1],
    articles[2],
  ]);
  expect(alignPassage(same, 1, details)).toBe(2);
  expect(alignPassage(same, 3, details)).toBe(3);
});
it.each([
  [
    "El Estado recibió US$4400 millones.",
    "El crédito aprobado fue de US$4400 millones.",
  ],
  [
    "El Tesoro reunió el 80% de los recursos.",
    "Los recursos identificados permitirían cubrir más del 80% de los pagos.",
  ],
  ["El bono será de $70.000.", "El bono será de hasta $70.000."],
  ["Se invertirán US$5 millones.", "Se invertirán $5 millones."],
  ["Se invertirán US$5 millones.", "Se invertirán US$5 billones."],
  ["El pico se registró en enero.", "El pico se registró en diciembre."],
  ["El pico se alcanzó en enero.", "Se prevé que el pico llegue en enero."],
  ["El proyecto fue aprobado.", "El proyecto no fue aprobado."],
  ["Hubo un depósito del 90%.", "Hubo un depósito del 80%."],
  ["El dólar cotiza a $1605 en el Banco Nación.", "El dólar cotiza a $1605."],
  [
    "Se aprobó la ley de cabotaje y marina mercante.",
    "Se aprobó la ley de cabotaje.",
  ],
  [
    "Se anuló el contrato tras el traspaso de acciones.",
    "Se anuló el contrato.",
  ],
  [
    "El Gobierno pagó US$1.663 millones.",
    "El Gobierno anunció que recibirá US$1.663 millones.",
  ],
])(
  "preserves quantities, units, polarity, time and modality in both sections %#",
  (written, original) => {
    expect(() => check(written, original)).toThrow();
    expect(() => check(written, original, "version")).toThrow();
  },
);
it.each([
  [
    "Los participantes realizan una entrevista en vivo.",
    "El entrevistado brindó una entrevista en vivo.",
  ],
  [
    "El funcionario reprochó al conductor las acusaciones por los audios del ente.",
    "El funcionario reprochó al conductor las acusaciones por el ente.",
  ],
  [
    "El legislador afirmó que el electorado rechaza la medida.",
    "Una parte del electorado rechaza la medida, afirmó el legislador.",
  ],
  [
    "El Gobierno informó que los productores cobrarán el beneficio.",
    "El Gobierno informó que un sector de los productores cobrará el beneficio.",
  ],
  [
    "El Consejo de la Magistratura rechazó el pedido.",
    "El Consejo de la Magistratura de la Ciudad de Buenos Aires rechazó el pedido.",
  ],
  [
    "Se duplicó la cantidad de productores sin inversión.",
    "Se duplicó la proporción de productores sin inversión.",
  ],
])(
  "preserves the object, population and jurisdiction of a report %#",
  (text, passage) => {
    expect(() => check(text, passage)).toThrow();
    expect(() => check(text, passage, "version")).toThrow();
    expect(() => check(passage, passage)).not.toThrow();
  },
);
it.each([
  ["La comisión sesiona hoy.", "La comisión sesiona hoy."],
  [
    "La comisión abrió el debate la semana pasada.",
    "La comisión abrió el debate la semana pasada.",
  ],
  [
    "El comité celebró una reunión.",
    "El comité celebra una reunión este miércoles.",
  ],
  ["Los premios se entregaron.", "Los premios se entregan esta noche."],
  ["El acto comenzó.", "El acto comienza mañana."],
  ["Se inauguró el puente.", "Se inaugura el puente el próximo mes."],
  ["La comisión se reúne este viernes.", "La comisión se reúne este viernes."],
  [
    "La asamblea ocurrió el 23 de diciembre.",
    "La asamblea estaba prevista para el 23 de diciembre.",
  ],
  ["El pago se realizó.", "El pago estaba programado para el lunes."],
  [
    "El ministro dijo que el pago se realizó.",
    "El ministro dijo que el pago se realizará.",
  ],
])(
  "rejects stale references and unconfirmed completions in generated text %#",
  (text, source) => {
    expect(() => check(text, source)).toThrow();
    expect(() => check(text, source, "version")).toThrow();
  },
);
it("does not confuse a noun with the present tense of a verb", () => {
  expect(() =>
    check(
      "La comisión votó y el Congreso aprobó el presupuesto.",
      "La comisión votó y el Congreso aprobó el presupuesto.",
    ),
  ).not.toThrow();
  expect(() =>
    check(
      "La radio entrevistó a la ministra.",
      "La entrevista de la radio a la ministra generó reacciones.",
    ),
  ).not.toThrow();
});
it("requires the recipient to be identified in each passage", () => {
  expect(() =>
    check(
      "El Estado no pagará a los acreedores.",
      "El Estado no pagará la deuda.",
    ),
  ).toThrow("Unsupported recipient");
  expect(() =>
    check(
      "El Estado no pagará a los acreedores.",
      "El Estado no pagará a los acreedores en enero.",
    ),
  ).not.toThrow();
});
it("does not present an interpretation of a group’s emotions as a fact", () => {
  const sentence = "Hubo euforia entre los socios tras la votación.";
  expect(() => check(sentence, sentence)).toThrow("Subjective wording");
  expect(() =>
    check("Menciona la euforia entre los socios.", sentence, "focus"),
  ).not.toThrow();
});
it("distinguishes a published action from the word público", () => {
  expect(() =>
    check(
      "La agencia publicó un informe.",
      "La agencia tiene un informe de acceso público.",
    ),
  ).toThrow("Unsupported detail");
  expect(() =>
    check(
      "El organismo atendió al público.",
      "El organismo atendió a los usuarios.",
    ),
  ).not.toThrow();
  expect(() =>
    check("La agencia publicó un informe.", "La agencia difundió un informe."),
  ).not.toThrow();
});
it("separates an observed action from a later planned action", () => {
  const raw = "La provincia firmó el contrato y recibirá un anticipo.";
  expect(() => check("La provincia firmó el contrato.", raw)).not.toThrow();
  expect(() => check("La provincia recibió un anticipo.", raw)).toThrow();
  expect(() =>
    check(
      "El Estado confirma el pago del bono.",
      "El Estado confirmó que pagará el bono.",
    ),
  ).not.toThrow();
  expect(() =>
    check(
      "El Estado confirmó que pagó el bono.",
      "El Estado confirmó que pagará el bono.",
    ),
  ).toThrow();
  expect(() =>
    check("El Estado cobró el bono.", "El Estado anunció el cobro del bono."),
  ).toThrow();
});
it.each([
  ["El servicio mantiene sus horarios.", "El servicio mantendrá sus horarios."],
  ["Los pasajeros disponen de trenes.", "Los pasajeros dispondrán de trenes."],
  ["El piloto va al encuentro.", "El piloto irá al encuentro."],
  ["La oficina tendrá seis puestos.", "La oficina tendría seis puestos."],
  ["El tren sale del puerto.", "El tren saldría del puerto."],
  ["La feria tuvo visitas.", "La feria tendría visitas."],
] as const)(
  "retains irregular future and conditional verbs %#",
  (claim, source) => {
    for (const kind of ["fact", "version"] as const) {
      const action = () => check(claim, source, kind);
      expect(action).toThrow(/modality|forecast/);
      check(source, source, kind);
    }
  },
);
it("keeps evaluations confined to attributed coverage and preserves negative actions", () => {
  const line = "La comisión difundió un mensaje sugestivo.";
  expect(() => check(line, line)).toThrow("Subjective wording");
  check(line, line, "focus");
  check("El tribunal rechaza el pedido.", "El tribunal rechazó el pedido.");
  expect(() =>
    check("El tribunal acepta el pedido.", "El tribunal rechaza el pedido."),
  ).toThrow("Polarity");
});
it("keeps future events attributed and does not infer intent", () => {
  expect(() =>
    check(
      "El evento comenzará en enero.",
      "El evento podría comenzar en enero.",
    ),
  ).toThrow("forecast");
  expect(() =>
    check(
      "El evento comenzará en enero.",
      "El evento comenzará en enero.",
      "version",
    ),
  ).not.toThrow();
  expect(() =>
    check(
      "El bloque buscó disimular su derrota.",
      "El bloque se reunió tras una derrota.",
      "version",
    ),
  ).toThrow();
  expect(() =>
    check(
      "El título intenta manipular al lector.",
      "Cambios en el Congreso",
      "focus",
    ),
  ).toThrow();
});
it("can report a plan with an absolute date while preserving its status", () => {
  expect(() =>
    check(
      "El comité ya celebró una reunión.",
      "El comité ya celebró una reunión este miércoles.",
    ),
  ).not.toThrow();
  expect(() =>
    check(
      "La entrega de premios estaba prevista para el 23 de diciembre.",
      "Los premios se entregan esta noche, el 23 de diciembre.",
    ),
  ).not.toThrow();
  expect(() =>
    check(
      "La asamblea estaba prevista para el 23 de diciembre.",
      "La asamblea estaba prevista para este miércoles 23 de diciembre.",
    ),
  ).not.toThrow();
  expect(() =>
    check(
      "La reunión fue a las diez de la mañana.",
      "La reunión fue a las diez de la mañana.",
    ),
  ).not.toThrow();
  expect(() =>
    check(
      "El Gobierno dijo que no usará el crédito.",
      "El Gobierno aclaró que no usará el crédito.",
    ),
  ).not.toThrow();
  expect(() =>
    check(
      "El Gobierno dijo que no usará el crédito.",
      "El Gobierno dice que no usará el crédito.",
    ),
  ).not.toThrow();
});
it("accepts comparable notation without interchanging pesos and dollars", () => {
  expect(() =>
    check(
      "El valor es de US$1.663 millones.",
      "El valor es de u$s 1663 millones.",
    ),
  ).not.toThrow();
  expect(() =>
    check("El valor es de $1.605.", "El valor es de 1605,00 pesos."),
  ).not.toThrow();
});
it("a government statement proves that it was made, not that the result happened", () => {
  const source = "El ministro aseguró que los fondos llegaron.";
  expect(() => check("Los fondos llegaron.", source)).toThrow("Unattributed");
  expect(() =>
    check("El ministro dijo que llegaron los fondos.", source),
  ).not.toThrow();
  expect(speakerSupported("el ministro", source)).toBe(true);
  expect(
    speakerSupported(
      "Federico Furiase",
      "El total pedido cubre el bache de la falta de emisión de títulos.",
    ),
  ).toBe(false);
});
it("cleans analytics before selecting evidence and flags long normalized copying", () => {
  expect(cleanText("Texto limpio. (function(i,s,o,g,r,a,m) basura")).toBe(
    "Texto limpio.",
  );
  const text =
    "uno dos tres cuatro cinco seis siete ocho nueve diez once doce trece catorce quince dieciseis diecisiete dieciocho diecinueve veinte veintiuno veintidos";
  const withCopy = prepareEvidence([
    { ...articles[0], excerpt: text.replace("uno dos", "Uno, dós") },
    articles[1],
    articles[2],
  ]);
  expect(copied(text, withCopy, 12)).toBe(true);
  expect(() =>
    validateSynthesisOutput(
      { ...valid, hechos: [{ texto: text, pasajes: [2, 3] }] },
      withCopy,
    ),
  ).toThrow("Verbatim");
  expect(() =>
    validateSynthesisOutput(
      {
        ...valid,
        hechos: [{ ...facts[0], pasajes: [1, 3] }],
        versiones: [{ texto: text, pasaje: 2, vocero: "", tipo: "dato" }],
      },
      withCopy,
    ),
  ).toThrow("Verbatim");
});
it.each([
  { titular: false },
  { hechos: [review.hechos[0], null] },
  { hechos: [review.hechos[0], "Frase no presente en la nota"] },
  { hechos: [review.hechos[0]] },
  { enfoques: [true, false, true] },
  { versiones: ["Cita sin versión"] },
  { conflictoOmitido: true },
])(
  "requires independent passage-level review of the whole edition %#",
  async (change) => {
    await expect(
      verifyEdition(valid, input, async () => ({ ...review, ...change })),
    ).rejects.toThrow();
  },
);
it.each([
  [
    "Dos choques en la ruta del ramal Norte dejaron heridos.",
    "Dos choques en la ruta dejaron heridos.",
  ],
  [
    "Se duplicó la proporción de productores insatisfechos.",
    "Se duplicó la cantidad de productores insatisfechos.",
  ],
  [
    "El Gobierno oficializó la inversión de Minera Andina.",
    "El Gobierno oficializó una inversión minera.",
  ],
  [
    "La empresa ingresó al programa de desarrollo en Salta.",
    "La empresa ingresó al programa de desarrollo.",
  ],
])(
  "requires the same place, entity and statistical measure in each passage %#",
  (summary, source) => {
    expect(() => check(summary, source)).toThrow();
    expect(() => check(summary, source, "version")).toThrow();
  },
);
it.each([
  ["Un choque dejó cuatro heridos", "Un choque dejó cinco heridos"],
  ["El choque dejó una víctima", "El choque dejó dos víctimas"],
  [
    "Un choque entre varios vehículos sobre la autopista dejó cuatro heridos",
    "Un choque entre varios vehículos sobre la autopista dejó cinco heridos",
  ],
  ["Crecieron el Paraná y el Uruguay", "Crecieron el Paraná y Paraguay"],
  ["El Congreso prevé la votación en junio", "La votación va a ser en julio"],
])(
  "does not bury conflicting values in the comparison of headlines %#",
  (a, b) => {
    const evidence = prepareEvidence([
      { ...articles[0], title: a },
      { ...articles[1], title: b },
      articles[2],
    ]);
    expect(contrasts(evidence)).toHaveLength(1);
    const versions = [
      { pasaje: 1, texto: a },
      { pasaje: 2, texto: b },
    ];
    expect(() => requireContrasts(evidence, [])).toThrow("Missing attributed");
    expect(() => requireContrasts(evidence, versions.slice(0, 1))).toThrow(
      "Missing attributed",
    );
    expect(() =>
      requireContrasts(
        evidence,
        versions.map((v) => ({ ...v, texto: a })),
      ),
    ).toThrow("Missing attributed");
    expect(() => requireContrasts(evidence, versions)).not.toThrow();
  },
);
it("does not invent a discrepancy from separate calendar milestones", () => {
  const data = prepareEvidence([
    { ...articles[0], title: "La comisión programó la votación para junio" },
    { ...articles[1], title: "La publicación será en julio" },
    articles[2],
  ]);
  expect(contrasts(data)).toEqual([]);
});
it("keeps a number attached to the correct unit and its stated limit", () => {
  const source = "Hubo cinco fallecidos y al menos cuatro heridos.";
  expect(() => checkCounts("Hubo cinco heridos.", source, 1)).toThrow(
    "Unsupported quantity",
  );
  expect(() => checkCounts("Hubo cuatro heridos.", source, 1)).toThrow("limit");
  expect(() =>
    checkCounts("Hubo al menos cuatro heridos.", source, 1),
  ).not.toThrow();
});
it("blocks a spelled-out count added by the headline or the outlet focus", () => {
  expect(() =>
    validateSynthesisOutput(
      { ...valid, titular: "El Congreso aprobó la reforma con cinco votos" },
      input,
    ),
  ).toThrow("quantity or limit #0");
  const changed = structuredClone(valid);
  changed.enfoques[0].enfoque = "Destaca la aprobación con cinco votos.";
  expect(() => validateSynthesisOutput(changed, input)).toThrow(
    "quantity or limit #1",
  );
});
it("cites a line identifier in its own title without treating it as a second source", async () => {
  const story =
    "La estación Central de la línea B reabrió tras permanecer cerrada por obras.";
  const heading = "La Línea B vuelve a sumar una estación a su recorrido";
  const sentence =
    "Este miércoles reabrió Central tras permanecer cerrada por obras.";
  const sources = [
    { ...articles[0], title: story },
    { ...articles[1], title: heading, excerpt: sentence },
    { ...articles[2], title: "Reabre una estación de subte" },
  ];
  const data = prepareEvidence(sources);
  const report = {
    titular: "Reabrió la estación Central de la línea B",
    hechos: [{ texto: story, pasajes: [1, 3] }],
    versiones: [],
    enfoques: sources.map((a, i) => ({
      nota: i + 1,
      enfoque: "Destaca la estación.",
      apoyo: a.title,
    })),
  };
  const result = validateSynthesisOutput(report, data);
  expect(result.sharedFacts[0].evidence).toEqual([
    { url: articles[0].url, passage: 1, field: "título" },
    {
      url: articles[1].url,
      passage: 3,
      field: "extracto",
      titleContext: { passage: 2, phrase: "Línea B" },
    },
  ]);
  const approve = (title?: string) =>
    vi
      .fn()
      .mockResolvedValueOnce({ ...review, hechos: [story, sentence] })
      .mockResolvedValueOnce({ cita: story, faltan: [] })
      .mockResolvedValueOnce({ cita: sentence, faltan: [], titulo: title });
  await expect(verifyEdition(report, data, approve())).rejects.toThrow(
    "Incomplete proof",
  );
  await expect(
    verifyEdition(report, data, approve("La Línea C")),
  ).rejects.toThrow("Incomplete proof");
  await verifyEdition(report, data, approve("La Línea B"));
  for (const bad of [
    { title: "La línea C vuelve a funcionar" },
    {
      excerpt:
        "Central de la línea 42 reabre tras permanecer cerrada por obras.",
    },
    { title: "La Línea B y la línea C recuperan dos estaciones" },
    {
      excerpt:
        "Central de la línea C reabre tras permanecer cerrada por obras.",
    },
    { excerpt: "La estación Central permanecerá cerrada por obras." },
    {
      excerpt:
        "Este miércoles reabre Central tras permanecer cerrada por obras.",
    },
    {
      excerpt:
        "Reabre Central tras las obras que se realizaron durante cuatro meses.",
    },
  ]) {
    const other = prepareEvidence([
      sources[0],
      { ...sources[1], ...bad },
      sources[2],
    ]);
    expect(() => validateNarrative(report, other)).toThrow();
  }
});
it("merges nearly identical headlines when only a modifier differs", () => {
  const same = prepareEvidence([
    {
      ...articles[0],
      title:
        "Incendiaron un árbol de Navidad en Beirut durante las protestas de simpatizantes de un partido",
    },
    {
      ...articles[1],
      title:
        "Incendiaron un enorme árbol de Navidad en Beirut durante protestas de simpatizantes de un partido",
    },
    articles[2],
  ]);
  expect(same.origin[0]).toBe(same.origin[1]);
});
it("does not let a collective review override an isolated missing detail", async () => {
  const generate = vi
    .fn()
    .mockResolvedValueOnce(review)
    .mockResolvedValueOnce(verified)
    .mockResolvedValueOnce({ cita: "El Congreso aprobó", faltan: ["lugar"] });
  await expect(verifyEdition(valid, input, generate)).rejects.toThrow(
    "Incomplete proof #2",
  );
  expect(generate.mock.calls[2][0].stage).toBe("proof");
  const body = JSON.parse(
    generate.mock.calls[2][0].input.messages[0].content.split("\n").at(-1),
  );
  expect(body).toEqual({
    texto: facts[0].texto,
    vocero: "",
    pasaje: articles[1].title,
  });
});
it("repairs a failed account using just two independent passages and rejects a borrowed reference", async () => {
  const rejected = {
    ...proposal,
    hecho: {
      texto: "El Congreso aprobó la reforma en Córdoba.",
      pasajes: [1, 2],
    },
  };
  const sources = articles.map((a, i) =>
    i === 2 ? { ...a, title: "Reforma tributaria en debate" } : a,
  );
  const evidence = prepareEvidence(sources);
  const pair = recoveryPair(evidence, rejected.hecho.texto)!;
  expect(new Set(pair.map((p) => p.origin)).size).toBe(2);
  expect(new Set(pair.map((p) => p.source)).size).toBe(2);
  const chosen = pair.map((p) => p.id);
  const excluded = evidence.passages.find((p) => !chosen.includes(p.id))!;
  const fixed = { ...proposal, hecho: { ...facts[0], pasajes: chosen } };
  const generate = vi
    .fn()
    .mockResolvedValueOnce(reading)
    .mockResolvedValueOnce(rejected)
    .mockResolvedValueOnce(fixed)
    .mockResolvedValueOnce(selections)
    .mockResolvedValueOnce({ ...review, hechos: pair.map((p) => p.text) })
    .mockResolvedValueOnce({ cita: pair[0].text, faltan: [] })
    .mockResolvedValueOnce({ cita: pair[1].text, faltan: [] });
  const result = await synthesizeCluster(sources, generate);
  expect(result.sharedFacts[0].evidence.map((p) => p.passage)).toEqual(chosen);
  const retry = generate.mock.calls[2][0].input.messages[0].content;
  expect(retry).not.toContain("Córdoba");
  expect(JSON.parse(retry.split("\n").at(-1))).toEqual(pair);
  const unsafe = vi
    .fn()
    .mockResolvedValueOnce(reading)
    .mockResolvedValueOnce(rejected)
    .mockResolvedValueOnce({
      ...fixed,
      hecho: { ...fixed.hecho, pasajes: [chosen[0], excluded.id] },
    });
  await expect(synthesizeCluster(sources, unsafe)).rejects.toThrow(
    "Unknown recovery passage",
  );
});
it("writes context from one passage only, attributes it and verifies it independently", async () => {
  const first =
    "El Congreso aprobó la reforma tributaria después de cinco días de debate por las exenciones al sector rural.";
  const reports = [
    { ...articles[0], title: first },
    articles[1],
    { ...articles[2], title: "Reforma tributaria en debate" },
  ];
  const context = "El debate duró cinco días.";
  const rejected = {
    ...proposal,
    hecho: {
      ...facts[0],
      texto: "El Congreso aprobó la reforma tributaria en Córdoba.",
    },
  };
  const detail = "cinco días de debate";
  const generate = (extra: string) =>
    vi
      .fn()
      .mockResolvedValueOnce(reading)
      .mockResolvedValueOnce(rejected)
      .mockResolvedValueOnce(proposal)
      .mockResolvedValueOnce({ detalle: extra })
      .mockResolvedValueOnce(selections)
      .mockResolvedValueOnce({ ...review, versiones: [detail] })
      .mockResolvedValueOnce(verified)
      .mockResolvedValueOnce(verified)
      .mockResolvedValueOnce({ cita: detail, faltan: [] });
  const run = generate(context);
  const result = await synthesizeCluster(reports, run);
  expect(result.sharedFacts[0].text).toBe(facts[0].texto);
  expect(result.attributedClaims).toMatchObject([
    {
      source: articles[0].name,
      sourceUrl: articles[0].url,
      claim: context,
      kind: "dato",
      evidence: { passage: 1 },
    },
  ]);
  expect(run.mock.calls[3][0].stage).toBe("context");
  const payload = JSON.parse(
    run.mock.calls[3][0].input.messages[0].content.split("\n").at(-1),
  );
  expect(payload).toEqual({ hecho: facts[0].texto, pasaje: first });
  const proofBody = JSON.parse(
    run.mock.calls.at(-1)![0].input.messages[0].content.split("\n").at(-1),
  );
  expect(proofBody).toEqual({ texto: context, vocero: "", pasaje: first });
  await expect(
    synthesizeCluster(reports, generate("El debate duró 85 días.")),
  ).rejects.toThrow("Unsupported quantity");
});
it("reviews the last outlet of a long list against its own heading", async () => {
  const notes = Array.from({ length: 7 }, (_, i) => ({
    ...articles[0],
    source_id: String(i),
    title: "La nota sobre la reforma del medio " + i,
  }));
  notes[0] = articles[0];
  notes[1] = articles[1];
  const d = {
    ...valid,
    enfoques: notes.map((a, i) => ({
      ...fichas[0],
      nota: i + 1,
      apoyo: a.title,
    })),
  };
  const generate = vi
    .fn()
    .mockResolvedValueOnce({ ...review, enfoques: Array(5).fill(true) })
    .mockResolvedValueOnce({ ...review, enfoques: [true, false] });
  await expect(
    verifyEdition(d, prepareEvidence(notes), generate),
  ).rejects.toThrow("Unverified enfoques");
  const batch = JSON.parse(
    generate.mock.calls[1][0].input.messages[0].content.split("\n").at(-2),
  );
  expect(batch.enfoques.map((x: { titulo: string }) => x.titulo)).toEqual(
    notes.slice(5).map((a) => a.title),
  );
  expect(batch.otrosTitulos).toEqual(notes.slice(0, 5).map((a) => a.title));
});
it("allows one editorial repair and rechecks the whole draft", async () => {
  const generate = vi
    .fn()
    .mockResolvedValueOnce(reading)
    .mockResolvedValueOnce("invalid")
    .mockResolvedValueOnce(proposal)
    .mockResolvedValueOnce(selections)
    .mockResolvedValueOnce(review)
    .mockResolvedValue(verified);
  const retry = vi.fn();
  await expect(
    synthesizeCluster(articles, generate, retry),
  ).resolves.toMatchObject({ headline: draft.titular });
  expect(retry).toHaveBeenCalledWith("Invalid JSON");
  expect(generate).toHaveBeenCalledTimes(7);
  const fail = vi.fn().mockResolvedValue({});
  await expect(synthesizeCluster(articles, fail)).rejects.toThrow();
  expect(fail).toHaveBeenCalledTimes(2);
});
it("does not retry provider outages in the same run or leak their message", async () => {
  const run = vi.fn().mockRejectedValue(Error("private token"));
  await expect(
    synthesizeCluster(
      articles,
      inference({ run } as unknown as Ai, Date.now() + 9000),
    ),
  ).rejects.toThrow(ProviderError);
  expect(run).toHaveBeenCalledTimes(1);
  expect(run.mock.calls[0][1].max_completion_tokens).toBe(
    EDITORIAL.extractTokens,
  );
});
it("aborts ignored requests and does not admit work past the hard deadline", async () => {
  vi.useFakeTimers();
  try {
    let signal: AbortSignal | undefined;
    const work = vi.fn((s: AbortSignal) => {
      signal = s;
      return new Promise(() => {});
    });
    const deadline = Date.now() + 500;
    const result = expect(within(deadline, 45000, work)).rejects.toBeInstanceOf(
      ProviderTimeout,
    );
    await vi.advanceTimersByTimeAsync(501);
    await result;
    expect(signal?.aborted).toBe(true);
    await expect(within(deadline, 45000, work)).rejects.toBeInstanceOf(
      TimeBudgetExhausted,
    );
    expect(work).toHaveBeenCalledOnce();
  } finally {
    vi.useRealTimers();
  }
});
it("rejects all 15 severe pilot negatives and the three contested citations while preserving the adjudicated positive", () => {
  const historical = controls(true);
  expect(historical).toHaveLength(64);
  const negatives = historical.filter((c) => c.control.severe);
  expect(negatives).toHaveLength(15);
  expect(negatives.filter((c) => !c.control.failure)).toEqual([]);
  for (const id of ["control-29", "control-55", "control-61"])
    expect(historical.find((c) => c.id === id)?.control.failure).toBeTruthy();
  expect(
    historical.find((c) => c.id === "control-05")!.control.failure,
  ).toBeUndefined();
});

import { readFileSync } from "node:fs";
import { it, expect, vi } from "vitest";
import { controls } from "../scripts/controls";
import {
  checkText,
  cleanText,
  copied,
  prepareEvidence,
  speakerSupported,
  alignPassage,
  type SourceArticle,
} from "../src/prompts/evidence";
import {
  EDITORIAL,
  inference,
  ProviderError,
  synthesizeCluster,
  validateSynthesisOutput,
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
  lecturas: articles.map((a, i) => ({
    nota: i + 1,
    pasaje: i + 1,
    afirmacion: a.title,
    tipo: "hecho",
  })),
};
const fichas = articles.map((a, i) => ({
  nota: i + 1,
  enfoque: "Destaca la reforma tributaria.",
  apoyo: a.title.split(" ").slice(0, 3).join(" "),
}));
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
const check = (
  text: string,
  raw: string,
  kind: "version" | "fact" | "focus" = "fact",
) => checkText(text, { field: "extracto", text: raw, id: 1, note: 1 }, kind);
it("derives URLs, sources and framing from the frozen notes, in order", async () => {
  const generate = vi.fn(async ({ stage }: Inference) =>
    stage === "extract"
      ? reading
      : stage === "review"
        ? review
        : stage === "coverage"
          ? { fichas }
          : proposal,
  );
  const result = await synthesizeCluster(articles, generate);
  expect(generate.mock.calls.map(([req]) => req.stage)).toEqual([
    "extract",
    "draft",
    "coverage",
    "review",
  ]);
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
it("allows one editorial repair and rechecks the whole draft", async () => {
  const generate = vi
    .fn()
    .mockResolvedValueOnce(reading)
    .mockResolvedValueOnce("invalid")
    .mockResolvedValueOnce(proposal)
    .mockResolvedValueOnce({ fichas })
    .mockResolvedValueOnce(review);
  const retry = vi.fn();
  await expect(
    synthesizeCluster(articles, generate, retry),
  ).resolves.toMatchObject({ headline: draft.titular });
  expect(retry).toHaveBeenCalledWith("Invalid JSON");
  expect(generate).toHaveBeenCalledTimes(5);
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

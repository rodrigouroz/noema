import { expect, it } from "vitest";
import { coverageNoise, groupFacts } from "../src/cards/facts";
import { assemble, type Member } from "../src/cards/story";
import { renderFeed } from "../src/cards/render";
import { quantizeInt8 } from "../src/shadow-cluster/vectors";

function member(
  outlet: string,
  published_at: number,
  ...facts: string[]
): Member {
  return {
    note: {
      id: outlet + published_at,
      outlet,
      published_at,
      neutral_headline: "Titular " + outlet,
      source_url: "https://example.org/" + outlet,
      category: "Política",
      facts,
      attributions: [],
      entities: [],
      canonical_event_date: null,
      date_precision: "unknown",
      scope: "argentina",
      content_type: "news",
    },
    source: outlet,
    summary: "",
    copy: false,
    vectors: new Uint8Array(),
    original: new Uint8Array(),
  };
}
it("corroborates paraphrases below .80 with shared terms, vetoing conflicting quantitative figures", () => {
  const items = [
    {
      id: "A",
      text: "La empresa invirtió $42 millones en la planta.",
      vector: quantizeInt8([1, 0]),
    },
    {
      id: "B",
      text: "La empresa invirtió $42 millones en la planta de Zárate.",
      vector: quantizeInt8([0.75, 0.66]),
    },
    {
      id: "C",
      text: "La empresa invirtió $30 millones en la planta.",
      vector: quantizeInt8([1, 0]),
    },
  ];
  const groups = groupFacts(items);
  expect(groups).toHaveLength(2);
  expect(groups[0]).toMatchObject({
    text: items[1].text,
    items: items.slice(0, 2),
  });
  expect(coverageNoise("La medida fue informada por el medio PERFIL.")).toBe(
    true,
  );
});
it("groups scheduled events across tense and minor age mismatches, but vetoes incompatible stages", () => {
  const meeting = groupFacts([
    {
      id: "A",
      text: "La ministra recibirá este martes a la conducción de la CGT.",
      vector: quantizeInt8([1, 0]),
    },
    {
      id: "B",
      text: "La ministra se reunió este martes con la conducción de la CGT.",
      vector: quantizeInt8([0.9, 0.43]),
    },
  ]);
  expect(meeting).toHaveLength(1);

  const age = groupFacts([
    {
      id: "A",
      text: "Carlos Migliaccio, de 55 años, fue asesinado en Mar del Plata.",
      vector: quantizeInt8([1, 0]),
    },
    {
      id: "B",
      text: "Carlos Migliaccio, de 58 años, fue asesinado en Mar del Plata.",
      vector: quantizeInt8([0.92, 0.39]),
    },
  ]);
  expect(age).toHaveLength(1);

  const stages = groupFacts([
    {
      id: "A",
      text: "El consejo votará el martes la reforma académica.",
      vector: quantizeInt8([1, 0]),
    },
    {
      id: "B",
      text: "El consejo aprobó el martes la reforma académica.",
      vector: quantizeInt8([0.95, 0.31]),
    },
  ]);
  expect(stages).toHaveLength(2);
});
it("vetoes opposite claims while keeping compatible negation paraphrases", () => {
  const contradiction = groupFacts([
    {
      id: "A",
      text: "El mínimo de cinco años no se aplica a los regímenes de retiro voluntario, que el decreto trata aparte: en esos casos el tiempo de espera depende de lo que establezca cada régimen.",
      vector: quantizeInt8([1, 0]),
    },
    {
      id: "B",
      text: "El Gobierno estableció un plazo mínimo de cinco años para volver al Estado a quienes acepten un retiro voluntario.",
      vector: quantizeInt8([0.9, 0.43]),
    },
  ]);
  expect(contradiction).toHaveLength(2);

  const compatible = groupFacts([
    {
      id: "A",
      text: "El choque no fue intencional según la pericia preliminar.",
      vector: quantizeInt8([1, 0]),
    },
    {
      id: "B",
      text: "El choque fue accidental según la pericia preliminar.",
      vector: quantizeInt8([0.9, 0.43]),
    },
  ]);
  expect(compatible).toHaveLength(1);
});
it("vetoes conflicting central counts, event days, and normalizes singular millón/billón", () => {
  const deaths = groupFacts([
    {
      id: "A",
      text: "Hubo 3 muertos en el choque.",
      vector: quantizeInt8([1, 0]),
    },
    {
      id: "B",
      text: "Hubo 5 muertos en el choque.",
      vector: quantizeInt8([0.9, 0.43]),
    },
  ]);
  expect(deaths).toHaveLength(2);

  const passengers = groupFacts([
    {
      id: "A",
      text: "En el micro viajaban 42 pasajeros.",
      vector: quantizeInt8([1, 0]),
    },
    {
      id: "B",
      text: "En el micro viajaban 40 pasajeros.",
      vector: quantizeInt8([0.9, 0.43]),
    },
  ]);
  expect(passengers).toHaveLength(2);

  const votes = groupFacts([
    {
      id: "A",
      text: "El proyecto obtuvo 129 votos afirmativos.",
      vector: quantizeInt8([1, 0]),
    },
    {
      id: "B",
      text: "El proyecto obtuvo 130 votos afirmativos.",
      vector: quantizeInt8([0.9, 0.43]),
    },
  ]);
  expect(votes).toHaveLength(2);

  const scores = groupFacts([
    {
      id: "A",
      text: "River ganó 2 a 1 el clásico.",
      vector: quantizeInt8([1, 0]),
    },
    {
      id: "B",
      text: "River ganó 3 a 0 el clásico.",
      vector: quantizeInt8([0.9, 0.43]),
    },
  ]);
  expect(scores).toHaveLength(2);

  const days = groupFacts([
    {
      id: "A",
      text: "El miércoles 30 las alertas rigen de 6 a 12 hs en Córdoba y La Rioja.",
      vector: quantizeInt8([1, 0]),
    },
    {
      id: "B",
      text: "Durante la noche del martes 29 de diciembre se prevén condiciones de inestabilidad en Catamarca y La Rioja.",
      vector: quantizeInt8([0.9, 0.43]),
    },
  ]);
  expect(days).toHaveLength(2);

  const singularMillion = groupFacts([
    {
      id: "A",
      text: "La obra costó $1 millón en fondos públicos.",
      vector: quantizeInt8([1, 0]),
    },
    {
      id: "B",
      text: "La obra costó $1.000.000 en fondos públicos.",
      vector: quantizeInt8([0.9, 0.43]),
    },
  ]);
  expect(singularMillion).toHaveLength(1);

  const conflictBillion = groupFacts([
    {
      id: "A",
      text: "El presupuesto suma $1 billón para el año próximo.",
      vector: quantizeInt8([1, 0]),
    },
    {
      id: "B",
      text: "El presupuesto suma $2 billones para el año próximo.",
      vector: quantizeInt8([0.9, 0.43]),
    },
  ]);
  expect(conflictBillion).toHaveLength(2);
});
it("handles plural/passive decision stages without letting subordinate modality split enacted votes", () => {
  const plural = groupFacts([
    {
      id: "A",
      text: "Los diputados votarán la reforma.",
      vector: quantizeInt8([1, 0]),
    },
    {
      id: "B",
      text: "Los diputados aprobaron la reforma.",
      vector: quantizeInt8([0.9, 0.43]),
    },
  ]);
  expect(plural).toHaveLength(2);

  const passive = groupFacts([
    {
      id: "A",
      text: "La reforma será votada esta semana en el Senado.",
      vector: quantizeInt8([1, 0]),
    },
    {
      id: "B",
      text: "La reforma fue aprobada esta semana en el Senado.",
      vector: quantizeInt8([0.9, 0.43]),
    },
  ]);
  expect(passive).toHaveLength(2);

  const subordinate = groupFacts([
    {
      id: "A",
      text: "El consejo aprobó la reforma.",
      vector: quantizeInt8([1, 0]),
    },
    {
      id: "B",
      text: "El consejo aprobó la reforma, que podría regir en abril.",
      vector: quantizeInt8([0.9, 0.43]),
    },
  ]);
  expect(subordinate).toHaveLength(1);
});
it("counts each court order separately even when one bullet covers both", () => {
  const groups = groupFacts([
    {
      id: "A",
      text: "El juez inhibió los bienes y les prohibió salir del país.",
    },
    { id: "B", text: "La Justicia ordenó la inhibición de bienes." },
    {
      id: "C",
      text: "El magistrado impuso una prohibición de salida del país.",
    },
    { id: "D", text: "La fiscalía pidió la prohibición de salir del país." },
  ]);
  expect(groups.map((g) => g.items.map((i) => i.id))).toEqual([
    ["A", "C"],
    ["A", "B"],
    ["D"],
  ]);
});
it("keeps the latest contributor, sorts by support and time, and counts a wire once", () => {
  const a = member("A", 1, "Old", "Popular", "Only A");
  const copy = member("Wire", 2, "Old", "Popular", "Only A");
  copy.copy = true;
  a.summary = copy.summary =
    "uno dos tres cuatro cinco seis siete ocho nueve diez";
  const b = member("B", 3, "Popular", "Later", "Only B");
  const c = member(
    "C",
    4,
    "Old",
    "Later",
    "Popular",
    "La medida fue informada por el medio PERFIL.",
  );
  const d = member("D", 5, "Popular");
  const story = assemble("test", [a, copy, b, c, d], 4);
  if (!("kind" in story)) throw Error("expected story");
  expect(story.primary.id).toBe("C4");
  expect(story.outlets[0].copies).toEqual(["Wire"]);
  expect(story.confirmed.map((f) => [f.text, f.outlets.length])).toEqual([
    ["Popular", 4],
    ["Old", 2],
    ["Later", 2],
  ]);
  expect(story.single.map((f) => f.text)).toEqual(["Only B", "Only A"]);
  expect(assemble("test", [a, copy], 1)).toEqual(a.note);
});
it("shows the primary card and explains the absence of shared facts", () => {
  const item = assemble(
    "test",
    [member("A", 1, "Earlier"), member("B", 2, "Primary")],
    2,
  );
  const { html } = renderFeed({
    cards: [item],
    category: "",
    q: "",
    total: 1,
    next: "",
  });
  expect(html).toContain("Hechos según B");
  expect(html).toContain("Ver 1 dato más de otros medios");
  expect(html).toContain("Lo que suma cada medio");
  expect(html).toContain("pueden ser los mismos dichos de otra forma");
  expect(html.match(/Primary/g)).toHaveLength(1);
});

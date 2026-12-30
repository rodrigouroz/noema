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
it("preserves conflicting event years without vetoing incidental historical comparisons", () => {
  const elections = assemble(
    "chubut",
    [
      member(
        "TN",
        1,
        "La Libertad Avanza cerró un acuerdo electoral con el gobernador de Chubut, Ignacio Torres, para las elecciones provinciales de 2027.",
      ),
      member(
        "Noticias Argentinas",
        2,
        "La Libertad Avanza selló un acuerdo electoral con el gobernador de Chubut, Ignacio Torres, de cara a los comicios provinciales del 21 de marzo de 2027.",
      ),
      member(
        "Perfil",
        3,
        "La Libertad Avanza acordó con Ignacio Torres acompañar su reelección como gobernador de Chubut.",
      ),
      member(
        "La Nación",
        4,
        "La Libertad Avanza ganó las elecciones legislativas nacionales de octubre de 2025 en Chubut y relegó al tercer lugar al oficialismo provincial de Ignacio Torres.",
      ),
    ],
    4,
  );
  if (!("kind" in elections)) throw Error("expected story");
  const laNacion2025 = [
    ...elections.confirmed.map((f) => f.text),
    ...elections.single.map((f) => f.text),
  ].find((t) => t.includes("octubre de 2025"));
  expect(laNacion2025).toBeDefined();
  expect(
    elections.confirmed.some((f) => f.text.includes("octubre de 2025")),
  ).toBe(false);

  const yearOnly = groupFacts([
    {
      id: "A",
      text: "La elección se realizará en 2027.",
      vector: quantizeInt8([1, 0]),
    },
    {
      id: "B",
      text: "La elección se realizó en 2025.",
      vector: quantizeInt8([0.9, 0.43]),
    },
  ]);
  expect(yearOnly).toHaveLength(2);

  const riskComparison = groupFacts([
    {
      id: "A",
      text: "El riesgo país de JP Morgan subió siete unidades, a 803 puntos básicos a las 11:20 horas, su nivel más alto desde el 17 de diciembre.",
      vector: quantizeInt8([1, 0]),
    },
    {
      id: "B",
      text: "El riesgo país de Argentina subió siete unidades y se ubicó en 803 puntos básicos este martes 29 de diciembre.",
      vector: quantizeInt8([0.9, 0.43]),
    },
  ]);
  expect(riskComparison).toHaveLength(1);

  const sinceYear = groupFacts([
    {
      id: "A",
      text: "El índice alcanzó su máximo desde diciembre de 2025 este martes 29 de diciembre.",
      vector: quantizeInt8([1, 0]),
    },
    {
      id: "B",
      text: "El índice alcanzó un máximo este martes 29 de diciembre.",
      vector: quantizeInt8([0.9, 0.43]),
    },
  ]);
  expect(sinceYear).toHaveLength(1);

  const missingSince = groupFacts([
    {
      id: "A",
      text: "Facundo Herrera, de 22 años, cayó al río Luján en la madrugada del lunes 28 de diciembre.",
      vector: quantizeInt8([1, 0]),
    },
    {
      id: "B",
      text: "Facundo Herrera, de 22 años, está desaparecido desde el domingo 27 de diciembre, cuando cayó al río Luján.",
      vector: quantizeInt8([0.9, 0.43]),
    },
  ]);
  expect(missingSince).toHaveLength(1);
});
it("classifies the action governed by reporting and modal verbs", () => {
  const confirmedPending = groupFacts([
    {
      id: "A",
      text: "El Senado confirmó que votará la reforma.",
      vector: quantizeInt8([1, 0]),
    },
    {
      id: "B",
      text: "El Senado aprobó la reforma.",
      vector: quantizeInt8([0.9, 0.43]),
    },
  ]);
  expect(confirmedPending).toHaveLength(2);

  const modalPending = groupFacts([
    {
      id: "A",
      text: "El Senado informó que podría aprobar la reforma.",
      vector: quantizeInt8([1, 0]),
    },
    {
      id: "B",
      text: "El Senado aprobó la reforma.",
      vector: quantizeInt8([0.9, 0.43]),
    },
  ]);
  expect(modalPending).toHaveLength(2);
});
it("compares negation on the shared action without splitting dual-negation paraphrases", () => {
  const futureNeg = groupFacts([
    {
      id: "A",
      text: "La ley no se aplicará en Córdoba.",
      vector: quantizeInt8([1, 0]),
    },
    {
      id: "B",
      text: "La ley se aplicará en Córdoba.",
      vector: quantizeInt8([0.9, 0.43]),
    },
  ]);
  expect(futureNeg).toHaveLength(2);

  const sharedActionNeg = groupFacts([
    {
      id: "A",
      text: "El Senado no aprobó la ley.",
      vector: quantizeInt8([1, 0]),
    },
    {
      id: "B",
      text: "El Senado aprobó la ley sin cambios y no hubo debate.",
      vector: quantizeInt8([0.9, 0.43]),
    },
  ]);
  expect(sharedActionNeg).toHaveLength(2);

  const dualNegParaphrase = groupFacts([
    {
      id: "A",
      text: "La vicepresidenta afirmó que, al no pertenecer a un partido político, puede hablar con todo el espectro político.",
      vector: quantizeInt8([1, 0]),
    },
    {
      id: "B",
      text: "Villarruel sostuvo que puede hablar con todo el espectro político porque no tiene que defender una estructura partidaria.",
      vector: quantizeInt8([0.9, 0.43]),
    },
  ]);
  expect(dualNegParaphrase).toHaveLength(1);
});
it("vetoes verb-governed counts, implicit vote units, and scorelines after de", () => {
  const minors = groupFacts([
    {
      id: "A",
      text: "En el choque murieron 3 menores.",
      vector: quantizeInt8([1, 0]),
    },
    {
      id: "B",
      text: "En el choque murieron 5 menores.",
      vector: quantizeInt8([0.9, 0.43]),
    },
  ]);
  expect(minors).toHaveLength(2);

  const implicitVotes = groupFacts([
    {
      id: "A",
      text: "El proyecto obtuvo 129 votos a favor.",
      vector: quantizeInt8([1, 0]),
    },
    {
      id: "B",
      text: "El proyecto obtuvo 130 a favor.",
      vector: quantizeInt8([0.9, 0.43]),
    },
  ]);
  expect(implicitVotes).toHaveLength(2);

  const scoreAfterDe = groupFacts([
    {
      id: "A",
      text: "River ganó el clásico por un marcador de 2-1.",
      vector: quantizeInt8([1, 0]),
    },
    {
      id: "B",
      text: "River ganó el clásico por un marcador de 3-0.",
      vector: quantizeInt8([0.9, 0.43]),
    },
  ]);
  expect(scoreAfterDe).toHaveLength(2);
});
it("keeps Clarín retiro voluntario separate from compensated separation facts below 0.70 cosine", () => {
  const groups = groupFacts([
    {
      id: "800",
      text: "El Gobierno nacional estableció que los trabajadores del sector público nacional que acuerden su desvinculación con una compensación económica extraordinaria no podrán volver a trabajar en el Estado nacional durante al menos cinco años.",
      vector: quantizeInt8([1, 0, 0]),
    },
    {
      id: "1779",
      text: "El Decreto 1540/2026, publicado este martes en el Boletín Oficial, establece que los empleados estatales que se desvinculen con una compensación económica no podrán volver a trabajar en el Estado por al menos cinco años.",
      vector: quantizeInt8([0.81, 0.5864, 0]),
    },
    {
      id: "3410",
      text: "El Gobierno nacional estableció nuevas restricciones para la reincorporación de trabajadores al Estado, formalizadas mediante el Decreto 1540/2026 publicado en el Boletín Oficial.",
      vector: quantizeInt8([0.684, 0.347, -0.645]),
    },
    {
      id: "2983",
      text: "El Gobierno estableció un plazo mínimo de cinco años para volver al Estado a quienes acepten un retiro voluntario.",
      vector: quantizeInt8([0.686, 0, 0.7276]),
    },
  ]);
  expect(groups.map((g) => g.items.map((i) => i.id))).toEqual([
    ["800", "1779", "3410"],
    ["2983"],
  ]);
});
it("separates pending decisions from resolved outcomes across group members", () => {
  // Cluster 34: Noticias Argentinas (240) and TN (136) say Lijo still has to decide;
  // TN Dec 29 update (2865) says he granted the request.
  const lijo = groupFacts([
    {
      id: "240",
      text: "El juzgado está vacante y lo subroga el juez Ariel Lijo, quien debe decidir si cita a los acusados.",
      vector: quantizeInt8([1, 0, 0]),
    },
    {
      id: "136",
      text: "La decisión de citar a los imputados quedó en manos del juez federal Ariel Lijo.",
      vector: quantizeInt8([0.708, 0.7062, 0]),
    },
    {
      id: "2865",
      text: "El juez federal Ariel Lijo hizo lugar al pedido de la fiscalía y las audiencias se fijarán a partir de febrero.",
      vector: quantizeInt8([0.655, 0.3953, 0.644]),
    },
  ]);
  expect(lijo.map((g) => g.items.map((i) => i.id))).toEqual([
    ["240", "136"],
    ["2865"],
  ]);

  // Cluster 80: Perfil (878) says CGT will seek talks; Clarín/El Destape report an agreement.
  const cgt = groupFacts([
    {
      id: "878",
      text: "La CGT buscará abrir una mesa de diálogo permanente con el Gobierno.",
      vector: quantizeInt8([1, 0, 0]),
    },
    {
      id: "3306",
      text: "Pettovello y la CGT acordaron armar una mesa de diálogo para solucionar los conflictos.",
      vector: quantizeInt8([0.704, 0.7102, 0]),
    },
    {
      id: "3432",
      text: "Pettovello y la CGT acordaron abrir una mesa de trabajo conjunta.",
      vector: quantizeInt8([0.677, 0.5944, 0.4342]),
    },
  ]);
  expect(cgt.map((g) => g.items.map((i) => i.id))).toEqual([
    ["878"],
    ["3306", "3432"],
  ]);
});
it("separates bare conflicting weekdays and prevents travel-leg chaining across the group", () => {
  // Cluster 189: Monday blue dollar vs Tuesday blue dollar at same $1,720 quote.
  const dollar = groupFacts([
    {
      id: "957",
      text: "El dólar blue se vendió a $1720 el lunes.",
      vector: quantizeInt8([1, 0]),
    },
    {
      id: "1547",
      text: "El dólar blue se ubica en $1.720 en el mercado informal este martes 29 de diciembre.",
      vector: quantizeInt8([0.798, 0.6027]),
    },
  ]);
  expect(dollar).toHaveLength(2);

  // Cluster 75: Wednesday return (320, 604) must not chain in Monday departure (680)
  // via Tuesday arrival (536).
  const travel = groupFacts([
    {
      id: "320",
      text: "Milei regresará a la Argentina el miércoles por la noche.",
      vector: quantizeInt8([1, 0, 0]),
    },
    {
      id: "604",
      text: "Milei emprenderá el regreso al país el miércoles a las 11, con llegada estimada a Buenos Aires a las 19:45.",
      vector: quantizeInt8([0.873, 0.4877, 0]),
    },
    {
      id: "536",
      text: "Milei tiene previsto llegar a Palm Beach, Florida, el martes a las 8, hora argentina.",
      vector: quantizeInt8([0.763, 0.1394, 0.6312]),
    },
    {
      id: "680",
      text: "Javier Milei partió el lunes por la noche rumbo a Palm Beach, Estados Unidos.",
      vector: quantizeInt8([0.652, -0.029, 0.7577]),
    },
  ]);
  expect(travel.map((g) => g.items.map((i) => i.id))).toEqual([
    ["320", "604"],
    ["536"],
    ["680"],
  ]);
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
    selected: [],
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

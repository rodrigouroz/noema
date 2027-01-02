import { it, expect } from "vitest";
import {
  online,
  reconcile,
  summarize,
  type Evento,
} from "../src/clustering/h7v3";
import {
  features,
  type Article,
  type Client,
} from "../src/clustering/features";
import {
  SYS_ATTACH,
  SYS_SUPPORT,
  SYS_TEMA,
  SYS_RECON,
  SYS_TITLE,
} from "../src/clustering/prompts";
import { rank } from "../src/clustering/storage";

const ficha = {
  hecho: "Inundación del litoral",
  hecho_disparador: "temporal de Corrientes.",
  lugar: "",
  fecha_hecho: "",
  protagonistas: [],
};
function note(id: string, title = id, source_id = id): Article {
  return {
    id,
    title,
    source_id,
    ficha,
    summary: "",
    published_at: 1,
    fetched_at: 1,
    card: {
      neutral_headline: title,
      facts: [id],
      entities: [],
      attributions: [],
      category: "Sociedad",
      scope: "argentina",
      content_type: "news",
      canonical_event_date: null,
      date_precision: "unknown",
    },
  };
}
function client(
  votes: object[],
  cos = 1,
  support: object = { confirmado: true, nexo: "Temporal de Corrientes" },
) {
  const calls: string[][] = [];
  const titles: string[] = [];
  const supportCalls: string[] = [];
  const ai: Client = async (_, input) => {
    if (input.text)
      return {
        data: (input.text as string[]).map(() => [
          cos,
          Math.sqrt(1 - cos * cos),
        ]),
      };
    const [system, user] = input.messages as { content: string }[];
    if (system.content === SYS_SUPPORT) {
      supportCalls.push(user.content);
      return { response: support };
    }
    if (system.content === SYS_TITLE) {
      titles.push(user.content);
      return { response: { title: "Temporal en el litoral" } };
    }
    calls.push((input.messages as { content: string }[]).map((m) => m.content));
    return { response: votes.shift() };
  };
  return { ai, calls, titles, supportCalls };
}
function group(id: string, outlets: string, tema = "t", v = [1, 0]): Evento {
  const vector = new Float32Array(v);
  return {
    id,
    tema: { id: tema, title: "Temporal" },
    tipo: "hecho",
    members: [...outlets].map((s) => ({
      ...features(
        note(id + s, "castillo quebrado", s),
        ficha,
        vector,
        vector,
        vector,
        vector,
      ),
      assigned_by: "seed",
      assigned_at: 1,
      sim_score: null,
    })),
  };
}
it("skips servicio, orders arrivals, and seeds identical wire copy without classification", async () => {
  const { ai, calls } = client([]);
  const title = "Un temporal alcanzó la costa del litoral esta madrugada";
  const gs = await online(ai, [
    note("b", title),
    note("a", title),
    note("c", "Dólar hoy, lunes"),
  ]);
  expect(gs).toHaveLength(1);
  expect(gs[0].members.map((m) => m.assigned_by)).toEqual(["seed", "wire"]);
  expect(gs[0].med.id).toBe("a");
  expect(calls).toHaveLength(0);
});
it("uses one Step 0 call, separates profile and retains the trigger title", async () => {
  const { ai, calls } = client([{ evento: 1, tema: 1, tipo: "para_entender" }]);
  const gs = await online(ai, [note("a"), note("b", "Quién era Diego Britos")]);
  expect(calls).toHaveLength(1);
  expect(calls[0][0]).toBe(SYS_ATTACH);
  expect(gs.map((g) => g.tipo)).toEqual(["hecho", "para_entender"]);
  expect(gs[1].tema).toEqual({ id: "h7t_a", title: "Temporal de Corrientes" });
});
it.each([
  [0.85, "a", 2],
  [0.89, "a", 1],
  [0.7, "b", 2],
  [0.75, "b", 1],
])(
  "enforces same-source and complete-link guards at %f",
  async (cos, source, count) => {
    const { ai, calls } = client([{ evento: 1, tipo: "hecho" }], cos);
    const gs = await online(
      ai,
      [note("x", "Otra noticia", source)],
      [group("e", "a")],
    );
    expect(gs).toHaveLength(count);
    expect(gs.at(-1)?.tema.id).toBe("t");
    expect(calls[0][1].includes("[MISMO MEDIO]")).toBe(source === "a");
  },
);
it("limits candidates to six and expires them after 72h", async () => {
  const { ai, calls } = client([{ evento: 0, tema: 0, tipo: "hecho" }]);
  await online(
    ai,
    [note("x"), { ...note("y"), fetched_at: 73 * 3600000 }],
    Array.from({ length: 8 }, (_, i) => group(String(i), "a")),
  );
  expect(calls).toHaveLength(1);
  expect(calls[0][1].match(/\[#/g)).toHaveLength(6);
});
it("reanchors the medoid on a denser report", () => {
  const g = group("e", "ab");
  g.members[1].density += 2;
  expect(summarize(g).med.id).toBe("eb");
});
it("merges whole events and their parent temas after H7 confirmation", async () => {
  const { ai } = client([{ rel: "E" }]);
  const r = await reconcile(ai, [group("e", "a"), group("f", "b", "other")]);
  expect(r.groups[0].members).toHaveLength(2);
  expect(r.mergedTemas.get("other")).toBe("t");
  expect(r.mergedEvents.get("f")).toBe("e");
});
it("vetoes parallel siblings even with positive votes", async () => {
  const { ai, calls } = client([{ rel: "E" }]);
  const r = await reconcile(ai, [group("e", "abc"), group("f", "abd")]);
  expect(r.groups).toHaveLength(2);
  expect(calls).toHaveLength(0);
});
it.each(["E", "T"])(
  "requires agreement from a second outlet for F3b, second vote %s",
  async (rel) => {
    const { ai, calls } = client([{ rel: "E" }, { rel }]);
    const r = await reconcile(ai, [group("e", "ab"), group("f", "a")]);
    expect(calls.map((c) => c[0])).toEqual([SYS_RECON, SYS_RECON]);
    expect(calls[1][1]).toContain("Medio: b");
    expect(r.groups.length).toBe(rel === "E" ? 1 : 2);
  },
);
it("L2 uses rare lexical anchors, changes only tema and rejects common words", async () => {
  const { ai, calls } = client([{ mismo_tema: true }]);
  const r = await reconcile(ai, [
    group("e", "abc"),
    group("f", "d", "small", [0.6, 0.8]),
  ]);
  expect(calls[0][0]).toBe(SYS_TEMA);
  expect(r.groups.map((g) => g.tema.id)).toEqual(["t", "t"]);
  expect(r.mergedEvents.size).toBe(0);
  await reconcile(ai, [
    group("e", "abcdefgh"),
    group("f", "z", "small", [0.6, 0.8]),
  ]);
  expect(calls).toHaveLength(1);
});

it.each([
  { similarity: 0.49, entity: false, merged: false, judges: 0 },
  { similarity: 0.49, entity: true, merged: true, judges: 0 },
  { similarity: 0.5, entity: false, merged: true, judges: 1 },
])(
  "checks multi-outlet L2 cores at $similarity with shared entity $entity",
  async ({ similarity, entity, merged, judges }) => {
    const { ai, calls, supportCalls } = client([{ mismo_tema: true }]);
    const target = group("main", "abc");
    const seed = group("seed", "de", "small", [
      similarity,
      Math.sqrt(1 - similarity ** 2),
    ]);
    // Keep 0.5 exact across the Float32 normalization of combined embeddings.
    for (const m of [...target.members, ...seed.members]) m.v = m.h;
    if (entity)
      for (const g of [target, seed]) g.members[0].entities.add("bcra");
    const r = await reconcile(ai, [target, seed]);
    expect(calls[0][0]).toBe(SYS_TEMA);
    expect(r.mergedTemas.has("small")).toBe(merged);
    expect(supportCalls).toHaveLength(judges);
  },
);

it("halves rank every 24 hours", () => expect(rank(8, 0, 86400000)).toBe(4));

it("rejects an online tema pick supported only by a peripheral event", async () => {
  const { ai } = client([{ tema: 1 }], 0);
  const groups = await online(
    ai,
    [note("x")],
    [group("e", "abc"), group("f", "z", "t", [0, 1])],
  );
  expect(groups.at(-1)?.tema.id).toBe("h7t_x");
  expect(groups.at(-1)?.med.assigned_by).toBe("seed");
});

it("L2 rejects orthogonal seeds and cannot chain through absorbed words", async () => {
  const { ai, calls } = client([{ mismo_tema: true }]);
  const core = group("e", "abc", "t", [1, 0, 0]);
  const bridge = group("f", "d", "a", [0.6, 0.8, 0]);
  const other = group("g", "h", "b", [0.6, -0.8, 0]);
  const distant = group("i", "j", "c", [0, 0, 1]);
  const extra = ["montaña", "verde"];
  bridge.members[0].tokens = new Set([...core.members[0].tokens, ...extra]);
  other.members[0].tokens = new Set(extra);
  const r = await reconcile(ai, [core, bridge, other, distant]);
  expect(calls.filter(([s]) => s === SYS_TEMA)).toHaveLength(1);
  expect(r.groups.map((g) => g.tema.id)).toEqual(["t", "t", "b", "c"]);
});

it("names by coverage, holds the title and refreshes at triple the event count", async () => {
  const { ai, titles } = client([]);
  const main = group("main", "abc");
  main.members[0].card.neutral_headline = "Cobertura principal";
  const side = group("side", "d", "t", [0, 1]);
  const r = await reconcile(ai, [side, main]);
  expect(JSON.parse(titles[0])[0]).toBe("Cobertura principal");
  expect(r.groups[0].tema.title_source_events).toBe(2);
  expect(main.tema.title).toBe("Temporal");
  const extra = Array.from({ length: 4 }, (_, i) => ({
    ...group("extra" + i, "abc"),
    tema: r.groups[0].tema,
  }));
  await reconcile(ai, [...r.groups, ...extra.slice(0, 3)]);
  expect(titles).toHaveLength(1);
  const grown = await reconcile(ai, [...r.groups, ...extra]);
  expect(grown.groups[0].tema.title_source_events).toBe(6);
  expect(titles).toHaveLength(2);
});

it("names again when L2 merges two named stories below triple growth", async () => {
  const { ai, titles, calls } = client([{ mismo_tema: true }]);
  const events = [
    group("a", "ab"),
    group("b", "c", "t", [0, 1]),
    group("c", "d", "small", [0.6, -0.8]),
    group("d", "e", "small", [0.6, -0.8]),
  ];
  for (const e of events) e.tema.title_source_events = 2;
  events[3].tipo = "para_entender";
  const r = await reconcile(ai, events);
  expect(calls[0][0]).toBe(SYS_TEMA);
  expect(
    calls[0][1].split("TEMA EXISTENTE (ejemplos):")[1].trimStart(),
  ).toMatch(/^Medio: a /);
  expect(titles).toHaveLength(1);
  expect(r.groups.every((g) => g.tema.title_source_events === 4)).toBe(true);
});

it("retries an overlong name once with a different cache key", async () => {
  const prompts: string[] = [];
  const ai: Client = async (_, input) => {
    prompts.push(JSON.stringify(input));
    return {
      response: {
        title:
          prompts.length === 1
            ? "Un titular demasiado largo que supera el máximo permitido"
            : "Temporal en Corrientes",
      },
    };
  };
  const result = await reconcile(ai, [
    group("main", "abc"),
    group("side", "d", "t", [0, 1]),
  ]);
  expect(new Set(prompts).size).toBe(2);
  expect(result.groups[0].tema.title).toBe("Temporal en Corrientes");
});

it("excludes context actors, variants and derived surnames from anchors", () => {
  const v = new Float32Array([1, 0]);
  const n = features(
    note("x"),
    {
      ...ficha,
      lugar: "EE. UU.",
      protagonistas: [
        "El Gobierno de Javier Milei",
        "Gobierno de Otro País",
        "El Presidente de Brasil",
        "oficialismo",
        "Casa Rosada",
        "Congreso Nacional",
        "Estado Nacional",
        "Poder Ejecutivo",
        "Javier Milei",
        "Argentina",
        "País",
        "Nación",
        "Buenos Aires",
        "CABA",
        "Estados Unidos",
        "EE.UU.",
        "Donald Trump",
        "Gadi Eisenkot",
      ],
    },
    v,
    v,
    v,
    v,
  );
  expect([...n.entities]).toEqual(["gadi eisenkot", "eisenkot"]);
});

it.each([
  ["loc:rosario", "h7t_x"],
  ["eisenkot", "t"],
])("checks weak online matches against %s", async (entity, parent) => {
  const { ai } = client([{ tema: 1 }], 0.56);
  const prior = group("e", "a");
  prior.members[0].entities.add(entity);
  prior.members[0].cues.add(entity);
  const article = {
    ...note("x"),
    ficha: {
      ...ficha,
      hecho: "Otro acto",
      lugar: "Rosario",
      protagonistas: ["Eisenkot"],
    },
  };
  const groups = await online(ai, [article], [prior]);
  expect(groups.at(-1)?.tema.id).toBe(parent);
});

it("rejects T votes between peripheral matches with incompatible cores", async () => {
  const { ai, calls } = client([{ rel: "T" }]);
  const side = group("side", "a", "t", [0, 1]);
  const other = group("other", "a", "u", [0, 1]);
  const r = await reconcile(ai, [group("main", "abc"), side, other]);
  expect(calls[0][0]).toBe(SYS_RECON);
  expect(r.mergedTemas.size).toBe(0);
});

// Against the risk core (first axis), the bridge scores 0.749 regardless
// of which event leads Cuba. The other axes keep it away from that core.
function cubaRisk(core: string, similarity: number) {
  const cuba = group(core, "abc", "cuba", [
    similarity,
    Math.sqrt(1 - similarity ** 2),
    0,
  ]);
  const bridge = group("af31997b", "d", "cuba", [
    0.749,
    0,
    Math.sqrt(1 - 0.749 ** 2),
  ]);
  bridge.members[0].title =
    "Advierten que el factor Cuba profundiza el riesgo financiero de Argentina";
  const risk = group("riesgo país", "efgh", "mercados", [1, 0, 0]);
  for (const g of [cuba, risk]) for (const m of g.members) m.title = g.id;
  return [cuba, bridge, risk];
}

it("rechecks a cached T against the new Cuba core before absorbing risk coverage", async () => {
  const { ai, calls, supportCalls } = client([{ rel: "T" }], 1, {
    confirmado: false,
  });
  const cache = new Map<string, unknown>();
  let hits = 0;
  const judge: Client = async (model, input) => {
    const [system] = input.messages as { content: string }[];
    if (system.content !== SYS_RECON) return ai(model, input);
    const key = model + JSON.stringify(input);
    if (cache.has(key)) {
      hits++;
      return cache.get(key);
    }
    const result = await ai(model, input);
    cache.set(key, result);
    return result;
  };

  const first = await reconcile(judge, cubaRisk("Papa", 0.25));
  expect(first.mergedTemas.size).toBe(0);
  expect(supportCalls).toHaveLength(0);

  const second = await reconcile(judge, cubaRisk("Milei en Florida", 0.405));
  expect(calls).toHaveLength(1);
  expect(hits).toBe(1);
  expect(second.mergedTemas.size).toBe(0);
  expect(supportCalls).toHaveLength(0);
});

it("keeps Cuba and risk separate even when the support judge would confirm the cores", async () => {
  const { ai, supportCalls } = client([{ rel: "T" }], 1, {
    confirmado: true,
    nexo: "Milei respaldó el ataque de Trump a Cuba en el Escudo de las Américas",
  });
  const [cuba, bridge, risk] = cubaRisk("Milei en Florida", 0.405);
  const report = bridge.members[0];
  report.ficha = {
    ...report.ficha,
    hecho:
      "El ataque de EE. UU. a Cuba golpeó a los mercados argentinos y el riesgo país cerró en 794 puntos",
  };
  const result = await reconcile(ai, [cuba, bridge, risk]);
  expect(result.mergedTemas.size).toBe(0);
  expect(supportCalls).toHaveLength(0);
});

it("keeps the related event for non-bridge votes needing support", async () => {
  const { ai, supportCalls } = client([{ rel: "T" }]);
  const [cuba, side, risk] = cubaRisk("Bonos argentinos", 0.55);
  risk.members = risk.members.slice(0, 1);
  const result = await reconcile(ai, [cuba, side, risk]);
  expect(result.mergedTemas.get("mercados")).toBe("cuba");
  expect(JSON.parse(supportCalls[0])[0].eventoRelacionado[0]).toBe(
    side.members[0].title,
  );
});

it.each(["location", "entity", "trigger", "member"])(
  "decides a bridge from core evidence alone (%s)",
  async (kind) => {
    const { ai, supportCalls } = client([{ rel: "T" }]);
    const [left, side, right] = cubaRisk("Anuncio en Florida", 0.405);
    const entity = kind === "entity" ? "bcra" : "loc:argentina";
    left.members[0].entities.add(entity);
    right.members[0].entities.add(entity);
    if (kind === "trigger") {
      // Opposing components cancel. Only the blended trigger clears 0.72.
      const z = Math.sqrt(1 - 0.54 ** 2);
      left.members[0].d = new Float32Array([0.54, 0, z]);
      left.members[1].d = new Float32Array([0.54, 0, -z]);
      left.members[2].d = new Float32Array([0, 1, 0]);
    }
    if (kind === "member") left.members[0].d = right.members[0].d;
    const r = await reconcile(ai, [left, side, right]);
    expect(r.mergedTemas.size).toBe(kind === "location" ? 0 : 1);
    expect(supportCalls).toHaveLength(0);
  },
);

it("accepts multi-outlet coverage for a T with closely aligned cores", async () => {
  const { ai } = client([{ rel: "T" }], 1, { confirmado: false });
  const r = await reconcile(ai, cubaRisk("Bonos argentinos", 0.55));
  expect(r.mergedTemas.get("mercados")).toBe("cuba");
});

it.each(["E", "T", "N"])(
  "checks paraphrases after L2 before naming, vote %s",
  async (rel) => {
    const { ai, calls, titles } = client([
      { rel: "N" },
      { mismo_tema: true },
      { rel },
      { rel: "E" },
    ]);
    const second = group("second", "de", "u", [0.68, Math.sqrt(1 - 0.68 ** 2)]);
    for (const m of second.members) m.d = new Float32Array([1, 0]);
    const r = await reconcile(ai, [group("main", "abc"), second]);
    expect(calls.slice(1, 3).map((c) => c[0])).toEqual([SYS_TEMA, SYS_RECON]);
    expect(r.mergedTemas.get("u")).toBe("t");
    expect(r.groups).toHaveLength(rel === "E" ? 1 : 2);
    expect(titles).toHaveLength(rel === "E" ? 0 : 1);
  },
);

it("rechecks the live outlet veto after a paraphrase merge", async () => {
  const { ai, calls } = client([{ rel: "E" }, { rel: "E" }]);
  const b = group("b", "cd", "t", [0.7, Math.sqrt(0.51)]);
  const c = group("c", "ace", "t", [0.7, -Math.sqrt(0.51)]);
  for (const m of [...b.members, ...c.members]) m.d = new Float32Array([1, 0]);
  const r = await reconcile(ai, [group("a", "ab"), b, c]);
  expect(r.groups).toHaveLength(2);
  expect(calls).toHaveLength(2);
});

it("skips paraphrases outside the time, profile or tipo boundary", async () => {
  const { ai, calls } = client([]);
  for (const key of ["time", "profile", "tipo"]) {
    const b = group("b", "de", "t", [0.7, Math.sqrt(0.51)]);
    for (const m of b.members) m.d = new Float32Array([1, 0]);
    if (key === "time") b.members[0].fetched_at += 36 * 3600000 + 1;
    if (key === "profile") b.members[0].profile = true;
    if (key === "tipo") b.tipo = "para_entender";
    expect((await reconcile(ai, [group("a", "ab"), b])).groups).toHaveLength(2);
  }
  expect(calls).toHaveLength(0);
});

it.each([
  [0.85, "E", 1],
  [0.85, "T", 2],
  [0.79, "E", 2],
] as const)(
  "checks shared-outlet updates at %f with second vote %s",
  async (cos, rel, count) => {
    const a = group("a", "abc");
    const b = group("b", "ad", "t", [cos, Math.sqrt(1 - cos * cos)]);
    // One outlier breaks complete linkage while the medoid remains representative.
    a.members[1].v = new Float32Array([Math.SQRT1_2, -Math.SQRT1_2, 0, 0]);
    a.members[2].v = new Float32Array([0, 0, Math.SQRT1_2, Math.SQRT1_2]);
    for (const m of b.members) m.d = new Float32Array([1, 0]);
    const { ai, calls } = client([{ rel: "E" }, { rel }]);
    const r = await reconcile(ai, [a, b]);
    expect(r.groups).toHaveLength(count);
    expect(calls).toHaveLength(cos < 0.8 ? 0 : 2);
  },
);

it("requires concrete evidence for a high-similarity single-outlet tema pick", async () => {
  const prior = group("e", "a");
  prior.members[0].entities.add("loc:rosario");
  const article = {
    ...note("x"),
    ficha: {
      ...ficha,
      lugar: "Rosario",
      protagonistas: ["Gobierno", "Presidente", "Milei"],
    },
  };
  for (const support of [
    { confirmado: false },
    { confirmado: true, nexo: " " },
  ]) {
    const { ai } = client([{ tema: 1 }], 0.69, support);
    const gs = await online(ai, [article], [prior]);
    expect(gs.at(-1)?.med.assigned_by).toBe("seed");
  }
  const { ai } = client([{ tema: 1 }], 0.75, { confirmado: false });
  expect((await online(ai, [article], [prior])).at(-1)?.med.assigned_by).toBe(
    "tema",
  );
});

it("blocks both T and L2 from restoring an uncorroborated topic", async () => {
  const { ai, calls } = client([{ rel: "T" }, { mismo_tema: true }], 1, {
    confirmado: false,
  });
  const single = group("s", "x", "single", [0.8, 0.6]);
  single.members[0].h = single.members[0].d = new Float32Array([0, 1]);
  single.tipo = "para_entender";
  const r = await reconcile(ai, [group("main", "abc"), single]);
  expect(calls.map((c) => c[0])).toEqual([SYS_RECON, SYS_TEMA]);
  expect(r.mergedTemas.size).toBe(0);
});

it("reserves space for seminal events alongside the best covered headlines", async () => {
  const events = [
    "a",
    "ab",
    "abc",
    "abcd",
    "abcde",
    "abcdef",
    "abcdefg",
    "abcdefgh",
    "abcdefghi",
  ].map((outlets, i) => {
    const g = group(String(i), outlets);
    for (const m of g.members) {
      m.published_at = i + 1;
      m.card.neutral_headline = "Headline " + i;
      m.fetched_at = i * 80 * 3600000;
    }
    return g;
  });
  const { ai, titles } = client([]);
  await reconcile(ai, events.reverse());
  expect(JSON.parse(titles[0])).toEqual(
    [1, 2, 8, 7, 6, 5].map((i) => "Headline " + i),
  );
  expect(SYS_TITLE).toContain("toda la historia");
});

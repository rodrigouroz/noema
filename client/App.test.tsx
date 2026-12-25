// @vitest-environment jsdom
import { afterEach, beforeEach, it, expect, vi } from "vitest";
import {
  cleanup,
  render,
  screen,
  fireEvent,
  waitFor,
} from "@testing-library/react";
import { App } from "./App";
import { EditionContent } from "./Detail";
import { repeatsHeadline } from "./shared";

const url = "https://ejemplo.com/nota";
const row = {
  id: "a",
  canonical_headline: "Trenes en el AMBA",
  summary: "Cambian las tarifas",
  sources: ["Clarín"],
  source_count: 3,
  votes_count: 7,
  updated_at: Date.now(),
};
const detail = {
  status: "ready",
  prompt_version: "v2.0.0",
  ...row,
  sharedFacts: [
    {
      text: "Nuevo precio",
      urls: [url, "https://otro.com/nota"],
      evidence: [
        { url, field: "título" },
        { url: "https://otro.com/nota", field: "bajada" },
      ],
    },
  ],
  attributedClaims: [
    {
      claim: "Se mantiene el descuento",
      source: "Transporte",
      sourceUrl: url,
      kind: "declaracion",
      evidence: { field: "extracto" },
    },
  ],
  articles: [
    {
      name: "Clarín",
      url,
      title: "Aumentó el boleto",
      headline_tone: "cifras",
      focus: "Destaca el costo del viaje.",
      focusEvidence: { phrase: "el boleto", url },
      origin: 1,
      published_at: Date.now(),
    },
  ],
};
const json = (value: unknown) => new Response(JSON.stringify(value));
const api = vi.fn(async (path: string, _options?: RequestInit) =>
  json(
    path.includes("?")
      ? {
          stories: path.includes("few")
            ? [{ ...row, id: "b", canonical_headline: "Pesca en Chubut" }]
            : [
                row,
                {
                  ...row,
                  id: "c",
                  canonical_headline: "Lluvias",
                  summary: null,
                  sources: ["TN"],
                },
              ],
        }
      : detail,
  ),
);
beforeEach(() => {
  vi.stubGlobal("fetch", api);
  history.replaceState(null, "", "/");
  localStorage.clear();
  document.documentElement.className = "";
});
afterEach(() => {
  cleanup();
  api.mockClear();
  vi.unstubAllEnvs();
});
it("does not manufacture an epoch or request a public edition for undated review fragments", () => {
  render(
    <EditionContent
      story={{
        canonical_headline: detail.canonical_headline,
        sharedFacts: detail.sharedFacts,
        attributedClaims: [],
        articles: [{ ...detail.articles[0], published_at: null }],
      }}
    />,
  );
  expect(screen.getByText("Sin fecha informada")).toBeTruthy();
  expect(document.querySelector("time")).toBeNull();
  expect(api).not.toHaveBeenCalled();
});
it("dates each attribution by article URL in Argentina, preserving undated sources", () => {
  const timestamp = Date.UTC(2026, 11, 22, 1, 10);
  const second = "https://ejemplo.com/otra";
  const articles = [
    { ...detail.articles[0], url: second, published_at: null },
    { ...detail.articles[0], published_at: timestamp },
  ];
  const claims = [url, second].map((sourceUrl) => ({
    ...detail.attributedClaims[0],
    sourceUrl,
    kind: "dato" as const,
  }));
  render(
    <EditionContent
      story={{ ...detail, articles, attributedClaims: claims }}
    />,
  );
  const labels = document.querySelectorAll(".version figcaption");
  expect(labels[0].textContent).toContain("Nota del 21/12/2026");
  expect(labels[0].textContent).toContain("22:10 ART");
  expect(labels[0].querySelector("time")?.dateTime).toBe(
    new Date(timestamp).toISOString(),
  );
  expect(labels[1].textContent).toContain("Nota sin fecha informada");
  expect(labels[1].querySelector("time")).toBeNull();
  expect(api).not.toHaveBeenCalled();
});
it.each(["/", "/archivo", "/hecho/a"])(
  "identifies the application build independently of each edition on %s",
  async (path) => {
    vi.stubEnv("NOEMA_VERSION", "v2026.12.25");
    vi.stubEnv("NOEMA_COMMIT", "abc1234".padEnd(40, "0"));
    vi.stubEnv("NOEMA_EDITORIAL", "v3.1.2");
    history.replaceState(null, "", path);
    render(<App />);
    await screen.findByText(path === "/hecho/a" ? "Nuevo precio" : "Lluvias");
    const footer = screen.getByRole("contentinfo");
    expect(footer.textContent).toContain("Aplicación v2026.12.25 · abc1234");
    expect(footer.textContent).toContain("Motor editorial v3.1.2");
    expect(footer.textContent).not.toContain("v2.0.0");
    expect(
      footer.querySelector('a[href*="/commit/"]')?.getAttribute("href"),
    ).toBe(
      "https://github.com/rodrigouroz/noema/commit/" +
        "abc1234".padEnd(40, "0"),
    );
  },
);
it("keeps local builds identifiable even when the archive is empty", async () => {
  history.replaceState(null, "", "/archivo/");
  api.mockResolvedValueOnce(json({ stories: [] }));
  render(<App />);
  await screen.findByText("Todavía no hay noticias publicadas.");
  const footer = screen.getByRole("contentinfo");
  expect(footer.textContent).toContain("Compilación local");
  expect(footer.querySelector('a[href*="/commit/"]')).toBeNull();
});
it("only loads published editions in the archive and links back from detail", async () => {
  history.replaceState(null, "", "/archivo");
  const { unmount } = render(<App />);
  expect(screen.getByRole("heading", { name: "Archivo" })).toBeTruthy();
  const link = await screen.findByRole("link", { name: "Lluvias" });
  expect(api.mock.calls.map(([path]) => path)).toEqual([
    "/api/stories?view=top&limit=100",
  ]);
  expect(link.getAttribute("href")).toBe("/hecho/c?vista=archivo");
  unmount();
  history.replaceState(null, "", link.getAttribute("href")!);
  render(<App />);
  expect(
    (await screen.findByText("Volver al archivo")).getAttribute("href"),
  ).toBe("/archivo");
});
it("syncs keyboard tabs, links and URL", async () => {
  render(<App />);
  await screen.findByText("Lluvias");
  expect(screen.getByText("2 noticias en esta edición")).toBeTruthy();
  const [top, few] = screen.getAllByRole("tab");
  top.focus();
  fireEvent.keyDown(top, { key: "ArrowRight" });
  await waitFor(() => expect(location.search).toBe("?vista=pocos"));
  expect(few.getAttribute("aria-selected")).toBe("true");
  expect(screen.getByText("1 noticia en esta edición")).toBeTruthy();
  expect(
    screen.getByText(/Titulares originales de uno o dos medios/),
  ).toBeTruthy();
  expect(screen.getByText("Pesca en Chubut").getAttribute("href")).toBe(
    "/hecho/b?vista=pocos",
  );
  fireEvent.keyDown(few, { key: "ArrowLeft" });
  await waitFor(() => expect(location.search).toBe(""));
});
it("filters summaries and outlets without fetching again", async () => {
  render(<App />);
  await screen.findByText("Lluvias");
  for (const value of ["tarifas", "clarin", "ninguno"]) {
    fireEvent.change(screen.getByRole("textbox"), { target: { value } });
    expect(screen.queryByText("Lluvias")).toBeNull();
    expect(Boolean(screen.queryByText(row.canonical_headline))).toBe(
      value !== "ninguno",
    );
  }
  fireEvent.click(screen.getByLabelText("Borrar búsqueda"));
  expect(screen.getByText("Lluvias")).toBeTruthy();
  expect(api).toHaveBeenCalledTimes(2);
});
it("rolls back an optimistic vote and lets the reader retry", async () => {
  render(<App />);
  await screen.findByText("Lluvias");
  let resolve!: (r: Response) => void;
  api.mockReturnValueOnce(new Promise((r) => (resolve = r)));
  const vote = screen.getAllByLabelText(/^Votar,/)[0] as HTMLButtonElement;
  fireEvent.click(vote);
  expect(vote.textContent).toBe("8");
  expect(vote.disabled).toBe(true);
  resolve(new Response(null, { status: 503 }));
  await screen.findByRole("alert");
  expect(vote.textContent).toBe("7");
  api.mockResolvedValueOnce(json({ ok: true, added: true }));
  fireEvent.click(vote);
  await waitFor(() => expect(localStorage.getItem("noema.vote.a")).toBe("1"));
  expect(vote.getAttribute("aria-pressed")).toBe("true");
});
it("keeps the original count on a duplicate vote", async () => {
  render(<App />);
  await screen.findByText("Lluvias");
  api.mockResolvedValueOnce(json({ ok: true, added: false }));
  fireEvent.click(screen.getAllByLabelText(/^Votar,/)[0]);
  await screen.findByLabelText(/^Votado, 7/);
});
it("shows facts, attributed versions, original headlines and origin tab", async () => {
  history.replaceState(null, "", "/hecho/a?vista=pocos");
  render(<App />);
  const fact = await screen.findByText("Nuevo precio");
  expect(
    fact.nextElementSibling?.querySelector("a + span:has(+ a)")?.textContent,
  ).toBe(" · ");
  expect(screen.getByText("Clarín (título)").getAttribute("href")).toBe(url);
  expect(screen.getByText("Clarín (extracto)").getAttribute("href")).toBe(url);
  expect(
    screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent),
  ).toEqual([
    "Hechos corroborados",
    "Versiones atribuidas",
    "Cómo lo cubrió cada medio",
  ]);
  expect(document.querySelector("blockquote")).toBeNull();
  expect(document.querySelector(".orig")?.textContent).toBe(
    "Aumentó el boleto",
  );
  expect(document.querySelector(".orig mark")?.textContent).toBe("el boleto");
  expect(
    screen
      .getByRole("link", { name: /^Leer en Clarín \(/ })
      .getAttribute("href"),
  ).toBe(url);
  for (const text of [
    "Se mantiene el descuento",
    "Cifras",
    "Declaración",
    "Destaca el costo del viaje.",
  ])
    expect(screen.getByText(text)).toBeTruthy();
  expect(screen.getByText("Volver a la portada").getAttribute("href")).toBe(
    "/?vista=pocos",
  );
});
it("opens exact quotes on demand alongside their own original URLs", async () => {
  history.replaceState(null, "", "/hecho/a");
  const fact = detail.sharedFacts[0];
  const attributed = detail.attributedClaims[0];
  api.mockResolvedValueOnce(
    json({
      ...detail,
      sharedFacts: [
        {
          ...fact,
          evidence: fact.evidence.map((ref, i) => ({
            ...ref,
            quote: i === 0 ? "Aumentó el boleto" : "El boleto cuesta más",
          })),
        },
      ],
      attributedClaims: [
        {
          ...attributed,
          evidence: {
            ...attributed.evidence,
            quote: "Se mantiene la bonificación",
          },
        },
      ],
    }),
  );
  render(<App />);
  const button = await screen.findByText("Ver citas originales");
  const disclosure = button.closest("details")!;
  expect(disclosure.open).toBe(false);
  fireEvent.click(button);
  expect(disclosure.open).toBe(true);
  const blocks = [...disclosure.querySelectorAll("blockquote")];
  expect(blocks.map((b) => b.getAttribute("cite"))).toEqual(fact.urls);
  expect(blocks[0].textContent).toContain("«Aumentó el boleto»");
  expect(blocks[1].textContent).toContain("«El boleto cuesta más»");
  expect(document.querySelector(".version blockquote")?.textContent).toContain(
    "«Se mantiene la bonificación»",
  );
});
it("keeps the sources when a title omits just the article and shows the precise name and period links", async () => {
  history.replaceState(null, "", "/hecho/a");
  const fact = detail.sharedFacts[0],
    v = detail.attributedClaims[0];
  api.mockResolvedValueOnce(
    json({
      ...detail,
      canonical_headline: "Depósitos superaron el piso previsto",
      sharedFacts: [
        {
          ...fact,
          text: "Los depósitos superaron el piso previsto.",
          evidence: [
            {
              ...fact.evidence[0],
              aliasContext: {
                field: "extracto",
                value: "BCR",
                passage: 4,
                phrase: "Banco de Crédito Regional (BCR)",
              },
            },
            fact.evidence[1],
          ],
        },
      ],
      attributedClaims: [
        {
          ...v,
          evidence: {
            ...v.evidence,
            context: { role: "period", phrase: "2026" },
            quote: "La actualización se mantuvo",
          },
        },
      ],
    }),
  );
  render(<App />);
  expect(await screen.findByText("Fuentes del hecho")).toBeTruthy();
  expect(
    screen.queryByText("Los depósitos superaron el piso previsto."),
  ).toBeNull();
  expect(screen.getByText(/con equivalencia «BCR»/)).toBeTruthy();
  expect(
    screen.getByText(/Período en la frase anterior de la misma nota · «2026»/),
  ).toBeTruthy();
  expect(document.querySelectorAll(".citations a")).toHaveLength(2);
});
it("shows both the extract and its supporting title as a single citation", async () => {
  history.replaceState(null, "", "/hecho/a");
  api.mockResolvedValueOnce(
    json({
      ...detail,
      sharedFacts: [
        {
          ...detail.sharedFacts[0],
          evidence: [
            {
              url,
              field: "extracto",
              titleContext: { passage: 1, phrase: "Línea B" },
            },
            detail.sharedFacts[0].evidence[1],
          ],
        },
      ],
    }),
  );
  render(<App />);
  expect(
    (
      await screen.findByText("Clarín (extracto y título «Línea B»)")
    ).getAttribute("href"),
  ).toBe(url);
  expect(document.querySelectorAll(".citations a")).toHaveLength(2);
});
it("explains syndication while preserving each outlet link", async () => {
  history.replaceState(null, "", "/hecho/a");
  const other = "https://otro.com/nota";
  api.mockResolvedValueOnce(
    json({
      ...detail,
      articles: [
        ...detail.articles,
        {
          ...detail.articles[0],
          name: "Otro",
          url: other,
          focusEvidence: { phrase: "el boleto", url: other },
        },
        {
          ...detail.articles[0],
          name: "Tercero",
          url: "https://tercero.com/nota",
          origin: 2,
        },
      ],
    }),
  );
  render(<App />);
  await screen.findByText("Cómo lo cubrió cada medio");
  expect(screen.getAllByText(/Posible origen común con/)).toHaveLength(2);
  expect(
    screen.getByRole("link", { name: /^Leer en Otro / }).getAttribute("href"),
  ).toBe(other);
  expect(screen.getByText("Otro (bajada)").getAttribute("href")).toBe(other);
});
it.each([
  ["bajada", "Bajada"],
  ["extracto", "Extracto"],
])(
  "keeps %s evidence below the facts and separate from the original headline",
  async (field, label) => {
    history.replaceState(null, "", "/hecho/a");
    const phrase = "El precio especial se mantiene para los estudiantes.";
    api.mockResolvedValueOnce(
      json({
        ...detail,
        articles: [
          { ...detail.articles[0], focusEvidence: { field, phrase, url } },
        ],
      }),
    );
    render(<App />);
    await screen.findByText("Cómo lo cubrió cada medio");
    const mark = document.querySelector(".focus-quote mark");
    expect(mark?.textContent).toBe(phrase);
    expect(mark?.parentElement?.textContent).toBe(
      label + " · «" + phrase + "»",
    );
    expect(document.querySelector(".orig mark")).toBeNull();
    expect(document.querySelector(".orig")?.textContent).toBe(
      detail.articles[0].title,
    );
    const body = document.body.textContent!;
    expect(body.indexOf("Nuevo precio")).toBeLessThan(
      body.indexOf("Se mantiene el descuento"),
    );
    expect(body.indexOf("Se mantiene el descuento")).toBeLessThan(
      body.indexOf("Cómo lo cubrió"),
    );
    expect(body.indexOf("Destaca el costo del viaje.")).toBeLessThan(
      body.indexOf(phrase),
    );
  },
);
it("suppresses an inverted headline only when the verb moved and nothing else changed", () => {
  expect(
    repeatsHeadline("Reabrió la estación", "La estación reabrió sus puertas."),
  ).toBe(true);
  expect(
    repeatsHeadline(
      "La estación reabrió sus puertas",
      "La estación reabrió sus puertas.",
    ),
  ).toBe(true);
  expect(
    repeatsHeadline(
      "Reabrió la estación",
      "La estación reabrió sus puertas en agosto.",
    ),
  ).toBe(false);
  expect(
    repeatsHeadline(
      "Reabrió la biblioteca del barrio",
      "La biblioteca del barrio reabrió.",
    ),
  ).toBe(true);
  expect(
    repeatsHeadline("Reabrió la biblioteca", "La biblioteca no reabrió."),
  ).toBe(false);
  expect(
    repeatsHeadline(
      "Aprobó la propuesta el Congreso",
      "El Congreso aprobó la propuesta.",
    ),
  ).toBe(false);
  expect(
    repeatsHeadline(
      "Ganó el equipo local",
      "El equipo local ganó en la prórroga.",
    ),
  ).toBe(false);
});
it("groups both articles under a single outlet heading and keeps both original links", async () => {
  history.replaceState(null, "", "/hecho/a");
  const names = ["Uno", "Dos", "Tres", "Cuatro", "Tres"];
  api.mockResolvedValueOnce(
    json({
      ...detail,
      source_count: 4,
      articles: names.map((name, i) => ({
        ...detail.articles[0],
        source_id: name.toLowerCase(),
        name,
        url: url + i,
        origin: i + 1,
      })),
      canonical_headline: "Nuevo precio",
      sharedFacts: [{ ...detail.sharedFacts[0], text: "Nuevo precio." }],
    }),
  );
  render(<App />);
  await screen.findByText("Cómo lo cubrió cada medio");
  expect(document.querySelector(".fact-meta")?.textContent).toContain(
    "4 medios",
  );
  expect(document.querySelectorAll(".cmp tbody")).toHaveLength(4);
  expect(document.querySelectorAll(".cmp .c-medio")).toHaveLength(4);
  expect(document.querySelectorAll(".cmp .orig")).toHaveLength(5);
  const group = screen.getByText("Tres").closest("tbody")!;
  expect(group.querySelector("th")?.getAttribute("rowspan")).toBe("2");
  expect(
    [...group.querySelectorAll("a.ext")].map((a) => a.getAttribute("href")),
  ).toEqual([url + "2", url + "4"]);
  expect(
    screen.getByRole("link", { name: /Leer en Tres, nota 2 de 2/ }),
  ).toBeTruthy();
  expect(screen.queryByText("Nuevo precio.")).toBeNull();
  expect(screen.getByText("Fuentes del hecho")).toBeTruthy();
  expect(document.querySelectorAll(".citations a")).toHaveLength(2);
});
it("keeps both sets of citations when the first of two facts repeats the headline", async () => {
  history.replaceState(null, "", "/hecho/a");
  api.mockResolvedValueOnce(
    json({
      ...detail,
      canonical_headline: "Nuevo precio",
      sharedFacts: [
        { ...detail.sharedFacts[0], text: "Nuevo precio." },
        { ...detail.sharedFacts[0], text: "La tarifa se aplica a dos líneas." },
      ],
    }),
  );
  render(<App />);
  await screen.findByText("Fuentes del titular");
  expect(screen.queryByText("Nuevo precio.")).toBeNull();
  expect(screen.getByText("La tarifa se aplica a dos líneas.")).toBeTruthy();
  expect(
    [...document.querySelectorAll(".citations")].map(
      (g) => g.querySelectorAll("a").length,
    ),
  ).toEqual([2, 2]);
});
it("retains the comparison without discrepancies", async () => {
  history.replaceState(null, "", "/hecho/a");
  api.mockResolvedValueOnce(json({ ...detail, attributedClaims: [] }));
  render(<App />);
  await screen.findByText("Cómo lo cubrió cada medio");
  expect(
    screen.queryByText(/Los 3 medios cuentan|Versiones atribuidas/),
  ).toBeNull();
  expect(screen.getByRole("table")).toBeTruthy();
});
it("validates reports, preserves input on failure and confirms submission", async () => {
  history.replaceState(null, "", "/hecho/a");
  render(<App />);
  fireEvent.click(await screen.findByText("Reportar error o duplicado"));
  const submit = screen.getByText("Enviar reporte");
  fireEvent.click(submit);
  expect(screen.getByRole("alert").textContent).toMatch(/Elegí un motivo/);
  fireEvent.click(screen.getByLabelText("Este hecho está duplicado"));
  const input = screen.getByRole("textbox") as HTMLTextAreaElement;
  fireEvent.change(input, { target: { value: "Misma nota" } });
  api.mockRejectedValueOnce(Error());
  fireEvent.click(submit);
  await screen.findByText(/No pudimos enviar/);
  expect(input.value).toBe("Misma nota");
  api.mockResolvedValueOnce(json({ ok: true }));
  fireEvent.click(submit);
  await screen.findByText("Recibimos tu reporte");
  expect(api).toHaveBeenLastCalledWith(
    "/api/stories/a/report",
    expect.objectContaining({
      method: "POST",
      body: JSON.stringify({ reason: "duplicate", details: "Misma nota" }),
    }),
  );
});
it("persists the dark theme", async () => {
  render(<App />);
  await screen.findByText("Lluvias");
  fireEvent.click(screen.getByLabelText("Modo oscuro"));
  expect(localStorage.theme).toBe("dark");
  expect(document.documentElement.classList.contains("dark")).toBe(true);
});
it("retries failed requests and shows an empty edition", async () => {
  api
    .mockRejectedValueOnce(Error())
    .mockResolvedValueOnce(json({ stories: [] }));
  render(<App />);
  const retry = await screen.findByText("Reintentar");
  api
    .mockResolvedValueOnce(json({ stories: [] }))
    .mockResolvedValueOnce(json({ stories: [] }));
  fireEvent.click(retry);
  await screen.findByText("Todavía no hay hechos en esta edición");
});
it("offers a route home for missing stories", async () => {
  history.replaceState(null, "", "/hecho/missing");
  api.mockResolvedValueOnce(new Response(null, { status: 404 }));
  render(<App />);
  await screen.findByText("No encontramos este hecho");
  expect(screen.getByText("Volver a la portada").getAttribute("href")).toBe(
    "/",
  );
});

it.each([
  ["", "[Otro motivo]"],
  ["  Nota  ", "[Otro motivo] Nota"],
  ["x".repeat(500), "[Otro motivo] " + "x".repeat(486)],
])(
  "marks other reports within the details limit (case %#)",
  async (value, details) => {
    history.replaceState(null, "", "/hecho/a");
    render(<App />);
    fireEvent.click(await screen.findByText("Reportar error o duplicado"));
    fireEvent.click(screen.getByLabelText("Otro motivo"));
    fireEvent.change(screen.getByRole("textbox"), { target: { value } });
    fireEvent.click(screen.getByText("Enviar reporte"));
    await screen.findByText("Recibimos tu reporte");
    expect(api).toHaveBeenLastCalledWith(
      "/api/stories/a/report",
      expect.objectContaining({
        body: JSON.stringify({ reason: "error", details }),
      }),
    );
  },
);

it.each([null, "favorable", "pregunta"])(
  "renders headline tone %s accurately",
  async (headline_tone) => {
    history.replaceState(null, "", "/hecho/a");
    api.mockResolvedValueOnce(
      json({ ...detail, articles: [{ ...detail.articles[0], headline_tone }] }),
    );
    render(<App />);
    await screen.findByText(
      headline_tone === "pregunta" ? "Pregunta" : "Sin marca destacada",
    );
    expect(screen.queryByText(/Descriptivo|Énfasis positivo/)).toBeNull();
    if (!headline_tone)
      expect(screen.getByText("—").getAttribute("aria-hidden")).toBe("true");
  },
);

it("does not imply agreement when synthesis failed", async () => {
  history.replaceState(null, "", "/hecho/a");
  api.mockResolvedValueOnce(
    json({
      ...detail,
      status: "failed",
      sharedFacts: [],
      attributedClaims: [],
    }),
  );
  render(<App />);
  await screen.findByText("No encontramos este hecho");
  expect(screen.queryByText("Aumentó el boleto")).toBeNull();
  expect(screen.queryByText(/Los 3 medios cuentan/)).toBeNull();
});

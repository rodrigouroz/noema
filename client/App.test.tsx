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
  ...row,
  sharedFacts: [{ text: "Nuevo precio", urls: [url, "https://otro.com/nota"] }],
  attributedClaims: [
    { claim: "Se mantiene el descuento", source: "Transporte", sourceUrl: url },
  ],
  articles: [
    {
      name: "Clarín",
      url,
      title: "Aumentó el boleto",
      headline_tone: "alarmista",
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
});
it("syncs keyboard tabs, links and URL", async () => {
  render(<App />);
  await screen.findByText("Lluvias");
  const [top, few] = screen.getAllByRole("tab");
  top.focus();
  fireEvent.keyDown(top, { key: "ArrowRight" });
  await waitFor(() => expect(location.search).toBe("?vista=pocos"));
  expect(few.getAttribute("aria-selected")).toBe("true");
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
  expect(fact.querySelector("a + span:has(+ a)")?.textContent).toBe(" · ");
  for (const text of [
    "Se mantiene el descuento",
    "Aumentó el boleto",
    "Alerta",
  ])
    expect(screen.getByText(text)).toBeTruthy();
  expect(screen.getByText("Volver a la portada").getAttribute("href")).toBe(
    "/?vista=pocos",
  );
});
it("retains the comparison without discrepancies", async () => {
  history.replaceState(null, "", "/hecho/a");
  api.mockResolvedValueOnce(json({ ...detail, attributedClaims: [] }));
  render(<App />);
  await screen.findByText(/Los 3 medios cuentan/);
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

it.each([null, "", "favorable"])(
  "renders headline tone %s accurately",
  async (headline_tone) => {
    history.replaceState(null, "", "/hecho/a");
    api.mockResolvedValueOnce(
      json({ ...detail, articles: [{ ...detail.articles[0], headline_tone }] }),
    );
    render(<App />);
    await screen.findByText(
      headline_tone ? "Énfasis positivo" : "Sin clasificar",
    );
    expect(screen.queryByText("Descriptivo")).toBeNull();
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
  await screen.findByText("Todavía no hay versiones comparadas.");
  expect(screen.queryByText(/Los 3 medios cuentan/)).toBeNull();
});

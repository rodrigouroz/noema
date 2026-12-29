// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { Reader } from "./phase1/Reader";
afterEach(cleanup);
const card = {
  id: "a",
  published_at: Date.parse("2026-12-29T03:00Z"),
  canonical_event_date: null,
  date_precision: "unknown" as const,
  category: "Sociedad",
  scope: "argentina" as const,
  neutral_headline: "Abrió el puente",
  facts: ["Uno", "Dos", "Tres"],
  attributions: ["Según el municipio, habrá mejoras."],
  source_url: "https://example.org/a",
  outlet: "El Diario",
};
it("groups by Argentine publication day, separates claims and filters on the server", async () => {
  const rows = [
    card,
    {
      ...card,
      id: "b",
      published_at: card.published_at - 60000,
      category: "Economía",
      scope: "internacional",
      canonical_event_date: "2026-11",
      date_precision: "month",
      neutral_headline: "Subió el índice",
      attributions: [],
    },
    {
      ...card,
      id: "c",
      published_at: card.published_at - 120000,
      category: "Política",
      canonical_event_date: "2026-12-28",
      date_precision: "day",
      neutral_headline: "Solo declaraciones",
      facts: [],
      attributions: ["El ministro pidió cautela."],
    },
  ];
  const get = vi.fn(async (url: string) =>
    Response.json(url.includes("category=") ? [rows[1]] : rows),
  );
  vi.stubGlobal("fetch", get);
  render(<Reader />);
  expect(
    (await screen.findAllByRole("heading", { level: 2 })).map(
      (n) => n.textContent,
    ),
  ).toEqual([
    "martes, 29 de diciembre de 2026",
    "lunes, 28 de diciembre de 2026",
  ]);
  expect(
    screen
      .getAllByRole("link", { name: "Hechos según El Diario" })[0]
      .getAttribute("href"),
  ).toBe(card.source_url);
  expect(
    screen
      .getByRole("link", { name: "Declaraciones según El Diario" })
      .getAttribute("href"),
  ).toBe(card.source_url);
  expect(screen.getByText("Hecho: noviembre de 2026")).toBeTruthy();
  expect(screen.getByText("Fecha: 28 de diciembre de 2026")).toBeTruthy();
  expect(screen.getByText("Internacional")).toBeTruthy();
  expect(screen.getAllByRole("complementary")[0].textContent).toContain(
    "Según el municipio",
  );
  expect(screen.getAllByRole("list")).toHaveLength(2);
  fireEvent.change(screen.getByRole("combobox"), {
    target: { value: "Economía" },
  });
  expect(screen.queryByText("Abrió el puente")).toBeNull();
  expect(await screen.findAllByRole("heading", { level: 2 })).toHaveLength(1);
  expect(screen.getAllByRole("listitem")).toHaveLength(3);
  expect(get.mock.calls.map(([url]) => url)).toEqual([
    "/api/cards?limit=30",
    "/api/cards?limit=30&category=Econom%C3%ADa",
  ]);
});

it("appends once per cursor, groups across pages, and resets on debounced search", async () => {
  let intersect: () => void;
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(callback: (entries: { isIntersecting: boolean }[]) => void) {
        intersect = () => callback([{ isIntersecting: true }]);
      }
      observe() {}
      disconnect() {}
    },
  );
  let resolve!: (response: Response) => void;
  const second = new Promise<Response>((done) => {
    resolve = done;
  });
  const get = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json([card], {
        headers: {
          "X-Categories": JSON.stringify(["Sociedad", "Salud"]),
          "X-Next-Cursor": "after",
        },
      }),
    )
    .mockReturnValueOnce(second)
    .mockResolvedValueOnce(Response.json([]));
  vi.stubGlobal("fetch", get);
  render(<Reader />);
  expect(await screen.findByRole("option", { name: "Salud" })).toBeTruthy();
  act(() => {
    intersect();
    intersect();
  });
  expect(screen.getByText("Cargando más…")).toBeTruthy();
  expect(get).toHaveBeenCalledTimes(2);
  expect(get.mock.calls[1][0]).toBe("/api/cards?limit=30&cursor=after");
  resolve(
    Response.json([card, { ...card, id: "b", neutral_headline: "Otra nota" }]),
  );
  expect(await screen.findByText("No hay más noticias.")).toBeTruthy();
  expect(screen.getAllByRole("article")).toHaveLength(2);
  expect(screen.getAllByRole("heading", { level: 2 })).toHaveLength(1);
  const search = screen.getByRole("searchbox", { name: "Buscar" });
  fireEvent.change(search, { target: { value: "mi" } });
  fireEvent.change(search, { target: { value: "milei" } });
  expect(get).toHaveBeenCalledTimes(2);
  expect(await screen.findByText("Sin resultados.")).toBeTruthy();
  expect(screen.queryByRole("article")).toBeNull();
  expect(get.mock.calls[2][0]).toBe("/api/cards?limit=30&q=milei");
});

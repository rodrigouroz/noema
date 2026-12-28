// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { Reader } from "./phase1/Reader";
afterEach(cleanup);
it("groups by Argentine publication day, separates claims and filters locally", async () => {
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
  const get = vi.fn(async () =>
    Response.json([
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
    ]),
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
  expect(screen.getByText("Hecho: 28 de diciembre de 2026")).toBeTruthy();
  expect(screen.getByText("Internacional")).toBeTruthy();
  expect(screen.getAllByRole("complementary")[0].textContent).toContain(
    "Según el municipio",
  );
  expect(screen.getAllByRole("list")).toHaveLength(2);
  fireEvent.change(screen.getByRole("combobox"), {
    target: { value: "Economía" },
  });
  expect(screen.queryByText("Abrió el puente")).toBeNull();
  expect(screen.getAllByRole("heading", { level: 2 })).toHaveLength(1);
  expect(screen.getAllByRole("listitem")).toHaveLength(3);
  expect(get).toHaveBeenCalledTimes(1);
});

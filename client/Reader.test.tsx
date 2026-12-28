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
    category: "Sociedad",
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
        neutral_headline: "Subió el índice",
        attributions: [],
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
  expect(screen.getByRole("complementary").textContent).toContain(
    "Según el municipio",
  );
  fireEvent.change(screen.getByRole("combobox"), {
    target: { value: "Economía" },
  });
  expect(screen.queryByText("Abrió el puente")).toBeNull();
  expect(screen.getAllByRole("heading", { level: 2 })).toHaveLength(1);
  expect(screen.getAllByRole("listitem")).toHaveLength(3);
  expect(get).toHaveBeenCalledTimes(1);
});

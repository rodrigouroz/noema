// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Reader, highlightText } from "./phase1/Reader";

beforeEach(() => {
  window.history.replaceState(null, "", "/");
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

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

function stubObserver() {
  let intersect: () => void = () => {};
  let observed = 0;
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      options?: IntersectionObserverInit;
      constructor(
        callback: (entries: { isIntersecting: boolean }[]) => void,
        options?: IntersectionObserverInit,
      ) {
        this.options = options;
        intersect = () => callback([{ isIntersecting: true }]);
      }
      observe() {
        observed++;
      }
      disconnect() {}
    },
  );
  return {
    trigger: () => intersect(),
    observedCount: () => observed,
  };
}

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
    Response.json(url.includes("category=") ? [rows[1]] : rows, {
      headers: {
        "X-Total-Count": url.includes("category=") ? "1" : "3",
      },
    }),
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
  expect(window.location.search).toBe("?categoria=Econom%C3%ADa");
  expect(get.mock.calls.map(([url]) => url)).toEqual([
    "/api/cards?limit=12",
    "/api/cards?limit=12&category=Econom%C3%ADa",
  ]);
});

it("uses limit 12 then 10, retries only the failed page, and pauses auto-loading", async () => {
  const io = stubObserver();
  const get = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json([card], {
        headers: {
          "X-Categories": JSON.stringify(["Sociedad", "Salud"]),
          "X-Next-Cursor": "after-12",
          "X-Total-Count": "2",
        },
      }),
    )
    .mockResolvedValueOnce(new Response("boom", { status: 500 }))
    .mockResolvedValueOnce(
      Response.json([{ ...card, id: "b", neutral_headline: "Otra nota" }], {
        headers: { "X-Total-Count": "2" },
      }),
    );
  vi.stubGlobal("fetch", get);
  render(<Reader />);

  expect(await screen.findByText("Abrió el puente")).toBeTruthy();
  expect(get.mock.calls[0][0]).toBe("/api/cards?limit=12");

  // Trigger second page -> fails
  act(() => {
    io.trigger();
    io.trigger();
  });
  expect(await screen.findByRole("alert")).toBeTruthy();
  expect(screen.getByText("No pudimos cargar más noticias.")).toBeTruthy();
  expect(screen.getByText("Abrió el puente")).toBeTruthy();
  expect(get).toHaveBeenCalledTimes(2);
  expect(get.mock.calls[1][0]).toBe("/api/cards?limit=10&cursor=after-12");

  // Auto-loading is paused while error is shown
  act(() => io.trigger());
  expect(get).toHaveBeenCalledTimes(2);

  // Retry loads only the failed page (same cursor)
  fireEvent.click(screen.getByRole("button", { name: "Reintentar" }));
  expect(await screen.findByText("Otra nota")).toBeTruthy();
  expect(screen.getByText("Abrió el puente")).toBeTruthy();
  expect(get).toHaveBeenCalledTimes(3);
  expect(get.mock.calls[2][0]).toBe("/api/cards?limit=10&cursor=after-12");
  expect(screen.getByText(/Llegaste al final · 2 noticias/)).toBeTruthy();
});

it("shows outlet search results without highlighting the outlet link", async () => {
  stubObserver();
  window.history.replaceState(null, "", "/?q=perfil");
  const get = vi.fn().mockResolvedValue(Response.json([{ ...card, outlet: "Perfil" }]));
  vi.stubGlobal("fetch", get);
  render(<Reader />);

  const link = await screen.findByRole("link", { name: "Hechos según Perfil" });
  expect(get.mock.calls[0][0]).toBe("/api/cards?limit=12&q=perfil");
  expect(link.querySelector("mark")).toBeNull();
});

it("restores URL state, highlights accented terms, and handles empty search states", async () => {
  stubObserver();
  window.history.replaceState(null, "", "/?q=dolar&categoria=Econom%C3%ADa");
  const dolarCard = {
    ...card,
    id: "d1",
    category: "Economía",
    neutral_headline: "El dólar mayorista cerró estable",
    facts: ["El DÓLAR no cambió hoy."],
    attributions: ["Operadores miran al dólar."],
    outlet: "Diario Dólar",
  };
  const get = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json([dolarCard], {
        headers: {
          "X-Categories": JSON.stringify(["Economía", "Política"]),
          "X-Total-Count": "12",
          "X-Next-Cursor": "c2",
        },
      }),
    )
    .mockResolvedValueOnce(
      Response.json([], {
        headers: {
          "X-Categories": JSON.stringify(["Economía", "Política"]),
          "X-Total-Count": "0",
        },
      }),
    )
    .mockResolvedValueOnce(
      Response.json([dolarCard], {
        headers: {
          "X-Categories": JSON.stringify(["Economía", "Política"]),
          "X-Total-Count": "1",
        },
      }),
    );
  vi.stubGlobal("fetch", get);
  render(<Reader />);

  expect(get.mock.calls[0][0]).toBe(
    "/api/cards?limit=12&category=Econom%C3%ADa&q=dolar",
  );
  // Accurate count comes from X-Total-Count header, not loaded length (1)
  const resultsBar = await screen.findByText((_, el) =>
    el?.tagName === "P" && el.textContent === "12 resultados para “dolar” en Economía",
  );
  expect(resultsBar).toBeTruthy();

  // Highlighting works accent- and case-insensitively across headline, facts and attributions
  const marks = document.querySelectorAll("mark");
  expect(Array.from(marks).map((m) => m.textContent)).toEqual([
    "dólar",
    "DÓLAR",
    "dólar",
  ]);

  // Search yielding no results shows empty state with both buttons and no count line
  const search = screen.getByRole("searchbox", { name: "Buscar en las noticias" });
  fireEvent.change(search, { target: { value: "helicoptero" } });
  expect(
    await screen.findByText("No encontramos noticias para “helicoptero”"),
  ).toBeTruthy();
  expect(
    screen.getByText(
      "Puede que esté en otra categoría. Revisá la ortografía o probá con una palabra más general.",
    ),
  ).toBeTruthy();
  expect(document.querySelector(".results-bar")).toBeNull();
  const dropCatBtn = screen.getByRole("button", {
    name: "Buscar “helicoptero” en todas las categorías",
  });
  expect(
    screen.getByRole("button", { name: "Ver todas las noticias" }),
  ).toBeTruthy();

  // Dropping category keeps search query
  fireEvent.click(dropCatBtn);
  expect(
    await screen.findByText((_, el) =>
      el?.tagName === "P" && el.textContent === "1 resultado para “helicoptero”",
    ),
  ).toBeTruthy();
  expect(
    screen.getByText(/No hay más resultados · 1 noticia/),
  ).toBeTruthy();
  expect(get.mock.calls[2][0]).toBe("/api/cards?limit=12&q=helicoptero");
  expect(window.location.search).toBe("?q=helicoptero");
});

it("shows appropriate end-of-list texts for today, past single day, and multiple days", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(new Date("2026-12-29T15:00:00Z")); // 2026-12-29 12:00 ART

  const todayCard = { ...card, id: "t1", published_at: Date.parse("2026-12-29T14:00:00Z") };
  const yesterdayCard = {
    ...card,
    id: "y1",
    published_at: Date.parse("2026-12-28T14:00:00Z"),
  };

  // Single day = today
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(
      Response.json([todayCard], { headers: { "X-Total-Count": "1" } }),
    ),
  );
  const first = render(<Reader />);
  expect(
    await screen.findByText("Llegaste al final · 1 noticia de hoy"),
  ).toBeTruthy();
  first.unmount();

  // Single day != today
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(
      Response.json([yesterdayCard], { headers: { "X-Total-Count": "1" } }),
    ),
  );
  const second = render(<Reader />);
  expect(
    await screen.findByText("Llegaste al final · 1 noticia del 28 de diciembre"),
  ).toBeTruthy();
  second.unmount();

  // Multiple days
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(
      Response.json([todayCard, yesterdayCard], {
        headers: { "X-Total-Count": "2" },
      }),
    ),
  );
  render(<Reader />);
  expect(
    await screen.findByText("Llegaste al final · 2 noticias de los últimos 2 días"),
  ).toBeTruthy();
});

it("highlights terms with accents while preserving original characters", () => {
  const { container } = render(
    <p>{highlightText("El Índice porteño subió en Córdoba", "indice cordoba")}</p>,
  );
  expect(Array.from(container.querySelectorAll("mark")).map((m) => m.textContent)).toEqual([
    "Índice",
    "Córdoba",
  ]);
  expect(container.textContent).toBe("El Índice porteño subió en Córdoba");
});

it("highlights decomposed accents, ZWJ emoji, and surrogate pairs without splitting graphemes", () => {
  // Decomposed accent: combining acute accent must stay inside <mark>
  const decomposed = render(<p>{highlightText("Un cafe\u0301 rico", "cafe")}</p>);
  expect(Array.from(decomposed.container.querySelectorAll("mark")).map((m) => m.textContent)).toEqual([
    "cafe\u0301",
  ]);
  expect(decomposed.container.textContent).toBe("Un cafe\u0301 rico");
  decomposed.unmount();

  // ZWJ emoji sequence must not be split
  const emoji = render(<p>{highlightText("👩‍💻 programa", "👩")}</p>);
  expect(Array.from(emoji.container.querySelectorAll("mark")).map((m) => m.textContent)).toEqual([
    "👩‍💻",
  ]);
  expect(emoji.container.textContent).toBe("👩‍💻 programa");
  emoji.unmount();

  // Surrogate pair case folding (Deseret uppercase 𐐀 matches lowercase 𐐨)
  const deseret = render(<p>{highlightText("Letra 𐐨 acá", "𐐀")}</p>);
  expect(Array.from(deseret.container.querySelectorAll("mark")).map((m) => m.textContent)).toEqual([
    "𐐨",
  ]);
  expect(deseret.container.textContent).toBe("Letra 𐐨 acá");
});

it("does not overwrite a newer category in the URL when a debounced search commits", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const get = vi.fn(async (url: string) =>
    Response.json([card], {
      headers: {
        "X-Categories": JSON.stringify(["Sociedad", "Salud"]),
        "X-Total-Count": "1",
      },
    }),
  );
  vi.stubGlobal("fetch", get);
  render(<Reader />);
  await screen.findByText("Abrió el puente");

  // Type "abc" and select "Salud" before the 250ms debounce fires
  const search = screen.getByRole("searchbox", { name: "Buscar en las noticias" });
  const select = screen.getByRole("combobox", { name: "Categoría" });
  fireEvent.change(search, { target: { value: "abc" } });
  fireEvent.change(select, { target: { value: "Salud" } });
  expect(window.location.search).toBe("?categoria=Salud");

  await act(async () => {
    vi.advanceTimersByTime(300);
  });
  const paramsAfterAdd = new URLSearchParams(window.location.search);
  expect(paramsAfterAdd.get("q")).toBe("abc");
  expect(paramsAfterAdd.get("categoria")).toBe("Salud");
  expect((select as HTMLSelectElement).value).toBe("Salud");

  // Now type "xyz" and remove category before the debounce fires
  fireEvent.change(search, { target: { value: "xyz" } });
  fireEvent.change(select, { target: { value: "" } });
  await act(async () => {
    vi.advanceTimersByTime(300);
  });
  expect(window.location.search).toBe("?q=xyz");
  expect((select as HTMLSelectElement).value).toBe("");
});

it("resolves unaccented category and drops unknown category on initial load and popstate", async () => {
  const econCard = { ...card, id: "e1", category: "Economía", neutral_headline: "Nota de economía" };
  const get = vi.fn(async (url: string) => {
    const params = new URL(url, "http://localhost").searchParams;
    const cat = params.get("category");
    const rows = cat === "Economía" || !cat ? [econCard] : [];
    return Response.json(rows, {
      headers: {
        "X-Categories": JSON.stringify(["Economía", "Política"]),
        "X-Total-Count": String(rows.length),
      },
    });
  });
  vi.stubGlobal("fetch", get);

  // Initial load with unaccented ?categoria=Economia
  window.history.replaceState(null, "", "/?categoria=Economia");
  render(<Reader />);
  expect(await screen.findByText("Nota de economía")).toBeTruthy();
  expect(window.location.search).toBe("?categoria=Econom%C3%ADa");
  expect((screen.getByRole("combobox", { name: "Categoría" }) as HTMLSelectElement).value).toBe("Economía");

  // popstate to unknown category drops it and replaces URL
  await act(async () => {
    window.history.replaceState(null, "", "/?categoria=Inexistente");
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  expect(window.location.search).toBe("");
  expect((screen.getByRole("combobox", { name: "Categoría" }) as HTMLSelectElement).value).toBe("");

  // popstate to unaccented category resolves it immediately
  await act(async () => {
    window.history.replaceState(null, "", "/?categoria=Economia");
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  expect(window.location.search).toBe("?categoria=Econom%C3%ADa");
  expect((screen.getByRole("combobox", { name: "Categoría" }) as HTMLSelectElement).value).toBe("Economía");
});

it("updates back-to-top visibility on resize and focuses tools after scrollend", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(
      Response.json([card], {
        headers: { "X-Categories": JSON.stringify(["Sociedad"]), "X-Total-Count": "1" },
      }),
    ),
  );
  const scrollToMock = vi.fn();
  vi.stubGlobal("scrollTo", scrollToMock);
  Object.defineProperty(window, "innerHeight", { value: 844, configurable: true, writable: true });
  Object.defineProperty(window, "scrollY", { value: 1267, configurable: true, writable: true });

  render(<Reader />);
  await screen.findByText("Abrió el puente");

  // 1267 > 844 * 1.5 (1266) -> visible
  const totop = screen.getByRole("button", { name: "Volver arriba, a la búsqueda y los filtros" });
  expect(totop.hidden).toBe(false);

  // Resize taller -> 1267 <= 900 * 1.5 (1350) -> hides after fade timeout
  Object.defineProperty(window, "innerHeight", { value: 900, configurable: true, writable: true });
  act(() => {
    window.dispatchEvent(new Event("resize"));
    vi.advanceTimersByTime(250);
  });
  expect(totop.hidden).toBe(true);

  // Make visible again and click: focus waits for scrollend at top
  Object.defineProperty(window, "scrollY", { value: 2000, configurable: true, writable: true });
  act(() => {
    window.dispatchEvent(new Event("scroll"));
    vi.advanceTimersByTime(50);
  });
  expect(totop.hidden).toBe(false);

  const tools = document.getElementById("tools")!;
  fireEvent.click(totop);
  expect(scrollToMock).toHaveBeenCalledWith({ top: 0, behavior: "smooth" });
  expect(document.activeElement).not.toBe(tools);

  // Simulate scroll reaching top and firing scrollend
  Object.defineProperty(window, "scrollY", { value: 0, configurable: true, writable: true });
  act(() => {
    window.dispatchEvent(new Event("scrollend"));
  });
  expect(document.activeElement).toBe(tools);
});

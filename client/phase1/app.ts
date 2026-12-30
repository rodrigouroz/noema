import { initStories } from "./stories";
import {
  FIRST_LIMIT,
  fold,
  names,
  news,
  period,
  selectedCategories,
  filterLabels,
} from "../../src/cards/search";

const PAGE_LIMIT = 10;
const find = <T extends HTMLElement = HTMLElement>(selector: string) =>
  document.querySelector<T>(selector)!;
const results = find("#results");
const input = find<HTMLInputElement>("#q");
const chips = [...document.querySelectorAll<HTMLButtonElement>(".chip")];
const available = chips.map((b) => b.textContent!);
const radios = [...document.querySelectorAll<HTMLButtonElement>(".seg button")];
const toggle = find(".filters-toggle");
const panel = find("#filters");
const collapsed = find(".filters-active");
const storageKey = "noema:filtros";
let cats = available.filter((_, i) => chips[i].ariaPressed === "true");
let periodo = period(find<HTMLButtonElement>(".seg [aria-checked=true]").value);
const clear = find(".search-clear");
const live = find("[aria-live]");
const sentinel = find(".sentinel");
const loading = find(".more");
let cursor = results.dataset.next!;
let lastDay = results.dataset.day!;
let pending: AbortController | undefined;
let debounce: number;
let query = input.value.trim();

const observer = new IntersectionObserver(
  (entries) => {
    if (cursor && !pending && entries.some((e) => e.isIntersecting))
      load(cursor);
  },
  { rootMargin: "0px 0px 600px 0px" },
);

function syncUrl() {
  const url = new URL(location.href);
  url.searchParams.delete("categoria");
  for (const [key, value] of [
    ["q", query],
    ["cat", cats.map(fold).join(",")],
    ["periodo", periodo === "todo" ? "" : periodo],
  ]) {
    if (value) url.searchParams.set(key, value);
    else url.searchParams.delete(key);
  }
  url.search = url.search.replace(/%2C/gi, ",");
  if (url.href !== location.href) history.replaceState(null, "", url);
}

function append(html: string) {
  const template = document.createElement("template");
  template.innerHTML = html;
  const feed = find(".feed");
  const section = feed.lastElementChild!;
  // Leading articles continue the previous page's last day.
  while (template.content.firstElementChild?.matches("article"))
    section.append(template.content.firstElementChild);
  feed.append(template.content);
}

async function load(after = "") {
  observer.disconnect();
  cursor = "";
  const controller = new AbortController();
  pending = controller;
  const params = new URLSearchParams({
    limit: String(after ? PAGE_LIMIT : FIRST_LIMIT),
  });
  if (query) params.set("q", query);
  if (cats.length) params.set("categories", cats.map(fold).join(","));
  if (periodo !== "todo") params.set("periodo", periodo);
  const headers = new Headers({ "X-Noema-Fragment": "1" });
  if (after) {
    params.set("cursor", after);
    headers.set("X-Last-Day", lastDay);
    headers.set(
      "X-Loaded-Count",
      String(results.querySelectorAll("article").length),
    );
    live.textContent = "Cargando más noticias";
  }
  const timer = setTimeout(() => {
    if (controller.signal.aborted) return;
    if (!after) results.replaceChildren();
    loading.hidden = false;
    find(".more-label").textContent = after
      ? "Cargando más noticias…"
      : "Cargando noticias…";
  }, 300);
  try {
    const response = await fetch("/api/cards?" + params, {
      headers,
      signal: controller.signal,
    });
    if (!response.ok) throw Error();
    const html = await response.text();
    if (controller.signal.aborted) return;
    if (after) append(html);
    else results.innerHTML = html;
    initStories(results);
    lastDay = response.headers.get("X-Last-Day")!;
    cursor = response.headers.get("X-Next-Cursor") ?? "";
    const total = Number(response.headers.get("X-Total-Count"));
    if (after) {
      const cardCount = Number(response.headers.get("X-Card-Count"));
      live.textContent =
        cardCount === 1
          ? `Se cargó 1 noticia más${cursor ? "" : ". Llegaste al final de la lista"}`
          : `Se cargaron ${response.headers.get("X-Card-Count")} noticias más${cursor ? "" : ". Llegaste al final de la lista"}`;
      const count = results.querySelector(".results-bar strong");
      if (count) count.textContent = total.toLocaleString("es-AR");
    } else {
      live.textContent = total
        ? news(total, names(cats), periodo, "en") +
          (query ? " para " + query : "")
        : query
          ? "Sin resultados para " + query
          : "Sin noticias con estos filtros";
    }
    sentinel.hidden = !cursor;
    if (cursor) observer.observe(sentinel);
  } catch {
    if (controller.signal.aborted) return;
    const error = find<HTMLTemplateElement>("#error").content.cloneNode(
      true,
    ) as DocumentFragment;
    if (!after) results.replaceChildren();
    const message = after
      ? "No pudimos cargar más noticias"
      : "No pudimos cargar las noticias";
    error.querySelector("p")!.textContent = message + ".";
    live.textContent = message;
    error.querySelector("button")!.onclick = () => {
      find(".more-error").remove();
      load(after);
    };
    results.append(error);
  } finally {
    clearTimeout(timer);
    if (pending === controller) {
      loading.hidden = true;
      pending = undefined;
    }
  }
}

function refresh(delay = 0) {
  clearTimeout(debounce);
  observer.disconnect();
  cursor = "";
  pending?.abort();
  pending = undefined;
  clear.hidden = !input.value;
  loading.hidden = true;
  sentinel.hidden = true;
  results.querySelector(".more-error")?.remove();
  if (panel.getBoundingClientRect().bottom < 0)
    find("#tools").scrollIntoView({ behavior: "instant" });
  debounce = window.setTimeout(() => {
    query = input.value.trim();
    syncUrl();
    load();
  }, delay);
}

function apply(save = true) {
  if (save) {
    try {
      localStorage.setItem(storageKey, JSON.stringify({ cats }));
    } catch {}
  }
  chips.forEach(
    (b, i) => (b.ariaPressed = String(cats.includes(available[i]))),
  );
  for (const b of radios) {
    b.ariaChecked = String(b.value === periodo);
    b.tabIndex = b.value === periodo ? 0 : -1;
  }
  const {
    full: label,
    count,
    toggle: ariaLabel,
    short,
  } = filterLabels(cats, periodo);
  toggle.ariaLabel = ariaLabel;
  find(".filters-count").hidden = !count;
  find(".filters-count").textContent = String(count || "");
  collapsed.hidden = !panel.inert || !count;
  find(".filters-active-text").title = label;
  find(".fa-cats").textContent = cats.join(", ");
  find(".fa-period").textContent = short;
  find(".filters-active .sr-only").textContent = "Filtros activos: " + label;
  find(".filter-summary").hidden = !label;
  find(".filter-summary span").textContent = "Filtros: " + label;
  refresh();
}

chips.forEach((button, i) => {
  button.onclick = () => {
    const selected = new Set(cats);
    const category = available[i];
    if (selected.has(category)) selected.delete(category);
    else selected.add(category);
    cats = available.filter((c) => selected.has(c));
    apply();
  };
});
radios.forEach((button, i) => {
  button.onclick = () => {
    periodo = period(button.value);
    apply();
  };
  button.onkeydown = (e) => {
    const n = radios.length;
    const index = new Map([
      ["Home", 0],
      ["End", n - 1],
      ["ArrowRight", (i + 1) % n],
      ["ArrowDown", (i + 1) % n],
      ["ArrowLeft", (i + n - 1) % n],
      ["ArrowUp", (i + n - 1) % n],
    ]).get(e.key);
    if (index === undefined) return;
    e.preventDefault();
    radios[index].focus();
    radios[index].click();
  };
});
find(".filter-summary button").onclick = find(
  ".filters-active button",
).onclick = () => {
  cats = [];
  periodo = "todo";
  apply();
  (panel.inert ? toggle : (chips[0] ?? radios[3])).focus({
    preventScroll: true,
  });
};

function setPanel(open: boolean) {
  toggle.focus({ preventScroll: true });
  toggle.ariaExpanded = String(open);
  panel.inert = !open;
  panel.ariaHidden = String(!open);
  collapsed.hidden = open || (!cats.length && periodo === "todo");
}
toggle.onclick = () => setPanel(panel.inert);
toggle.onkeydown = panel.onkeydown = (e) => {
  if (e.key === "Escape" && !panel.inert) {
    e.preventDefault();
    setPanel(false);
  }
};

const narrow = matchMedia("(max-width: 359px)");
function placeholder() {
  input.placeholder = narrow.matches ? "Buscar…" : "Buscar en las noticias";
}
narrow.onchange = placeholder;
placeholder();

function reset() {
  input.value = "";
  live.textContent = "Búsqueda borrada";
  refresh();
  input.focus({ preventScroll: true });
}

input.oninput = () => {
  refresh(250);
};
input.onkeydown = (e) => {
  if (e.key === "Escape" && input.value) {
    e.preventDefault();
    reset();
  }
};
clear.onclick = reset;

find("#search").onsubmit = (e) => {
  e.preventDefault();
  input.blur();
};
function readFilters(params: URLSearchParams) {
  input.value = params.get("q") ?? "";
  cats = selectedCategories(
    params.has("cat")
      ? params.getAll("cat").join(",")
      : (params.get("categoria") ?? ""),
    available,
  );
  periodo = period(params.get("periodo"));
}
results.onsubmit = (e) => {
  e.preventDefault();
  const params = new URLSearchParams();
  new FormData(e.target as HTMLFormElement).forEach((v, k) =>
    params.set(k, String(v)),
  );
  readFilters(params);
  apply();
  input.focus({ preventScroll: true });
};
window.onpopstate = () => {
  readFilters(new URLSearchParams(location.search));
  apply(false);
};

function restore() {
  const params = new URLSearchParams(location.search);
  if (["cat", "categoria", "periodo", "q"].some((k) => params.has(k)))
    return false;
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) ?? "null")?.cats;
    if (Array.isArray(saved)) cats = available.filter((c) => saved.includes(c));
  } catch {}
  if (!cats.length) return false;
  apply(false);
  return true;
}

const topButton = find(".totop");
const reduced = matchMedia("(prefers-reduced-motion: reduce)");
let hideTimer: number;
function visibility() {
  const show = scrollY > innerHeight * 1.5;
  if (show === topButton.classList.contains("is-visible")) return;
  clearTimeout(hideTimer);
  if (show) {
    topButton.hidden = false;
    topButton.getBoundingClientRect();
  } else {
    hideTimer = window.setTimeout(
      () => (topButton.hidden = true),
      reduced.matches ? 0 : 180,
    );
  }
  topButton.classList.toggle("is-visible", show);
}
function backToTop() {
  const focus = () => find("#tools").focus({ preventScroll: true });
  if (reduced.matches || scrollY <= 1) {
    scrollTo({ top: 0, behavior: "instant" });
    focus();
    return;
  }
  const controller = new AbortController();
  const finish = () => {
    if (scrollY > 1) return;
    controller.abort();
    focus();
  };
  const timer = setTimeout(() => controller.abort(), 5000);
  controller.signal.onabort = () => clearTimeout(timer);
  for (const event of ["wheel", "touchstart", "pointerdown", "keydown"])
    window.addEventListener(event, () => controller.abort(), {
      signal: controller.signal,
      passive: true,
    });
  window.addEventListener("scroll", finish, {
    signal: controller.signal,
    passive: true,
  });
  scrollTo({ top: 0, behavior: "smooth" });
}
results.onclick = (e) => {
  if ((e.target as Element).closest(".link-btn")) backToTop();
};
topButton.onclick = backToTop;
window.addEventListener("scroll", visibility, { passive: true });
window.addEventListener("resize", visibility);
visibility();
clear.hidden = !input.value;
if (!restore()) {
  syncUrl();
  if (cursor) observer.observe(sentinel);
  initStories(results);
}

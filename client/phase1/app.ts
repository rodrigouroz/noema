import {initStories} from "./stories";
import { FIRST_LIMIT, resolveCategory } from "../../src/cards/search";

const PAGE_LIMIT = 10;
const find = <T extends HTMLElement = HTMLElement>(selector: string) =>
  document.querySelector<T>(selector)!;
const results = find("#results");
const input = find<HTMLInputElement>("#q");
const category = find<HTMLSelectElement>("select");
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
  for (const [key, value] of [
    ["q", query],
    ["categoria", category.value],
  ]) {
    if (value) url.searchParams.set(key, value);
    else url.searchParams.delete(key);
  }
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
  if (category.value) params.set("category", category.value);
  const headers = new Headers({ "X-Noema-Fragment": "1" });
  if (after) {
    params.set("cursor", after);
    headers.set("X-Last-Day", lastDay);
    headers.set(
      "X-Day-Count",
      String(results.querySelectorAll("section").length),
    );
    headers.set(
      "X-Loaded-Count",
      String(results.querySelectorAll("article").length),
    );
    live.textContent = "Cargando más noticias";
  }
  loading.hidden = false;
  if (after) find(".more-label").textContent = "Cargando más noticias…";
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
    const available: string[] = JSON.parse(
      response.headers.get("X-Categories")!,
    );
    const selected = category.value;
    category.replaceChildren(
      category.options[0],
      ...available
        .sort((a, b) => a.localeCompare(b, "es"))
        .map((c) => new Option(c, c, false, c === selected)),
    );
    if (selected !== category.value) {
      refresh();
      return;
    }
    const total = Number(response.headers.get("X-Total-Count"));
    if (after) {
      const cardCount = Number(response.headers.get("X-Card-Count"));
      live.textContent =
        cardCount === 1
          ? `Se cargó 1 noticia más${cursor ? "" : ". Llegaste al final de la lista"}`
          : `Se cargaron ${response.headers.get("X-Card-Count")} noticias más${cursor ? "" : ". Llegaste al final de la lista"}`;
      const count = results.querySelector(".results-bar strong");
      if (count) count.textContent = String(total);
    } else if (query) {
      live.textContent = total
        ? `${total} ${total === 1 ? "resultado" : "resultados"} para ${query}`
        : `Sin resultados para ${query}`;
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
  const q = input.value.trim();
  results.innerHTML = q
    ? '<div class="results-bar"><p>Buscando…</p></div>'
    : "";
  loading.hidden = false;
  find(".more-label").textContent = q ? "Buscando…" : "Cargando noticias…";
  debounce = window.setTimeout(() => {
    query = q;
    syncUrl();
    load();
  }, delay);
}

function reset() {
  input.value = "";
  live.textContent = "Búsqueda borrada";
  refresh();
  input.focus({ preventScroll: true });
}

input.oninput = () => refresh(250);
input.onkeydown = (e) => {
  if (e.key === "Escape" && input.value) {
    e.preventDefault();
    reset();
  }
};
clear.onclick = reset;
category.onchange = () => refresh();
find("#search").onsubmit = (e) => {
  e.preventDefault();
  input.blur();
};
results.onsubmit = (e) => {
  e.preventDefault();
  category.value = "";
  if (e.submitter?.classList.contains("primary")) refresh();
  else reset();
};
window.onpopstate = () => {
  const params = new URLSearchParams(location.search);
  input.value = params.get("q") ?? "";
  category.value = resolveCategory(
    params.get("categoria") ?? "",
    Array.from(category.options, (o) => o.value),
  );
  refresh();
};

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
syncUrl();
if (cursor) observer.observe(sentinel);
initStories(results);

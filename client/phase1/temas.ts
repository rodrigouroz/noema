const permission = "noema:nuevo",
  visits = "noema:visitas",
  returned = "noema:volvio";
const params = new URLSearchParams(location.search);
function read(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function write(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {}
}
function reset(at = Date.now()) {
  write(visits, JSON.stringify({ _desde: at }));
}
function clear() {
  write(visits, null);
  try {
    for (const k of Object.keys(localStorage))
      if (k.startsWith("noema:visto:")) localStorage.removeItem(k);
  } catch {}
}
function decide(choice: string) {
  if (choice === "aceptado") reset();
  write(permission, choice);
}
function settings() {
  const choice = params.get("permiso");
  if (params.get("reset") === "1" || choice === "sin-decidir") {
    write(permission, null);
    clear();
    try {
      sessionStorage.removeItem(returned);
    } catch {}
  }
  if (choice === "aceptado" || choice === "rechazado") decide(choice);
  if (params.get("visita") === "anterior" && read(permission) === "aceptado") {
    const latest = Math.max(
      ...Array.from(
        document.querySelectorAll<HTMLElement>("[data-times]"),
        (el) => Number(el.dataset.times!.split(",")[0]),
      ),
    );
    reset(Number.isFinite(latest) ? latest - 86400000 : Date.now() - 86400000);
  }
  // Verification switches apply once, including across a full history reload.
  const url = new URL(location.href);
  for (const key of ["permiso", "reset", "visita", "aviso"])
    url.searchParams.delete(key);
  if (url.href !== location.href) history.replaceState(history.state, "", url);
}

function returning() {
  try {
    return sessionStorage.getItem(returned) === "1";
  } catch {
    return false;
  }
}
export function updateTemas(open = false) {
  const root = document.querySelector<HTMLElement>(".temas");
  if (!root) return;
  const state = read(permission),
    active = state === "aceptado";
  const ask = root.querySelector<HTMLElement>(".ask");
  if (ask)
    ask.hidden =
      !!state ||
      params.get("visita") === "primera" ||
      (!returning() && params.get("aviso") !== "1");
  const footer = root.querySelector<HTMLElement>(".pie");
  if (footer) {
    footer.hidden = !state;
    footer.innerHTML = state
      ? `<p>${active ? "Marcar lo nuevo: activado. Queda solo en este dispositivo." : "Marcar lo nuevo: desactivado."}</p><div class="pie-actions"><button data-perm="${active ? "rechazado" : "aceptado"}">${active ? "Desactivar" : "Activar"}</button>${active || read(visits) ? "<button data-clear>Borrar historial de visitas</button>" : ""}</div>`
      : "";
  }
  let map: Record<string, number> = {};
  if (active)
    try {
      map = JSON.parse(read(visits) ?? "{}") ?? {};
    } catch {}
  for (const el of root.querySelectorAll<HTMLElement>("[data-seen]")) {
    const since = Math.max(map._desde ?? Infinity, map[el.dataset.seen!] ?? 0);
    const n = el.dataset
      .times!.split(",")
      .filter((v) => Number(v) > since).length;
    el.hidden = !active || !n;
    if (el.hasAttribute("data-count"))
      el.textContent = n + (n === 1 ? " nuevo" : " nuevos");
  }
  const id = root.dataset.open;
  if (open && id) {
    try {
      sessionStorage.setItem(returned, "1");
    } catch {}
    if (active)
      write(
        visits,
        JSON.stringify({
          ...map,
          _desde: map._desde ?? Date.now(),
          [id]: Date.now(),
        }),
      );
  }
}

export function initTemas(loadMore?: () => Promise<void> | undefined) {
  if (!document.querySelector(".temas")) return;
  settings();
  updateTemas(true);
  history.scrollRestoration = "manual";
  document.addEventListener("click", (e) => {
    const el = (e.target as Element).closest<HTMLElement>(
      ".temas button, .temas a",
    );
    if (!el || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button)
      return;
    if (el.dataset.perm || el.hasAttribute("data-clear")) {
      if (el.dataset.perm) decide(el.dataset.perm);
      else {
        clear();
        if (read(permission) === "aceptado") reset();
      }
      updateTemas();
      return;
    }
    if (!(el instanceof HTMLAnchorElement)) return;
    if (el.classList.contains("back")) {
      if (
        document.referrer &&
        new URL(document.referrer).origin === location.origin &&
        new URL(document.referrer).pathname === el.pathname
      ) {
        e.preventDefault();
        history.back();
      }
      return;
    }
    const card = el.closest("article");
    if (!card) return;
    history.replaceState(
      {
        card: card.id,
        top: card.getBoundingClientRect().top,
        href: el.getAttribute("href"),
        loaded: document.querySelectorAll(".tema-list article").length,
      },
      "",
    );
  });
  window.addEventListener("pageshow", async (e) => {
    if (e.persisted) updateTemas();
    const state = history.state;
    if (!state?.card) return;
    while (
      !document.getElementById(state.card) &&
      document.querySelectorAll(".tema-list article").length < state.loaded
    ) {
      const more = loadMore?.();
      if (!more) break;
      await more;
    }
    await document.fonts.ready;
    const card = document.getElementById(state.card);
    if (!card) return;
    const links = [...card.querySelectorAll("a")];
    const link =
      links.find((l) => l.getAttribute("href") === state.href) ?? links[0];
    link?.focus({ preventScroll: true });
    window.scrollBy({
      top: card.getBoundingClientRect().top - state.top,
      behavior: "instant",
    });
  });
}

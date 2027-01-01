import { headTags, type Preview } from "./preview";
import { origin } from "./share";
import type { Dato } from "./datos";
import type { Fact, Story } from "./story";
import { escapeUTF8 as escape } from "entities";
import css from "../../client/phase1/reader.css";
import { zone as timeZone, type ArticleCard } from "./card";
import {
  fold,
  searchTerms,
  names,
  filterLabels,
  news,
  periods,
  periodText,
  type Period,
} from "./search";

const date = new Intl.DateTimeFormat("es-AR", { timeZone, dateStyle: "full" });
const dayKeyFmt = new Intl.DateTimeFormat("en-CA", {
  timeZone,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
const time = new Intl.DateTimeFormat("es-AR", {
  timeZone,
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
const eventDay = new Intl.DateTimeFormat("es-AR", {
  timeZone: "UTC",
  day: "numeric",
  month: "long",
  year: "numeric",
});
const eventMonth = new Intl.DateTimeFormat("es-AR", {
  timeZone: "UTC",
  month: "long",
  year: "numeric",
});

const segmenter = new Intl.Segmenter("es", { granularity: "grapheme" });

function highlight(text: string, terms: string[]) {
  if (!terms.length) return escape(text);
  const map: [number, number][] = [];
  let out = "";
  for (const { segment, index } of segmenter.segment(text)) {
    const part = fold(segment);
    out += part;
    for (let i = 0; i < part.length; i++)
      map.push([index, index + segment.length]);
  }
  const ranges: [number, number][] = [];
  for (const t of terms) {
    let i = 0;
    while ((i = out.indexOf(t, i)) !== -1) {
      ranges.push([map[i][0], map[i + t.length - 1][1]]);
      i += t.length;
    }
  }
  if (!ranges.length) return escape(text);
  ranges.sort((a, b) => a[0] - b[0]);
  const merged: [number, number][] = [];
  for (const r of ranges) {
    const last = merged[merged.length - 1];
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
    else merged.push([r[0], r[1]]);
  }
  let html = "",
    pos = 0;
  for (const [start, end] of merged) {
    html +=
      escape(text.slice(pos, start)) +
      "<mark>" +
      escape(text.slice(start, end)) +
      "</mark>";
    pos = end;
  }
  return html + escape(text.slice(pos));
}
function formatEventDate(c: ArticleCard, groupDay?: string) {
  if (!c.canonical_event_date || c.date_precision === "unknown") return null;
  if (c.date_precision === "day" && c.canonical_event_date === groupDay)
    return null;
  const [y, m, d] = c.canonical_event_date.split("-").map(Number);
  if (c.date_precision === "month")
    return eventMonth.format(new Date(Date.UTC(y, m - 1, 15, 12)));
  return eventDay.format(new Date(Date.UTC(y, m - 1, d, 12)));
}

function story(c: ArticleCard, terms: string[], groupDay?: string) {
  const event = formatEventDate(c, groupDay);
  const facts = c.facts.length > 0;
  // Keep separate text runs for the underlined outlet and adjacent spaces.
  const href = /^https?:\/\//i.test(c.source_url) ? escape(c.source_url) : "#";
  return `<article>
<div class="byline"><time datetime="${new Date(c.published_at).toISOString()}">${time.format(c.published_at)}</time>
<span>${escape(c.category)}</span>${c.scope === "internacional" && c.category !== "Internacional" ? '<span class="scope">Internacional</span>' : ""}</div>
<div><h3>${highlight(c.neutral_headline, terms)}</h3>
<div class="meta"><a href="${href}" target="_blank" rel="noopener noreferrer" data-outlet="${escape(c.outlet)}" data-category="${escape(c.category)}">${facts ? "Hechos" : "Declaraciones"} según<!----> <!---->${escape(c.outlet)}<!----> <span aria-hidden="true">↗</span></a>
${event ? `<time class="event-date" datetime="${escape(c.canonical_event_date!)}">${facts ? "Hecho" : "Fecha"}: ${event}</time>` : ""}</div>
${facts ? `<ul>${c.facts.map((f) => `<li>${highlight(f, terms)}</li>`).join("")}</ul>` : ""}
${c.attributions.length ? `<aside><strong>Declaraciones</strong>${c.attributions.map((a) => `<p>${highlight(a, terms)}</p>`).join("")}</aside>` : ""}
</div></article>`;
}

function grouped(s: Story, terms: string[]) {
  const h = (text: string) => highlight(text, terms);
  const c = s.primary,
    id = escape(s.id),
    count = s.outlets.length;
  const link = (url: string, name: string, outlet: string) =>
    `<a href="${/^https?:\/\//i.test(url) ? escape(url) : "#"}" target="_blank" rel="noopener noreferrer" data-outlet="${escape(outlet)}" data-category="${escape(c.category)}">${h(name)} <span aria-hidden="true">↗</span></a>`;
  const names =
    s.outlets
      .slice(0, 3)
      .map((o) => h(o.name))
      .join(", ") + (count > 3 ? ` y ${count - 3} más` : "");
  const common = s.confirmed.length > 0;
  const singles = s.single.filter((f) => common || !f.primary);
  const more = s.confirmed.slice(3);
  const parts = [];
  if (more.length)
    parts.push(
      more.length === 1
        ? "1 dato confirmado más"
        : more.length + " datos confirmados más",
    );
  if (singles.length)
    parts.push(
      (singles.length === 1 ? "1 dato" : singles.length + " datos") +
        (common ? " de un solo medio" : " más de otros medios"),
    );
  const label = parts.length ? "Ver " + parts.join(" y ") : "Ver los medios";
  function list(facts: Fact[], cls = "") {
    return facts.length
      ? `<ul class="facts ${cls}">${facts
          .map((f) => {
            const solo = f.outlets.length === 1;
            return `<li data-at="${f.first_seen_at}"${solo ? ' class="solo"' : ""}>${h(f.text)}<span class="n"> · ${solo ? "solo según " + h(f.outlets[0]) : f.outlets.length + " medios"}</span></li>`;
          })
          .join("")}</ul>`
      : "";
  }
  const primary = `<div class="meta src-line">${link(c.source_url, "Hechos según " + c.outlet, c.outlet)}</div><ul>${c.facts.map((text) => `<li data-at="${s.single.find((f) => f.primary && f.text === text)?.first_seen_at ?? s.published_at}">${h(text)}</li>`).join("")}</ul>`;
  return `<article class="story" data-story="${id}">
 <div class="byline"><time datetime="${new Date(s.published_at).toISOString()}">${time.format(s.published_at)}</time><span>${escape(c.category)}</span></div>
 <div><h3>${h(c.neutral_headline)}</h3>
 <div class="story-meta"><span class="cnt">${count} medios</span><span class="outs">${names}</span></div>
 ${common ? list(s.confirmed.slice(0, 3)) : primary}
 <div class="detail" id="d-${id}" hidden>
 ${list(more, "cont")}
 ${
   singles.length
     ? `<div class="solo-list"><p class="subh">${common ? "De un solo medio" : "Lo que suma cada medio"} <span class="c">· ${singles.length}</span></p>
 ${common ? "" : '<p class="note">No hay datos que coincidan entre los medios; pueden ser los mismos dichos de otra forma.</p>'}
 ${list(singles)}</div>`
     : ""
 }
 <div class="medios"><p class="subh">Medios <span class="c">· ${count}</span></p><ol>${s.outlets.map((o, i) => `<li data-at="${o.first_seen_at}"><time>${time.format(o.first_seen_at)}</time><span>${link(o.url, o.name, o.name)}<span class="rep">${i ? "" : " · primero"}${o.copies.map((name) => " · " + h(name) + " publicó la misma nota").join("")}</span></span></li>`).join("")}</ol></div>
 ${s.statements.length ? `<aside class="decl"><strong>Declaraciones</strong>${s.statements.map((a) => `<p>${h(a.text)}<span class="src"> · ${h(a.outlet)}</span></p>`).join("")}</aside>` : ""}
 </div>
 <div class="story-actions"><button type="button" class="tbtn" aria-expanded="false" aria-controls="d-${id}"><svg class="chev" viewBox="0 0 16 16" aria-hidden="true"><path d="m4 6 4 4 4-4"/></svg><span class="lbl">${label}</span><span class="less">Mostrar menos</span></button></div>
 </div></article>`;
}

function empty({
  q,
  selected,
  periodo = "todo",
  archive,
  allCats,
  today,
}: Page) {
  const category = names(selected);
  if (!q && !category && periodo === "todo")
    return '<div class="empty"><p>Todavía no hay noticias.</p></div>';
  const when = periodText(periodo);
  let title: string;
  const actions: string[] = [];
  function action(
    label: string,
    cats: string[],
    p: Period,
    query = q,
    primary = false,
  ) {
    const fields = [
      ["cat", cats.map(fold).join(",")],
      ["periodo", p === "todo" ? "" : p],
      ["q", query],
    ];
    actions.push(
      `<form action="/" method="get">${fields.map(([k, v]) => (v ? `<input type="hidden" name="${k}" value="${escape(v)}">` : "")).join("")}<button${primary ? ' class="primary"' : ""}>${escape(label)}</button></form>`,
    );
  }
  if (q)
    title = `No encontramos noticias para “${q}”${category ? " en " + category : ""}${when ? " de " + when : ""}`;
  else if (category)
    title = `No hay noticias de ${category} ${periodo === "6h" ? "en " + when : when || "en el archivo"}`;
  else title = "No hay noticias " + (periodo === "6h" ? "en " : "de ") + when;

  if (q || category) {
    if (when && archive)
      action(
        `${q ? "Buscar" : "Ver " + category} en todo el archivo (${archive.toLocaleString("es-AR")})`,
        selected,
        "todo",
      );
    if (category && allCats)
      action(
        `${q ? "Buscar en" : "Ver"} todas las categorías (${allCats.toLocaleString("es-AR")})`,
        [],
        periodo,
      );
    action(
      q ? "Limpiar búsqueda y filtros" : "Limpiar filtros",
      [],
      "todo",
      "",
      !!q,
    );
  } else if (periodo === "6h") {
    if (today)
      action(
        `Ver las de hoy (${today.toLocaleString("es-AR")})`,
        [],
        "hoy",
        "",
        true,
      );
  } else if (archive)
    action(
      `Ver todo el archivo (${archive.toLocaleString("es-AR")})`,
      [],
      "todo",
      "",
      true,
    );
  const hint =
    q && actions.length === 1
      ? "<p>Revisá la ortografía o probá con una palabra más general.</p>"
      : "";
  return `<div class="empty"><h2>${escape(title)}</h2>${hint}<div class="empty-actions">${actions.join("")}</div></div>`;
}

type Page = {
  selected: string[];
  periodo?: Period;
  archive?: number;
  allCats?: number;
  today?: number;
  cards: (ArticleCard | Story)[];
  q: string;
  total: number;
  next: string;
};

function nonNegativeInt(value: string | null | undefined, fallback: number) {
  if (value === null || value === undefined || value.trim() === "")
    return fallback;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : fallback;
}

export function renderFeed(page: Page, previous?: Headers) {
  const { cards, q, selected, total, next, periodo = "todo" } = page;
  const category = names(selected);
  const terms = searchTerms(q);
  const searching = terms.length > 0;
  let lastDay = previous?.get("X-Last-Day") ?? "";

  const count =
    nonNegativeInt(previous?.get("X-Loaded-Count"), 0) + cards.length;
  let html = "";
  let opened = false;
  for (const card of cards) {
    const day = dayKeyFmt.format(card.published_at);
    if (day !== lastDay) {
      if (opened) html += "</section>";
      html += `<section><h2>${date.format(card.published_at)}</h2>`;
      opened = true;
      lastDay = day;
    }
    html += "kind" in card ? grouped(card, terms) : story(card, terms, day);
  }
  if (opened) html += "</section>";
  if (!next && cards.length) {
    const end = searching
      ? "No hay más resultados · " + news(count, "", "todo")
      : "Llegaste al final · " + news(count, category, periodo);
    html += `<div class="list-end"><p>${escape(end)}</p><button type="button" class="link-btn">Volver arriba</button></div>`;
  }
  if (!previous) {
    const bar = searching
      ? `<div class="results-bar"><p><strong>${total.toLocaleString("es-AR")}</strong> ${total === 1 ? "resultado" : "resultados"} para <strong>“${escape(q)}”</strong>${category ? ` en <strong>${escape(category)}</strong>` : ""}${periodo === "todo" ? "" : " · " + periodText(periodo)}</p></div>`
      : "";
    html = cards.length ? `${bar}<div class="feed">${html}</div>` : empty(page);
  }
  return { html, lastDay };
}

function skeleton(widths: string[]) {
  return `<div class="sk-row"><div class="sk-byline"><span class="sk w-10"></span><span class="sk w-16"></span></div>
<div class="sk-body">${widths.map((w) => `<span class="sk ${w}"></span>`).join("")}</div></div>`;
}

// Runs synchronously after the controls, before the parser reaches any cards.
// The deferred client reads the checked chips, so storage is only read once.
const initialFilters = `<script>
(() => {
  const q = document.getElementById("q");
  const wide = matchMedia("(min-width: 360px)");
  wide.onchange = () => q.placeholder = wide.matches ? "Buscar en las noticias" : "Buscar…";
  wide.onchange();

  const params = new URLSearchParams(location.search);
  if (["cat","categoria","periodo","q"].some(k => params.has(k))) return;
  let saved;
  try { saved = JSON.parse(localStorage.getItem("noema:filtros"))?.cats; } catch { return; }
  if (!Array.isArray(saved) || !saved.length) return;
  const chips = [...document.querySelectorAll(".chip")].filter(b => saved.includes(b.textContent));
  const n = chips.length;
  if (!n) return;

  const find = selector => document.querySelector(selector);
  const cats = chips.map(b => b.textContent);
  const full = n === 1 ? cats[0] : cats.slice(0,-1).join(", ") + " y " + cats.at(-1);
  chips.forEach(b => b.ariaPressed = "true");
  find(".filters-count").textContent = n;
  find(".filters-count").hidden = false;
  find(".filters-toggle").ariaLabel = "Filtros, " + n + (n === 1 ? " activo: " : " activos: ") + full;
  find(".fa-cats").textContent = cats.join(", ");
  find(".filters-active-text").title = full;
  find(".filters-active .sr-only").textContent = "Filtros activos: " + full;
  find(".filters-active").hidden = false;
  const results = find("#results");
  results.classList.add("restoring");
  // If the deferred bundle fails, let the server render the selection.
  document.addEventListener("DOMContentLoaded", () => {
    if (!results.classList.contains("restoring")) return;
    const url = new URL(location.href);
    url.searchParams.set("cat", cats.join(","));
    location.replace(url);
  }, {once:true});
})();
</script>`;

export type HtmlAnalyticsConfig = {
  key: string;
  host: string;
  environment: "staging" | "production";
};

function renderDatos(datos: Dato[]) {
  if (!datos.length) return "";
  const summary = datos.map((d) => d.resumen).join(" · ");
  return `<section class="datos" aria-label="Datos de hoy">
<button type="button" class="datos-toggle" aria-expanded="false" aria-controls="datos-panel">
<span class="datos-k">Datos de hoy</span><span class="datos-sum">${escape(summary)}</span>
<svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4 6 4 4 4-4"/></svg></button>
<div class="datos-panel" id="datos-panel" hidden><div class="datos-grid">
${datos.map(d => `<div class="dato" data-tipo="${d.tipo}" data-resumen="${escape(d.resumen)}"><h3>${escape(d.titulo)} <time datetime="${d.actualizado}">· Publicado a las ${time.format(new Date(d.actualizado))}</time></h3><p>${escape(d.valor)}</p></div>`).join("")}
</div></div></section>`;
}

function documentStart(phAttrs: string, imageOrigin: string, page?: Preview, canonicalUrl?: string) {
  return `<!doctype html>
<html lang="es-AR"${phAttrs}><head><meta charset="utf-8">
<link rel="icon" type="image/svg+xml" href="/favicon.svg">
<meta name="viewport" content="width=device-width,initial-scale=1">
${headTags(imageOrigin, page, canonicalUrl)}
<link rel="preload" href="/fonts/Inter.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="/fonts/Newsreader.woff2" as="font" type="font/woff2" crossorigin>
<style>${css}</style><script defer src="/app.js"></script></head>
<body><main>
<header><h1>Noema</h1><span>Argentina · Hora local</span></header>
`;
}

export function detailHtml(html: string, page: Preview, imageOrigin: string) {
  return `${documentStart("", imageOrigin, page)}<div id="results">${html}</div></main></body></html>`;
}

export function documentHtml(
  html: string,
  input: string,
  selected: string[],
  periodo: Period,
  categories: string[],
  next: string,
  lastDay: string,
  analytics?: HtmlAnalyticsConfig,
  canonicalUrl?: string,
  datos: Dato[] = [],
  imageOrigin = origin,
) {
  const {
    full: active,
    count,
    toggle,
    short,
  } = filterLabels(selected, periodo);
  const phAttrs =
    analytics?.key && analytics.host && /^https:\/\//i.test(analytics.host)
      ? ` data-ph-key="${escape(analytics.key)}" data-ph-host="${escape(analytics.host)}" data-ph-env="${escape(analytics.environment)}"`
      : "";
  return `${documentStart(phAttrs, imageOrigin, undefined, canonicalUrl)}<div class="tools" id="tools" tabindex="-1" aria-label="Búsqueda y filtros">
<p class="tagline">Noticias agrupadas por historia. Resúmenes con IA.</p>
<div class="search-row"><form id="search" class="search" role="search" method="get" action="/" autocomplete="off">
<label class="sr-only" for="q">Buscar en las noticias</label>
<svg class="search-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/></svg>
<input id="q" name="q" type="search" maxlength="100" placeholder="Buscar…" enterkeyhint="search" spellcheck="false" value="${escape(input)}">
<button type="submit" hidden>Buscar</button>
<button type="button" class="search-clear" aria-label="Limpiar búsqueda" hidden><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/></svg></button>
</form>
<button type="button" class="filters-toggle" aria-label="${escape(toggle)}" aria-expanded="false" aria-controls="filters">Filtros<span class="filters-count"${count ? "" : " hidden"}>${count || ""}</span><svg class="filters-chev" viewBox="0 0 16 16" aria-hidden="true"><path d="m4 6 4 4 4-4"/></svg></button></div>
<noscript>${categories.map((c) => `<label><input type="checkbox" form="search" name="cat" value="${escape(fold(c))}"${selected.includes(c) ? " checked" : ""}>${escape(c)}</label>`).join("")}
${Object.entries(periods)
  .map(
    ([p, label]) =>
      `<label><input type="radio" form="search" name="periodo" value="${p}"${p === periodo ? " checked" : ""}>${label}</label>`,
  )
  .join("")}
<button form="search">Buscar</button><style>#filters,.filters-toggle,.filters-active{display:none}</style></noscript></div>
<div class="filters" id="filters" inert aria-hidden="true"><div class="filters-inner"><div class="filter-row">
<div class="chips" role="group" aria-label="Categorías">${categories.map((c) => `<button type="button" class="chip" aria-pressed="${selected.includes(c)}">${escape(c)}</button>`).join("")}</div>
<div class="seg" role="radiogroup" aria-label="Período">${Object.entries(
    periods,
  )
    .map(
      ([p, label]) =>
        `<button type="button" role="radio" value="${p}" aria-checked="${p === periodo}" tabindex="${p === periodo ? 0 : -1}">${label}</button>`,
    )
    .join("")}</div>
<p class="filter-summary"${active ? "" : " hidden"}><span>Filtros: ${escape(active)}</span><button type="button" class="link-btn">Limpiar filtros</button></p>
</div></div></div>
<div class="filters-active"${active ? "" : " hidden"}><p class="filters-active-text" title="${escape(active)}"><span class="fa-cats" aria-hidden="true">${escape(selected.join(", "))}</span> <span aria-hidden="true" class="fa-period">${short}</span><span class="sr-only">Filtros activos: ${escape(active)}</span></p><button type="button" class="link-btn" aria-label="Limpiar filtros">Limpiar</button></div>
${renderDatos(datos)}
<div id="results" data-next="${escape(next)}" data-day="${escape(lastDay)}">${initialFilters}${html}</div>
<div class="sentinel" aria-hidden="true"${next ? "" : " hidden"}></div>
<div class="more" hidden><div class="sk-list" aria-hidden="true">
${skeleton(["sk-h w-90", "sk-h w-60", "w-40 sk-meta", "w-95", "w-80", "w-70"])}
${skeleton(["sk-h w-80", "sk-h w-50", "w-40 sk-meta", "w-90", "w-75"])}
</div><p class="more-label"></p></div>
<template id="error"><div class="more-error" role="alert"><p></p><button type="button">Reintentar</button></div></template>
<p class="sr-only" role="status" aria-live="polite"></p></main>
<button type="button" class="totop" aria-label="Volver arriba, a la búsqueda y los filtros" hidden>
<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5.5M6 11.5l6-6 6 6"/></svg><span class="totop-label">Arriba</span></button>
</body></html>`;
}

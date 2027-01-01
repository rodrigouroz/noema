import { dateLabel, preview } from "./preview";
import { summary, truncate } from "./share";
import { escapeUTF8 as esc } from "entities";
import type { Card } from "./card";
import type { Tipo } from "../clustering/h7v3";
import { rank } from "../clustering/storage";
import { fold, type Period } from "./search";
import { periodRange } from "./period";

type Tema = {
  id: string;
  title: string;
  outlet_count: number;
  last_hecho_at: number;
  first_published_at: number;
};
type Event = {
  id: string;
  tema_id: string;
  title: string;
  tipo: Tipo;
  outlet_count: number;
  first_published_at: number;
  card: string;
  category: string;
};
type Source = { title: string; outlet: string; source_url: string };
const eventSql = `SELECT e.*,c.card,json_extract(c.card,'$.category') category FROM eventos e
 JOIN article_cards c ON c.article_id=e.medoid_article_id
 WHERE e.status='active' AND c.status='ready'`;
const order = " ORDER BY e.first_published_at DESC,e.outlet_count DESC,e.id";
const path = (type: string, id: string) =>
  "/" + type + "/" + encodeURIComponent(id);
const plural = (n: number, word: string) =>
  n + " " + word + (n === 1 ? "" : "s");
function time(at: number, last = false, now = Date.now()) {
  const iso = new Date(at).toISOString(),
    local = new Date(at - 10800000).toISOString();
  const day = (ms: number) => Math.floor((ms - 10800000) / 86400000);
  const age = day(now) - day(at);
  const label =
    age === 0
      ? "hoy"
      : age === 1
        ? "ayer"
        : `${local.slice(8, 10)}/${local.slice(5, 7)}`;
  return `<time datetime="${iso}">${last ? "Último hecho: " : ""}${label} ${local.slice(11, 16)}</time>`;
}
function factList(e: Event) {
  const c: Card = JSON.parse(e.card);
  return [...c.facts, ...(c.attributions ?? [])];
}
function facts(e: Event) {
  return `<ul class="facts">${factList(e)
    .map((f) => `<li>${esc(f)}</li>`)
    .join("")}</ul>`;
}
const meta = (t: Tema, count: number) =>
  `<p class="story-meta"><span class="k">Historia</span><span>${plural(count, "hecho")}</span><span>${plural(t.outlet_count, "medio")}</span></p>`;
const badge = (id: string, times: number[], count = false) =>
  `<span hidden class="nuevo" data-seen="${esc(id)}" data-times="${times.join(",")}"${count ? " data-count" : ""}>Nuevo</span>`;
const link = (e: Event) =>
  `<a href="${path("hecho", e.id)}">${esc(e.title)}</a>`;

export function storyCard(t: Tema, events: Event[], now = Date.now()) {
  const e = events[0],
    hs = events.filter((e) => e.tipo === "hecho");
  if (events.length === 1 && e.tipo === "hecho")
    return `<article class="suelto" id="card-${esc(e.id)}"><div class="byline">${time(e.first_published_at, false, now)}<span>${esc(e.category)}</span></div>
 <h2>${link(e)}${badge(e.id, [e.first_published_at])}</h2><p class="meta">${plural(e.outlet_count, "medio")}</p>${facts(e)}</article>`;
  const url = path("historia", t.id);
  const multi = hs.filter((h) => h.outlet_count >= 2);
  const shown = (multi.length ? multi : hs).slice(0, 3);
  const timeline = shown
    .map(
      (h) =>
        `<li>${time(h.first_published_at, false, now)}<span>${link(h)}<span class="sub">${plural(h.outlet_count, "medio")}</span></span></li>`,
    )
    .join("");
  return `<article class="historia" id="card-${esc(t.id)}"><div class="byline">${hs.length ? time(hs[0].first_published_at, true, now) : "Para entender"}<span>${esc((hs[0] ?? e).category)}</span></div>
 <h2><a href="${url}">${esc(t.title)}</a>${badge(
   t.id,
   hs.map((h) => h.first_published_at),
   true,
 )}</h2>
 ${meta(t, hs.length)}${timeline ? `<ol class="timeline">${timeline}</ol>` : ""}<a class="go" href="${url}">Ver la historia →</a></article>`;
}
const ask = `<section class="ask" aria-label="Marcar lo nuevo" hidden><p>¿Querés que te marque lo nuevo desde tu última visita?</p><p class="why">Queda solo en este dispositivo. No se manda a ningún servidor.</p><div class="ask-actions"><button type="button" data-perm="aceptado">Sí, marcar</button><button type="button" class="no" data-perm="rechazado">No, gracias</button></div></section>`;

export async function temaFeed(
  db: D1Database,
  selected: string[],
  period: Period,
  terms: string[],
  after: string | undefined,
  limit: number,
) {
  const now = Date.now(),
    range = periodRange(period, now);
  const { results } = await db
    .prepare("SELECT * FROM temas WHERE status='active'")
    .all<Tema>();
  if (!results.length) return;
  let topics = results;
  if (selected.length || range || terms.length) {
    const { results: rows } = await db
      .prepare(
        `SELECT m.tema_id,f.category,f.published_at,f.card,a.title FROM evento_members m JOIN factual_cards f ON f.id=m.article_id JOIN articles a ON a.id=f.id`,
      )
      .all<{
        tema_id: string;
        category: string;
        published_at: number;
        card: string;
        title: string;
      }>();
    const ids = new Set(
      rows
        .filter((r) => {
          if (selected.length && !selected.includes(r.category)) return false;
          if (
            range &&
            (r.published_at < range[0] || r.published_at >= range[1])
          )
            return false;
          if (!terms.length) return true;
          const c: Card = JSON.parse(r.card),
            text = fold(
              [
                r.title,
                c.neutral_headline,
                ...c.facts,
                ...(c.entities ?? []),
              ].join(" "),
            );
          return terms.every((w) => text.includes(w));
        })
        .map((r) => r.tema_id),
    );
    topics = topics.filter((t) => ids.has(t.id));
  }
  const score = (t: Tema) =>
    rank(t.outlet_count, t.last_hecho_at || t.first_published_at, now);
  topics.sort((a, b) => score(b) - score(a) || a.id.localeCompare(b.id));
  const start = after ? topics.findIndex((t) => t.id === after) + 1 : 0;
  const page = topics.slice(start, start + limit);
  const { results: events } = await db
    .prepare(
      eventSql + " AND e.tema_id IN (SELECT value FROM json_each(?))" + order,
    )
    .bind(JSON.stringify(page.map((t) => t.id)))
    .all<Event>();
  const cards = page.flatMap((t) => {
    const list = events.filter((e) => e.tema_id === t.id);
    return list.length ? [storyCard(t, list, now)] : [];
  });
  const html = cards.join("");
  const date = new Intl.DateTimeFormat("es-AR", {
    dateStyle: "full",
    timeZone: "America/Argentina/Buenos_Aires",
  }).format(now);
  return {
    html: after
      ? html
      : `<div class="temas"><h2 class="day">${date}</h2><p class="orden">Ordenado por cuántos medios lo cubren y qué tan reciente es el último hecho.</p>${ask}<div class="tema-list">${html || "<p>Sin noticias con estos filtros</p>"}</div><footer class="pie" hidden></footer></div>`,
    total: topics.length,
    count: cards.length,
    next: start + limit < topics.length ? page.at(-1) : undefined,
  };
}

function eventBlock(e: Event, t: Tema, now: number) {
  return `<article class="ev" id="card-${esc(e.id)}"><div class="byline">${time(e.first_published_at, false, now)}</div><h3>${link(e)}${e.tipo === "hecho" ? badge(t.id, [e.first_published_at]) : ""}</h3><p class="meta">${plural(e.outlet_count, "medio")}</p></article>`;
}
function detailHead(
  type: "historia" | "hecho",
  { id, title }: Tema | Event,
  metadata: string,
) {
  const label = type === "historia" ? "la historia" : "el hecho";
  return `<div class="detail-head detail-${type}"><div class="meta-group">${metadata}</div>
<div class="share" hidden data-type="${type}" data-id="${esc(id)}" data-title="${esc(title)}">
<button class="share-btn" aria-label="Compartir ${label}: ${esc(title)}" aria-controls="share-pop" aria-expanded="false" type="button"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 15V3m0 0L8 7m4-4 4 4"/><path d="M7 10H5v11h14V10h-2"/></svg><span>Compartir</span></button>
<div class="share-pop" id="share-pop" role="group" aria-label="Opciones para compartir" hidden>
<button type="button" class="share-item" data-copy><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V4H4v12h4"/></svg><span>Copiar link</span></button>
<a class="share-item" data-x target="_blank" rel="noopener noreferrer" aria-label="Compartir en X"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 4h6v6M20 4l-9 9"/><path d="M18 14v6H4V6h6"/></svg><span>Compartir en X</span></a>
<a class="share-item" data-wa target="_blank" rel="noopener noreferrer" aria-label="Compartir en WhatsApp"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.5 11.5a8.5 8.5 0 0 1-12.6 7.4L3.5 20.5l1.6-4.3A8.5 8.5 0 1 1 20.5 11.5Z"/></svg><span>Compartir en WhatsApp</span></a>
<div class="share-error" hidden><p>No se pudo copiar. Copiá el link de acá:</p><input type="text" readonly aria-label="Link para copiar"></div>
</div>
<div class="share-toast" aria-hidden="true" hidden><svg viewBox="0 0 24 24"><path d="m5 12 4 4L19 6"/></svg><span>Link copiado</span></div>
<p class="sr-only" role="status" aria-live="polite" aria-atomic="true"></p>
</div></div>`;
}

export function storyPage(t: Tema, events: Event[], now = Date.now()) {
  const hs = events.filter((e) => e.tipo === "hecho"),
    ps = events.filter((e) => e.tipo === "para_entender");
  const back = '<a class="back" href="/">← Volver al listado</a>';
  return `<div class="temas" data-open="${esc(t.id)}">${back}<h2 class="tema-h">${esc(t.title)}</h2>
 ${detailHead("historia", t, meta(t, hs.length) + (hs.length ? time(hs[0].first_published_at, true, now) : ""))}
 <section class="block"><h2>Hechos</h2>${hs.map((h) => eventBlock(h, t, now)).join("")}</section>
 ${ps.length ? `<section class="block"><h2>Para entender</h2><p class="hint">Perfiles, explicaciones y análisis. No son hechos nuevos.</p>${ps.map((p) => eventBlock(p, t, now)).join("")}</section>` : ""}${back}</div>`;
}
export function eventPage(
  e: Event,
  story: boolean,
  rows: Source[],
  now = Date.now(),
) {
  const back = story
    ? `<a class="back" href="${path("historia", e.tema_id)}">← Volver a la historia</a>`
    : '<a class="back" href="/">← Volver al listado</a>';
  const items = rows
    .map(
      (r) =>
        `<li><a href="${/^https?:\/\//i.test(r.source_url) ? esc(r.source_url) : "#"}" rel="noopener noreferrer"><span class="who">${esc(r.outlet)}</span>${esc(r.title)}</a></li>`,
    )
    .join("");
  // Reserve “N medios lo cuentan igual” for verified single-angle groups.
  const list = `<ul class="titulares">${items}</ul>`;
  return `<div class="temas" data-open="${esc(e.id)}">${back}<h2 class="evento-h">${esc(e.title)}</h2>${detailHead("hecho", e, `<p class="meta">${time(e.first_published_at, false, now)} ${plural(e.outlet_count, "medio")}</p>`)}${facts(e)}
 <section class="block"><h2>Titulares de cada medio</h2>${e.outlet_count >= 3 ? `<details class="igual"><summary>Ver los titulares de ${e.outlet_count} medios</summary>${list}</details>` : list}</section>${back}</div>`;
}
export async function detail(db: D1Database, type: string, id: string) {
  const story = type === "historia";
  const table = story ? "temas" : "eventos";
  const seen = new Set<string>();
  let record;
  while (true) {
    if (seen.has(id) || seen.size >= 16) return;
    seen.add(id);
    record = await db
      .prepare(`SELECT * FROM ${table} WHERE id=?`)
      .bind(id)
      .first<Tema & Event & { status: string; merged_into: string | null }>();
    if (!record) return;
    if (!record.merged_into) break;
    id = record.merged_into;
  }
  if (record.status !== "active") return;
  const { results } = await db
    .prepare(eventSql + " AND e.tema_id=?" + order)
    .bind(story ? id : record.tema_id)
    .all<Event>();
  const redirect = seen.size > 1 ? path(type, id) : undefined;
  if (story) {
    const topic = record;
    const hs = results.filter((e) => e.tipo === "hecho");
    const counts =
      plural(hs.length, "hecho") + " · " + plural(topic.outlet_count, "medio");
    const chosen = hs.find((e) => e.outlet_count >= 2);
    const prefix =
      counts + (chosen ? ". Último: " : ". Último hecho (1 medio): ");
    const description = hs.length
      ? prefix + truncate((chosen ?? hs[0]).title, 155 - prefix.length)
      : counts + ". Los hechos y los titulares de cada medio en Noema.";
    const metadata =
      counts + (hs.length ? " · " + dateLabel(hs[0].first_published_at) : "");
    return {
      redirect,
      preview: await preview(type, id, topic.title, metadata, description),
      html: () => storyPage(topic, results),
    };
  }
  const event = results.find((e) => e.id === id);
  if (!event) return;
  const date = dateLabel(event.first_published_at);
  const metadata = plural(event.outlet_count, "medio") + " · " + date;
  return {
    redirect,
    preview: await preview(
      type,
      id,
      event.title,
      metadata,
      summary(factList(event), date),
    ),
    html: async () => {
      const { results: rows } = await db
        .prepare(
          `SELECT f.outlet,f.source_url,a.title FROM evento_members m JOIN factual_cards f ON f.id=m.article_id JOIN articles a ON a.id=f.id WHERE m.evento_id=? ORDER BY f.outlet,f.published_at`,
        )
        .bind(id)
        .all<Source>();
      return eventPage(
        event,
        results.length > 1 || event.tipo === "para_entender",
        rows,
      );
    },
  };
}

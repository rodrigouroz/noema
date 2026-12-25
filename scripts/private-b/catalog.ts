import { SOURCES } from "../../src/sources/catalog";

export const candidates = [
  {
    id: "infobae",
    name: "Infobae AR",
    url: "https://www.infobae.com/arc/outboundfeeds/rss/",
    kind: "feed",
  },
  {
    id: "lacapital",
    name: "La Capital",
    url: "https://www.lacapital.com.ar/rss/home.xml",
    kind: "feed",
  },
  {
    id: "eleconomista",
    name: "El Economista",
    url: "https://eleconomista.com.ar/feed/",
    kind: "feed",
  },
  {
    id: "chequeado",
    name: "Chequeado",
    url: "https://chequeado.com/feed/",
    kind: "verification",
  },
  {
    id: "cenital",
    name: "Cenital",
    url: "https://cenital.com/feed/",
    kind: "feed",
  },
  {
    id: "palabras",
    name: "Palabras del Derecho",
    url: "https://www.palabrasdelderecho.com.ar/",
    kind: "listing",
  },
  {
    id: "bcra",
    name: "BCRA",
    url: "https://api.bcra.gob.ar/estadisticas/v4.0/Monetarias",
    kind: "primary",
  },
  {
    id: "datos",
    name: "Datos Argentina",
    url: "https://apis.datos.gob.ar/series/api/",
    kind: "primary",
  },
  {
    id: "google",
    name: "Google News AR",
    url: "https://news.google.com/rss?hl=es-419&gl=AR&ceid=AR:es-419",
    kind: "discovery",
  },
] as const;

export const catalog = [
  ...SOURCES.flatMap(({ id, name, feedUrls }) =>
    feedUrls.map((url) => ({ id, name, url, kind: "feed" as const })),
  ),
  ...candidates,
];

const hosts = new Map(catalog.map((x) => [new URL(x.url).hostname, x.id]));
export const excerptOnly = new Set(
  SOURCES.filter((s) => s.paywallExcerptOnly).map((s) => s.id),
);
// Conservative trial boundary. Only inspect feed depth for these publishers.
// Existing RSS excerpts already in the frozen input remain available for comparison.
export const metadataOnly = new Set([
  "clarin",
  "ambito",
  "eldestape",
  "cronista",
  "lpo",
  "c5n",
  "infobae",
  "pagina12",
  "na",
  "eleconomista",
]);

// Never turn a link, a canonical or a redirect into a new source of network authority.
export function publicUrl(raw: string, source?: string): URL {
  if (
    raw.length > 2048 ||
    !/^https:\/\/[A-Za-z0-9.-]+(?:\/|$)/.test(raw) ||
    /[\u0000-\u0020\\#\u007f]|%(?:0[0-9a-f]|1[0-9a-f]|25|2f|5c|7f)/i.test(raw)
  )
    throw Error("Invalid URL");
  const u = new URL(raw);
  const id = hosts.get(u.hostname);
  if (
    !id ||
    (source !== undefined && source !== id) ||
    u.port ||
    u.username ||
    u.password ||
    u.protocol !== "https:"
  )
    throw Error("Outside catalog");
  return u;
}

export function articleUrl(raw: string, source: string) {
  const u = publicUrl(raw, source);
  if (
    excerptOnly.has(source) ||
    metadataOnly.has(source) ||
    ["google", "bcra", "datos", "chequeado"].includes(source) ||
    u.pathname.length < 10 ||
    u.search ||
    /\/(?:(?:ads?|admin|login|logout|feed|rss|account|api|xmlrpc|auth|robots\.txt)(?:\/|$)|wp-|suscri)/i.test(
      u.pathname,
    ) ||
    (source === "palabras" && !/^\/articulo\//.test(u.pathname))
  )
    throw Error("Not an article");
  return u;
}

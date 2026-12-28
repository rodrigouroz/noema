import type { Geography } from "./scope";

function source(
  id: string,
  name: string,
  domain: string,
  paths: string[],
  { country, editions }: Geography,
  pollIntervalMinutes = 60,
  paywallExcerptOnly = false,
  fetchMode: "rss" | "tavily" = "rss",
) {
  return {
    id,
    country,
    editions,
    name,
    domain: domain.replace(/^www\./, ""),
    feedUrls: paths.map((path) => "https://" + domain + path),
    pollIntervalMinutes,
    paywallExcerptOnly,
    fetchMode,
  };
}
const arc = "/arc/outboundfeeds/rss/?outputType=xml";
const sections = ["politica", "economia", "sociedad"];
export const SOURCES = [
  source(
    "clarin",
    "Clarín",
    "www.clarin.com",
    [...sections, "mundo", "tecnologia"].map((s) => "/rss/" + s + "/"),
    { country: "AR" },
    30,
  ),
  source("lanacion", "La Nación", "www.lanacion.com.ar", [arc], {
    country: "AR",
    editions: { "estados-unidos": "US", en: "US" },
  }),
  source(
    "infobae",
    "Infobae AR",
    "www.infobae.com",
    sections.map((s) => "/arc/outboundfeeds/rss/category/" + s + "/"),
    { country: "AR" },
    60,
    false,
    "tavily",
  ),
  source("tn", "TN", "tn.com.ar", [arc], { country: "AR" }),
  source("perfil", "Perfil", "www.perfil.com", ["/feed"], { country: "AR" }),
  source(
    "pagina12",
    "Página/12",
    "www.pagina12.com.ar",
    ["/arc/outboundfeeds/rss/"],
    { country: "AR" },
    60,
    true,
  ),
  source(
    "eldestape",
    "El Destape",
    "www.eldestapeweb.com",
    ["/adjuntos/177/rss/home.xml"],
    { country: "AR" },
  ),
  source("c5n", "C5N", "www.c5n.com", ["/rss/pages/ultimas-noticias.xml"], {
    country: "AR",
  }),
  source(
    "tiempoar",
    "Tiempo Argentino",
    "www.tiempoar.com.ar",
    ["politica", "economia", "informacion-general", "mundo"].map(
      (s) => "/" + s + "/feed/",
    ),
    { country: "AR" },
    120,
  ),
  source(
    "lpo",
    "La Política Online",
    "www.lapoliticaonline.com",
    ["/files/rss/ultimasnoticias.xml"],
    { country: "AR" },
  ),
  source(
    "na",
    "Noticias Argentinas",
    "noticiasargentinas.com",
    ["/rss.xml"],
    { country: "AR" },
    45,
  ),
  source("ambito", "Ámbito", "www.ambito.com", ["/rss/pages/home.xml"], {
    country: "AR",
  }),
  source("cronista", "El Cronista", "www.cronista.com", [arc], {
    country: "AR",
    editions: {
      usa: "US",
      espana: "ES",
      mexico: "MX",
      uruguay: "UY",
      en: "US",
    },
  }),
  source(
    "iprofesional",
    "iProfesional",
    "www.iprofesional.com",
    ["/rss/home"],
    { country: "AR" },
  ),
];
export const EXCLUDED_SOURCES = [
  { name: "Chequeado", reason: "robots.txt disallow" },
  { name: "La Voz", reason: "Error HTTP 530" },
  { name: "Cadena 3", reason: "Sin RSS" },
];

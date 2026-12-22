function source(
  id: string,
  name: string,
  domain: string,
  paths: string[],
  pollIntervalMinutes = 60,
  paywallExcerptOnly = false,
) {
  return {
    id,
    name,
    domain: domain.replace(/^www\./, ""),
    feedUrls: paths.map((path) => "https://" + domain + path),
    pollIntervalMinutes,
    paywallExcerptOnly,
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
    30,
  ),
  source("lanacion", "La Nación", "www.lanacion.com.ar", [arc]),
  source(
    "infobae",
    "Infobae AR",
    "www.infobae.com",
    sections.map((s) => "/arc/outboundfeeds/rss/category/" + s + "/"),
    30,
  ),
  source("tn", "TN", "tn.com.ar", [arc]),
  source("perfil", "Perfil", "www.perfil.com", ["/feed"]),
  source(
    "pagina12",
    "Página/12",
    "www.pagina12.com.ar",
    ["/arc/outboundfeeds/rss/"],
    60,
    true,
  ),
  source("eldestape", "El Destape", "www.eldestapeweb.com", [
    "/adjuntos/177/rss/home.xml",
  ]),
  source("c5n", "C5N", "www.c5n.com", ["/rss/pages/ultimas-noticias.xml"]),
  source(
    "tiempoar",
    "Tiempo Argentino",
    "www.tiempoar.com.ar",
    ["politica", "economia", "informacion-general", "mundo"].map(
      (s) => "/" + s + "/feed/",
    ),
    120,
  ),
  source("lpo", "La Política Online", "www.lapoliticaonline.com", [
    "/files/rss/ultimasnoticias.xml",
  ]),
  source(
    "na",
    "Noticias Argentinas",
    "noticiasargentinas.com",
    ["/rss.xml"],
    45,
  ),
  source("ambito", "Ámbito", "www.ambito.com", ["/rss/pages/home.xml"]),
  source("cronista", "El Cronista", "www.cronista.com", [arc]),
  source("iprofesional", "iProfesional", "www.iprofesional.com", ["/rss/home"]),
];
export const EXCLUDED_SOURCES = [
  { name: "Chequeado", reason: "robots.txt disallow" },
  { name: "La Voz", reason: "Error HTTP 530" },
  { name: "Cadena 3", reason: "Sin RSS" },
];

import { zone } from "./card";
import { canonical, origin } from "./share";
import { escapeUTF8 as esc } from "entities";

const templateVersion = "1";
const calendar = new Intl.DateTimeFormat("en-CA", {
  timeZone: zone,
  year: "numeric",
  month: "numeric",
  day: "numeric",
});
const months = "ene feb mar abr may jun jul ago sep oct nov dic".split(" ");
export function dateLabel(at: number) {
  const parts = calendar.formatToParts(at);
  const value = (key: string) =>
    Number(parts.find((p) => p.type === key)!.value);
  return `${value("day")} ${months[value("month") - 1]} ${value("year")}`;
}

export async function preview(
  type: string,
  id: string,
  title: string,
  metadata: string,
  description: string,
) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(templateVersion + type + title + metadata),
  );
  const version = Array.from(new Uint8Array(digest, 0, 6), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
  const url = canonical(type, id);
  return {
    title,
    metadata,
    description,
    url,
    version,
    image: `/og/${type}/${encodeURIComponent(id)}.png?v=${version}`,
  };
}
export type Preview = Awaited<ReturnType<typeof preview>>;

export function headTags(
  imageOrigin: string,
  page?: Preview,
  homeCanonical?: string,
) {
  const title = page
    ? page.title + " · Noema"
    : "Noema · Noticias de Argentina";
  const description =
    page?.description ??
    "Las noticias de Argentina, contadas por historia. Leé los hechos y compará cómo los cuenta cada medio.";
  const url = page?.url ?? origin + "/";
  const image = imageOrigin + (page?.image ?? "/og/noema.png");
  const alt = page
    ? `Noema. ${page.title}. ${page.metadata}`
    : "Noema. Las noticias de Argentina, contadas por historia. Los hechos y cómo los cuenta cada medio";
  const tags = {
    description,
    "og:type": page ? "article" : "website",
    "og:site_name": "Noema",
    "og:locale": "es_AR",
    "og:title": title,
    "og:description": description,
    "og:url": url,
    "og:image": image,
    "og:image:secure_url": image,
    "og:image:type": "image/png",
    "og:image:width": "1200",
    "og:image:height": "630",
    "og:image:alt": alt,
    "twitter:card": "summary_large_image",
    "twitter:title": title,
    "twitter:description": description,
    "twitter:image": image,
    "twitter:image:alt": alt,
  };
  return [
    `<title>${esc(title)}</title>`,
    page || homeCanonical ? `<link rel="canonical" href="${esc(url)}">` : "",
    ...Object.entries(tags).map(
      ([key, value]) =>
        `<meta ${key.startsWith("og:") ? "property" : "name"}="${key}" content="${esc(value)}">`,
    ),
  ].join("\n");
}

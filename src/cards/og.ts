import { ImageResponse } from "cf-workers-og";
import { parse } from "@shuding/opentype.js";
import type { Preview } from "./preview";
import { origin } from "./share";

// Width ratios measured against the prototype’s variable Newsreader in Chrome.
const steps = [
  [88, 2, 1],
  [76, 3, 1],
  [66, 3, 0.994],
  [58, 4, 0.979],
  [52, 4, 0.957],
  [48, 4, 0.955],
];
const weak =
  /^(?:a|al|de|del|el|la|los|las|un|una|en|y|o|con|por|para|que|su|sus|entre)$/i;
const roman = /^(?:II|III|IV|VI|VII|VIII|IX|X|XI|XII|XIII|XIV|XV|XVI)[.,;:]?$/;

export function layout(title: string, font: ReturnType<typeof parse>) {
  const words = title.trim().split(/\s+/);
  for (let i = 0; i < words.length - 1; i++) {
    if (roman.test(words[i + 1]))
      words.splice(i, 2, words[i] + " " + words[i + 1]);
  }
  for (const [size, max, scale] of steps) {
    const fits = (s: string) =>
      font.getAdvanceWidth(s, size) * scale -
        0.025 * size * (Array.from(s).length - 1) <=
      1016;
    const lines: string[] = [];
    let line = "";
    for (const word of words) {
      const candidate = line ? line + " " + word : word;
      if (fits(candidate)) {
        line = candidate;
        continue;
      }
      if (line) lines.push(line);
      if (fits(word)) {
        line = word;
        continue;
      }
      line = "";
      for (const ch of word) {
        if (line && !fits(line + ch)) {
          lines.push(line);
          line = "";
        }
        line += ch;
      }
    }
    if (line) lines.push(line);
    if (lines.length > max && size !== 48) continue;
    for (let i = 0; i < lines.length - 1; i++) {
      const cur = lines[i].split(" ");
      for (let moved = 0; cur.length > 1 && moved < 2; moved++) {
        const last = cur.at(-1)!;
        if (
          !weak.test(last) &&
          !(last === "Estados" && lines[i + 1].startsWith("Unidos"))
        )
          break;
        const next = last + " " + lines[i + 1];
        if (!fits(next)) break;
        lines[i + 1] = next;
        cur.pop();
      }
      lines[i] = cur.join(" ");
    }
    if (lines.length > max) {
      lines.length = max;
      let last = lines[max - 1];
      const shorten = () => last.replace(/[\s,;:.-]+$/, "") + "…";
      while (last && !fits(shorten())) {
        const i = last.lastIndexOf(" ");
        last =
          i > 0 ? last.slice(0, i) : Array.from(last).slice(0, -1).join("");
      }
      lines[max - 1] = shorten();
    }
    return { size, lines, scale };
  }
  throw new Error("Missing title sizes");
}

function div(style: Record<string, string | number>, children: unknown) {
  return {
    type: "div",
    props: { style: { display: "flex", ...style }, children },
  };
}
async function loadFonts(assets: Fetcher) {
  const load = async (file: string) => {
    const response = await assets.fetch(origin + "/fonts/og/" + file + ".ttf");
    if (!response.ok) throw new Error("No se pudo cargar la fuente " + file);
    return response.arrayBuffer();
  };
  const [title, brand, domain, meta] = await Promise.all(
    ["Newsreader-570", "Newsreader-650", "Inter-500", "Inter-600"].map(load),
  );
  return {
    title,
    brand,
    domain,
    meta,
    headline: parse(title),
    label: parse(meta),
  };
}

let fonts: Awaited<ReturnType<typeof loadFonts>>;
async function render(assets: Fetcher, page: Preview) {
  fonts ??= await loadFonts(assets);
  const { title, brand, domain, meta, headline, label } = fonts;
  const { lines, size, scale } = layout(page.title, headline);
  const metaSize = label.getAdvanceWidth(page.metadata, 35) > 1024 ? 30 : 35;
  const element = div(
    {
      width: 1200,
      height: 630,
      flexDirection: "column",
      justifyContent: "space-between",
      padding: "60px 88px 104px",
      backgroundColor: "#faf9f6",
      color: "#192322",
      fontFamily: "Inter",
      whiteSpace: "nowrap",
    },
    [
      div(
        {
          alignItems: "center",
          justifyContent: "space-between",
          paddingBottom: 16,
          borderBottom: "3px solid #192322",
        },
        [
          div(
            {
              fontFamily: "Newsreader",
              fontWeight: 700,
              fontSize: 56,
              lineHeight: 1,
              letterSpacing: -1.8,
            },
            "Noema",
          ),
          div({ fontWeight: 500, fontSize: 26, color: "#52605d" }, "noema.ar"),
        ],
      ),
      div({ flexDirection: "column" }, [
        div(
          {
            color: "#096453",
            fontSize: metaSize,
            fontWeight: 600,
            lineHeight: 1.2,
            marginBottom: 20,
          },
          page.metadata,
        ),
        ...lines.map((line) =>
          div(
            {
              fontFamily: "Newsreader",
              fontWeight: 400,
              fontSize: size,
              lineHeight: 1.06,
              letterSpacing: (-0.025 * size) / scale,
              transformOrigin: "left center",
              transform: `scaleX(${scale})`,
            },
            line,
          ),
        ),
      ]),
    ],
  );
  return ImageResponse.create(element, {
    width: 1200,
    height: 630,
    fonts: [
      { name: "Newsreader", weight: 400, data: title },
      { name: "Newsreader", weight: 700, data: brand },
      { name: "Inter", weight: 500, data: domain },
      { name: "Inter", weight: 600, data: meta },
    ],
  });
}

export async function ogImage(
  page: Preview,
  version: string | null,
  assets: Fetcher,
  ctx?: ExecutionContext,
) {
  const key = origin + page.image;
  const cache = (globalThis.caches as CacheStorage & { default: Cache })
    ?.default;
  let image = await cache?.match(key);
  if (!image) {
    try {
      const rendered = await render(assets, page);
      image = new Response(rendered.body, {
        headers: {
          "Content-Type": "image/png",
          "Cache-Control":
            "public, max-age=86400, s-maxage=31536000, immutable",
          ETag: '"' + page.version + '"',
        },
      });
    } catch (error) {
      console.error("OG render failed", error);
      const generic = await assets.fetch(origin + "/og/noema.png");
      return new Response(generic.body, {
        status: generic.status,
        headers: { "Content-Type": "image/png", "Cache-Control": "no-store" },
      });
    }
    if (cache && ctx) ctx.waitUntil(cache.put(key, image.clone()));
  }
  if (version === page.version) return image;
  const headers = new Headers(image.headers);
  headers.set("Cache-Control", "public, max-age=300");
  return new Response(image.body, { headers });
}

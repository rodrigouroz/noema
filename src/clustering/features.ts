import { model } from "../cards/model";
import type { Card } from "../cards/card";
import { fold } from "../cards/search";
import { buildTitleFactsText, l2Normalize } from "../shadow-cluster/vectors";
import { EMBEDDING_MODEL } from "../shadow-cluster/types";
import { SYSTEM } from "./prompts";

export const QWEN = "@cf/qwen/qwen3-embedding-0.6b";
export type Client = (
  model: string,
  input: Record<string, unknown>,
) => Promise<unknown>;
export interface Article {
  id: string;
  source_id: string;
  title: string;
  summary: string;
  published_at: number;
  fetched_at: number;
  card: Card;
  ficha?: Ficha;
}
interface Ficha {
  hecho: string;
  lugar: string;
  fecha_hecho: string;
  protagonistas: string[];
  hecho_disparador: string;
}

export async function ask(
  ai: Client,
  system: string,
  user: string,
  max_tokens: number,
) {
  const result = (await ai(model, {
    messages: [
      { role: "system", content: system },
      { role: "user", content: user },
    ],
    temperature: 0,
    max_tokens,
    reasoning_effort: "none",
    chat_template_kwargs: { thinking: false },
  })) as { response?: unknown; choices?: { message: { content: string } }[] };
  const raw = result.choices?.[0]?.message.content ?? result.response;
  const obj =
    typeof raw === "string"
      ? JSON.parse(raw.match(/\{[\s\S]*?\}/)?.[0] ?? "")
      : raw;
  if (!obj || typeof obj !== "object") throw Error("Invalid H7 response");
  return obj as Record<string, unknown>;
}
const date = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "America/Argentina/Buenos_Aires",
});
export const day = (a: Article) => date.format(a.published_at);
async function extract(ai: Client, a: Article) {
  const c = a.card;
  const f = await ask(
    ai,
    SYSTEM,
    `Título: ${a.title}
Fecha de publicación: ${day(a)}
Resumen: ${a.summary}
Titular neutro: ${c.neutral_headline}
Hechos: ${c.facts.slice(0, 6).join(" | ")}
Entidades: ${c.entities.slice(0, 12).join(", ")}`,
    400,
  );
  if (typeof f.hecho !== "string" || !Array.isArray(f.protagonistas))
    throw Error("Invalid H7 ficha");
  return {
    hecho: f.hecho,
    protagonistas: f.protagonistas.map(String),
    lugar: String(f.lugar || ""),
    fecha_hecho: String(f.fecha_hecho || ""),
    hecho_disparador: String(f.hecho_disparador || ""),
  };
}

export function dot(a: Float32Array, b: Float32Array) {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += a[i] * b[i];
  return sum;
}
export function blend(v: Float32Array[], weights?: number[]) {
  const out = new Float32Array(v[0].length);
  v.forEach((vec, i) => {
    for (let j = 0; j < out.length; j++) out[j] += vec[j] * (weights?.[i] ?? 1);
  });
  return dot(out, out) ? l2Normalize(out) : out;
}
async function embed(ai: Client, name: string, text: string[]) {
  const { data } = (await ai(name, { text })) as { data: number[][] };
  if (
    data.length !== text.length ||
    data.some((v) => v.length !== data[0].length)
  )
    throw Error("Invalid H7 embedding shape");
  return data.map(l2Normalize);
}
export async function prepare(ai: Client, a: Article) {
  const f = a.ficha ?? (await extract(ai, a));
  const h = f.hecho || a.title;
  const [hecho, trigger, tf, nt] = await embed(ai, EMBEDDING_MODEL, [
    h,
    f.hecho_disparador || h,
    buildTitleFactsText(a.card.neutral_headline, a.card.facts),
    a.card.neutral_headline,
  ]);
  const q = await embed(ai, QWEN, [
    h.slice(0, 500),
    `${a.title}. ${a.summary.slice(0, 300)}`.slice(0, 600),
  ]);
  return features(
    a,
    f,
    blend([hecho, tf, nt], [0.45, 0.4, 0.15]),
    blend(q, [0.6, 0.4]),
    hecho,
    f.hecho_disparador ? trigger : new Float32Array(trigger.length),
  );
}
const generic = new Set(
  "gobierno|gobierno nacional|argentina|nacion|pais|estado|republica argentina|buenos aires|ciudad de buenos aires|caba|milei|javier milei|casa rosada|congreso".split(
    "|",
  ),
);
const context = new Set(
  "congreso nacional|presidente|oficialismo|estado nacional|poder ejecutivo|poder ejecutivo nacional|estados unidos|eeuu|ee uu|trump|donald trump".split(
    "|",
  ),
);
const norm = (s: string) =>
  fold(s)
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
function ubiquitous(name: string) {
  name = name.replace(/^(el|la|los) /, "");
  return (
    generic.has(name) ||
    context.has(name) ||
    /\b(gobierno de|presidente|milei|trump)\b/.test(name)
  );
}
const stop = new Set(
  "nacional javier donald casa rosada buenos aires poder ejecutivo estados unidos para como tras sobre entre desde este esta ante pero cuando donde quien cual esto estas estos".split(
    " ",
  ),
);
export function features(
  a: Article,
  f: Ficha,
  bge: Float32Array,
  qwen: Float32Array,
  h: Float32Array,
  d: Float32Array,
) {
  // Equal weights on unit vectors, normalized again after concatenation.
  const combined = new Float32Array(bge.length + qwen.length);
  combined.set(bge);
  combined.set(qwen, bge.length);
  const v = l2Normalize(combined);
  // Broad retrieval cues can rank candidates but cannot corroborate a join.
  const cues = new Set<string>(),
    entities = new Set<string>();
  for (const p of f.protagonistas.map(norm)) {
    if (p.length < 3 || generic.has(p)) continue;
    const parts = p.split(" ").filter((x) => x.length >= 4);
    const names = parts.length >= 2 ? [p, parts.at(-1)!] : [p];
    for (const name of names) {
      cues.add(name);
      if (!ubiquitous(p) && !ubiquitous(name)) entities.add(name);
    }
  }
  const loc = norm(f.lugar);
  if (loc.length >= 3 && !generic.has(loc)) {
    cues.add("loc:" + loc);
    if (!ubiquitous(loc)) entities.add("loc:" + loc);
  }
  const words = norm([a.title, a.summary, ...a.card.facts].join(" ")).split(
    " ",
  );
  const shingles = new Set<string>();
  for (let i = 0; i < Math.max(1, words.length - 4); i++)
    shingles.add(words.slice(i, i + 5).join(" "));
  shingles.delete("");
  const density =
    1.5 *
      [f.hecho, f.lugar, f.fecha_hecho, f.hecho_disparador].filter(Boolean)
        .length +
    0.5 *
      (Math.min(f.protagonistas.length, 5) + Math.min(a.card.facts.length, 6));
  const raw = [a.title, f.hecho, ...f.protagonistas]
    .join(" ")
    .toLowerCase()
    .replace(/[áéíóúü]/g, (x) => fold(x));
  const tokens = new Set(
    (raw.match(/[a-z0-9]{4,}/g) ?? []).filter(
      (x) => !stop.has(x) && !ubiquitous(x),
    ),
  );
  const profile =
    /\b(qui[eé]n es|qui[eé]n era|las claves|los \w+ factores|por qu[eé]|c[oó]mo funciona|qu[eé] se sabe|qu[eé] es el|qu[eé] es la|perfil)\b/i.test(
      a.title,
    );
  return {
    ...a,
    ficha: f,
    bge,
    qwen,
    v,
    h,
    d,
    cues,
    entities,
    shingles,
    density,
    tokens,
    profile,
  };
}
export type Note = ReturnType<typeof features>;
export function brief(n: Note, short = false) {
  const f = n.ficha;
  return `Medio: ${n.source_id} | Fecha pub: ${day(n)} | ${short ? "" : "Fecha hecho: " + (f.fecha_hecho || "-") + " | "}Lugar: ${f.lugar || "-"}
Titular: ${n.title}
Hecho: ${f.hecho || "-"}
${short ? "" : "Protagonistas: " + (f.protagonistas.slice(0, 5).join(", ") || "-") + "\n"}Disparador: ${f.hecho_disparador || "-"}`;
}

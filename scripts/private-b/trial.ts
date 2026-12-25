import { z } from "zod";
import { catalog, publicUrl, articleUrl } from "./catalog";
import { suspicious } from "./article";
import { evidence } from "./evidence";
import { evaluate, type Mode } from "./review";
import { type GenerateB } from "./structured";
import { hash } from "./transport";
import { EDITORIAL } from "../../src/prompts/neutral-synthesis";

const hex = z.string().regex(/^[a-f0-9]{64}$/);
const entry = z.object({
  id: z.string().min(1).max(150),
  source_id: z.string().min(1).max(60),
  name: z.string().min(1).max(90),
  title: z.string().min(1).max(1500),
  url: z.string().min(1).max(2048),
  description: z.string().max(1500).nullable().optional(),
  published_at: z.number().int().nonnegative().nullable(),
  excerpt: z.string().max(1500),
});
const expansion = z.object({
  note: z.number().int().positive(),
  url: z.string(),
  method: z.string().max(50),
  bodyHash: hex,
  fetched: z.iso.datetime(),
  published: z.iso.datetime().nullable(),
  updated: z.iso.datetime().nullable(),
  wire: z.string().max(48).nullable(),
  fragments: z
    .array(
      z.object({
        text: z.string().min(1).max(440),
        start: z.number().int().nonnegative(),
        end: z.number().int().positive(),
        hash: hex,
      }),
    )
    .min(1)
    .max(6),
});
export const fixture = z.object({
  id: z.string().regex(/^[A-Za-z0-9_-]{1,48}$/),
  cutoff: z.number().int().positive(),
  articles: z.array(entry).min(1).max(12),
  extra: z.array(expansion).max(12).default([]),
  additional: z.array(entry).max(12).default([]),
  supplement: z.array(expansion).max(12).default([]),
});
export type Fixture = z.infer<typeof fixture>;
export const arms = ["rss", "expanded", "media"] as const;
export type Arm = (typeof arms)[number];
export const trialConfig = {
  version: "B-sources-1",
  model: EDITORIAL.extractor,
  temperature: 0,
  reasoning_effort: "none",
  timeLimit: 210000,
  callMs: EDITORIAL.callMs,
};
export function material(input: Fixture, arm: Arm) {
  const source = fixture.parse(input);
  const { articles, additional, extra, supplement, cutoff } = source;
  const all = [...articles, ...additional];
  if (
    !arms.includes(arm) ||
    all.length > 12 ||
    new Set(all.map((a) => a.url)).size !== all.length
  )
    throw Error("Invalid trial group");
  for (const a of all) {
    publicUrl(a.url, a.source_id);
    if (
      !catalog.some(
        (c) =>
          c.id === a.source_id &&
          c.name === a.name &&
          !["primary", "discovery", "verification"].includes(c.kind),
      ) ||
      (a.published_at !== null && a.published_at > cutoff)
    )
      throw Error("Invalid media source or date");
  }
  for (const e of [...extra, ...supplement]) {
    const base = all[e.note - 1];
    if (
      !base ||
      e.url !== base.url ||
      extra.includes(e) !== e.note <= articles.length ||
      [e.published, e.updated].some((d) => d && Date.parse(d) > cutoff)
    )
      throw Error("Invalid provenance");
    articleUrl(e.url, base.source_id);
  }
  const ev = evidence(
    articles,
    arm === "rss" ? [] : extra,
    arm === "media" ? additional : [],
    arm === "media" ? supplement : [],
  );
  if (ev.passages.some((p) => suspicious(p.text)))
    throw Error("Suspicious passage");
  return ev;
}
export function fingerprint(input: Fixture, arm: Arm) {
  const ev = material(input, arm);
  return hash(
    JSON.stringify([ev.notes, ev.articles.map((a) => [a.id, a.url, a.name])]),
  );
}
export async function trial(
  input: Fixture,
  arm: Arm,
  run: GenerateB,
  mode: Mode = "current",
) {
  const start = Date.now();
  const ev = material(input, arm);
  const result = await evaluate(ev, run, mode);
  return { result, ms: Date.now() - start };
}

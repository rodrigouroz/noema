import type { ArticleCard } from "./card";
import { coverageNoise, groupFacts } from "./facts";
import { syndicationRoots } from "../shadow-cluster/metrics";
import { QUANTIZED_VEC_BYTES } from "../shadow-cluster/types";
import { unpackFactVectors } from "../shadow-cluster/vectors";

export type Member = {
  note: ArticleCard;
  copy: boolean;
  source: string;
  summary: string;
  original: Uint8Array;
  vectors: Uint8Array;
};
export type Fact = {
  text: string;
  outlets: string[];
  first_seen_at: number;
  primary: boolean;
};
type Outlet = {
  name: string;
  url: string;
  first_seen_at: number;
  copies: string[];
};
export type Story = {
  kind: "story";
  id: string;
  published_at: number;
  content_type: ArticleCard["content_type"];
  primary: ArticleCard;
  confirmed: Fact[];
  single: Fact[];
  outlets: Outlet[];
  statements: { text: string; outlet: string }[];
};

// The stored copy bit is authoritative. Reconstruct the component only to
// attach the republication to its source (the schema stores no parent ID).
export function assemble(
  id: string,
  members: Member[],
  updated: number,
): Story | ArticleCard {
  const primary = members.find((m) => m.note.published_at === updated)!.note;
  const outlets = new Map<string, Outlet>();
  for (const { note, copy } of members) {
    if (!copy && !outlets.has(note.outlet))
      outlets.set(note.outlet, {
        name: note.outlet,
        url: note.source_url,
        first_seen_at: note.published_at,
        copies: [],
      });
  }
  if (outlets.size < 2) return primary;
  const roots = members.some((m) => m.copy)
    ? syndicationRoots(
        members.map((m) => ({
          card: { source_id: m.source, summary: m.summary },
          vectors: {
            vec_orig_title_summary:
              m.original.length === QUANTIZED_VEC_BYTES
                ? m.original
                : new Uint8Array(QUANTIZED_VEC_BYTES),
          },
        })),
      )
    : [];
  const evidence = members.flatMap(({ note, copy, vectors }, i) => {
    const name = note.outlet;
    const origin =
      outlets.get(name) ?? outlets.get(members[roots[i]]?.note.outlet);
    if (copy && origin && origin.name !== name && !origin.copies.includes(name))
      origin.copies.push(name);
    const packed =
      vectors.length === note.facts.length * QUANTIZED_VEC_BYTES
        ? unpackFactVectors(vectors, note.facts.length)
        : [];
    return note.facts.map((text, k) => ({
      text,
      id: note.id,
      vector: packed[k],
      outlet: origin?.name,
      at: note.published_at,
    }));
  });
  const confirmed: Fact[] = [],
    single: Fact[] = [];
  // When only compound wording exists, display that bullet once with
  // the smaller corroboration count, never a union of both source lists.
  const unique = new Map<string, Fact>();
  for (const { text, items } of groupFacts(evidence)) {
    const names = [
      ...new Set(items.flatMap((i) => (i.outlet ? [i.outlet] : []))),
    ];
    if (!names.length) continue;
    const fact = {
      text,
      outlets: names,
      primary: items.some((i) => i.id === primary.id),
      first_seen_at: items[0].at,
    };
    const previous = unique.get(text);
    if (!previous || previous.outlets.length > names.length)
      unique.set(text, fact);
  }
  for (const fact of unique.values()) {
    if (fact.outlets.length >= 2) confirmed.push(fact);
    else single.push(fact);
  }
  confirmed.sort(
    (a, b) =>
      b.outlets.length - a.outlets.length || a.first_seen_at - b.first_seen_at,
  );
  single.sort((a, b) => b.first_seen_at - a.first_seen_at);
  return {
    kind: "story",
    id,
    published_at: updated,
    content_type: primary.content_type,
    primary: {
      ...primary,
      facts: primary.facts.filter((f) => !coverageNoise(f)),
    },
    outlets: [...outlets.values()],
    confirmed,
    single,
    statements: members.flatMap(({ note }) =>
      note.attributions.map((text) => ({ text, outlet: note.outlet })),
    ),
  };
}

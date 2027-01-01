import { toUint8Array } from "../shadow-cluster/vectors";
import type { Card } from "../cards/card";
import { features, type Article } from "./features";
import { type Evento, type Member, type reconcile } from "./h7v3";

export const columns =
  "a.id,a.source_id,a.title,coalesce(a.description,a.excerpt,'') summary,a.published_at,a.fetched_at,c.card";
export const source = "articles a JOIN article_cards c ON c.article_id=a.id";
export type Row = Omit<Article, "card"> & { card: string | Card };
export function article(r: Row): Article {
  const { id, title, source_id, summary, published_at, fetched_at } = r;
  return {
    id,
    title,
    source_id,
    summary,
    published_at,
    fetched_at,
    card: typeof r.card === "string" ? JSON.parse(r.card) : r.card,
  };
}
type Result = Awaited<ReturnType<typeof reconcile>>;
type Value = string | number | null | Uint8Array;
type Write = { sql: string; values: Value[] };

function upsert(table: string, row: Record<string, Value>): Write {
  const [id, ...cols] = Object.keys(row);
  const updates = cols.filter((c) => c !== "created_at");
  return {
    sql: `INSERT INTO ${table} (${[id, ...cols]}) VALUES (${Object.keys(row).map(() => "?")}) ON CONFLICT(${id}) DO UPDATE SET ${updates.map((c) => c + "=excluded." + c)}`,
    values: Object.values(row),
  };
}

export function rank(outlets: number, time: number, now: number) {
  return outlets * Math.pow(0.5, (now - time) / 86400000);
}
function embedding(m: Member) {
  // Pack BGE blend, hecho and disparador in equal-sized Float32 lanes.
  const bge = new Float32Array(m.bge.length * 3);
  bge.set(m.bge);
  bge.set(m.h, m.bge.length);
  bge.set(m.d, 2 * m.bge.length);
  return upsert("article_h7_embeddings", {
    article_id: m.id,
    bge_vec: new Uint8Array(bge.buffer),
    qwen_vec: new Uint8Array(m.qwen.buffer),
    ficha: JSON.stringify(m.ficha),
    created_at: m.assigned_at,
  });
}
export function* writes(
  result: Result,
  now: number,
  prior: Evento[] = [],
): Generator<Write> {
  const before = new Map(prior.map((g) => [g.id, g]));
  const known = new Map(
    prior.flatMap((g) => g.members.map((m) => [m.id, g] as const)),
  );
  const changed = new Set<string>();
  const topics = new Map<string, Result["groups"]>();
  for (const g of result.groups) {
    const old = before.get(g.id);
    if (
      !old ||
      old.members.length !== g.members.length ||
      old.tema.id !== g.tema.id ||
      old.tema.title !== g.tema.title ||
      old.tema.title_source_events !== g.tema.title_source_events
    )
      changed.add(g.tema.id);
    const list = topics.get(g.tema.id) ?? [];
    list.push(g);
    topics.set(g.tema.id, list);
  }
  const dates = { created_at: now, updated_at: now };
  for (const [id, gs] of topics) {
    if (!changed.has(id)) continue;
    const hechos = gs.filter((g) => g.tipo === "hecho");
    const outlet_count = new Set(gs.flatMap((g) => [...g.sources])).size;
    const last_hecho_at = Math.max(0, ...hechos.map((g) => g.first));
    yield upsert("temas", {
      id,
      title: gs[0].tema.title,
      title_source_events: gs[0].tema.title_source_events ?? 0,
      first_published_at: Math.min(...gs.map((g) => g.first)),
      last_published_at: Math.max(...gs.map((g) => g.last)),
      last_hecho_at,
      hecho_count: hechos.length,
      para_entender_count: gs.length - hechos.length,
      outlet_count,
      rank_score: rank(outlet_count, last_hecho_at, now),
      ...dates,
    });
  }
  for (const g of result.groups) {
    if (!changed.has(g.tema.id)) continue;
    const tema_id = g.tema.id,
      tipo = g.tipo;
    const old = before.get(g.id);
    if (old?.members.length === g.members.length && old.tema.id === tema_id)
      continue;
    yield upsert("eventos", {
      id: g.id,
      tema_id,
      tipo,
      title: g.med.card.neutral_headline,
      medoid_article_id: g.med.id,
      first_published_at: g.first,
      last_published_at: g.last,
      outlet_count: g.sources.size,
      card_count: g.members.length,
      ...dates,
    });
    for (const m of g.members) {
      const prev = known.get(m.id);
      if (prev?.id === g.id && prev.tema.id === tema_id) continue;
      if (!prev) yield embedding(m);
      yield upsert("evento_members", {
        article_id: m.id,
        evento_id: g.id,
        tema_id,
        tipo,
        assigned_by: m.assigned_by,
        sim_score: m.sim_score,
        assigned_at: m.assigned_at,
      });
    }
  }
  for (const [table, merges] of [
    ["eventos", result.mergedEvents],
    ["temas", result.mergedTemas],
  ] as const) {
    for (const [id, target] of merges) {
      let dest = target;
      while (merges.has(dest)) dest = merges.get(dest)!;
      yield {
        sql: `UPDATE ${table} SET status='merged',merged_into=?,updated_at=? WHERE id=?`,
        values: [dest, now, id],
      };
    }
  }
}

type Stored = Row &
  Pick<Member, "assigned_at" | "assigned_by" | "sim_score"> & {
    evento_id: string;
    tema_id: string;
    name: string;
    title_source_events: number;
    tipo: Evento["tipo"];
    json: string;
    bge: unknown;
    qwen: unknown;
  };
function unpack(blob: unknown) {
  const bytes = toUint8Array(blob);
  return new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4);
}
export async function restore(db: D1Database, since: number) {
  const groups = new Map<string, Evento>();
  // Include entire active temas, even when some members predate the window.
  let cursor = "";
  for (;;) {
    const { results } = await db
      .prepare(
        `SELECT ${columns},m.evento_id,m.tema_id,m.tipo,m.assigned_at,m.assigned_by,m.sim_score,t.title name,t.title_source_events,
 v.ficha json,v.bge_vec bge,v.qwen_vec qwen FROM ${source}
 JOIN evento_members m ON m.article_id=a.id JOIN temas t ON m.tema_id=t.id
 JOIN article_h7_embeddings v ON v.article_id=a.id
 WHERE a.id>? AND t.status='active' AND t.id IN (SELECT em.tema_id FROM evento_members em JOIN articles ar ON ar.id=em.article_id WHERE ar.fetched_at>=?)
 ORDER BY a.id LIMIT 40`,
      )
      .bind(cursor, since)
      .all<Stored>();
    for (const r of results) {
      cursor = r.id;
      const g = groups.get(r.evento_id) ?? {
        id: r.evento_id,
        tema: {
          id: r.tema_id,
          title: r.name,
          title_source_events: r.title_source_events,
        },
        tipo: r.tipo,
        members: [] as Member[],
      };
      const b = unpack(r.bge),
        size = b.length / 3;
      const n = features(
        article(r),
        JSON.parse(r.json),
        b.subarray(0, size),
        unpack(r.qwen),
        b.subarray(size, size * 2),
        b.subarray(size * 2),
      );
      g.members.push({
        ...n,
        assigned_at: r.assigned_at,
        assigned_by: r.assigned_by,
        sim_score: r.sim_score,
      });
      groups.set(g.id, g);
    }
    if (results.length < 40) break;
  }
  for (const g of groups.values())
    g.members.sort((a, b) => a.fetched_at - b.fetched_at);
  return [...groups.values()].sort(
    (a, b) => a.members[0].fetched_at - b.members[0].fetched_at,
  );
}

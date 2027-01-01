import { isServicio } from "../cards/servicio";
import {
  ask,
  blend,
  brief,
  dot,
  prepare,
  type Article,
  type Client,
  type Note,
} from "./features";
import { SYS_ATTACH, SYS_RECON, SYS_TEMA } from "./prompts";

const hour = 3600000;
export type Tipo = "hecho" | "para_entender";
export interface Member extends Note {
  assigned_by: string;
  sim_score: number | null;
  assigned_at: number;
}
export interface Tema {
  id: string;
  title: string;
}
export interface Evento {
  id: string;
  tema: Tema;
  tipo: Tipo;
  members: Member[];
}
const shared = (a: Set<string>, b: Set<string>) =>
  [...a].filter((x) => b.has(x));
const union = (sets: Set<string>[]) => new Set(sets.flatMap((s) => [...s]));
const byTime = (a: Article, b: Article) =>
  a.fetched_at - b.fetched_at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

export function summarize(e: Evento) {
  const ms = e.members;
  // Singleton events dominate the stream. Reuse their normalized vectors.
  const single = ms.length === 1;
  const center = single ? ms[0].v : blend(ms.map((m) => m.v));
  const score = (m: Member) => m.density + 4 * dot(m.v, center);
  const med = ms.reduce((a, b) => (score(b) > score(a) ? b : a));
  return {
    ...e,
    med,
    center,
    v: single ? med.v : blend([med.v, center]),
    h: single ? med.h : blend(ms.map((m) => m.h)),
    d: single ? med.d : blend(ms.map((m) => m.d)),
    latest: Math.max(...ms.map((m) => m.fetched_at)),
    first: Math.min(...ms.map((m) => m.published_at)),
    last: Math.max(...ms.map((m) => m.published_at)),
    sources: new Set(ms.map((m) => m.source_id)),
    entities: union(ms.map((m) => m.entities)),
    profile: ms.filter((m) => m.profile).length >= ms.length / 2,
  };
}
type Group = ReturnType<typeof summarize>;
const asym = (a: Group, b: Group | Note) =>
  Math.max(dot(a.d, b.d), dot(a.h, b.d), dot(a.d, b.h));
const overlap = (a: Group, b: Group) =>
  shared(a.sources, b.sources).length /
  Math.min(a.sources.size, b.sources.size);
export const veto = (a: Set<string>, b: Set<string>) =>
  a.size >= 3 && b.size >= 3 && shared(a, b).length >= 2;
const complete = (a: Group, ms: Note[]) =>
  a.members.every((x) => ms.every((y) => dot(x.v, y.v) >= 0.72));

function candidate(g: Group, i: number, n: Note) {
  const outlets = [...g.sources].sort().slice(0, 4).join(",");
  const tag = g.sources.has(n.source_id) ? " [MISMO MEDIO]" : "";
  const description = brief(g.med);
  return `[#${i + 1}] (${g.members.length} notas, medios: ${outlets}${tag})\n  ${description.slice(description.indexOf("Fecha pub:")).replaceAll("\n", "\n  ")}`;
}
function wire(n: Note, g: Group) {
  return g.members.some((m) => {
    const k = shared(n.shingles, m.shingles).length;
    return k > 0 && k / (n.shingles.size + m.shingles.size - k) >= 0.28;
  });
}
function frequencies(sets: Set<string>[]) {
  const df = new Map<string, number>();
  for (const s of sets) for (const x of s) df.set(x, (df.get(x) ?? 0) + 1);
  return df;
}
function anchor(n: Note) {
  const title = (
    n.ficha.hecho_disparador ||
    n.ficha.hecho ||
    n.card.neutral_headline
  )
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\.$/, "");
  return title.charAt(0).toUpperCase() + title.slice(1);
}

export async function online(
  ai: Client,
  articles: Article[],
  prior: Evento[] = [],
  now = Date.now(),
) {
  const groups = prior.map(summarize);
  const existing = prior.flatMap((e) => e.members);
  const seen = new Set(existing.map((m) => m.id));
  const df = frequencies(existing.map((m) => m.entities));
  for (const a of [...articles].sort(byTime)) {
    if (
      seen.has(a.id) ||
      isServicio(a.title) ||
      a.card.content_type === "evergreen"
    )
      continue;
    const n = await prepare(ai, a);
    seen.add(n.id);
    for (const x of n.entities) df.set(x, (df.get(x) ?? 0) + 1);
    const weight = (xs: string[]) =>
      xs.reduce(
        (sum, x) =>
          sum +
          Math.log((Math.max(10, seen.size) + 1) / (1 + (df.get(x) ?? 0))),
        0,
      );
    const candidates = [];
    let tipo: Tipo =
      n.profile || n.card.content_type === "opinion"
        ? "para_entender"
        : "hecho";
    let target: Group | undefined,
      tema: Tema | undefined,
      sim: number | null = null,
      method = "seed";
    for (const [i, g] of groups.entries()) {
      const dt = Math.abs(n.fetched_at - g.latest);
      if (dt > 72 * hour) continue;
      const sm = dot(g.v, n.v);
      if (
        dt <= 36 * hour &&
        sm >= 0.6 &&
        g.profile === n.profile &&
        wire(n, g)
      ) {
        target = g;
        tipo = g.tipo;
        method = "wire";
        sim = sm;
        break;
      }
      const sa = asym(g, n);
      const common = shared(n.entities, g.entities);
      const se = common.length
        ? weight(common) / weight([...union([n.entities, g.entities])]) || 0
        : 0;
      if (sm >= 0.63 || sa >= 0.72 || (se >= 0.3 && sm >= 0.55))
        candidates.push({
          g,
          i,
          sm,
          sa,
          score: Math.max(sm, 0.94 * sa) + 0.12 * se,
        });
    }
    if (!target && candidates.length) {
      const top = candidates
        .sort(
          (a, b) =>
            b.score - a.score || b.sm - a.sm || b.sa - a.sa || b.i - a.i,
        )
        .slice(0, 6);
      const user = [
        "NOTA NUEVA:",
        brief(n),
        "",
        "EVENTOS EXISTENTES CANDIDATOS:",
        ...top.map(({ g }, i) => candidate(g, i, n)),
      ].join("\n");
      const ans = await ask(ai, SYS_ATTACH, user, 220);
      if (ans.tipo === "para_entender" || ans.tipo === "hecho") tipo = ans.tipo;
      const pick = (k: unknown) =>
        typeof k === "number" && Number.isInteger(k) ? top[k - 1] : undefined;
      const event = pick(ans.evento),
        match = event ?? pick(ans.tema);
      if (match) {
        const { g, sm } = match;
        tema = g.tema;
        sim = sm;
        method = "tema";
        if (
          event &&
          g.tipo === tipo &&
          (!g.sources.has(n.source_id) || sm >= 0.88) &&
          complete(g, [n])
        ) {
          target = g;
          method = "evento";
        }
      }
    }
    const member = {
      ...n,
      assigned_at: now,
      assigned_by: method,
      sim_score: sim,
    };
    if (target)
      groups[groups.indexOf(target)] = summarize({
        ...target,
        members: [...target.members, member],
      });
    else
      groups.push(
        summarize({
          id: "h7e_" + n.id,
          tema: tema ?? { id: "h7t_" + n.id, title: anchor(n) },
          tipo,
          members: [member],
        }),
      );
  }
  return groups;
}

function comparison(a: Group, b: Group, x = a.med, y = b.med) {
  return `EVENTO A (${a.members.length} notas):\n${brief(x)}\n\nEVENTO B (${b.members.length} notas):\n${brief(y)}`;
}
const alternate = (g: Group) =>
  g.members
    .filter((m) => m.source_id !== g.med.source_id)
    .sort((a, b) => b.density - a.density)[0];

export async function reconcile(ai: Client, events: Evento[]) {
  const active = new Map(events.map((e) => [e.id, summarize(e)]));
  const mergedEvents = new Map<string, string>(),
    mergedTemas = new Map<string, string>();
  function root(id: string) {
    while (mergedEvents.has(id)) id = mergedEvents.get(id)!;
    return active.get(id)!;
  }
  function joinTema(to: Tema, from: Tema) {
    if (to.id === from.id) return;
    mergedTemas.set(from.id, to.id);
    for (const g of active.values()) if (g.tema.id === from.id) g.tema = to;
  }
  function join(a: Group, b: Group) {
    joinTema(a.tema, b.tema);
    active.set(a.id, summarize({ ...a, members: a.members.concat(b.members) }));
    active.delete(b.id);
    mergedEvents.set(b.id, a.id);
  }
  async function vote(user: string) {
    const answer = await ask(ai, SYS_RECON, user, 150);
    return String(answer.rel).trim().toUpperCase();
  }
  // Freeze candidate order per pass. Always re-check guards on live components.
  for (const intra of [false, true]) {
    const gs = [...active.values()],
      pairs = [];
    for (let i = 0; i < gs.length; i++)
      for (let j = i + 1; j < gs.length; j++) {
        const a = gs[i],
          b = gs[j],
          dt = Math.abs(a.latest - b.latest);
        if (dt > 72 * hour) continue;
        if (intra) {
          if (
            dt > 36 * hour ||
            a.tema.id !== b.tema.id ||
            a.tipo !== b.tipo ||
            a.profile !== b.profile ||
            veto(a.sources, b.sources)
          )
            continue;
          const sm = dot(a.center, b.center);
          if (sm < 0.72) continue;
          let bridge = -1;
          for (const x of a.members)
            for (const y of b.members) bridge = Math.max(bridge, dot(x.v, y.v));
          if (
            sm >= 0.75 ||
            (bridge >= 0.78 && shared(a.entities, b.entities).length)
          )
            pairs.push({ i, j, score: sm, bridge, event: true });
        } else {
          const sm = dot(a.v, b.v),
            sa = asym(a, b);
          const event = dt <= 36 * hour && sm >= 0.8 && overlap(a, b) < 0.35;
          if (event || (a.tema.id !== b.tema.id && (sa >= 0.76 || sm >= 0.74)))
            pairs.push({ i, j, score: Math.max(sm, sa), bridge: 0, event });
        }
      }
    const checked = new Set<string>();
    for (const { i, j, event } of pairs.sort(
      (a, b) =>
        b.score - a.score || b.bridge - a.bridge || b.i - a.i || b.j - a.j,
    )) {
      const x = gs[i],
        y = gs[j],
        a = root(x.id),
        b = root(y.id);
      if (a === b) continue;
      const eligible = event && a.tipo === b.tipo && complete(a, b.members);
      if (intra) {
        if (!eligible || veto(a.sources, b.sources) || a.profile !== b.profile)
          continue;
        if ((await vote(comparison(a, b))) !== "E") continue;
        const alt = alternate(a),
          other = alt ? undefined : alternate(b);
        if (
          (alt || other) &&
          (await vote(comparison(a, b, alt, other))) !== "E"
        )
          continue;
        join(a, b);
      } else {
        const want = eligible && overlap(a, b) < 0.35;
        if (!want) {
          const key = JSON.stringify([a.tema.id, b.tema.id].sort());
          if (a.tema.id === b.tema.id || checked.has(key)) continue;
          checked.add(key);
        }
        const common = shared(x.sources, y.sources).sort().slice(0, 3);
        const rel = await vote(
          comparison(x, y) +
            (common.length
              ? `\nNota: comparten medios (${common.join(", ")}).`
              : ""),
        );
        if (rel === "E" && want) join(a, b);
        else if (rel === "E" || rel === "T") joinTema(a.tema, b.tema);
      }
    }
  }
  await lexical(ai, [...active.values()], joinTema);
  return { groups: [...active.values()], mergedEvents, mergedTemas };
}

async function lexical(
  ai: Client,
  groups: Group[],
  join: (to: Tema, from: Tema) => void,
) {
  const notes = groups.flatMap((g) => g.members),
    df = frequencies(notes.map((m) => m.tokens));
  const themes = new Map<
    string,
    { tema: Tema; ms: Member[]; words: Set<string> }
  >();
  for (const { tema, members } of groups) {
    const t = themes.get(tema.id) ?? { tema, ms: [], words: new Set<string>() };
    t.ms.push(...members);
    for (const m of members)
      for (const w of m.tokens) if (df.get(w)! <= 8) t.words.add(w);
    themes.set(tema.id, t);
  }
  const small = [...themes.values()]
    .filter((t) => t.ms.length <= 3)
    .sort(
      (a, b) => a.ms.length - b.ms.length || a.tema.id.localeCompare(b.tema.id),
    );
  for (const s of small) {
    if (s.ms.length > 3) continue;
    const matches = [];
    for (const t of themes.values()) {
      if (s === t || t.ms.length < 3) continue;
      const words = shared(s.words, t.words);
      if (
        words.length < 2 ||
        !s.ms.some((x) =>
          t.ms.some((y) => Math.abs(x.fetched_at - y.fetched_at) <= 72 * hour),
        )
      )
        continue;
      matches.push({
        t,
        words,
        score: words.reduce(
          (v, w) => v + Math.log(notes.length / df.get(w)!),
          0,
        ),
      });
    }
    for (const { t, words } of matches
      .sort(
        (a, b) => b.score - a.score || b.t.tema.id.localeCompare(a.t.tema.id),
      )
      .slice(0, 2)) {
      const count = (m: Member) => words.filter((w) => m.tokens.has(w)).length;
      const examples = [...t.ms]
        .sort((a, b) => count(b) - count(a) || byTime(a, b))
        .slice(0, 3);
      const user = `NOTA:\n${brief(s.ms.sort(byTime)[0], true)}\n\nTEMA EXISTENTE (ejemplos):\n${examples.map((m) => brief(m, true)).join("\n\n")}`;
      if ((await ask(ai, SYS_TEMA, user, 120)).mismo_tema === true) {
        join(t.tema, s.tema);
        t.ms.push(...s.ms);
        t.words = union([s.words, t.words]);
        themes.delete(s.tema.id);
        break;
      }
    }
  }
}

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
import {
  SYS_SUPPORT,
  SYS_ATTACH,
  SYS_RECON,
  SYS_TEMA,
  SYS_TITLE,
} from "./prompts";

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
  title_source_events?: number;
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
    cues: union(ms.map((m) => m.cues)),
    entities: union(ms.map((m) => m.entities)),
    profile: ms.filter((m) => m.profile).length >= ms.length / 2,
  };
}
type Group = ReturnType<typeof summarize>;
// Order independently of restore order. Prefer the seed on equal coverage.
function byCoverage(a: Group, b: Group) {
  const seed = (g: Group) => g.id === g.tema.id.replace(/^h7t_/, "h7e_");
  return (
    b.sources.size - a.sources.size ||
    Number(seed(b)) - Number(seed(a)) ||
    a.first - b.first ||
    a.id.localeCompare(b.id)
  );
}
function byTema(groups: Group[]) {
  const map = new Map<string, Group[]>();
  for (const g of groups) {
    const list = map.get(g.tema.id) ?? [];
    list.push(g);
    map.set(g.tema.id, list);
  }
  return map;
}
const asym = (a: Group | Note, b: Group | Note) =>
  Math.max(dot(a.d, b.d), dot(a.h, b.d), dot(a.d, b.h));
const overlap = (a: Group, b: Group) =>
  shared(a.sources, b.sources).length /
  Math.min(a.sources.size, b.sources.size);
export const veto = (a: Set<string>, b: Set<string>) =>
  a.size >= 3 && b.size >= 3 && shared(a, b).length >= 2;
const complete = (a: Group, ms: Note[]) =>
  a.members.every((x) => ms.every((y) => dot(x.v, y.v) >= 0.72));

// A cross-topic vote already has a strong event pair. Require evidence
// from the two live cores as well, including their triggering events.
function compatible(a: Group, b: Group) {
  const similarity = dot(a.center, b.center);
  const trigger = asym(a, b);
  return (
    similarity >= 0.4 ||
    trigger >= 0.72 ||
    (similarity >= 0.35 && trigger >= 0.55)
  );
}
function covered(ms: Member[]) {
  return ms.some((m) => m.source_id !== ms[0].source_id);
}

function hasEvidence(core: Group, other: Note | Group) {
  const reports = "members" in other ? other.members : [other];
  return (
    shared(other.entities, core.entities).some((x) => !x.startsWith("loc:")) ||
    asym(core, other) >= 0.72 ||
    core.members.some((m) => reports.some((n) => asym(m, n) >= 0.72))
  );
}

// Ask for explicit evidence only when the embeddings and extracted
// protagonists miss a potential common trigger (e.g. an acronym).
async function corroborated(
  ai: Client,
  core: Group,
  other: Note | Group,
  match?: [Group, Group],
) {
  if (hasEvidence(core, other)) return true;
  const n = "med" in other ? other.med : other;
  const evidence = (m: Note) => [
    m.title,
    m.ficha.hecho,
    m.ficha.hecho_disparador,
    ...m.card.facts.slice(0, 3),
  ];
  const pair =
    match && "members" in other
      ? [core, other].map((g, i) => ({
          nucleo: evidence(g.med),
          otrosTitulares: g.members
            .filter((m) => m !== g.med)
            .slice(0, 6)
            .map((m) => m.title),
          eventoRelacionado: match[i] === g ? undefined : evidence(match[i].med),
        }))
      : [core.med, n].sort(byTime).map(evidence);
  const answer = await ask(ai, SYS_SUPPORT, JSON.stringify(pair), 150);
  return (
    answer.confirmado === true &&
    typeof answer.nexo === "string" &&
    !!answer.nexo.trim()
  );
}

function anchored(core: Group, n: Note) {
  const similarity = dot(core.center, n.v);
  if (similarity < 0.45) return false;
  const trigger = asym(core, n);
  return (
    similarity >= 0.58 ||
    trigger >= 0.72 ||
    shared(n.entities, core.entities).some((x) => !x.startsWith("loc:")) ||
    (similarity >= 0.55 &&
      (trigger >= 0.6 ||
        shared(core.med.tokens, n.tokens).some((w) => w.length >= 6)))
  );
}

// Overlapping outlets may publish updates. Judge that path on the medoids,
// and keep a low centroid floor so a drifted cluster cannot merge.
function paraphrase(a: Group, b: Group) {
  const smaller = Math.min(a.sources.size, b.sources.size);
  if (smaller >= 3) return false;
  const floor = overlap(a, b) > 0 ? 0.8 : smaller === 1 ? 0.72 : 0.66;
  // A shared-outlet update can keep a representative medoid while an
  // outlier pulls the centroid down. Judge that path on the medoids.
  if (overlap(a, b) > 0) {
    if (dot(a.med.v, b.med.v) < floor || dot(a.center, b.center) < 0.45)
      return false;
  } else if (dot(a.center, b.center) < floor || dot(a.med.v, b.med.v) < floor)
    return false;
  return asym(a, b) >= 0.78;
}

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
  const df = frequencies(existing.map((m) => m.cues));
  for (const a of [...articles].sort(byTime)) {
    if (
      seen.has(a.id) ||
      isServicio(a.title) ||
      a.card.content_type === "evergreen"
    )
      continue;
    const n = await prepare(ai, a);
    seen.add(n.id);
    for (const x of n.cues) df.set(x, (df.get(x) ?? 0) + 1);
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
      const common = shared(n.cues, g.cues);
      const se = common.length
        ? weight(common) / weight([...union([n.cues, g.cues])]) || 0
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
        } else {
          const core = groups
            .filter((x) => x.tema.id === g.tema.id)
            .sort(byCoverage)[0];
          if (
            !anchored(core, n) ||
            (g.sources.size === 1 && !(await corroborated(ai, core, n)))
          ) {
            tema = undefined;
            method = "seed";
            sim = null;
          }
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
const nearestAlternate = (g: Group, other: Group) =>
  g.members
    .filter((m) => m.source_id !== g.med.source_id)
    .sort(
      (a, b) =>
        dot(b.v, other.med.v) - dot(a.v, other.med.v) || b.density - a.density,
    )[0];

export async function reconcile(ai: Client, events: Evento[]) {
  const active = new Map(events.map((e) => [e.id, summarize(e)]));
  const mergedEvents = new Map<string, string>(),
    mergedTemas = new Map<string, string>();
  function root(id: string) {
    while (mergedEvents.has(id)) id = mergedEvents.get(id)!;
    return active.get(id)!;
  }
  const rename = new Set<string>();
  function joinTema(to: Tema, from: Tema) {
    if (to.id === from.id) return;
    const gs = [...active.values()];
    const dest = gs.filter((g) => g.tema.id === to.id);
    const src = gs.filter((g) => g.tema.id === from.id);
    if (rename.has(from.id) || (dest.length >= 2 && src.length >= 2))
      rename.add(to.id);
    // Read live metadata even when L2 holds a frozen snapshot.
    const keep = dest.length === 1 && src.length >= 2 ? src[0] : dest[0];
    const tema = { ...keep.tema, id: to.id };
    mergedTemas.set(from.id, to.id);
    for (const g of [...dest, ...src]) g.tema = tema;
  }
  async function supported(a: Group, b: Group) {
    const live = byTema([...active.values()]);
    const left = live.get(a.tema.id)!.sort(byCoverage);
    const right = live.get(b.tema.id)!.sort(byCoverage);
    if (!compatible(left[0], right[0])) return false;
    const multi = (gs: Group[]) => covered(gs.flatMap((g) => g.members));
    // The matched events agree, but the cores of the two temas do not:
    // the match is a bridge, so multi-outlet coverage is not enough.
    const bridge =
      dot(left[0].center, right[0].center) < 0.5 &&
      dot(a.center, b.center) >= 0.72;
    if (bridge) return hasEvidence(left[0], right[0]);
    return (
      (multi(left) && multi(right)) ||
      corroborated(ai, left[0], right[0], [a, b])
    );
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
  // A rejected pair stays rejected until a merge replaces either summary.
  const judged = new Map<Group, Set<Group>>();
  async function confirmed(a: Group, b: Group) {
    if (judged.get(a)?.has(b) || judged.get(b)?.has(a)) return false;
    if (!judged.has(a)) judged.set(a, new Set());
    judged.get(a)!.add(b);
    if ((await vote(comparison(a, b))) !== "E") return false;
    const alt = alternate(a),
      other = alt ? undefined : alternate(b);
    if (!(alt || other)) return true;
    if ((await vote(comparison(a, b, alt, other))) === "E") return true;
    // The densest other outlet can be a different angle of the same fact.
    // Ask once more with the other-outlet member closest to the other event,
    // and only when the medoids themselves are already highly similar.
    if (overlap(a, b) > 0 || dot(a.med.v, b.med.v) < 0.8) return false;
    const near = alt ? nearestAlternate(a, b) : nearestAlternate(b, a);
    if (!near || near === (alt || other)) return false;
    return (await vote(comparison(a, b, alt ? near : undefined, alt ? undefined : near))) === "E";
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
        if (!(await confirmed(a, b))) continue;
        join(a, b);
      } else {
        const want =
          eligible && overlap(a, b) < 0.35 && !veto(a.sources, b.sources);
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
        else if (rel === "E" || (rel === "T" && (await supported(a, b))))
          joinTema(a.tema, b.tema);
      }
    }
  }
  await lexical(ai, [...active.values()], joinTema);
  // L2 can introduce new siblings. Compare live centroids so one noisy
  // report cannot veto a paraphrase supported by independent votes.
  for (const siblings of byTema([...active.values()]).values()) {
    for (const [i, x] of siblings.entries()) {
      if (!active.has(x.id)) continue;
      for (let j = i + 1; j < siblings.length; j++) {
        const a = active.get(x.id)!,
          b = active.get(siblings[j].id);
        if (
          !b ||
          a.tipo !== b.tipo ||
          a.profile !== b.profile ||
          Math.abs(a.latest - b.latest) > 36 * hour ||
          veto(a.sources, b.sources)
        )
          continue;
        if (paraphrase(a, b) && (await confirmed(a, b))) join(a, b);
      }
    }
  }
  const groups = [...active.values()];
  await nameStories(ai, groups, rename);
  return { groups, mergedEvents, mergedTemas };
}

async function shortTitle(ai: Client, headlines: string[]) {
  // Use a distinct cache key for the correction, so a bad cached response
  // cannot repeatedly block naming. Preserve the current title on failure.
  for (const instruction of [
    SYS_TITLE,
    SYS_TITLE + " Nombrá el tema común en TRES palabras.",
  ]) {
    const answer = await ask(ai, instruction, JSON.stringify(headlines), 100);
    if (typeof answer.title !== "string") continue;
    const title = answer.title.trim().replace(/\s+/g, " ");
    const length = title.split(" ").length;
    if (length >= 3 && length <= 8 && title.length <= 120) return title;
  }
}

async function nameStories(ai: Client, groups: Group[], rename: Set<string>) {
  for (const [id, gs] of byTema(groups)) {
    const tema = gs[0].tema;
    const previous = tema.title_source_events ?? 0;
    if (gs.length < 2 || (gs.length < 3 * previous && !rename.has(id)))
      continue;
    const early = gs
      .filter((g) => g.sources.size >= 2 && g.tipo === "hecho")
      .sort((a, b) => a.first - b.first || byCoverage(a, b))
      .slice(0, 2);
    const headlines = [...new Set([...early, ...gs.sort(byCoverage)])]
      .slice(0, 6)
      .map((g) => g.med.card.neutral_headline);
    const title = await shortTitle(ai, headlines);
    if (!title) continue;
    const named = { ...tema, title, title_source_events: gs.length };
    for (const g of gs) g.tema = named;
  }
}

async function lexical(
  ai: Client,
  groups: Group[],
  join: (to: Tema, from: Tema) => void,
) {
  const notes = groups.flatMap((g) => g.members),
    df = frequencies(notes.map((m) => m.tokens));
  // Freeze target evidence for this pass. A target cannot later become a seed.
  const themes = new Map<
    string,
    {
      tema: Tema;
      core: Group;
      ms: Member[];
      words: Set<string>;
      center: Float32Array;
      absorbed: boolean;
    }
  >();
  for (const [id, gs] of byTema(groups)) {
    const core = gs.sort(byCoverage)[0];
    const ms = gs.flatMap((g) => g.members).sort(byTime);
    const words = new Set<string>();
    for (const m of core.members)
      for (const w of m.tokens) if (df.get(w)! <= 8) words.add(w);
    themes.set(id, {
      tema: core.tema,
      core,
      ms,
      words,
      center: blend(ms.map((m) => m.v)),
      absorbed: false,
    });
  }
  const small = [...themes.values()]
    .filter((t) => t.ms.length <= 3)
    .sort(
      (a, b) => a.ms.length - b.ms.length || a.tema.id.localeCompare(b.tema.id),
    );
  for (const s of small) {
    if (s.absorbed) continue;
    const matches = [];
    for (const t of themes.values()) {
      if (s === t || t.ms.length < 3) continue;
      const words = shared(s.words, t.words);
      if (
        words.length < 2 ||
        dot(s.center, t.core.center) < 0.45 ||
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
      const examples = [
        t.core.med,
        ...t.ms
          .filter((m) => m !== t.core.med)
          .sort((a, b) => count(b) - count(a) || byTime(a, b))
          .slice(0, 2),
      ];
      const user = `NOTA:\n${brief(s.ms[0], true)}\n\nTEMA EXISTENTE (ejemplos):\n${examples.map((m) => brief(m, true)).join("\n\n")}`;
      if ((await ask(ai, SYS_TEMA, user, 120)).mismo_tema === true) {
        // L2 has no triggering pair. Treat weak multi-outlet cores as a bridge.
        const bridge =
          covered(s.ms) &&
          covered(t.ms) &&
          dot(t.core.center, s.core.center) < 0.5;
        const supported = bridge
          ? hasEvidence(t.core, s.core)
          : await corroborated(ai, t.core, s.core);
        if (!supported) continue;
        join(t.tema, s.tema);
        t.absorbed = true;
        themes.delete(s.tema.id);
        break;
      }
    }
  }
}

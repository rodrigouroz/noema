import { normalizeUrl } from "../../src/pipeline/rss";
import { normalize } from "../../src/prompts/evidence";
import { noReuse } from "./access";
import { articleUrl } from "./catalog";
import { date, type FeedArticle } from "./feeds";
import {
  ancestors,
  attr,
  document,
  hidden,
  plain,
  spaces,
  text,
  type Element,
} from "./html";
import { hash, type Snapshot } from "./transport";

type RecordJson = Record<string, unknown>;
function schema(nodes: Element[]) {
  const records: RecordJson[] = [];
  let blocked = false,
    malformed = false;
  for (const node of nodes) {
    if (
      node.tagName !== "script" ||
      !/^application\/ld\+json\b/i.test(attr(node, "type"))
    )
      continue;
    const raw = text(node, true);
    if (/["']isAccessibleForFree["']\s*:\s*["']?(?:false|0)\b/i.test(raw))
      blocked = true;
    if (raw.length > 512000) {
      malformed = true;
      continue;
    }
    try {
      const queue: unknown[] = [JSON.parse(raw)];
      let i = 0;
      while (queue.length) {
        if (++i > 20000) throw Error("Schema limit");
        const r = queue.pop();
        if (!r || typeof r !== "object") continue;
        const o = r as RecordJson;
        if (/^(?:false|0)$/i.test(String(o.isAccessibleForFree)))
          blocked = true;
        if (
          /(?:Article|BlogPosting|ReportageNewsArticle)$/i.test(
            String(o["@type"]),
          )
        )
          records.push(o);
        for (const child of Object.values(o))
          if (child && typeof child === "object") queue.push(child);
      }
    } catch {
      malformed = true;
    }
  }
  return { records, blocked, malformed };
}

function meta(nodes: Element[]) {
  const tags = new Map<string, string>();
  for (const n of nodes) {
    if (n.tagName !== "meta") continue;
    const key = (
      attr(n, "name") ||
      attr(n, "property") ||
      attr(n, "itemprop")
    ).toLowerCase();
    const v = attr(n, "content");
    if (["robots", "noema", "googlebot"].includes(key) && noReuse(v))
      throw Error("Robots meta");
    if (
      (key === "article:content_tier" && !/^(?:free|public)$/i.test(v)) ||
      (key === "isaccessibleforfree" && /^(?:false|0)$/i.test(v))
    )
      throw Error("Restricted access");
    if (key && v && !tags.has(key)) tags.set(key, v);
  }
  return tags;
}
const marker = (e: Element) =>
  [attr(e, "id"), attr(e, "class"), attr(e, "itemprop"), attr(e, "data-testid")]
    .join(" ")
    .toLowerCase();
const skip =
  /(?:^|[\s_-])(?:ads?|advert\w*|banner|publicidad|promo|read-more|sponsor\w*|related|recommended|relacionad\w*|sugerid\w*|recomendad\w*|destacad\w*|newsletter|sidebar|caption|credit|comments?|social|share|tag[s]?|breadcrumb|navegacion|menu|author|byline|copete|bajada|subtitle|footer|widget|widget\w+|embed)(?:[\s_-]|$)/i;
const wall =
  /(?:^|[\s_-])(?:paywall|pay-wall|subscription-wall|premium-only|exclusive-content|suscriptores|subscriber-only|article-gated|registration-wall|restricted-content)(?:[\s_-]|$)/i;
const gate =
  /contenido (?:exclusivo )?(?:solo |sólo )?para suscriptores|suscribite para (?:poder )?(?:seguir leyendo|leer)|para (?:continuar|seguir) leyendo.{0,35}(?:registr|suscrib)|inici[aá] sesi[oó]n para (?:seguir leyendo|leer)|alcanzaste (?:el )?l[ií]mite de (?:notas|art[ií]culos)/i;
const cta =
  /^(?:le[eé] (?:tambi[eé]n|m[aá]s|la nota)|tambi[eé]n (?:te )?puede|m[aá]s informaci[oó]n|segu[ií] (?:leyendo|las noticias)|suscribite|ingres[aá] a|registrate|descarg[aá] (?:la |nuestra )?app|sumate a |compart[ií] esta|seguinos|publicidad|mir[aá] tambi[eé]n|ver (?:m[aá]s|tambi[eé]n)|[→►+]|por [\p{L}. -]{1,70}$|foto:|noticias relacionadas|hac[eé] clic|recib[ií] (?:el|las)|esta nota (?:fue |se )|fuente:|©)/iu;
const instructions =
  /\b(?:ignore (?:all |the )?(?:previous|prior|above)|ignor[aá] (?:todas? )?(?:las? )?(?:instrucciones|indicaciones)|system (?:prompt|message)|devuelve (?:solo |un )?json|instrucciones (?:para el modelo|anteriores))\b|<\|(?:system|user|assistant)/i;
export function suspicious(s: string) {
  return (
    instructions.test(s) ||
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(
      s,
    )
  );
}

function paragraphs(nodes: Element[]) {
  const containers = new Map<Element, { priority: number; lines: string[] }>();
  for (const p of nodes) {
    if (p.tagName !== "p") continue;
    const parents = [p, ...ancestors(p)];
    if (
      parents.some(
        (t) =>
          hidden(t) ||
          ["header", "table", "address"].includes(t.tagName) ||
          skip.test(marker(t)),
      )
    )
      continue;
    const s = spaces(text(p));
    if (
      s.length < 22 ||
      cta.test(s) ||
      s.includes("https://") ||
      s.includes("http://") ||
      s.length > 6000
    )
      continue;
    const scope = parents.slice(1);
    const explicit = scope.find((a) =>
      /(?:^|\s)(?:articlebody|article[-_]+(?:body|content|text)|content-news|nota[-_]+(?:cuerpo|contenido)|cuerpo-articulo|entry-content|post-content|story-body|single__main)(?:\s|$)/i.test(
        marker(a),
      ),
    );
    const article = scope.find((a) => a.tagName === "article");
    const root = explicit ?? article ?? scope.find((a) => a.tagName === "main");
    if (!root) continue;
    if (!containers.has(root))
      containers.set(root, {
        priority: explicit ? 3 : article ? 2 : 1,
        lines: [],
      });
    containers.get(root)!.lines.push(s);
  }
  const ordered = [...containers.values()]
    .filter((x) => x.lines.length >= 2)
    .sort(
      (a, b) =>
        b.priority - a.priority ||
        b.lines.join(" ").length - a.lines.join(" ").length,
    );
  if (!ordered.length) return;
  if (
    ordered[1]?.priority === ordered[0].priority &&
    ordered[1].lines.join(" ").length * 2 >= ordered[0].lines.join(" ").length
  )
    return;
  return ordered[0];
}

const norm = (s: string) =>
  normalize(s)
    .replace(/[^\p{L}\d]+/gu, " ")
    .trim();
function sameHeadline(a: string, b: string) {
  const x = norm(a),
    y = norm(b);
  if (x && x === y) return true;
  const words = x.split(" ").filter((w) => w.length > 3);
  const other = new Set(y.split(" "));
  return (
    words.length >= 4 &&
    words.filter((w) => other.has(w)).length >= Math.ceil(words.length * 0.7)
  );
}
export function kind(source: string, url: string, section: string, type = "") {
  const signal = normalize(
    new URL(url).pathname.split("/").slice(1, -1).join(" ") +
      " " +
      section +
      " " +
      type,
  );
  if (source === "chequeado" || /factcheck|verificacion/.test(signal))
    return "verification";
  if (/opinion|editorial|columna|opinionnewsarticle/.test(signal))
    return "opinion";
  if (
    source === "cenital" ||
    /analisis|analysis|newsletter|entrevista|blogposting/.test(signal)
  )
    return "analysis";
  return "reporting";
}
export function wire(source: string, byline: string, content: string) {
  const agency = normalize(
    byline + " " + content.slice(0, 380) + " " + content.slice(-260),
  );
  if (source === "na") return "na";
  const match = agency.match(
    /(?:^|[\s,(/])(?:agencia\s+)?(noticias argentinas|reuters|associated press|afp|efe|telam|europa press|ans[a]|xinhua)(?:[\s,.):/-]|$)|\((na|ap)\)\s*[-.–—:]?/,
  );
  const key = match?.[1] ?? match?.[2];
  return key === "noticias argentinas"
    ? "na"
    : key === "associated press"
      ? "ap"
      : (key ?? null);
}
export type Identity = {
  source: string;
  url: string;
  title: string;
  published: string | null;
  section?: string;
  byline?: string;
};
export function inspect(page: Snapshot, input: Identity) {
  if (!page.body || page.status !== 200 || page.reason)
    throw Error(page.reason ?? "Missing body");
  if (noReuse(page.directives ?? "")) throw Error("X-Robots-Tag");
  const url = articleUrl(input.url, input.source);
  if (page.url !== url.href) throw Error("Wrong page");
  const { nodes, tree } = document(page.body);
  const tags = meta(nodes);
  const ld = schema(nodes);
  if (
    ld.blocked ||
    nodes.some((e) => wall.test(marker(e))) ||
    gate.test(spaces(text(tree)))
  )
    throw Error("Restricted access");
  if (
    nodes.some(
      (e) =>
        e.tagName === "link" &&
        attr(e, "rel").toLowerCase() === "canonical" &&
        normalizeUrl(new URL(attr(e, "href"), url).href) !==
          normalizeUrl(url.href),
    )
  )
    throw Error("Canonical mismatch");
  const heading = nodes.find(
    (n) => n.tagName === "h1" && ![n, ...ancestors(n)].some(hidden),
  );
  const title = heading ? spaces(text(heading)) : (tags.get("og:title") ?? "");
  if (!sameHeadline(input.title, title)) throw Error("Headline mismatch");
  const candidates = ld.records.filter(
    (r) =>
      !r.headline ||
      (typeof r.headline === "string" && sameHeadline(title, r.headline)),
  );
  const record = candidates.length === 1 ? candidates[0] : undefined;
  const published = date(
    tags.get("article:published_time") ??
      tags.get("datepublished") ??
      String(record?.datePublished ?? ""),
  );
  const updated = date(
    tags.get("article:modified_time") ??
      tags.get("datemodified") ??
      String(record?.dateModified ?? ""),
  );
  if (
    published &&
    input.published &&
    Math.abs(Date.parse(published) - Date.parse(input.published)) > 12 * 3600000
  )
    throw Error("Publication mismatch");
  const main = paragraphs(nodes);
  if (!main) throw Error("No distinct article body");
  const visible = [...new Set(main.lines)].join(" ");
  if (suspicious(visible) || suspicious(title))
    throw Error("Untrusted instructions");
  // Structured text must also be visible. Never extract a hidden or metered remainder.
  const json =
    typeof record?.articleBody === "string" ? plain(record.articleBody) : "";
  const match = json.length >= 350 && visible.includes(json);
  const useJson = match && json.length >= visible.length * 0.95;
  const body = useJson ? json : visible;
  const byline = tags.get("author") ?? input.byline ?? "";
  const complete =
    body.length >= 600 &&
    main.lines.length >= 3 &&
    /[.!?][”»"’)]?$/.test(body) &&
    !/(?:…|\.{3})[”»"’)]?$/.test(body) &&
    body.length <= 60000;
  return {
    title,
    published,
    updated,
    byline: byline.slice(0, 180),
    wire: wire(input.source, byline, body),
    method: useJson
      ? "visible+articleBody"
      : main.priority === 3
        ? "semantic"
        : main.priority === 2
          ? "article"
          : "main",
    genre: kind(
      input.source,
      url.href,
      tags.get("article:section") ?? input.section ?? "",
      String(record?.["@type"] ?? ""),
    ),
    hash: hash(body),
    length: body.length,
    paragraphs: main.lines.length,
    body: body.slice(0, 60000),
    complete,
    schema: ld.malformed
      ? "invalid"
      : !json
        ? "absent"
        : match
          ? "visible"
          : "unconfirmed",
  };
}

export function inspectFeed(row: FeedArticle, input: Identity) {
  if (
    row.url !== input.url ||
    row.source !== input.source ||
    !sameHeadline(input.title, row.title) ||
    row.field === "description" ||
    row.field === "listing"
  )
    throw Error("No matching full feed");
  const body = row.content;
  if (suspicious(body) || gate.test(body))
    throw Error("Untrusted or restricted feed");
  return {
    title: row.title,
    published: row.published,
    updated: row.updated,
    byline: row.byline,
    wire: wire(row.source, row.byline, body),
    method: row.field,
    genre: kind(row.source, row.url, row.section),
    hash: hash(body),
    length: body.length,
    paragraphs: null,
    body,
    complete:
      !row.truncated &&
      body.length >= 600 &&
      /[.!?][”»"’)]?$/.test(body) &&
      !/(?:…|\.{3})[”»"’)]?$/.test(body),
    schema: "feed",
  };
}

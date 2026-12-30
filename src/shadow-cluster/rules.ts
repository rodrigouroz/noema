import {
  DEFAULT_RULE_THRESHOLDS,
  type CardFeatures,
  type ClusterEvaluation,
  type MemberVectorData,
  type RuleThresholds,
  type ShadowCard,
} from "./types";
import { dotQuantized } from "./vectors";

const STOPWORDS = new Set(
  "del las los con por que una uno unos para como tras entre sin este esta sobre hasta desde ante sus mas hoy dia nuevo nueva martes lunes diciembre argentina gobierno pais anos fue son ser hay".split(
    " ",
  ),
);

const GENERIC_ENTITIES = new Set([
  "argentina",
  "tn",
  "x",
  "agencia noticias argentinas",
  "gobierno nacional",
]);

const WEATHER_GENERIC_ENTITIES = new Set([
  "servicio meteorologico nacional",
  "smn",
  "ministerio de defensa",
]);

const DOLLAR_SUBTYPES = ["blue", "mep", "mayorista", "oficial", "tarjeta"];

const WEATHER_RE = /\b(smn|meteorologic\w*|tormentas?|pronostico|clima)\b/;
const RATE_RE = /cotiz|precio|\$\s*\d|abre|cerro/;
const LIVE_RE =
  /\b(en vivo|minuto a minuto|ultimas noticias|resumen del dia|las noticias del dia)\b/;
const BCRA_RE = /\b(bcra|banco central)\b/;
const BCRA_REPORT_RE =
  /\b(reservas?|compras?|compro|compraron|ventas?|vendio|vendieron|jornada|rueda|dia sin|dias sin|segunda|tercera|cuarta|quinta|saldo)\b/;

const dayFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Argentina/Buenos_Aires",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/**
 * Strip accents, lowercase, and drop non-ASCII characters.
 * Matches astra/cluster.py `clean()`.
 */
export function cleanText(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\x00-\x7f]/g, "");
}

/**
 * Tokenize cleaned text into content words and numbers, dropping Spanish stopwords.
 * Matches astra/cluster.py `words()`.
 */
export function words(s: string): Set<string> {
  const matches = cleanText(s).match(/[a-z]{3,}|\d+(?:[.,]\d+)*/g) ?? [];
  const out = new Set<string>();
  for (const m of matches) {
    if (!STOPWORDS.has(m)) out.add(m);
  }
  return out;
}

/**
 * Format an epoch-ms timestamp as YYYY-MM-DD in ART (America/Argentina/Buenos_Aires, UTC-3).
 */
export function formatPublishedDay(publishedAtMs: number): string {
  return dayFormatter.format(publishedAtMs);
}

/**
 * Returns YYYY-MM-DD in ART (America/Argentina/Buenos_Aires, UTC-3).
 */
export function publishedDay(card: ShadowCard): string {
  if (card.published_day) return card.published_day;
  return formatPublishedDay(card.published_at);
}

/**
 * Extract structured rule features for a ShadowCard.
 * Matches astra/cluster.py `features()` plus BCRA daily report detection.
 */
export function extractFeatures(card: ShadowCard): CardFeatures {
  const title = cleanText(card.neutral_headline);
  const original = cleanText(card.original_title);
  const headlineTokens = words(title);
  const bodyTokens = new Set(headlineTokens);
  for (const w of words(card.facts.join(" "))) {
    bodyTokens.add(w);
  }

  const entities = new Set<string>();
  for (const raw of card.entities) {
    const cleaned = cleanText(raw);
    if (cleaned && !GENERIC_ENTITIES.has(cleaned)) {
      entities.add(cleaned);
    }
  }

  const isWeather = WEATHER_RE.test(title);
  const isRate = title.includes("dolar") && RATE_RE.test(title);
  const isLive = LIVE_RE.test(original);
  const isBcra = BCRA_RE.test(title) && BCRA_REPORT_RE.test(title);

  const dollarSubtypes = new Set<string>();
  for (const sub of DOLLAR_SUBTYPES) {
    if (headlineTokens.has(sub)) dollarSubtypes.add(sub);
  }

  return {
    headlineTokens,
    bodyTokens,
    entities,
    isWeather,
    isRate,
    isBcra,
    isLive,
    dollarSubtypes,
  };
}

function setsEqual(a: Set<string>, b: Set<string>): boolean {
  if (a.size !== b.size) return false;
  for (const x of a) if (!b.has(x)) return false;
  return true;
}

function intersectionCount(a: Set<string>, b: Set<string>): number {
  let n = 0;
  const [small, large] = a.size <= b.size ? [a, b] : [b, a];
  for (const x of small) if (large.has(x)) n++;
  return n;
}

/**
 * Exact TypeScript port of astra/cluster.py `adjust()` plus weather/BCRA date-strict vetoes.
 * Returns null on hard veto, otherwise the additive adjustment score (which may be negative).
 */
export function adjustPair(
  a: ShadowCard,
  b: ShadowCard,
  fa: CardFeatures,
  fb: CardFeatures,
): number | null {
  // Hard veto 1: live/rolling coverage mismatch
  if (fa.isLive !== fb.isLive) return null;

  const dayA = publishedDay(a);
  const dayB = publishedDay(b);

  // Hard veto 2: weather alerts (date-strict on publication day + shared non-generic place)
  if (fa.isWeather || fb.isWeather) {
    let sharedPlaces = 0;
    for (const e of fa.entities) {
      if (fb.entities.has(e) && !WEATHER_GENERIC_ENTITIES.has(e)) {
        sharedPlaces++;
      }
    }
    const maxEnt = Math.max(fa.entities.size, fb.entities.size);
    const minEnt = Math.min(fa.entities.size, fb.entities.size);
    if (
      !fa.isWeather ||
      !fb.isWeather ||
      dayA !== dayB ||
      sharedPlaces === 0 ||
      maxEnt > minEnt + 4
    ) {
      return null;
    }
  }

  // Hard veto 3: FX / dollar rate reports
  if (fa.isRate || fb.isRate) {
    if (!fa.isRate || !fb.isRate || dayA !== dayB) return null;
    if (!setsEqual(fa.dollarSubtypes, fb.dollarSubtypes)) return null;
  }

  const clash =
    a.date_precision === "day" &&
    b.date_precision === "day" &&
    a.canonical_event_date !== b.canonical_event_date;

  // Day-level canonical_event_date clash vetoes weather and FX pairs
  if (clash && (fa.isWeather || fa.isRate)) return null;

  // Hard veto 4: BCRA daily reserve/purchase/venta report date-strict rule
  if (fa.isBcra || fb.isBcra) {
    if (clash || dayA !== dayB) return null;
  }

  const support =
    (intersectionCount(fa.headlineTokens, fb.bodyTokens) +
      intersectionCount(fb.headlineTokens, fa.bodyTokens)) /
    Math.max(1, fa.headlineTokens.size + fb.headlineTokens.size);
  const sharedEntities = intersectionCount(fa.entities, fb.entities);
  return (
    0.13 * support +
    0.012 * Math.min(2, sharedEntities) -
    0.035 * (clash ? 1 : 0) -
    0.04 * (fa.isLive ? 1 : 0)
  );
}

export interface PairScoreBreakdown {
  score: number;
  base: number;
  titleFactsSim: number;
  neutralTitleSim: number;
  origTitleSummarySim: number;
  vetoed: boolean;
}

/**
 * Compute full event pair score between two cards.
 * Matches astra/cluster.py `scores(..., method='event')`.
 */
export function scorePair(
  a: MemberVectorData,
  b: MemberVectorData,
  thresholds: RuleThresholds = DEFAULT_RULE_THRESHOLDS,
): PairScoreBreakdown {
  if (a.card.content_type !== "news" || b.card.content_type !== "news") {
    return {
      score: -1,
      base: -1,
      titleFactsSim: 0,
      neutralTitleSim: 0,
      origTitleSummarySim: 0,
      vetoed: true,
    };
  }
  if (
    Math.abs(a.card.published_at - b.card.published_at) >
    thresholds.maxPublicationGapMs
  ) {
    return {
      score: -1,
      base: -1,
      titleFactsSim: 0,
      neutralTitleSim: 0,
      origTitleSummarySim: 0,
      vetoed: true,
    };
  }

  const f = dotQuantized(a.vectors.vec_title_facts, b.vectors.vec_title_facts);
  const t = dotQuantized(a.vectors.vec_neutral_title, b.vectors.vec_neutral_title);
  const r = dotQuantized(
    a.vectors.vec_orig_title_summary,
    b.vectors.vec_orig_title_summary,
  );
  const base =
    0.45 * f +
    0.3 * t +
    0.12 * r -
    thresholds.shortfallPenalty * Math.max(0, thresholds.titleFloor - t);

  if (base < thresholds.baseFloor) {
    return {
      score: -1,
      base,
      titleFactsSim: f,
      neutralTitleSim: t,
      origTitleSummarySim: r,
      vetoed: false,
    };
  }

  const adj = adjustPair(a.card, b.card, a.features, b.features);
  if (adj === null) {
    return {
      score: -1,
      base,
      titleFactsSim: f,
      neutralTitleSim: t,
      origTitleSummarySim: r,
      vetoed: true,
    };
  }

  return {
    score: base + adj,
    base,
    titleFactsSim: f,
    neutralTitleSim: t,
    origTitleSummarySim: r,
    vetoed: false,
  };
}

/**
 * Evaluate a candidate card against an existing active cluster.
 * clusterScore = 0.6 * max(links) + 0.4 * mean(links), vetoed if any link < 0.
 *
 * Note: matching astra/cluster.py `online()`, a veto is triggered when any member
 * in the cluster has a hard rule veto (adj === null) OR a link below 0 (outside window/base floor).
 */
export function scoreCluster(
  candidate: MemberVectorData,
  clusterId: string,
  members: MemberVectorData[],
  thresholds: RuleThresholds = DEFAULT_RULE_THRESHOLDS,
): ClusterEvaluation {
  if (members.length === 0 || candidate.card.content_type !== "news") {
    return {
      cluster_id: clusterId,
      score: -1,
      vetoed: true,
      best_article_id: "",
      best_pair_score: -1,
      best_neutral_sim: 0,
      best_title_facts_sim: 0,
      size: members.length,
    };
  }

  let sum = 0;
  let maxLink = -Infinity;
  let vetoed = false;
  let bestMember = members[0];
  let bestPairScore = -Infinity;
  let bestNeutralSim = -Infinity;
  let bestTitleFactsSim = -Infinity;

  for (const m of members) {
    const res = scorePair(candidate, m, thresholds);
    if (res.score < 0) {
      vetoed = true;
    }
    sum += res.score;
    if (res.score > maxLink) {
      maxLink = res.score;
    }
    if (res.score > bestPairScore) {
      bestPairScore = res.score;
      bestMember = m;
      bestNeutralSim = res.neutralTitleSim;
      bestTitleFactsSim = res.titleFactsSim;
    }
  }

  if (vetoed) {
    return {
      cluster_id: clusterId,
      score: -1,
      vetoed: true,
      best_article_id: bestMember.card.article_id,
      best_pair_score: bestPairScore,
      best_neutral_sim: bestNeutralSim,
      best_title_facts_sim: bestTitleFactsSim,
      size: members.length,
    };
  }

  const meanLink = sum / members.length;
  const clusterScore =
    thresholds.maxLinkWeight * maxLink + thresholds.meanLinkWeight * meanLink;

  return {
    cluster_id: clusterId,
    score: clusterScore,
    vetoed: false,
    best_article_id: bestMember.card.article_id,
    best_pair_score: bestPairScore,
    best_neutral_sim: bestNeutralSim,
    best_title_facts_sim: bestTitleFactsSim,
    size: members.length,
  };
}

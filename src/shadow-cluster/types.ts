export const EMBEDDING_MODEL = "@cf/baai/bge-m3";
export const EMBEDDING_DIM = 1024;
export const QUANTIZED_VEC_BYTES = 4 + EMBEDDING_DIM; // 4-byte float32 scale + 1024 int8s = 1028 bytes
export const DEFAULT_JUDGE_MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
export const DEFAULT_JUDGE_BUDGET = 280;

export type DatePrecision = "day" | "month" | "unknown";
export type ContentType = "news" | "opinion" | "evergreen";
export type AssignedBy = "singleton" | "event" | "llm_judge" | "consolidation";
export type ClusterStatus = "active" | "merged";
export type StateStatus = "pending" | "embedded" | "assigned" | "failed";

/**
 * Compact Int8+float32-scale representation of an L2-normalized vector.
 * Wire layout: [float32 LE scale (4 bytes)] [int8 values (dim bytes)].
 */
export type QuantizedVector = Uint8Array;

export interface CardVectors {
  article_id: string;
  embedding_model: string;
  vec_title_facts: QuantizedVector;
  vec_neutral_title: QuantizedVector;
  vec_orig_title_summary: QuantizedVector;
  /** Concatenated packed quantized fact vectors (fact_count * QUANTIZED_VEC_BYTES bytes). */
  fact_vectors: Uint8Array;
  fact_count: number;
}

export interface ShadowCard {
  article_id: string;
  source_id: string;
  /** Epoch milliseconds. */
  published_at: number;
  /** Epoch milliseconds. */
  fetched_at: number;
  /** YYYY-MM-DD in ART (UTC-3) for date-strict rules. */
  published_day?: string;
  content_type: ContentType;
  /** Neutral generated headline (card.neutral_headline). */
  neutral_headline: string;
  /** Original RSS headline (articles.title). */
  original_title: string;
  /** RSS description/summary excerpt (articles.description / summary). */
  summary: string;
  facts: string[];
  entities: string[];
  category: string;
  scope: string;
  canonical_event_date: string | null;
  date_precision: DatePrecision;
}

export interface CardFeatures {
  headlineTokens: Set<string>;
  bodyTokens: Set<string>;
  entities: Set<string>;
  isWeather: boolean;
  isRate: boolean;
  isBcra: boolean;
  isLive: boolean;
  dollarSubtypes: Set<string>;
}

export interface MemberVectorData {
  card: ShadowCard;
  features: CardFeatures;
  vectors: CardVectors;
}

export interface ClusterEvaluation {
  cluster_id: string;
  score: number;
  vetoed: boolean;
  best_article_id: string;
  best_pair_score: number;
  best_neutral_sim: number;
  best_title_facts_sim: number;
  size: number;
}

export interface JudgeResult {
  same_event: boolean;
  reason: string;
  model: string;
  error?: string;
}

export interface ConsolidationMerge {
  /** Surviving cluster ID (larger or older). */
  target_id: string;
  /** Absorbed cluster ID (marked status='merged', merged_into=target_id). */
  source_id: string;
  avg_score: number;
  member_ids: string[];
}

export interface MemberMetrics {
  article_id: string;
  is_syndicated_copy: boolean;
  new_facts: string[];
  new_fact_count: number;
}

export interface ClusterMetrics {
  lead_article_id: string;
  first_published_at: number;
  last_published_at: number;
  last_new_fact_at: number;
  card_count: number;
  independent_outlet_count: number;
  rank_score: number;
  members: MemberMetrics[];
}

export interface RuleThresholds {
  autoMergeThreshold: number;
  maxPublicationGapMs: number;
  baseFloor: number;
  titleFloor: number;
  shortfallPenalty: number;
  maxLinkWeight: number;
  meanLinkWeight: number;
}

export const DEFAULT_RULE_THRESHOLDS: RuleThresholds = {
  autoMergeThreshold: 0.735,
  maxPublicationGapMs: 24 * 3_600_000,
  baseFloor: 0.49,
  titleFloor: 0.74,
  shortfallPenalty: 0.6,
  maxLinkWeight: 0.6,
  meanLinkWeight: 0.4,
};

export interface GrayBandConfig {
  minClusterScore: number;
  maxClusterScore: number;
  minNeutralSim: number;
  minTitleFactsSim: number;
  maxClusterSize: number;
}

export const DEFAULT_GRAY_BAND_CONFIG: GrayBandConfig = {
  minClusterScore: 0.62,
  maxClusterScore: 0.735,
  minNeutralSim: 0.62,
  minTitleFactsSim: 0.71,
  maxClusterSize: 30,
};

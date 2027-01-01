export interface Env {
  H7_STAGE?: string;
  DB: D1Database;
  ASSETS?: Fetcher;
  NOEMA_SCOPE?: string;
  CLUSTER_MODE?: string;
  CLUSTER_JUDGE_MODEL?: string;
  CLUSTER_JUDGE_BUDGET?: string;
  AI_LIMIT_MODE?: string;
  AI?: Ai;
  VECTORIZE?: VectorizeIndex;
  JEV_API_URL?: string;
  JEV_API_KEY?: string;
  TAVILY_API_KEY?: string;
  TURNSTILE_SECRET_KEY?: string;
  VOTER_HASH_SALT?: string;
  REFRESH_TOKEN?: string;
  POSTHOG_KEY?: string;
  POSTHOG_HOST?: string;
}

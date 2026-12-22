export interface Env {
  DB: D1Database;
  NOEMA_SCOPE?: string;
  AI?: Ai;
  VECTORIZE?: VectorizeIndex;
  JEV_API_URL?: string;
  JEV_API_KEY?: string;
  TURNSTILE_SECRET_KEY?: string;
  VOTER_HASH_SALT?: string;
}

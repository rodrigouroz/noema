CREATE TABLE IF NOT EXISTS pipeline_leases (
  name TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  acquired_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS feed_state (
  feed_url TEXT PRIMARY KEY,
  source_id TEXT NOT NULL REFERENCES sources(id),
  last_success_at INTEGER NOT NULL DEFAULT 0,
  last_attempt_at INTEGER NOT NULL DEFAULT 0,
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  next_retry_at INTEGER NOT NULL DEFAULT 0,
  last_error TEXT
);


ALTER TABLE clusters ADD COLUMN synthesized_source_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE clusters ADD COLUMN synthesized_at INTEGER NOT NULL DEFAULT 0;
ALTER TABLE clusters ADD COLUMN synthesis_attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE clusters ADD COLUMN next_synthesis_at INTEGER NOT NULL DEFAULT 0;

UPDATE clusters
SET status = 'ready',
    synthesized_source_count = source_count,
    synthesized_at = updated_at
WHERE status = 'ready' OR (status = 'pending' AND prompt_version IS NOT NULL);

CREATE INDEX IF NOT EXISTS articles_pending_triage
  ON articles(source_id, published_at DESC)
  WHERE is_hard_news IS NULL;

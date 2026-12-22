-- A pending shadow row is queued with the published membership.
CREATE TABLE cluster_decisions (
  article_id TEXT PRIMARY KEY REFERENCES articles(id) ON DELETE CASCADE,
  run_id TEXT NOT NULL,
  mode TEXT NOT NULL CHECK(mode IN ('shadow','on')),
  published_id TEXT NOT NULL,
  proposed_id TEXT,
  candidates TEXT,
  outcome TEXT,
  model TEXT,
  decided_at INTEGER,
  shadow_embedding TEXT
);
CREATE INDEX decision_queue ON cluster_decisions(outcome,mode);
CREATE INDEX article_window ON articles(published_at,id) WHERE is_hard_news=1;

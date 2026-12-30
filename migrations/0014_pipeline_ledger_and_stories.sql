-- Durable D1 job ledger, guardrail rollback helper, unified AI rate limiter,
-- materialized stories table, and namespace-isolated cluster tables.
-- Compatible with wrangler d1 execute --file on populated production D1.

CREATE TABLE guardrail (
  id INTEGER PRIMARY KEY CHECK(id = 1),
  v INTEGER NOT NULL
);

CREATE TABLE pipeline_namespaces (
  namespace TEXT PRIMARY KEY,
  status TEXT NOT NULL CHECK(status IN ('building','validated','active','retired')),
  input_watermark INTEGER NOT NULL DEFAULT 0,
  built_count INTEGER NOT NULL DEFAULT 0,
  checked_count INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

INSERT OR IGNORE INTO pipeline_namespaces(namespace, status, created_at, updated_at)
VALUES('live', 'active', 0, 0);

CREATE TABLE pipeline_log_head (
  id INTEGER PRIMARY KEY CHECK(id = 1),
  article_count INTEGER NOT NULL DEFAULT 0,
  head_seq INTEGER NOT NULL DEFAULT 0
);

INSERT INTO pipeline_log_head(id, article_count, head_seq)
VALUES (1, (SELECT COUNT(*) FROM articles), (SELECT COUNT(*) FROM articles));

CREATE TRIGGER track_article_insert AFTER INSERT ON articles
BEGIN
  UPDATE pipeline_log_head
  SET article_count = article_count + 1,
      head_seq = head_seq + 1
  WHERE id = 1;
END;

CREATE TRIGGER track_article_delete AFTER DELETE ON articles
BEGIN
  UPDATE pipeline_log_head
  SET article_count = MAX(0, article_count - 1),
      head_seq = head_seq + 1
  WHERE id = 1;
END;

CREATE TABLE stage_jobs (
  namespace TEXT NOT NULL,
  stage TEXT NOT NULL,
  subject_id TEXT NOT NULL,
  input_revision TEXT NOT NULL,
  algo_version TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('pending','leased','done','skipped','dlq')),
  sort_key INTEGER NOT NULL,
  priority INTEGER NOT NULL DEFAULT 0,
  attempts INTEGER NOT NULL DEFAULT 0,
  next_retry_at INTEGER NOT NULL DEFAULT 0,
  claim_token TEXT,
  lease_until INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  output_ref TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (namespace, stage, subject_id, input_revision, algo_version)
);

CREATE INDEX stage_jobs_due
  ON stage_jobs(namespace, stage, status, next_retry_at, lease_until, priority DESC, sort_key ASC, subject_id ASC);

CREATE TABLE ai_rate_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  model TEXT NOT NULL,
  lane TEXT NOT NULL CHECK(lane IN ('live','background')),
  created_at INTEGER NOT NULL
);

CREATE INDEX ai_rate_requests_model_time
  ON ai_rate_requests(model, created_at DESC);

CREATE TABLE ai_rate_history (
  model TEXT NOT NULL,
  lane TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX ai_rate_history_time
  ON ai_rate_history(created_at DESC);

CREATE TRIGGER archive_ai_rate_request AFTER DELETE ON ai_rate_requests
BEGIN
  INSERT INTO ai_rate_history(model, lane, created_at)
  VALUES(OLD.model, OLD.lane, OLD.created_at);
END;

CREATE TABLE stories (
  namespace TEXT NOT NULL DEFAULT 'live',
  cluster_id TEXT NOT NULL,
  cluster_ver INTEGER NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('live','deleted')),
  payload_json TEXT NOT NULL CHECK(json_valid(payload_json)),
  confirmed_count INTEGER NOT NULL DEFAULT 0,
  independent_outlets INTEGER NOT NULL DEFAULT 0,
  rank_score REAL NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (namespace, cluster_id)
);

CREATE INDEX stories_feed
  ON stories(namespace, status, updated_at DESC, cluster_id ASC);

ALTER TABLE shadow_clusters ADD COLUMN cluster_ver INTEGER NOT NULL DEFAULT 0;
ALTER TABLE shadow_clusters ADD COLUMN story_dirty INTEGER NOT NULL DEFAULT 1;

CREATE TABLE namespace_clusters (
  namespace TEXT NOT NULL,
  id TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('active','merged')),
  merged_into TEXT,
  lead_article_id TEXT NOT NULL,
  first_published_at INTEGER NOT NULL,
  last_published_at INTEGER NOT NULL,
  last_new_fact_at INTEGER NOT NULL,
  card_count INTEGER NOT NULL DEFAULT 1,
  independent_outlet_count INTEGER NOT NULL DEFAULT 1,
  rank_score REAL NOT NULL DEFAULT 0,
  cluster_ver INTEGER NOT NULL DEFAULT 0,
  story_dirty INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (namespace, id),
  FOREIGN KEY (namespace, merged_into) REFERENCES namespace_clusters(namespace, id)
);

CREATE INDEX namespace_clusters_status_window
  ON namespace_clusters(namespace, status, last_published_at DESC);

CREATE TABLE namespace_cluster_members (
  namespace TEXT NOT NULL,
  article_id TEXT NOT NULL REFERENCES article_cards(article_id) ON DELETE CASCADE,
  cluster_id TEXT NOT NULL,
  assigned_by TEXT NOT NULL CHECK(assigned_by IN ('singleton','event','llm_judge','consolidation')),
  assign_score REAL,
  is_syndicated_copy INTEGER NOT NULL DEFAULT 0,
  new_facts_json TEXT NOT NULL DEFAULT '[]',
  new_fact_count INTEGER NOT NULL DEFAULT 0,
  assigned_at INTEGER NOT NULL,
  PRIMARY KEY (namespace, article_id),
  FOREIGN KEY (namespace, cluster_id) REFERENCES namespace_clusters(namespace, id)
);

CREATE INDEX namespace_cluster_members_cluster_id
  ON namespace_cluster_members(namespace, cluster_id);

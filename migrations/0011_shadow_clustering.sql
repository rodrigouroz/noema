CREATE TABLE shadow_card_vectors (
  article_id TEXT PRIMARY KEY NOT NULL REFERENCES article_cards(article_id) ON DELETE CASCADE,
  embedding_model TEXT NOT NULL,
  vec_title_facts BLOB NOT NULL,
  vec_neutral_title BLOB NOT NULL,
  vec_orig_title_summary BLOB NOT NULL,
  fact_vectors BLOB NOT NULL,
  fact_count INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE shadow_clusters (
  id TEXT PRIMARY KEY NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('active','merged')),
  merged_into TEXT REFERENCES shadow_clusters(id),
  lead_article_id TEXT NOT NULL,
  first_published_at INTEGER NOT NULL,
  last_published_at INTEGER NOT NULL,
  last_new_fact_at INTEGER NOT NULL,
  card_count INTEGER NOT NULL DEFAULT 1,
  independent_outlet_count INTEGER NOT NULL DEFAULT 1,
  rank_score REAL NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX shadow_clusters_status_window
  ON shadow_clusters(status, last_published_at DESC);

CREATE TABLE shadow_cluster_members (
  article_id TEXT PRIMARY KEY NOT NULL REFERENCES article_cards(article_id) ON DELETE CASCADE,
  cluster_id TEXT NOT NULL REFERENCES shadow_clusters(id),
  assigned_by TEXT NOT NULL CHECK(assigned_by IN ('singleton','event','llm_judge','consolidation')),
  assign_score REAL,
  is_syndicated_copy INTEGER NOT NULL DEFAULT 0,
  new_facts_json TEXT NOT NULL DEFAULT '[]',
  new_fact_count INTEGER NOT NULL DEFAULT 0,
  assigned_at INTEGER NOT NULL
);

CREATE INDEX shadow_cluster_members_cluster_id
  ON shadow_cluster_members(cluster_id);

CREATE TABLE shadow_cluster_state (
  article_id TEXT PRIMARY KEY NOT NULL REFERENCES article_cards(article_id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK(status IN ('pending','embedded','assigned','failed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  next_retry_at INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  updated_at INTEGER NOT NULL
);

CREATE INDEX shadow_cluster_state_retry
  ON shadow_cluster_state(status, next_retry_at);

CREATE TABLE shadow_judge_decisions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  article_id TEXT NOT NULL,
  candidate_cluster_id TEXT NOT NULL,
  candidate_article_id TEXT NOT NULL,
  pair_score REAL NOT NULL,
  model TEXT NOT NULL,
  same_event INTEGER NOT NULL CHECK(same_event IN (0,1)),
  reason TEXT,
  created_at INTEGER NOT NULL,
  UNIQUE(article_id, candidate_article_id)
);

CREATE INDEX shadow_judge_decisions_created_at
  ON shadow_judge_decisions(created_at DESC);

CREATE TABLE sources (
 id TEXT PRIMARY KEY, name TEXT NOT NULL, domain TEXT NOT NULL,
 feed_urls_json TEXT NOT NULL, poll_interval_minutes INTEGER NOT NULL,
 paywall_excerpt_only INTEGER NOT NULL, enabled INTEGER NOT NULL DEFAULT 1,
 updated_at INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE articles (
 id TEXT PRIMARY KEY, source_id TEXT NOT NULL REFERENCES sources(id),
 url TEXT NOT NULL, normalized_url TEXT NOT NULL, url_hash TEXT NOT NULL UNIQUE,
 title TEXT NOT NULL, description TEXT, excerpt TEXT, published_at INTEGER NOT NULL,
 fetched_at INTEGER NOT NULL, section TEXT, is_hard_news INTEGER, noise_reason TEXT, editorial_tone TEXT,
 vector_indexed INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX pending_vectors ON articles(vector_indexed,is_hard_news,published_at);
CREATE INDEX recent_articles ON articles(published_at,source_id);
CREATE TABLE clusters (
 id TEXT PRIMARY KEY, canonical_headline TEXT NOT NULL,
 shared_facts_json TEXT NOT NULL DEFAULT '[]', attributed_claims_json TEXT NOT NULL DEFAULT '[]',
 source_count INTEGER NOT NULL DEFAULT 0, votes_count INTEGER NOT NULL DEFAULT 0,
 revision INTEGER NOT NULL DEFAULT 1,
 status TEXT NOT NULL DEFAULT 'pending', prompt_version TEXT,
 first_seen_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE INDEX feed ON clusters(source_count,updated_at DESC);
CREATE INDEX recent_clusters ON clusters(first_seen_at);
CREATE TABLE cluster_articles (
 cluster_id TEXT NOT NULL REFERENCES clusters(id), article_id TEXT NOT NULL UNIQUE REFERENCES articles(id),
 headline_tone TEXT, similarity_score REAL, PRIMARY KEY(cluster_id,article_id)
);
CREATE TABLE votes (
 cluster_id TEXT NOT NULL REFERENCES clusters(id), voter_hash TEXT NOT NULL, created_at INTEGER NOT NULL,
 PRIMARY KEY(cluster_id,voter_hash)
);
CREATE TRIGGER upvote AFTER INSERT ON votes BEGIN
 UPDATE clusters SET votes_count=votes_count+1 WHERE id=NEW.cluster_id;
END;
CREATE TABLE reports (
 id TEXT PRIMARY KEY, cluster_id TEXT NOT NULL REFERENCES clusters(id),
 reason TEXT NOT NULL CHECK(reason IN ('duplicate','error','misleading')),
 details TEXT CHECK(length(details)<=500), voter_hash TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE TABLE pipeline_runs (
 id TEXT PRIMARY KEY, started_at INTEGER NOT NULL, finished_at INTEGER, status TEXT NOT NULL,
 fetched_count INTEGER DEFAULT 0, kept_count INTEGER DEFAULT 0, clustered_count INTEGER DEFAULT 0,
 synthesized_count INTEGER DEFAULT 0, estimated_neurons REAL, error_message TEXT
);
CREATE INDEX latest_run ON pipeline_runs(started_at DESC);
CREATE TABLE action_log (
 voter_hash TEXT NOT NULL, action TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE INDEX action_time ON action_log(created_at);
CREATE INDEX voter_actions ON action_log(voter_hash,action);

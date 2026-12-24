-- Closed by default. Only an explicitly enabled version may publish.
CREATE TABLE IF NOT EXISTS edition_policy (
  scope TEXT PRIMARY KEY,
  live_version TEXT,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS edition_evaluations (
  run_id TEXT NOT NULL REFERENCES pipeline_runs(id),
  cluster_id TEXT NOT NULL REFERENCES clusters(id),
  revision INTEGER NOT NULL,
  scope TEXT NOT NULL,
  version TEXT NOT NULL,
  evaluated_at INTEGER NOT NULL,
  source_count INTEGER NOT NULL CHECK(source_count>=3),
  content TEXT NOT NULL CHECK(json_valid(content)),
  PRIMARY KEY(run_id,cluster_id)
);
CREATE INDEX IF NOT EXISTS evaluations_date ON edition_evaluations(scope,version,evaluated_at);

-- Also fence an old or in-flight Worker. A rejection rolls back the entire
-- D1 batch without changing the previous public snapshot or legacy columns.
CREATE TRIGGER IF NOT EXISTS require_publication_permit
BEFORE INSERT ON story_editions
WHEN NOT EXISTS (
  SELECT 1 FROM edition_policy p WHERE p.scope=NEW.scope AND p.live_version=NEW.version
)
BEGIN
  SELECT RAISE(ABORT,'Publication paused');
END;

CREATE TRIGGER IF NOT EXISTS require_replacement_permit
BEFORE UPDATE ON story_editions
WHEN NOT EXISTS (
  SELECT 1 FROM edition_policy p WHERE p.scope=NEW.scope AND p.live_version=NEW.version
)
BEGIN
  SELECT RAISE(ABORT,'Publication paused');
END;

-- Record a manual hold against one exact edition. Keep its content and
-- audit trail intact. A later validated revision can be shown independently.
CREATE TABLE IF NOT EXISTS edition_holds (
  cluster_id TEXT NOT NULL REFERENCES clusters(id),
  scope TEXT NOT NULL,
  revision INTEGER NOT NULL,
  reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 1 AND 240),
  held_at INTEGER NOT NULL,
  released_at INTEGER,
  PRIMARY KEY (cluster_id,scope,revision)
);

CREATE VIEW IF NOT EXISTS reader_editions AS
SELECT p.* FROM public_editions p
WHERE NOT EXISTS (
  SELECT 1 FROM story_editions s JOIN edition_holds h
    ON h.cluster_id=s.cluster_id AND h.scope=s.scope AND h.revision=s.revision
  WHERE s.cluster_id=p.id AND s.scope=p.scope AND h.released_at IS NULL
);

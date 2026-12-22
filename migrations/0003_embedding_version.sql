-- 1 = missing or legacy, 2 = title + description, 3 = also regrouped.
ALTER TABLE articles ADD COLUMN embedding_version INTEGER NOT NULL DEFAULT 1;
-- Persist moved members across crashes between D1 merge and Vectorize refresh.
ALTER TABLE cluster_articles ADD COLUMN metadata_pending INTEGER NOT NULL DEFAULT 0;

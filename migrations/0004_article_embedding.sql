ALTER TABLE articles ADD COLUMN embedding TEXT;
-- Recompute and replay rows processed before D1 stored the comparison vectors.
UPDATE articles SET embedding_version=1 WHERE embedding_version IN (2,3);

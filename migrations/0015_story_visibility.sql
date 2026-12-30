-- Older snapshots cannot prove which members were visible. Leave them on fallback.
ALTER TABLE stories ADD COLUMN visible_ids TEXT;
CREATE INDEX shadow_dirty_stories ON shadow_clusters(
  (independent_outlet_count >= 2) DESC, last_new_fact_at DESC, id
) WHERE story_dirty = 1;

CREATE TABLE article_cards (
  article_id TEXT PRIMARY KEY REFERENCES articles(id) ON DELETE CASCADE,
  version TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('started','invalid','failed','ready')),
  card TEXT CHECK(card IS NULL OR json_valid(card)),
  CHECK((status='ready') = (card IS NOT NULL))
);

CREATE VIEW factual_cards AS
SELECT a.id, s.name AS outlet, a.url AS source_url, a.published_at,
       c.version, c.card,
       json_extract(c.card,'$.canonical_event_date') AS canonical_event_date,
       json_extract(c.card,'$.date_precision') AS date_precision,
       json_extract(c.card,'$.category') AS category,
       json_extract(c.card,'$.scope') AS scope,
       json_extract(c.card,'$.entities') AS entities
FROM article_cards c JOIN articles a ON a.id=c.article_id
JOIN sources s ON s.id=a.source_id WHERE c.status='ready';

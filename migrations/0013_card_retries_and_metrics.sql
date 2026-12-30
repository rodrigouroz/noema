ALTER TABLE article_cards ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE article_cards ADD COLUMN next_retry_at INTEGER NOT NULL DEFAULT 0;
ALTER TABLE article_cards ADD COLUMN started_at INTEGER NOT NULL DEFAULT 0;
ALTER TABLE article_cards ADD COLUMN claim_token TEXT;
ALTER TABLE article_cards ADD COLUMN last_error TEXT;
ALTER TABLE article_cards ADD COLUMN updated_at INTEGER NOT NULL DEFAULT 0;
CREATE INDEX article_cards_retry ON article_cards(status, next_retry_at, started_at);

CREATE TABLE card_ai_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at INTEGER NOT NULL
);
CREATE INDEX card_ai_requests_created_at ON card_ai_requests(created_at DESC);

-- Preserve exact hourly counts when pruning the two-minute reservation log.
CREATE TABLE card_ai_history (created_at INTEGER NOT NULL);
CREATE TRIGGER archive_card_request AFTER DELETE ON card_ai_requests
BEGIN
  INSERT INTO card_ai_history(created_at) VALUES(OLD.created_at);
END;

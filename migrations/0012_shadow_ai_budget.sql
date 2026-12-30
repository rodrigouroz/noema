-- Durable rolling 60-second AI request budget across all shadow clustering
-- invocations (cron, delayed, and manual) so shadow uses at most 10 Workers AI
-- requests/minute and preserves card generation capacity.
CREATE TABLE shadow_ai_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL CHECK(kind IN ('embed','judge')),
  created_at INTEGER NOT NULL
);

CREATE INDEX shadow_ai_requests_created_at
  ON shadow_ai_requests(created_at DESC);

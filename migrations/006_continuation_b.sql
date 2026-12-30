-- Additive Continuation B schema. Existing rows stay in place.

ALTER TABLE posts ADD COLUMN title TEXT NOT NULL DEFAULT '';
ALTER TABLE posts ADD COLUMN content_type TEXT NOT NULL DEFAULT '';

ALTER TABLE question_bank ADD COLUMN hidden_at TEXT;

UPDATE question_bank SET status = 'approved', active = 1;

CREATE TABLE IF NOT EXISTS media_tickets (
  ticket TEXT PRIMARY KEY,
  media_id TEXT NOT NULL,
  field TEXT NOT NULL,
  user_id TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS worldwide_about (
  id INTEGER PRIMARY KEY,
  body TEXT NOT NULL DEFAULT '',
  source_url TEXT,
  updated_at TEXT
);

INSERT OR IGNORE INTO worldwide_about (id, body, source_url, updated_at)
VALUES (1, '', 'https://celestialchurch.com/', datetime('now'));

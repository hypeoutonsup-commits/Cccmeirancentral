-- One row for each member Explain click that uses a daily allowance.
-- Generation clicks count while the Bible set is unfinished.
-- View clicks count for free members after the set is complete.
CREATE TABLE IF NOT EXISTS verse_explanation_clicks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL REFERENCES users(id),
  kind TEXT NOT NULL CHECK (kind IN ('generate', 'view')),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS verse_explanation_clicks_user
  ON verse_explanation_clicks (user_id, kind, created_at);

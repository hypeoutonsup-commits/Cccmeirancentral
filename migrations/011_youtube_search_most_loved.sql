-- Additive settings and independent Most loved holders.
CREATE TABLE IF NOT EXISTS discovery_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  youtube_channel_url TEXT NOT NULL DEFAULT '',
  most_loved_min INTEGER NOT NULL DEFAULT 3,
  most_loved_days INTEGER NOT NULL DEFAULT 7
);
INSERT OR IGNORE INTO discovery_settings (id, youtube_channel_url, most_loved_min, most_loved_days)
VALUES (1, '', 3, 7);

CREATE TABLE IF NOT EXISTS most_loved (
  place TEXT PRIMARY KEY,
  holder_id TEXT,
  taken_at TEXT
);

CREATE TABLE IF NOT EXISTS global_search_rate (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_global_search_rate ON global_search_rate (user_id, created_at);

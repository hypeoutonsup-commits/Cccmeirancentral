ALTER TABLE users ADD COLUMN last_seen_at TEXT;

CREATE TABLE IF NOT EXISTS daily_commit_baselines (
  user_id TEXT PRIMARY KEY REFERENCES users(id),
  streak_current INTEGER NOT NULL DEFAULT 0,
  streak_longest INTEGER NOT NULL DEFAULT 0,
  total_commits INTEGER NOT NULL DEFAULT 0,
  last_commit_at TEXT
);

CREATE TABLE IF NOT EXISTS daily_commits (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  client_id TEXT,
  calendar_day TEXT NOT NULL,
  committed_at TEXT NOT NULL,
  device_time TEXT,
  synced_at TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('online', 'offline')),
  status TEXT NOT NULL CHECK (status IN ('accepted', 'rejected')),
  reason TEXT NOT NULL DEFAULT ''
);

CREATE UNIQUE INDEX IF NOT EXISTS daily_commits_accepted_day
  ON daily_commits(user_id, calendar_day) WHERE status = 'accepted';
CREATE UNIQUE INDEX IF NOT EXISTS daily_commits_client
  ON daily_commits(user_id, client_id) WHERE client_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS offline_sync_sessions (
  user_id TEXT PRIMARY KEY REFERENCES users(id),
  device_id TEXT NOT NULL,
  cutoff_at TEXT,
  started_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS offline_anchor_keys (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  key TEXT NOT NULL
);

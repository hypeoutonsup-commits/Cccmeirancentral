-- Additive tables for devotion journeys and the private journal. Only empty journey shells are seeded.
CREATE TABLE IF NOT EXISTS journeys (
  key TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  total_days INTEGER NOT NULL,
  kind TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0
);

INSERT OR IGNORE INTO journeys (key, name, total_days, kind, enabled, sort_order) VALUES
  ('prayer_7', 'Prayer Journey 7 days', 7, 'prayer', 1, 1),
  ('prayer_21', 'Prayer Journey 21 days', 21, 'prayer', 1, 2),
  ('prayer_40', 'Prayer Journey 40 days', 40, 'prayer', 1, 3),
  ('fruit_of_the_spirit', 'Fruit of the Spirit', 63, 'fruit', 1, 4);

CREATE TABLE IF NOT EXISTS journey_days (
  journey_key TEXT NOT NULL REFERENCES journeys(key),
  day INTEGER NOT NULL CHECK (day >= 1),
  fruit TEXT,
  title TEXT NOT NULL,
  reference TEXT NOT NULL,
  reflection TEXT NOT NULL,
  prayer TEXT NOT NULL,
  step TEXT NOT NULL,
  journal_prompt TEXT NOT NULL DEFAULT '',
  hidden_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (journey_key, day)
);

CREATE TABLE IF NOT EXISTS journey_progress (
  user_id TEXT NOT NULL,
  journey_key TEXT NOT NULL REFERENCES journeys(key),
  kind TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  started_at TEXT NOT NULL,
  resumed_at TEXT NOT NULL,
  opened_day INTEGER NOT NULL DEFAULT 0,
  opened_at TEXT,
  completed_at TEXT,
  PRIMARY KEY (user_id, journey_key)
);
CREATE UNIQUE INDEX IF NOT EXISTS journey_one_active ON journey_progress (user_id, kind) WHERE active = 1;

CREATE TABLE IF NOT EXISTS journey_completions (
  user_id TEXT NOT NULL,
  journey_key TEXT NOT NULL,
  day INTEGER NOT NULL,
  calendar_day TEXT NOT NULL,
  completed_at TEXT NOT NULL,
  synced_at TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('online', 'offline')),
  PRIMARY KEY (user_id, journey_key, day),
  UNIQUE (user_id, journey_key, calendar_day)
);

CREATE TABLE IF NOT EXISTS journey_reminders (
  user_id TEXT PRIMARY KEY,
  enabled INTEGER NOT NULL DEFAULT 0,
  last_sent_day TEXT
);

CREATE TABLE IF NOT EXISTS journal_entries (
  user_id TEXT NOT NULL,
  id TEXT NOT NULL,
  entry_date TEXT NOT NULL,
  journey_key TEXT,
  journey_day INTEGER,
  title TEXT NOT NULL DEFAULT '',
  text TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  PRIMARY KEY (user_id, id)
);
CREATE INDEX IF NOT EXISTS journal_owner ON journal_entries (user_id, entry_date DESC, created_at DESC);

-- Outcome of each queued action, so a repeated sync is applied once. Holds no journal text.
CREATE TABLE IF NOT EXISTS devotion_sync (
  user_id TEXT NOT NULL,
  op_id TEXT NOT NULL,
  status TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  synced_at TEXT NOT NULL,
  PRIMARY KEY (user_id, op_id)
);

CREATE TABLE IF NOT EXISTS explanation_jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  status TEXT NOT NULL CHECK (status IN ('running', 'paused', 'stopped', 'finished')),
  start_book INTEGER NOT NULL,
  start_chapter INTEGER NOT NULL,
  end_book INTEGER NOT NULL,
  end_chapter INTEGER NOT NULL,
  next_book INTEGER NOT NULL,
  next_chapter INTEGER NOT NULL,
  next_verse INTEGER NOT NULL,
  total INTEGER NOT NULL,
  created INTEGER NOT NULL DEFAULT 0,
  already_saved INTEGER NOT NULL DEFAULT 0,
  failed INTEGER NOT NULL DEFAULT 0,
  tries INTEGER NOT NULL DEFAULT 0,
  errors INTEGER NOT NULL DEFAULT 0,
  wait_until TEXT,
  wait_reason TEXT NOT NULL DEFAULT '',
  message TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- Only one job can be running or paused at a time.
CREATE UNIQUE INDEX IF NOT EXISTS explanation_jobs_one_active
  ON explanation_jobs ((1)) WHERE status IN ('running', 'paused');

CREATE TABLE IF NOT EXISTS explanation_job_usage (
  calendar_day TEXT PRIMARY KEY,
  count INTEGER NOT NULL DEFAULT 0
);

ALTER TABLE verse_explanation_settings ADD COLUMN bulk_daily_cap INTEGER NOT NULL DEFAULT 200;

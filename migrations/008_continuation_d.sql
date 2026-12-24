-- Additive Continuation D schema. Existing rows stay in place.

CREATE TABLE IF NOT EXISTS prayer_requests (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  visibility TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'new',
  created_at TEXT NOT NULL,
  author_name TEXT NOT NULL DEFAULT '',
  contact_requested INTEGER NOT NULL DEFAULT 0,
  status_before_hide TEXT
);

CREATE TABLE IF NOT EXISTS prayer_replies (
  id TEXT PRIMARY KEY,
  request_id TEXT NOT NULL,
  admin_id TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS prayer_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS prayer_comments (
  id TEXT PRIMARY KEY,
  request_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  author_name TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL,
  created_at TEXT NOT NULL
);

INSERT OR IGNORE INTO prayer_requests (id, user_id, visibility, title, body, status, created_at, author_name, contact_requested)
SELECT id, author_id, 'public', '', body, 'new', created_at, COALESCE(author_name, ''), 0
FROM prayers;

ALTER TABLE question_bank ADD COLUMN lesson_day INTEGER;

ALTER TABLE constitution_progress ADD COLUMN best_quiz_score INTEGER;

CREATE TABLE IF NOT EXISTS lesson_quiz_sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  day INTEGER NOT NULL,
  question_ids TEXT NOT NULL,
  question_index INTEGER NOT NULL DEFAULT 0,
  score INTEGER NOT NULL DEFAULT 0,
  current_question_id TEXT,
  option_order TEXT,
  question_token TEXT,
  answered INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL,
  created_at TEXT NOT NULL
);

-- Additive Continuation E schema. Existing rows stay in place.

CREATE TABLE IF NOT EXISTS question_history (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  guest_key TEXT,
  question_id TEXT NOT NULL,
  session_id TEXT,
  served_at TEXT NOT NULL
);

ALTER TABLE game_settings ADD COLUMN bible_percent INTEGER;

ALTER TABLE contests ADD COLUMN mix_custom INTEGER NOT NULL DEFAULT 0;

UPDATE game_settings SET bible_percent = 70 WHERE bible_percent IS NULL;

ALTER TABLE question_bank ADD COLUMN clause_number INTEGER;

ALTER TABLE question_bank ADD COLUMN course_key TEXT;

ALTER TABLE lesson_quiz_sessions ADD COLUMN course_key TEXT NOT NULL DEFAULT 'constitution';

CREATE TABLE IF NOT EXISTS course_lessons (
  course_key TEXT NOT NULL,
  day INTEGER NOT NULL,
  title TEXT NOT NULL,
  clause_from INTEGER,
  clause_to INTEGER,
  body TEXT NOT NULL,
  key_points TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (course_key, day)
);

CREATE TABLE IF NOT EXISTS course_progress (
  course_key TEXT NOT NULL,
  user_id TEXT NOT NULL,
  day INTEGER NOT NULL,
  read_at TEXT,
  best_quiz_score INTEGER,
  quiz_passed INTEGER NOT NULL DEFAULT 0,
  streak INTEGER NOT NULL DEFAULT 0,
  longest_streak INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (course_key, user_id, day)
);

CREATE TABLE IF NOT EXISTS course_state (
  course_key TEXT NOT NULL,
  user_id TEXT NOT NULL,
  last_read_at TEXT,
  streak INTEGER NOT NULL DEFAULT 0,
  longest_streak INTEGER NOT NULL DEFAULT 0,
  last_day INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (course_key, user_id)
);

INSERT OR IGNORE INTO course_lessons (course_key, day, title, clause_from, clause_to, body, key_points, sort_order)
SELECT 'constitution', day, title, clause_from, clause_to, body, key_points, day
FROM constitution_lessons;

INSERT OR IGNORE INTO course_progress (course_key, user_id, day, read_at, best_quiz_score, quiz_passed, streak, longest_streak)
SELECT 'constitution', user_id, day, read_at, best_quiz_score, 0, streak, longest_streak
FROM constitution_progress;

INSERT OR IGNORE INTO course_state (course_key, user_id, last_read_at, streak, longest_streak, last_day)
SELECT 'constitution', user_id, last_read_at, streak, longest_streak, last_day
FROM constitution_state;

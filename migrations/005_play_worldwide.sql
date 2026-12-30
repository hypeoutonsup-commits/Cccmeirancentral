-- Additive game, contest, birthday template, and Celestial Worldwide schema.
-- Existing rows stay in place.

ALTER TABLE contests ADD COLUMN description TEXT NOT NULL DEFAULT '';
ALTER TABLE contests ADD COLUMN starts_at TEXT;
ALTER TABLE contests ADD COLUMN max_participants INTEGER;
ALTER TABLE contests ADD COLUMN prize_first TEXT NOT NULL DEFAULT '';
ALTER TABLE contests ADD COLUMN prize_second TEXT NOT NULL DEFAULT '';
ALTER TABLE contests ADD COLUMN prize_third TEXT NOT NULL DEFAULT '';
ALTER TABLE contests ADD COLUMN status TEXT NOT NULL DEFAULT 'scheduled';
ALTER TABLE contests ADD COLUMN topic_mix TEXT NOT NULL DEFAULT '{"bible":100}';
ALTER TABLE contests ADD COLUMN ended_at TEXT;
ALTER TABLE contests ADD COLUMN last_answer_at TEXT;
ALTER TABLE contests ADD COLUMN start_notified_at TEXT;

ALTER TABLE contest_entries ADD COLUMN entered_at TEXT;
ALTER TABLE contest_entries ADD COLUMN started_at TEXT;
ALTER TABLE contest_entries ADD COLUMN finished_at TEXT;
ALTER TABLE contest_entries ADD COLUMN level INTEGER NOT NULL DEFAULT 1;
ALTER TABLE contest_entries ADD COLUMN lives_used INTEGER NOT NULL DEFAULT 0;
ALTER TABLE contest_entries ADD COLUMN status TEXT NOT NULL DEFAULT 'entered';
ALTER TABLE contest_entries ADD COLUMN reached_at TEXT;

ALTER TABLE users ADD COLUMN email_contests INTEGER NOT NULL DEFAULT 1;
ALTER TABLE users ADD COLUMN contest_unsub_token TEXT;
ALTER TABLE users ADD COLUMN practice_runs INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN practice_level INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN practice_score INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN practice_reached_at TEXT;

CREATE TABLE IF NOT EXISTS question_bank (
  id TEXT PRIMARY KEY,
  question TEXT NOT NULL,
  option_a TEXT NOT NULL,
  option_b TEXT NOT NULL,
  option_c TEXT NOT NULL,
  option_d TEXT NOT NULL,
  correct TEXT NOT NULL,
  difficulty INTEGER NOT NULL,
  topic TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft',
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS contest_answers (
  id TEXT PRIMARY KEY,
  contest_id TEXT,
  session_id TEXT NOT NULL,
  user_id TEXT,
  question_id TEXT NOT NULL,
  chosen TEXT,
  correct INTEGER NOT NULL DEFAULT 0,
  answered_at TEXT NOT NULL,
  elapsed_ms INTEGER
);

CREATE TABLE IF NOT EXISTS game_flags (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  session_id TEXT,
  reason TEXT NOT NULL,
  detail TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS hall_of_fame (
  contest_id TEXT NOT NULL,
  place INTEGER NOT NULL,
  user_id TEXT NOT NULL,
  name TEXT NOT NULL,
  level INTEGER NOT NULL,
  score INTEGER NOT NULL,
  prize_text TEXT NOT NULL DEFAULT '',
  paid INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  PRIMARY KEY (contest_id, place)
);

CREATE TABLE IF NOT EXISTS practice_runs (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  guest_id TEXT,
  score INTEGER NOT NULL,
  level INTEGER NOT NULL,
  completed_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS game_sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  guest_id TEXT,
  mode TEXT NOT NULL,
  contest_id TEXT,
  level INTEGER NOT NULL DEFAULT 1,
  question_index INTEGER NOT NULL DEFAULT 0,
  score INTEGER NOT NULL DEFAULT 0,
  lives_left INTEGER NOT NULL DEFAULT 1,
  lives_total INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'playing',
  used_ids TEXT NOT NULL DEFAULT '[]',
  current_question_id TEXT,
  option_order TEXT,
  served_at TEXT,
  deadline_at TEXT,
  answered_current INTEGER NOT NULL DEFAULT 1,
  fast_answers INTEGER NOT NULL DEFAULT 0,
  tab_switches INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS game_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  practice_mix TEXT NOT NULL DEFAULT '{"bible":100}'
);

CREATE TABLE IF NOT EXISTS birthday_templates (
  id TEXT PRIMARY KEY,
  text TEXT NOT NULL,
  verse_ref TEXT NOT NULL,
  verse_text TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  note TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS worldwide_documents (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  source_url TEXT NOT NULL,
  file_url TEXT,
  body_text TEXT,
  kind TEXT NOT NULL DEFAULT 'pdf',
  hidden INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0,
  fetch_status TEXT NOT NULL DEFAULT 'pending',
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS worldwide_facts (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  body TEXT NOT NULL,
  source_url TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS constitution_lessons (
  day INTEGER PRIMARY KEY,
  title TEXT NOT NULL,
  clause_from INTEGER,
  clause_to INTEGER,
  body TEXT NOT NULL,
  key_points TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS constitution_progress (
  user_id TEXT NOT NULL,
  day INTEGER NOT NULL,
  read_at TEXT NOT NULL,
  streak INTEGER NOT NULL DEFAULT 0,
  longest_streak INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, day)
);

CREATE TABLE IF NOT EXISTS constitution_state (
  user_id TEXT PRIMARY KEY,
  last_read_at TEXT,
  streak INTEGER NOT NULL DEFAULT 0,
  longest_streak INTEGER NOT NULL DEFAULT 0,
  last_day INTEGER NOT NULL DEFAULT 0
);

INSERT OR IGNORE INTO game_settings (id, practice_mix) VALUES (1, '{"bible":100}');

-- Additive schema for the shared game engine. Trivia keeps its own tables.
ALTER TABLE contests ADD COLUMN game_type TEXT NOT NULL DEFAULT 'trivia';

CREATE TABLE IF NOT EXISTS game_types (
  type TEXT PRIMARY KEY,
  enabled INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS game_items (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  difficulty INTEGER NOT NULL CHECK (difficulty BETWEEN 1 AND 10),
  topic TEXT NOT NULL DEFAULT '',
  payload TEXT NOT NULL CHECK (json_valid(payload)),
  dedupe_key TEXT NOT NULL,
  pool_hash REAL NOT NULL CHECK (pool_hash >= 0 AND pool_hash < 100),
  item_pool TEXT NOT NULL CHECK (item_pool IN ('offline', 'server')),
  active INTEGER NOT NULL DEFAULT 1,
  hidden_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (type, dedupe_key)
);
CREATE INDEX IF NOT EXISTS game_items_type ON game_items (type, active, item_pool);

CREATE TABLE IF NOT EXISTS game_engine_sessions (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  user_id TEXT,
  guest_id TEXT,
  mode TEXT NOT NULL DEFAULT 'practice',
  contest_id TEXT,
  source TEXT NOT NULL DEFAULT 'online',
  level INTEGER NOT NULL DEFAULT 1,
  item_index INTEGER NOT NULL DEFAULT 0,
  correct_count INTEGER NOT NULL DEFAULT 0,
  score_log TEXT NOT NULL DEFAULT '[]',
  score INTEGER NOT NULL DEFAULT 0,
  lives_left INTEGER NOT NULL DEFAULT 1,
  lives_total INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'playing',
  used_ids TEXT NOT NULL DEFAULT '[]',
  current_item_id TEXT,
  current_payload TEXT,
  option_order TEXT,
  item_token TEXT,
  served_at TEXT,
  deadline_at TEXT,
  clue_taps TEXT NOT NULL DEFAULT '[]',
  awaiting_next INTEGER NOT NULL DEFAULT 0,
  last_token TEXT,
  last_result TEXT,
  fast_answers INTEGER NOT NULL DEFAULT 0,
  tab_switches INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS game_engine_sessions_user ON game_engine_sessions (user_id, type, status, updated_at);
CREATE INDEX IF NOT EXISTS game_engine_sessions_guest ON game_engine_sessions (guest_id, type, status, updated_at);
CREATE INDEX IF NOT EXISTS game_engine_sessions_contest ON game_engine_sessions (contest_id, user_id);

CREATE TABLE IF NOT EXISTS game_engine_answers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id TEXT NOT NULL,
  item_id TEXT NOT NULL,
  level INTEGER NOT NULL,
  chosen TEXT,
  correct INTEGER NOT NULL,
  clues_shown INTEGER NOT NULL DEFAULT 1,
  points INTEGER NOT NULL DEFAULT 0,
  elapsed_ms INTEGER NOT NULL,
  answered_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS game_engine_answers_session ON game_engine_answers (session_id, id);

-- Public results. Only rounds judged online by the server are written here.
CREATE TABLE IF NOT EXISTS game_engine_progress (
  user_id TEXT NOT NULL,
  type TEXT NOT NULL,
  level INTEGER NOT NULL DEFAULT 0,
  score INTEGER NOT NULL DEFAULT 0,
  reached_at TEXT NOT NULL,
  PRIMARY KEY (user_id, type)
);

CREATE TABLE IF NOT EXISTS game_offline_runs (
  user_id TEXT NOT NULL,
  client_id TEXT NOT NULL,
  type TEXT NOT NULL,
  session_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'playing',
  answer_count INTEGER NOT NULL DEFAULT 0,
  started_at TEXT NOT NULL,
  base_session_id TEXT UNIQUE,
  PRIMARY KEY (user_id, client_id)
);

CREATE TABLE IF NOT EXISTS game_offline_chunks (
  user_id TEXT NOT NULL,
  client_id TEXT NOT NULL,
  start_offset INTEGER NOT NULL,
  payload_hash TEXT NOT NULL,
  PRIMARY KEY (user_id, client_id, start_offset)
);

-- Personal results from the installed app. Never used for public rankings.
CREATE TABLE IF NOT EXISTS game_offline_progress (
  user_id TEXT NOT NULL,
  type TEXT NOT NULL,
  level INTEGER NOT NULL DEFAULT 0,
  score INTEGER NOT NULL DEFAULT 0,
  runs INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, type)
);

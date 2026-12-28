-- Additive offline Practice and Study schema.
ALTER TABLE game_settings ADD COLUMN offline_share INTEGER NOT NULL DEFAULT 25 CHECK (offline_share BETWEEN 0 AND 100);
ALTER TABLE question_bank ADD COLUMN question_pool TEXT CHECK (question_pool IN ('offline', 'server'));

UPDATE question_bank SET question_pool = ccc_question_pool(id, 25) WHERE question_pool IS NULL;

CREATE TRIGGER question_bank_assign_pool
AFTER INSERT ON question_bank
WHEN NEW.question_pool IS NULL
BEGIN
  UPDATE question_bank
  SET question_pool = ccc_question_pool(
    NEW.id,
    COALESCE((SELECT offline_share FROM game_settings WHERE id = 1), 25)
  )
  WHERE id = NEW.id;
END;

CREATE INDEX question_bank_pool ON question_bank (question_pool);

ALTER TABLE game_sessions ADD COLUMN source TEXT NOT NULL DEFAULT 'online';
ALTER TABLE practice_runs ADD COLUMN source TEXT NOT NULL DEFAULT 'online';

CREATE TABLE offline_game_runs (
  user_id TEXT NOT NULL,
  client_id TEXT NOT NULL,
  session_id TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'offline' CHECK (source = 'offline'),
  level INTEGER NOT NULL DEFAULT 1,
  question_index INTEGER NOT NULL DEFAULT 0,
  score INTEGER NOT NULL DEFAULT 0,
  lives_left INTEGER NOT NULL DEFAULT 1,
  lives_total INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'playing',
  answer_count INTEGER NOT NULL DEFAULT 0,
  started_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, client_id)
);

CREATE TABLE offline_game_answers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT NOT NULL,
  client_id TEXT NOT NULL,
  position INTEGER NOT NULL,
  question_id TEXT NOT NULL,
  level INTEGER NOT NULL,
  chosen TEXT,
  elapsed_ms INTEGER NOT NULL,
  correct INTEGER NOT NULL,
  source TEXT NOT NULL DEFAULT 'offline' CHECK (source = 'offline'),
  UNIQUE (user_id, client_id, position)
);

CREATE TABLE offline_game_chunks (
  user_id TEXT NOT NULL,
  client_id TEXT NOT NULL,
  start_offset INTEGER NOT NULL,
  end_offset INTEGER NOT NULL,
  finished INTEGER NOT NULL,
  payload_hash TEXT NOT NULL,
  PRIMARY KEY (user_id, client_id, start_offset)
);

CREATE TABLE offline_game_progress (
  user_id TEXT PRIMARY KEY,
  level INTEGER NOT NULL DEFAULT 0,
  score INTEGER NOT NULL DEFAULT 0,
  best_score INTEGER NOT NULL DEFAULT 0,
  runs INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);

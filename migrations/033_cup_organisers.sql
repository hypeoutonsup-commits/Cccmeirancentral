-- Cup organisers and cups they run. Existing contests stay unchanged.

CREATE TABLE IF NOT EXISTS cup_organisers (
  user_id TEXT PRIMARY KEY,
  granted_by TEXT NOT NULL,
  granted_at TEXT NOT NULL
);

ALTER TABLE contests ADD COLUMN organiser_id TEXT;
ALTER TABLE contests ADD COLUMN ends_at TEXT;
ALTER TABLE contests ADD COLUMN question_count INTEGER;
ALTER TABLE contests ADD COLUMN seconds_per_question INTEGER;
ALTER TABLE contests ADD COLUMN attempts_allowed INTEGER;
ALTER TABLE contests ADD COLUMN join_rule TEXT;
ALTER TABLE contests ADD COLUMN join_team_id TEXT;
ALTER TABLE contests ADD COLUMN prize_text TEXT NOT NULL DEFAULT '';
ALTER TABLE contests ADD COLUMN organiser_hold TEXT;
ALTER TABLE contests ADD COLUMN hall_approved_at TEXT;
ALTER TABLE contests ADD COLUMN questions_locked INTEGER NOT NULL DEFAULT 0;

ALTER TABLE contest_entries ADD COLUMN attempts_used INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS cup_questions (
  id TEXT PRIMARY KEY,
  contest_id TEXT NOT NULL,
  game_type TEXT NOT NULL,
  difficulty INTEGER NOT NULL DEFAULT 1,
  topic TEXT NOT NULL DEFAULT '',
  fields TEXT NOT NULL,
  payload TEXT NOT NULL,
  dedupe_key TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (contest_id, dedupe_key)
);
CREATE INDEX IF NOT EXISTS cup_questions_contest ON cup_questions (contest_id);

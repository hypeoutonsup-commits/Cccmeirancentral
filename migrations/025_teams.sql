-- Additive team tables. Game scores stay in the existing practice records.
CREATE TABLE IF NOT EXISTS teams (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  leader_id TEXT,
  max_members INTEGER,
  active INTEGER NOT NULL DEFAULT 1,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS teams_name ON teams (name COLLATE NOCASE);

CREATE TABLE IF NOT EXISTS team_members (
  id TEXT PRIMARY KEY,
  team_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('member', 'leader')),
  status TEXT NOT NULL CHECK (status IN ('pending', 'active', 'left', 'removed', 'rejected')),
  joined_at TEXT,
  left_at TEXT,
  decided_by TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS team_members_user ON team_members (user_id, status);
CREATE INDEX IF NOT EXISTS team_members_team ON team_members (team_id, status);

CREATE TABLE IF NOT EXISTS team_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  cooldown_days INTEGER NOT NULL DEFAULT 7 CHECK (cooldown_days BETWEEN 0 AND 90)
);
INSERT OR IGNORE INTO team_settings (id, cooldown_days) VALUES (1, 7);

CREATE TABLE IF NOT EXISTS team_weeks (
  week_start TEXT PRIMARY KEY,
  game_type TEXT,
  chosen_by TEXT,
  finalised_at TEXT,
  notified_at TEXT
);

CREATE TABLE IF NOT EXISTS team_week_results (
  week_start TEXT NOT NULL,
  team_id TEXT NOT NULL,
  place INTEGER,
  average REAL NOT NULL,
  players INTEGER NOT NULL,
  ranked INTEGER NOT NULL,
  PRIMARY KEY (week_start, team_id)
);

CREATE TABLE IF NOT EXISTS team_week_scores (
  week_start TEXT NOT NULL,
  team_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  score INTEGER NOT NULL,
  PRIMARY KEY (week_start, user_id)
);

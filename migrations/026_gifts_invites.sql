-- Additive profile photos, welcome gifts, and invite codes. Existing rows stay.
ALTER TABLE users ADD COLUMN avatar_url TEXT;
ALTER TABLE users ADD COLUMN gift_until TEXT;
ALTER TABLE users ADD COLUMN welcome_gift_closed INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN invite_code TEXT;
ALTER TABLE users ADD COLUMN referred_by TEXT;

UPDATE users SET welcome_gift_closed = 1 WHERE onboarding_completed_at IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS users_invite_code ON users (invite_code) WHERE invite_code IS NOT NULL;

CREATE TABLE IF NOT EXISTS welcome_gift_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  enabled INTEGER NOT NULL DEFAULT 1,
  days INTEGER NOT NULL DEFAULT 7 CHECK (days BETWEEN 1 AND 90),
  ends_on TEXT
);
INSERT OR IGNORE INTO welcome_gift_settings (id, enabled, days, ends_on) VALUES (1, 1, 7, NULL);

CREATE TABLE IF NOT EXISTS invite_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  enabled INTEGER NOT NULL DEFAULT 1,
  friend_days INTEGER NOT NULL DEFAULT 3 CHECK (friend_days BETWEEN 0 AND 30),
  referrer_days INTEGER NOT NULL DEFAULT 3 CHECK (referrer_days BETWEEN 0 AND 30),
  monthly_cap INTEGER NOT NULL DEFAULT 30 CHECK (monthly_cap BETWEEN 0 AND 365)
);
INSERT OR IGNORE INTO invite_settings (id, enabled, friend_days, referrer_days, monthly_cap) VALUES (1, 1, 3, 3, 30);

CREATE TABLE IF NOT EXISTS invites (
  id TEXT PRIMARY KEY,
  referrer_id TEXT NOT NULL,
  friend_id TEXT NOT NULL UNIQUE,
  code TEXT NOT NULL,
  friend_days INTEGER NOT NULL DEFAULT 0,
  referrer_days INTEGER NOT NULL DEFAULT 0,
  referrer_month TEXT,
  voided_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS invites_referrer ON invites (referrer_id, created_at);

CREATE TABLE IF NOT EXISTS sign_in_days (
  user_id TEXT NOT NULL,
  day TEXT NOT NULL,
  PRIMARY KEY (user_id, day)
);

CREATE TABLE IF NOT EXISTS invite_attempts (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  address TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS invite_attempts_user ON invite_attempts (user_id, created_at);
CREATE INDEX IF NOT EXISTS invite_attempts_address ON invite_attempts (address, created_at);

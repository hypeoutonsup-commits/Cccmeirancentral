-- Additive account restore window, welcome-gift claims, and an empty tagline default.
-- Existing member rows, posts, comments, and payments are kept.

ALTER TABLE users ADD COLUMN purged_at TEXT;

CREATE TABLE IF NOT EXISTS welcome_gift_claims (
  id TEXT PRIMARY KEY,
  firebase_uid TEXT NOT NULL UNIQUE,
  email_hash TEXT NOT NULL,
  claimed_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS welcome_gift_claims_email ON welcome_gift_claims (email_hash);

UPDATE discovery_settings
SET app_tagline = ''
WHERE app_tagline = 'The No. 1 social, gamified app by CCC Meiran Central Parish.';

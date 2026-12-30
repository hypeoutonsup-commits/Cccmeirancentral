-- Additive Part 2 schema. Existing rows are not rewritten.

ALTER TABLE users ADD COLUMN premium_until TEXT;
ALTER TABLE users ADD COLUMN premium_wall_opt_in INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN profile_banner TEXT NOT NULL DEFAULT 'blue-700';
ALTER TABLE users ADD COLUMN pinned_post_id TEXT;
ALTER TABLE users ADD COLUMN birth_month INTEGER;
ALTER TABLE users ADD COLUMN birth_day INTEGER;
ALTER TABLE users ADD COLUMN birthday_share_consent INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN birthday_decor_off INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN phone TEXT;
ALTER TABLE users ADD COLUMN first_login_at TEXT;
ALTER TABLE users ADD COLUMN onboarding_completed_at TEXT;
ALTER TABLE users ADD COLUMN welcome_email_sent_at TEXT;
ALTER TABLE users ADD COLUMN terms_accepted_at TEXT;
ALTER TABLE users ADD COLUMN suspended_at TEXT;
ALTER TABLE users ADD COLUMN deleted_at TEXT;

ALTER TABLE needs ADD COLUMN target_amount REAL;
ALTER TABLE needs ADD COLUMN raised_amount REAL NOT NULL DEFAULT 0;
ALTER TABLE needs ADD COLUMN end_date TEXT;
ALTER TABLE needs ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0;

ALTER TABLE posts ADD COLUMN download_name TEXT;

CREATE TABLE IF NOT EXISTS sponsors (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  kind TEXT NOT NULL,
  image_url TEXT,
  media_url TEXT,
  youtube_id TEXT,
  link_url TEXT,
  start_at TEXT,
  end_at TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  impressions INTEGER NOT NULL DEFAULT 0,
  clicks INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sponsor_views (
  user_id TEXT NOT NULL,
  placement TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  PRIMARY KEY (user_id, placement)
);

CREATE TABLE IF NOT EXISTS sponsor_rotation (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  next_index INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS donations (
  id TEXT PRIMARY KEY,
  need_id TEXT NOT NULL,
  amount REAL NOT NULL,
  status TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS home_content (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  hymn_post_id TEXT,
  prayer_text TEXT,
  memory_reference TEXT,
  memory_text TEXT,
  watchword TEXT,
  address TEXT,
  service_times TEXT,
  directions_url TEXT
);

CREATE TABLE IF NOT EXISTS about_sections (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  body TEXT,
  sort_order INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS about_leaders (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  role TEXT,
  photo_url TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS verse_bank (
  id TEXT PRIMARY KEY,
  reference TEXT NOT NULL,
  text TEXT NOT NULL,
  themes TEXT,
  approved INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS wish_templates (
  id TEXT PRIMARY KEY,
  text TEXT NOT NULL,
  themes TEXT,
  approved INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS month_themes (
  month INTEGER PRIMARY KEY,
  theme TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS church_dates (
  id TEXT PRIMARY KEY,
  month INTEGER NOT NULL,
  day INTEGER NOT NULL,
  text TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS birthday_drafts (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  year INTEGER NOT NULL,
  first_name TEXT NOT NULL,
  verse_id TEXT,
  verse_reference TEXT,
  verse_text TEXT,
  wish_id TEXT,
  wish_text TEXT,
  status TEXT NOT NULL DEFAULT 'draft',
  post_id TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (user_id, year)
);

CREATE TABLE IF NOT EXISTS birthday_history (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  year INTEGER NOT NULL,
  verse_id TEXT,
  wish_id TEXT,
  message TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS blocks (
  blocker_id TEXT NOT NULL,
  blocked_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (blocker_id, blocked_id)
);

CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  type TEXT NOT NULL,
  body TEXT NOT NULL,
  read_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS push_settings (
  user_id TEXT PRIMARY KEY,
  loved INTEGER NOT NULL DEFAULT 0,
  liked INTEGER NOT NULL DEFAULT 0,
  replied INTEGER NOT NULL DEFAULT 0,
  admin_media INTEGER NOT NULL DEFAULT 0,
  daily_commit INTEGER NOT NULL DEFAULT 0,
  birthday INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS push_subscriptions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  endpoint TEXT NOT NULL,
  p256dh TEXT,
  auth TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (user_id, endpoint)
);

CREATE TABLE IF NOT EXISTS payment_events (
  reference TEXT PRIMARY KEY,
  user_id TEXT,
  event TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS download_tokens (
  token TEXT PRIMARY KEY,
  post_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS app_secrets (
  id TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

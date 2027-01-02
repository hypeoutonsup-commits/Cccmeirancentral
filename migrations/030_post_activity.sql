-- Additive post views and the activity-count switch. Existing reactions stay as they are.

CREATE TABLE IF NOT EXISTS post_views (
  post_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (post_id, user_id)
);

ALTER TABLE discovery_settings ADD COLUMN show_activity_counts INTEGER NOT NULL DEFAULT 1;

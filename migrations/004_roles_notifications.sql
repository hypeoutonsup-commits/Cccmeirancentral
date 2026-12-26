-- Additive role and notification fields. Existing rows stay in place.
CREATE TABLE IF NOT EXISTS admin_permissions (
  email TEXT NOT NULL,
  user_id TEXT,
  permission TEXT NOT NULL,
  granted_by TEXT NOT NULL,
  granted_at TEXT NOT NULL,
  PRIMARY KEY (email, permission)
);

INSERT OR IGNORE INTO admin_permissions (email, user_id, permission, granted_by, granted_at)
SELECT lower(users.email), users.id, perms.permission, 'migration', datetime('now')
FROM users
JOIN (
  SELECT 'events' AS permission
  UNION ALL SELECT 'announcements'
  UNION ALL SELECT 'videos'
  UNION ALL SELECT 'hymns'
  UNION ALL SELECT 'needs'
  UNION ALL SELECT 'contests'
  UNION ALL SELECT 'reports'
  UNION ALL SELECT 'home_content'
  UNION ALL SELECT 'about'
  UNION ALL SELECT 'sponsors'
  UNION ALL SELECT 'birthdays'
  UNION ALL SELECT 'suspend'
) AS perms
WHERE users.role = 'admin' AND users.email IS NOT NULL AND users.email != '';

ALTER TABLE notifications ADD COLUMN actor_id TEXT;
ALTER TABLE notifications ADD COLUMN target_type TEXT;
ALTER TABLE notifications ADD COLUMN target_id TEXT;
ALTER TABLE notifications ADD COLUMN count INTEGER NOT NULL DEFAULT 1;
ALTER TABLE notifications ADD COLUMN latest_actor_names TEXT;

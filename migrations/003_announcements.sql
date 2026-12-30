-- Additive announcement fields. Existing announcement rows stay in place.
ALTER TABLE announcements ADD COLUMN author_id TEXT;
ALTER TABLE announcements ADD COLUMN media_type TEXT NOT NULL DEFAULT 'none';
ALTER TABLE announcements ADD COLUMN media_url TEXT NOT NULL DEFAULT '';
ALTER TABLE announcements ADD COLUMN thumb_url TEXT NOT NULL DEFAULT '';
ALTER TABLE announcements ADD COLUMN youtube_id TEXT NOT NULL DEFAULT '';
ALTER TABLE announcements ADD COLUMN status TEXT NOT NULL DEFAULT 'visible';
ALTER TABLE announcements ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0;
ALTER TABLE announcements ADD COLUMN updated_at TEXT;

UPDATE announcements
SET author_id = created_by
WHERE author_id IS NULL OR author_id = '';

UPDATE announcements
SET updated_at = created_at
WHERE updated_at IS NULL OR updated_at = '';

ALTER TABLE events ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0;
ALTER TABLE events ADD COLUMN status TEXT NOT NULL DEFAULT 'visible';

CREATE INDEX IF NOT EXISTS idx_announcements_feed ON announcements (status, pinned, created_at);

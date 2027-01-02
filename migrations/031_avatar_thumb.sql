-- Small profile thumbnails for new uploads. Existing pictures stay as they are.

ALTER TABLE users ADD COLUMN avatar_thumb_url TEXT;

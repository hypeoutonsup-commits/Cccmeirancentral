-- Separate storage preserves the previously saved Celestial About Us text.
CREATE TABLE IF NOT EXISTS worldwide_about_full (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  body TEXT NOT NULL,
  source_url TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

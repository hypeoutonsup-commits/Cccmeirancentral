CREATE TABLE IF NOT EXISTS worldwide_about_sections (
  slug TEXT PRIMARY KEY,
  body TEXT NOT NULL,
  source_url TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

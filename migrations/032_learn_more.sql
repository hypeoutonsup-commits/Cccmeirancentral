-- Editable Learn More text. Defaults are filled in when the page is read.

CREATE TABLE IF NOT EXISTS learn_more_sections (
  key TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  body TEXT NOT NULL
);

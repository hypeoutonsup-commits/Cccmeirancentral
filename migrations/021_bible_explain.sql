-- Place columns so each explanation can be found by book, chapter, and verse.
-- Existing rows are filled in when the server starts. Nothing is deleted.
ALTER TABLE verse_explanations ADD COLUMN book INTEGER;
ALTER TABLE verse_explanations ADD COLUMN chapter INTEGER;
ALTER TABLE verse_explanations ADD COLUMN verse INTEGER;
ALTER TABLE verse_explanations ADD COLUMN verse_end INTEGER;

CREATE INDEX IF NOT EXISTS verse_explanations_place
  ON verse_explanations (book, chapter, verse, verse_end);

-- One timestamp for each background generation request, used for the daily window.
CREATE TABLE IF NOT EXISTS explanation_job_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  requested_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS explanation_job_requests_at ON explanation_job_requests (requested_at);

-- Staging churches still on the old default of 200 move to 450.
-- A cap an administrator already changed is left as it is.
UPDATE verse_explanation_settings SET bulk_daily_cap = 450 WHERE bulk_daily_cap = 200;

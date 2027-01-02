-- Best score for organiser cups that allow more than one attempt.
-- Existing contest entries stay unchanged.

ALTER TABLE contest_entries ADD COLUMN best_score INTEGER;
ALTER TABLE contest_entries ADD COLUMN best_level INTEGER;
ALTER TABLE contest_entries ADD COLUMN best_reached_at TEXT;
ALTER TABLE contest_entries ADD COLUMN best_elapsed_ms INTEGER;

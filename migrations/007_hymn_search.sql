-- Additive hymn number for search. Existing hymn rows stay in place.

ALTER TABLE posts ADD COLUMN hymn_number TEXT NOT NULL DEFAULT '';

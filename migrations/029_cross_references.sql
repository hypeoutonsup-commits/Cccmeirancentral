-- Additive cross-reference table. Existing Bible text and member data are kept.

CREATE TABLE IF NOT EXISTS cross_references (
  from_book INTEGER NOT NULL,
  from_chapter INTEGER NOT NULL,
  from_verse INTEGER NOT NULL,
  to_book INTEGER NOT NULL,
  to_chapter INTEGER NOT NULL,
  to_verse INTEGER NOT NULL,
  to_end_verse INTEGER NOT NULL,
  votes INTEGER NOT NULL,
  PRIMARY KEY (from_book, from_chapter, from_verse, to_book, to_chapter, to_verse, to_end_verse)
);

CREATE INDEX IF NOT EXISTS cross_references_from
  ON cross_references (from_book, from_chapter, from_verse, votes DESC);

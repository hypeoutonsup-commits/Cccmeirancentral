-- Additive Continuation F schema. Existing rows stay in place.

ALTER TABLE game_settings ADD COLUMN mix_bible INTEGER;
ALTER TABLE game_settings ADD COLUMN mix_constitution INTEGER;
ALTER TABLE game_settings ADD COLUMN mix_hymns INTEGER;
ALTER TABLE game_settings ADD COLUMN mix_order INTEGER;

UPDATE game_settings
SET mix_bible = 70,
    mix_constitution = 13,
    mix_hymns = 12,
    mix_order = 5
WHERE mix_bible IS NULL;

ALTER TABLE contests ADD COLUMN mix_bible INTEGER;
ALTER TABLE contests ADD COLUMN mix_constitution INTEGER;
ALTER TABLE contests ADD COLUMN mix_hymns INTEGER;
ALTER TABLE contests ADD COLUMN mix_order INTEGER;

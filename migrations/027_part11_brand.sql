-- Additive names, tagline, welcome-tour cards, and the once-only tour flag.
ALTER TABLE discovery_settings ADD COLUMN app_tagline TEXT NOT NULL DEFAULT 'The No. 1 social, gamified app by CCC Meiran Central Parish.';
ALTER TABLE discovery_settings ADD COLUMN cup_name TEXT NOT NULL DEFAULT 'Hallelujah Cup';
ALTER TABLE discovery_settings ADD COLUMN tour_card_1 TEXT NOT NULL DEFAULT 'Read and listen. Open the Bible, hear it read aloud, and tap Explain on any verse.';
ALTER TABLE discovery_settings ADD COLUMN tour_card_2 TEXT NOT NULL DEFAULT 'Play and win. Practice with Bible games and join the Hallelujah Cup.';
ALTER TABLE discovery_settings ADD COLUMN tour_card_3 TEXT NOT NULL DEFAULT 'Grow together. Join a team, follow a prayer journey, and invite a friend.';
ALTER TABLE users ADD COLUMN welcome_tour_seen_at TEXT;
UPDATE users SET welcome_tour_seen_at = onboarding_completed_at WHERE onboarding_completed_at IS NOT NULL AND welcome_tour_seen_at IS NULL;

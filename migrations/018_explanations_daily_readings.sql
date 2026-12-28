CREATE TABLE IF NOT EXISTS verse_explanations (
  reference_key TEXT PRIMARY KEY,
  reference TEXT NOT NULL,
  explanation TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('ai', 'admin')),
  provider TEXT NOT NULL DEFAULT '',
  model TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS verse_explanation_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  daily_limit INTEGER NOT NULL DEFAULT 15 CHECK (daily_limit >= 0)
);
INSERT OR IGNORE INTO verse_explanation_settings (id, daily_limit) VALUES (1, 15);

CREATE TABLE IF NOT EXISTS verse_explanation_usage (
  user_id TEXT NOT NULL REFERENCES users(id),
  calendar_day TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, calendar_day)
);

CREATE TABLE IF NOT EXISTS verse_explanation_reports (
  id TEXT PRIMARY KEY,
  reference_key TEXT NOT NULL REFERENCES verse_explanations(reference_key) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id),
  reason TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  UNIQUE (reference_key, user_id)
);

CREATE TABLE IF NOT EXISTS daily_readings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  reference_key TEXT NOT NULL UNIQUE,
  reference TEXT NOT NULL,
  day_label TEXT NOT NULL DEFAULT '',
  explanation TEXT NOT NULL DEFAULT '',
  hidden INTEGER NOT NULL DEFAULT 0 CHECK (hidden IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS daily_reading_cycles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source TEXT NOT NULL CHECK (source IN ('builtin', 'custom')),
  deferred TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS daily_reading_assignments (
  date TEXT PRIMARY KEY,
  cycle_id INTEGER NOT NULL REFERENCES daily_reading_cycles(id),
  reading_key TEXT NOT NULL,
  reference TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS daily_reading_assignments_cycle ON daily_reading_assignments(cycle_id);

CREATE TABLE IF NOT EXISTS daily_reading_assignment_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date TEXT NOT NULL,
  cycle_id INTEGER NOT NULL,
  reading_key TEXT NOT NULL,
  reference TEXT NOT NULL,
  created_at TEXT NOT NULL,
  replaced_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS daily_reading_import_previews (
  token TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  content_hash TEXT NOT NULL,
  created_at TEXT NOT NULL
);

-- Preserve the explanations from the previous Daily Commit rotation.
INSERT OR IGNORE INTO verse_explanations (reference_key, reference, explanation, source, provider, created_at, updated_at) VALUES
('psalm 122:1', 'Psalm 122:1', 'This verse expresses joy in gathering to worship God.', 'admin', 'legacy', strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now')),
('psalm 23:1', 'Psalm 23:1', 'God cares for his people as a shepherd cares for his sheep, so we can trust him to provide.', 'admin', 'legacy', strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now')),
('john 3:16', 'John 3:16', 'God''s love led him to give his Son, so that everyone who believes in him may have everlasting life.', 'admin', 'legacy', strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now')),
('isaiah 41:10', 'Isaiah 41:10', 'When we feel afraid, we can remember that God is with us and will strengthen and help us.', 'admin', 'legacy', strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now')),
('proverbs 3:5', 'Proverbs 3:5', 'We are invited to trust God completely, even when we cannot understand everything ourselves.', 'admin', 'legacy', strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now')),
('philippians 4:13', 'Philippians 4:13', 'Christ gives us the strength to face every situation.', 'admin', 'legacy', strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now')),
('psalm 46:1', 'Psalm 46:1', 'God is our safe place and our help, especially when trouble comes.', 'admin', 'legacy', strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now')),
('romans 8:28', 'Romans 8:28', 'God works for good in the lives of those who love him and are called according to his purpose.', 'admin', 'legacy', strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now')),
('joshua 1:9', 'Joshua 1:9', 'We can be strong and courageous because God goes with us wherever we go.', 'admin', 'legacy', strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now')),
('psalm 118:24', 'Psalm 118:24', 'Each day is a gift from God, and we can rejoice and be glad in it.', 'admin', 'legacy', strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now')),
('matthew 5:16', 'Matthew 5:16', 'Our good actions can show others the light of God and lead them to glorify him.', 'admin', 'legacy', strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now')),
('lamentations 3:22', 'Lamentations 3:22', 'God''s mercy and compassion keep us, and they never come to an end.', 'admin', 'legacy', strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now')),
('isaiah 40:31', 'Isaiah 40:31', 'Those who wait on the Lord receive new strength.', 'admin', 'legacy', strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now')),
('john 14:27', 'John 14:27', 'Jesus gives his followers peace, so our hearts need not be troubled or afraid.', 'admin', 'legacy', strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now')),
('psalm 119:105', 'Psalm 119:105', 'God''s word guides us and shows us the way forward.', 'admin', 'legacy', strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now')),
('1 thessalonians 5:16', '1 Thessalonians 5:16', 'We are encouraged to keep rejoicing, because our joy rests in God.', 'admin', 'legacy', strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now')),
('galatians 6:9', 'Galatians 6:9', 'We should keep doing good, because in time we will see the harvest if we do not give up.', 'admin', 'legacy', strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now')),
('hebrews 11:1', 'Hebrews 11:1', 'Faith gives us confidence in what we hope for and assurance of what we cannot yet see.', 'admin', 'legacy', strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now')),
('psalm 34:8', 'Psalm 34:8', 'We are invited to experience God''s goodness; those who trust in him are blessed.', 'admin', 'legacy', strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now')),
('jeremiah 29:11', 'Jeremiah 29:11', 'God''s plans for his people are plans of peace, giving them hope for the future.', 'admin', 'legacy', strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now')),
('matthew 11:28', 'Matthew 11:28', 'Jesus invites everyone who is tired and burdened to come to him and find rest.', 'admin', 'legacy', strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now')),
('romans 12:12', 'Romans 12:12', 'We can rejoice in hope, remain patient in trouble, and continue in prayer.', 'admin', 'legacy', strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now')),
('1 corinthians 13:4', '1 Corinthians 13:4', 'Love is patient and kind, and it is neither envious nor boastful.', 'admin', 'legacy', strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now')),
('psalm 121:1', 'Psalm 121:1', 'Our help comes from the Lord, who made heaven and earth; this psalm begins by looking up for help.', 'admin', 'legacy', strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now')),
('2 corinthians 5:7', '2 Corinthians 5:7', 'We live by trusting God, even when we cannot see everything ahead.', 'admin', 'legacy', strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now')),
('james 1:5', 'James 1:5', 'If we need wisdom, we can ask God, who gives generously to everyone.', 'admin', 'legacy', strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now')),
('psalm 100:4', 'Psalm 100:4', 'We come before God with thanksgiving and praise.', 'admin', 'legacy', strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now')),
('colossians 3:14', 'Colossians 3:14', 'Above all, we should put on love, which binds everything together in unity.', 'admin', 'legacy', strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now')),
('philippians 4:6', 'Philippians 4:6', 'Instead of being anxious, we can bring every concern to God in prayer with thanksgiving.', 'admin', 'legacy', strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now')),
('numbers 6:24', 'Numbers 6:24', 'This blessing asks God to bless his people and keep them safe.', 'admin', 'legacy', strftime('%Y-%m-%dT%H:%M:%fZ','now'), strftime('%Y-%m-%dT%H:%M:%fZ','now'));

CREATE TABLE IF NOT EXISTS payment_accounts (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  bank_name TEXT NOT NULL,
  account_number TEXT NOT NULL,
  account_name TEXT NOT NULL,
  currency TEXT NOT NULL CHECK (currency IN ('NGN', 'USD')),
  swift TEXT NOT NULL DEFAULT '',
  routing TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1))
);

INSERT INTO payment_accounts (id, label, bank_name, account_number, account_name, currency, swift, routing, note, sort_order, active)
VALUES ('main-account', 'Main account', 'Sterling Bank', '0084379088', 'CCC Meiran Central Parish', 'NGN', '', '', '', 0, 1);

CREATE TABLE IF NOT EXISTS manual_payments (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  type TEXT NOT NULL CHECK (type IN ('Premium', 'Give', 'Tithe', 'Need')),
  reference TEXT NOT NULL CHECK (length(reference) = 4 AND reference NOT GLOB '*[^0-9]*'),
  reference_active INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'pending', 'confirmed', 'rejected')),
  need_id TEXT REFERENCES needs(id),
  plan_months INTEGER,
  amount_minor INTEGER,
  original_amount_minor INTEGER,
  currency TEXT,
  payment_from TEXT NOT NULL DEFAULT '',
  bank_from TEXT NOT NULL DEFAULT '',
  account_id TEXT REFERENCES payment_accounts(id),
  account_snapshot TEXT,
  purpose TEXT NOT NULL DEFAULT '',
  anonymous INTEGER NOT NULL DEFAULT 0,
  show_supporter INTEGER NOT NULL DEFAULT 0,
  rejection_reason TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  submitted_at TEXT,
  reviewed_at TEXT,
  reviewed_by TEXT
);

CREATE UNIQUE INDEX IF NOT EXISTS manual_payments_open_reference
  ON manual_payments(reference) WHERE reference_active = 1;
CREATE INDEX IF NOT EXISTS manual_payments_user ON manual_payments(user_id, type, status);
CREATE INDEX IF NOT EXISTS manual_payments_status ON manual_payments(type, status);

CREATE TABLE IF NOT EXISTS manual_payment_receipts (
  payment_id TEXT PRIMARY KEY REFERENCES manual_payments(id),
  filename TEXT NOT NULL,
  content_type TEXT NOT NULL,
  bytes BLOB NOT NULL,
  created_at TEXT NOT NULL
);

ALTER TABLE users ADD COLUMN premium_since TEXT;

UPDATE users SET premium_since = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE premium_until IS NOT NULL AND julianday(premium_until) > julianday('now');

CREATE TRIGGER IF NOT EXISTS users_premium_since
AFTER UPDATE OF premium_until ON users
WHEN NEW.premium_until IS NOT NULL AND NEW.premium_since IS NULL
BEGIN
  UPDATE users SET premium_since = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = NEW.id;
END;

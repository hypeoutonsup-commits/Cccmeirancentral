ALTER TABLE sponsors ADD COLUMN category_confirmed INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS sponsorship_page (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  body TEXT NOT NULL,
  whatsapp TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT ''
);

INSERT OR IGNORE INTO sponsorship_page (id, body, whatsapp, email)
VALUES (
  1,
  'Businesses can support our church app and introduce their services to our community. Contact the parish by WhatsApp or email with your business name, a short description of your business, and the dates you would like to sponsor. The parish will review your request and arrange the sponsorship with you.',
  '',
  ''
);

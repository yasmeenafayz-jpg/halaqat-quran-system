/*
 * الأوَّابين
 * 059 — Price history and admin-only price changes.
 *
 * Every price (subscription, individual hour, low-balance limit,
 * teacher hour rate, package price, individual session price,
 * referral amounts) is entered by the admin and kept in the
 * database. Each change keeps who changed it, when, and the old
 * and new value. No existing row is changed or deleted.
 *
 * NOT APPLIED to the production database yet.
 */

CREATE TABLE IF NOT EXISTS price_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  price_key TEXT NOT NULL,
  item_type TEXT NOT NULL
    CHECK (item_type IN ('setting', 'teacher_rate', 'package', 'offering', 'referral')),
  item_id TEXT,
  label TEXT,
  old_value REAL,
  new_value REAL,
  changed_by INTEGER,
  changed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (changed_by) REFERENCES users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_price_history_key
ON price_history(price_key, changed_at);

CREATE INDEX IF NOT EXISTS idx_price_history_changed_at
ON price_history(changed_at);

/* Make sure the price keys exist. An empty value means "not set". */
INSERT OR IGNORE INTO settings (key, value) VALUES
  ('fee.subscription_amount', ''),
  ('fee.individual_hour', ''),
  ('fee.low_balance_threshold', '0'),
  ('referral.new_discount_amount', '0'),
  ('referral.owner_reward_amount', '0');

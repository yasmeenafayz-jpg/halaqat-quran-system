-- =========================================================
-- الأوَّابين — Phase 4: finance, prepaid, invoices, discounts,
-- sponsorships renewal, and referral usage.
-- Additive migration only; no table is dropped or rebuilt.
-- =========================================================

-- 1) Wallet movement details (before/after, method, proof, invoice).
ALTER TABLE wallet_transactions ADD COLUMN balance_before REAL;
ALTER TABLE wallet_transactions ADD COLUMN payment_method TEXT;
ALTER TABLE wallet_transactions ADD COLUMN proof_file_id INTEGER;
ALTER TABLE wallet_transactions ADD COLUMN proof_reference TEXT;
ALTER TABLE wallet_transactions ADD COLUMN invoice_id INTEGER;

-- 2) Prepaid subscriptions: period or curriculum, remaining value, alerts.
ALTER TABLE prepaid_subscriptions ADD COLUMN coverage_type TEXT NOT NULL DEFAULT 'period';
ALTER TABLE prepaid_subscriptions ADD COLUMN curriculum_id INTEGER;
ALTER TABLE prepaid_subscriptions ADD COLUMN remaining_amount REAL NOT NULL DEFAULT 0;
ALTER TABLE prepaid_subscriptions ADD COLUMN low_balance_alerted_at TEXT;
ALTER TABLE prepaid_subscriptions ADD COLUMN renewal_alerted_at TEXT;
ALTER TABLE prepaid_subscriptions ADD COLUMN payment_method TEXT;
ALTER TABLE prepaid_subscriptions ADD COLUMN proof_file_id INTEGER;
ALTER TABLE prepaid_subscriptions ADD COLUMN invoice_id INTEGER;
ALTER TABLE prepaid_subscriptions ADD COLUMN updated_at TEXT;

-- 3) Sponsorships: monthly or one-time amount and renewal audit.
ALTER TABLE sponsorships ADD COLUMN billing_type TEXT NOT NULL DEFAULT 'one_time';
ALTER TABLE sponsorships ADD COLUMN installment_amount REAL;
ALTER TABLE sponsorships ADD COLUMN last_renewed_at TEXT;

-- 4) Referrals: track applied discount and credited reward once.
ALTER TABLE referrals ADD COLUMN new_discount_applied INTEGER NOT NULL DEFAULT 0;
ALTER TABLE referrals ADD COLUMN owner_reward_credited INTEGER NOT NULL DEFAULT 0;
ALTER TABLE referrals ADD COLUMN applied_student_id INTEGER;

-- 5) Invoices and receipts with a sequential number.
CREATE TABLE IF NOT EXISTS invoices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_number TEXT NOT NULL UNIQUE,
  document_type TEXT NOT NULL DEFAULT 'invoice'
    CHECK (document_type IN ('invoice', 'receipt')),
  kind TEXT NOT NULL DEFAULT 'fee'
    CHECK (kind IN (
      'fee', 'subscription', 'prepaid', 'prepaid_renewal',
      'wallet_deposit', 'session_charge', 'sponsorship',
      'sponsorship_renewal', 'payment'
    )),
  student_id INTEGER,
  student_name TEXT,
  amount REAL NOT NULL DEFAULT 0 CHECK (amount >= 0),
  discount_amount REAL NOT NULL DEFAULT 0 CHECK (discount_amount >= 0),
  net_amount REAL NOT NULL DEFAULT 0 CHECK (net_amount >= 0),
  paid_amount REAL NOT NULL DEFAULT 0 CHECK (paid_amount >= 0),
  currency TEXT NOT NULL DEFAULT 'EGP',
  status TEXT NOT NULL DEFAULT 'due'
    CHECK (status IN ('due', 'paid', 'overdue', 'cancelled')),
  description TEXT,
  items_json TEXT,
  payment_method TEXT,
  proof_file_id INTEGER,
  proof_reference TEXT,
  payment_id INTEGER,
  wallet_transaction_id INTEGER,
  prepaid_id INTEGER,
  sponsorship_id INTEGER,
  subscription_id INTEGER,
  due_at TEXT,
  paid_at TEXT,
  created_by INTEGER,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE SET NULL,
  FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_invoices_student ON invoices(student_id, status);
CREATE INDEX IF NOT EXISTS idx_invoices_due ON invoices(status, due_at);
CREATE INDEX IF NOT EXISTS idx_invoices_created ON invoices(created_at);

-- 6) Discounts: amount or percentage, manual or sibling/referral.
CREATE TABLE IF NOT EXISTS discounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id INTEGER,
  guardian_user_id INTEGER,
  discount_type TEXT NOT NULL DEFAULT 'amount'
    CHECK (discount_type IN ('amount', 'percentage')),
  value REAL NOT NULL CHECK (value >= 0),
  reason TEXT,
  source TEXT NOT NULL DEFAULT 'manual'
    CHECK (source IN ('manual', 'sibling', 'referral')),
  applies_to TEXT NOT NULL DEFAULT 'all'
    CHECK (applies_to IN ('all', 'subscription', 'session', 'fee')),
  starts_on TEXT,
  ends_on TEXT,
  approved_by INTEGER,
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'expired', 'cancelled')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE,
  FOREIGN KEY (guardian_user_id) REFERENCES users(id) ON DELETE SET NULL,
  FOREIGN KEY (approved_by) REFERENCES users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_discounts_student ON discounts(student_id, status);

-- 7) Sponsorship renewals history.
CREATE TABLE IF NOT EXISTS sponsorship_renewals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sponsorship_id INTEGER NOT NULL,
  previous_end_date TEXT,
  new_end_date TEXT,
  extension_months INTEGER,
  added_amount REAL NOT NULL DEFAULT 0,
  payment_method TEXT,
  proof_file_id INTEGER,
  invoice_id INTEGER,
  notes TEXT,
  renewed_by INTEGER,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (sponsorship_id) REFERENCES sponsorships(id) ON DELETE CASCADE,
  FOREIGN KEY (renewed_by) REFERENCES users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_sponsorship_renewals_sponsorship
  ON sponsorship_renewals(sponsorship_id, created_at);

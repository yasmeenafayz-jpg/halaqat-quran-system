/*
 * الأوَّابين
 * 057 — Prepaid balance, referrals, certificates, buddy recitation,
 *       weekly recitation and the fuller student admission.
 *
 * New tables and new columns only. No existing row is changed or
 * deleted. Prices come from `settings` and `teacher_rates`, never
 * from code.
 *
 * NOT APPLIED to the production database yet.
 */

/* ---------- 1. Prepaid balance ---------- */

CREATE TABLE IF NOT EXISTS teacher_rates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  teacher_id INTEGER NOT NULL UNIQUE,
  hour_rate REAL,
  share_percent REAL NOT NULL DEFAULT 50
    CHECK (share_percent >= 0 AND share_percent <= 100),
  updated_by INTEGER,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (teacher_id) REFERENCES teachers(id) ON DELETE CASCADE,
  FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS student_wallets (
  student_id INTEGER PRIMARY KEY,
  balance REAL NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'EGP',
  low_balance_alerted_at TEXT,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS wallet_transactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id INTEGER NOT NULL,
  tx_type TEXT NOT NULL
    CHECK (tx_type IN ('deposit', 'charge', 'credit', 'refund', 'adjustment')),
  amount REAL NOT NULL,
  balance_after REAL NOT NULL DEFAULT 0,
  reason TEXT,
  reference TEXT,
  created_by INTEGER,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE,
  FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_wallet_tx_student
ON wallet_transactions(student_id, created_at);

CREATE TABLE IF NOT EXISTS prepaid_subscriptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id INTEGER NOT NULL,
  package_id INTEGER,
  amount REAL NOT NULL DEFAULT 0,
  starts_on TEXT NOT NULL,
  ends_on TEXT,
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'completed', 'cancelled')),
  created_by INTEGER,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE,
  FOREIGN KEY (package_id) REFERENCES packages(id) ON DELETE SET NULL,
  FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
);

/* ---------- 2. Referrals ---------- */

CREATE TABLE IF NOT EXISTS referral_codes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  owner_type TEXT NOT NULL DEFAULT 'student'
    CHECK (owner_type IN ('student', 'guardian')),
  owner_student_id INTEGER,
  owner_user_id INTEGER,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (owner_student_id) REFERENCES students(id) ON DELETE CASCADE,
  FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS referrals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  referral_code TEXT NOT NULL,
  new_user_id INTEGER,
  new_student_id INTEGER,
  application_id INTEGER,
  new_discount REAL NOT NULL DEFAULT 0,
  owner_reward REAL NOT NULL DEFAULT 0,
  owner_reward_type TEXT NOT NULL DEFAULT 'credit'
    CHECK (owner_reward_type IN ('credit', 'discount', 'none')),
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'accepted', 'cancelled')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  settled_at TEXT,
  FOREIGN KEY (referral_code) REFERENCES referral_codes(code) ON DELETE CASCADE,
  FOREIGN KEY (new_user_id) REFERENCES users(id) ON DELETE SET NULL,
  FOREIGN KEY (new_student_id) REFERENCES students(id) ON DELETE SET NULL,
  FOREIGN KEY (application_id) REFERENCES admission_applications(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_referrals_code
ON referrals(referral_code);

/* ---------- 3. Certificates ----------
 * The academy already has a `certificates` table
 * (certificate_number, verification_token, status). The code uses
 * that table. The block below stays safe for very old databases
 * only: on this project it is skipped by IF NOT EXISTS.
 */

CREATE TABLE IF NOT EXISTS certificates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id INTEGER NOT NULL,
  cert_type TEXT NOT NULL
    CHECK (cert_type IN ('juz', 'surah', 'level', 'course')),
  title TEXT NOT NULL,
  juz_number INTEGER,
  surah_number INTEGER,
  level_name TEXT,
  reference TEXT NOT NULL UNIQUE,
  issued_on TEXT NOT NULL,
  hijri_date TEXT,
  issued_by INTEGER,
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'revoked')),
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE,
  FOREIGN KEY (issued_by) REFERENCES users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_certificates_student
ON certificates(student_id);

/* ---------- 4. Buddy daily recitation ---------- */

ALTER TABLE buddy_daily_followups ADD COLUMN student_note TEXT;
ALTER TABLE buddy_daily_followups ADD COLUMN buddy_note TEXT;
ALTER TABLE buddy_daily_followups ADD COLUMN audio_url TEXT;
ALTER TABLE buddy_daily_followups ADD COLUMN teacher_approved_at TEXT;
ALTER TABLE buddy_daily_followups ADD COLUMN teacher_approved_by INTEGER;

CREATE TABLE IF NOT EXISTS buddy_substitute_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id INTEGER NOT NULL,
  circle_id INTEGER,
  request_date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'matched', 'closed', 'cancelled')),
  substitute_student_id INTEGER,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE,
  FOREIGN KEY (circle_id) REFERENCES circles(id) ON DELETE SET NULL,
  FOREIGN KEY (substitute_student_id) REFERENCES students(id) ON DELETE SET NULL,
  UNIQUE(student_id, request_date)
);

/* ---------- 5. Weekly recitation (سرد) ---------- */

CREATE TABLE IF NOT EXISTS weekly_recitations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  circle_id INTEGER,
  student_id INTEGER NOT NULL,
  teacher_id INTEGER,
  week_start TEXT NOT NULL,
  scope TEXT NOT NULL DEFAULT 'all'
    CHECK (scope IN ('all', 'amount')),
  total_juz REAL,
  total_surahs INTEGER,
  portion_label TEXT,
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'completed', 'cancelled')),
  created_by INTEGER,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(student_id, week_start),
  FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE,
  FOREIGN KEY (circle_id) REFERENCES circles(id) ON DELETE SET NULL,
  FOREIGN KEY (teacher_id) REFERENCES teachers(id) ON DELETE SET NULL,
  FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS weekly_recitation_days (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  recitation_id INTEGER NOT NULL,
  day_index INTEGER NOT NULL CHECK (day_index BETWEEN 1 AND 7),
  day_date TEXT NOT NULL,
  portion_label TEXT,
  result TEXT NOT NULL DEFAULT 'pending'
    CHECK (result IN ('pending', 'excellent', 'good', 'weak', 'missed')),
  teacher_note TEXT,
  recorded_by INTEGER,
  recorded_at TEXT,
  UNIQUE(recitation_id, day_index),
  FOREIGN KEY (recitation_id) REFERENCES weekly_recitations(id) ON DELETE CASCADE,
  FOREIGN KEY (recorded_by) REFERENCES users(id) ON DELETE SET NULL
);

/* ---------- 6. Fuller admission ---------- */

ALTER TABLE admission_applications ADD COLUMN age INTEGER;
ALTER TABLE admission_applications ADD COLUMN memorized_juz REAL;
ALTER TABLE admission_applications ADD COLUMN memorized_surahs_count INTEGER;
ALTER TABLE admission_applications ADD COLUMN reviewed_juz REAL;
ALTER TABLE admission_applications ADD COLUMN referral_code TEXT;
ALTER TABLE admission_applications ADD COLUMN trial_session_id INTEGER;

/* ---------- 7. Prices and academy identity ---------- */

INSERT OR IGNORE INTO settings (key, value) VALUES
  ('fee.subscription_amount', '0'),
  ('fee.individual_hour', '0'),
  ('fee.low_balance_threshold', '0'),
  ('referral.new_discount_amount', '0'),
  ('referral.owner_reward_amount', '0'),
  ('academy.logo_url', ''),
  ('academy.stamp_url', ''),
  ('academy.signature_name', ''),
  ('academy.verify_note', '');

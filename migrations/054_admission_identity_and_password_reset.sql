/*
 * الأوَّابين
 * Admission identity + account recovery
 *
 * Adds the fields the admission form needs to the existing
 * admission_applications table, plus password reset codes.
 * It does not delete or rename anything.
 *
 * NOT APPLIED to the production database yet.
 */

/* ---------- Admission form fields ---------- */

ALTER TABLE admission_applications ADD COLUMN reference_code TEXT;
ALTER TABLE admission_applications ADD COLUMN is_azhari INTEGER;
ALTER TABLE admission_applications ADD COLUMN education_stage TEXT;
ALTER TABLE admission_applications ADD COLUMN track_type TEXT;
ALTER TABLE admission_applications ADD COLUMN preferred_pairing TEXT;
ALTER TABLE admission_applications ADD COLUMN guardian_full_name TEXT;
ALTER TABLE admission_applications ADD COLUMN guardian_phone TEXT;
ALTER TABLE admission_applications ADD COLUMN guardian_email TEXT;
ALTER TABLE admission_applications ADD COLUMN guardian_relationship TEXT;
ALTER TABLE admission_applications ADD COLUMN guardian_user_id INTEGER;
ALTER TABLE admission_applications ADD COLUMN rejection_reason TEXT;
ALTER TABLE admission_applications ADD COLUMN converted_user_id INTEGER;
ALTER TABLE admission_applications ADD COLUMN converted_at TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_admission_applications_reference
ON admission_applications(reference_code);

CREATE INDEX IF NOT EXISTS idx_admission_applications_phone
ON admission_applications(phone);

CREATE INDEX IF NOT EXISTS idx_admission_applications_track
ON admission_applications(track_type, education_stage);

/* ---------- Password reset codes ---------- */

CREATE TABLE IF NOT EXISTS password_reset_codes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,

  user_id INTEGER NOT NULL,
  code_hash TEXT NOT NULL,

  requested_identifier TEXT,
  requested_ip TEXT,

  expires_at TEXT NOT NULL,
  used_at TEXT,
  revoked_at TEXT,

  issued_by INTEGER,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,

  FOREIGN KEY (user_id)
    REFERENCES users(id)
    ON DELETE CASCADE,

  FOREIGN KEY (issued_by)
    REFERENCES users(id)
    ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_password_reset_codes_user
ON password_reset_codes(user_id, expires_at);

CREATE INDEX IF NOT EXISTS idx_password_reset_codes_hash
ON password_reset_codes(code_hash);

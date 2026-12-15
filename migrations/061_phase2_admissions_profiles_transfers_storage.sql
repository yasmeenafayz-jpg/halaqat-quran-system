-- 061: Phase 2 — admissions waitlist/trial/source, student & teacher profile
-- fields, unified circle transfers, and the shared upload storage table.
-- Additive only: new columns and new tables, no data is deleted.

ALTER TABLE admission_applications ADD COLUMN waitlist_reason TEXT;
ALTER TABLE admission_applications ADD COLUMN waitlist_notified_at TEXT;
ALTER TABLE admission_applications ADD COLUMN trial_result TEXT;
ALTER TABLE admission_applications ADD COLUMN trial_recommendation TEXT;
ALTER TABLE admission_applications ADD COLUMN trial_teacher_id INTEGER;
ALTER TABLE admission_applications ADD COLUMN trial_scheduled_for TEXT;
ALTER TABLE admission_applications ADD COLUMN trial_completed_at TEXT;
ALTER TABLE admission_applications ADD COLUMN request_source TEXT;

ALTER TABLE students ADD COLUMN memorized_juz REAL;
ALTER TABLE students ADD COLUMN memorized_surahs_count INTEGER;
ALTER TABLE students ADD COLUMN reviewed_juz REAL;
ALTER TABLE students ADD COLUMN quran_level TEXT;
ALTER TABLE students ADD COLUMN tajweed_level TEXT;
ALTER TABLE students ADD COLUMN guardian_relationship TEXT;

ALTER TABLE teachers ADD COLUMN riwaya TEXT;
ALTER TABLE teachers ADD COLUMN ijaza TEXT;

-- Circle management: the original circles CHECK constraints allow only
-- individual/group and active/inactive/full/archived. Keep those stored
-- values for compatibility and store the extended type (pair/azhari/
-- intensive) and extended status (completed/closed) in additive columns.
-- The circles API exposes the effective values.
ALTER TABLE circles ADD COLUMN extended_type TEXT;
ALTER TABLE circles ADD COLUMN lifecycle_status TEXT;

CREATE TABLE IF NOT EXISTS student_circle_transfers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id INTEGER NOT NULL,
  from_circle_id INTEGER NOT NULL,
  to_circle_id INTEGER NOT NULL,
  from_enrollment_id INTEGER,
  to_enrollment_id INTEGER,
  reason TEXT NOT NULL,
  effective_date TEXT NOT NULL,
  transferred_by INTEGER,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_student_circle_transfers_student
  ON student_circle_transfers(student_id, created_at);

CREATE INDEX IF NOT EXISTS idx_student_circle_transfers_circles
  ON student_circle_transfers(from_circle_id, to_circle_id);

-- Default local upload storage. When storage.provider is set to "r2"
-- and the UPLOADS R2 binding exists, the shared upload layer uses R2
-- instead of this table.
CREATE TABLE IF NOT EXISTS upload_files (
  storage_key TEXT PRIMARY KEY,
  content_base64 TEXT NOT NULL,
  mime_type TEXT,
  file_size INTEGER,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_admission_applications_waitlist
  ON admission_applications(decision_status, created_at);

-- =========================================================
-- الأوَّابين — Phase 5: supervisor role assignments,
-- notices, teacher attendance tracking and excuse escalation.
-- Additive migration only; no table is dropped or rebuilt.
-- =========================================================

-- 1) Supervisor assignments to circles and/or teachers.
CREATE TABLE IF NOT EXISTS supervisor_assignments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  supervisor_user_id INTEGER NOT NULL,
  circle_id INTEGER,
  teacher_id INTEGER,
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'inactive')),
  notes TEXT,
  assigned_by INTEGER,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (supervisor_user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (circle_id) REFERENCES circles(id) ON DELETE CASCADE,
  FOREIGN KEY (teacher_id) REFERENCES teachers(id) ON DELETE CASCADE,
  FOREIGN KEY (assigned_by) REFERENCES users(id) ON DELETE SET NULL,
  CHECK (circle_id IS NOT NULL OR teacher_id IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS idx_supervisor_assignments_user
  ON supervisor_assignments(supervisor_user_id, status);
CREATE UNIQUE INDEX IF NOT EXISTS idx_supervisor_assignments_circle
  ON supervisor_assignments(supervisor_user_id, circle_id)
  WHERE circle_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_supervisor_assignments_teacher
  ON supervisor_assignments(supervisor_user_id, teacher_id)
  WHERE teacher_id IS NOT NULL;

-- 2) Supervisor notices/notes/announcements to teachers or circles.
CREATE TABLE IF NOT EXISTS supervisor_notices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  supervisor_user_id INTEGER NOT NULL,
  target_type TEXT NOT NULL CHECK (target_type IN ('teacher', 'circle')),
  target_id INTEGER NOT NULL,
  notice_type TEXT NOT NULL DEFAULT 'note'
    CHECK (notice_type IN ('note', 'alert', 'announcement')),
  title TEXT,
  message TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (supervisor_user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_supervisor_notices_supervisor
  ON supervisor_notices(supervisor_user_id, created_at);

-- 3) Teacher attendance follow-up by supervisors/admin.
CREATE TABLE IF NOT EXISTS teacher_attendance (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  teacher_id INTEGER NOT NULL,
  session_id INTEGER,
  attendance_date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'present'
    CHECK (status IN ('present', 'absent', 'late', 'excused')),
  note TEXT,
  recorded_by INTEGER,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (teacher_id) REFERENCES teachers(id) ON DELETE CASCADE,
  FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE SET NULL,
  FOREIGN KEY (recorded_by) REFERENCES users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_teacher_attendance_teacher_date
  ON teacher_attendance(teacher_id, attendance_date);

-- 4) Student excuse escalation from supervisor to administration.
ALTER TABLE attendance_excuses ADD COLUMN escalated_by INTEGER;
ALTER TABLE attendance_excuses ADD COLUMN escalated_at TEXT;
ALTER TABLE attendance_excuses ADD COLUMN escalation_note TEXT;

-- 5) Supervisor permissions in the existing role_permissions table.
INSERT OR IGNORE INTO role_permissions (role, permission, enabled) VALUES
  ('supervisor', 'notifications.read', 1),
  ('supervisor', 'notifications.write', 1),
  ('supervisor', 'reports.read', 1);

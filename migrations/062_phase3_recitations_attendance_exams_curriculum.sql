-- =========================================================
-- الأوَّابين — Phase 3: recitations, attendance warnings,
-- exams, curricula/curriculum progress, and library.
-- Additive migration only; no table is dropped or rebuilt.
-- =========================================================

-- 1) Full teacher-recorded recitation log
CREATE TABLE IF NOT EXISTS recitation_records (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  student_id INTEGER NOT NULL,
  circle_id INTEGER,
  teacher_id INTEGER,
  session_id INTEGER,
  recitation_type TEXT NOT NULL
    CHECK (recitation_type IN ('daily_wird', 'weekly_sanad', 'completed_surah', 'review')),
  amount_from INTEGER,
  amount_to INTEGER,
  from_page INTEGER,
  to_page INTEGER,
  surah_number INTEGER,
  surah_name TEXT,
  memorization_score REAL,
  review_score REAL,
  tamkeen_score REAL,
  error_type TEXT,
  error_count INTEGER NOT NULL DEFAULT 0 CHECK (error_count >= 0),
  error_position TEXT,
  grade REAL,
  teacher_note TEXT,
  recitation_date TEXT NOT NULL,
  created_by INTEGER,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE,
  FOREIGN KEY (circle_id) REFERENCES circles(id) ON DELETE SET NULL,
  FOREIGN KEY (teacher_id) REFERENCES teachers(id) ON DELETE SET NULL,
  FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE SET NULL,
  FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_recitation_records_student_date
  ON recitation_records(student_id, recitation_date);
CREATE INDEX IF NOT EXISTS idx_recitation_records_type
  ON recitation_records(student_id, recitation_type);

-- 2) Attendance warning actions
ALTER TABLE attendance_warnings ADD COLUMN guardian_notified_at TEXT;
ALTER TABLE attendance_warnings ADD COLUMN action_taken TEXT;
ALTER TABLE attendance_warnings ADD COLUMN action_by INTEGER;
ALTER TABLE attendance_warnings ADD COLUMN action_at TEXT;

-- 3) Exams: extend existing tests table and add question snapshots
ALTER TABLE tests ADD COLUMN circle_id INTEGER;
ALTER TABLE tests ADD COLUMN curriculum_id INTEGER;
ALTER TABLE tests ADD COLUMN part_label TEXT;
ALTER TABLE tests ADD COLUMN duration_minutes INTEGER;
ALTER TABLE tests ADD COLUMN passing_percentage REAL NOT NULL DEFAULT 60;
ALTER TABLE tests ADD COLUMN status TEXT NOT NULL DEFAULT 'graded';
ALTER TABLE tests ADD COLUMN graded_by INTEGER;
ALTER TABLE tests ADD COLUMN graded_at TEXT;
ALTER TABLE tests ADD COLUMN updated_at TEXT;

CREATE TABLE IF NOT EXISTS test_questions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  test_id INTEGER NOT NULL,
  question_id INTEGER,
  question_text TEXT NOT NULL,
  question_type TEXT NOT NULL DEFAULT 'short_answer',
  options_json TEXT,
  correct_answer TEXT,
  points REAL NOT NULL DEFAULT 1 CHECK (points >= 0),
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (test_id) REFERENCES tests(id) ON DELETE CASCADE,
  FOREIGN KEY (question_id) REFERENCES question_bank(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_test_questions_test
  ON test_questions(test_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_tests_circle
  ON tests(circle_id);

-- 4) Curricula and ordered items, student progress, completion certificates
CREATE TABLE IF NOT EXISTS curricula (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  description TEXT,
  circle_id INTEGER,
  level_name TEXT,
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'archived')),
  created_by INTEGER,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (circle_id) REFERENCES circles(id) ON DELETE SET NULL,
  FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS curriculum_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  curriculum_id INTEGER NOT NULL,
  item_type TEXT NOT NULL
    CHECK (item_type IN ('surah', 'juz', 'pages', 'tajweed_skill')),
  title TEXT NOT NULL,
  surah_number INTEGER,
  juz_number REAL,
  from_page INTEGER,
  to_page INTEGER,
  skill_name TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (curriculum_id) REFERENCES curricula(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS curriculum_progress (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  curriculum_id INTEGER NOT NULL,
  student_id INTEGER NOT NULL,
  item_id INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'completed'
    CHECK (status IN ('completed', 'pending')),
  completed_at TEXT,
  recorded_by INTEGER,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(student_id, item_id),
  FOREIGN KEY (curriculum_id) REFERENCES curricula(id) ON DELETE CASCADE,
  FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE,
  FOREIGN KEY (item_id) REFERENCES curriculum_items(id) ON DELETE CASCADE,
  FOREIGN KEY (recorded_by) REFERENCES users(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS curriculum_certificates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  curriculum_id INTEGER NOT NULL,
  student_id INTEGER NOT NULL,
  certificate_id INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(curriculum_id, student_id),
  FOREIGN KEY (curriculum_id) REFERENCES curricula(id) ON DELETE CASCADE,
  FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE,
  FOREIGN KEY (certificate_id) REFERENCES certificates(id) ON DELETE CASCADE
);

-- 5) Library materials (links or files stored through the shared upload layer)
CREATE TABLE IF NOT EXISTS library_materials (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  description TEXT,
  material_type TEXT NOT NULL DEFAULT 'link'
    CHECK (material_type IN ('link', 'file')),
  url TEXT,
  document_id INTEGER,
  level_name TEXT,
  curriculum_id INTEGER,
  teacher_id INTEGER,
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'archived')),
  created_by INTEGER,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE SET NULL,
  FOREIGN KEY (curriculum_id) REFERENCES curricula(id) ON DELETE SET NULL,
  FOREIGN KEY (teacher_id) REFERENCES teachers(id) ON DELETE SET NULL,
  FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_curriculum_items_curriculum
  ON curriculum_items(curriculum_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_library_materials_curriculum
  ON library_materials(curriculum_id);

/*
 * الأوَّابين
 * 056 — Daily streak, badges and the requested admission track
 *
 * Adds:
 * 1) daily_activity_logs: one row per student, per day, per activity.
 * 2) student_streaks: current and longest streak plus total points.
 * 3) streak_badge_definitions + student_streak_badges: milestone badges.
 * 4) Three admission columns that record the track the applicant chose
 *    and the fee/schedule that the academy offered for it.
 *
 * This migration only creates new tables/columns. It does not change
 * or delete any existing row.
 *
 * NOT APPLIED to the production database yet.
 */

CREATE TABLE IF NOT EXISTS daily_activity_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,

  student_id INTEGER NOT NULL,

  activity_date TEXT NOT NULL,

  activity_type TEXT NOT NULL
    CHECK (
      activity_type IN (
        'wird',
        'writing',
        'buddy',
        'recitation'
      )
    ),

  source TEXT NOT NULL DEFAULT 'system'
    CHECK (
      source IN (
        'system',
        'student',
        'teacher',
        'admin'
      )
    ),

  points INTEGER NOT NULL DEFAULT 0,

  note TEXT,

  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,

  UNIQUE(student_id, activity_date, activity_type),

  FOREIGN KEY (student_id)
    REFERENCES students(id)
    ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_daily_activity_logs_date
ON daily_activity_logs(activity_date);

CREATE INDEX IF NOT EXISTS idx_daily_activity_logs_student
ON daily_activity_logs(student_id, activity_date);

CREATE TABLE IF NOT EXISTS student_streaks (
  student_id INTEGER PRIMARY KEY,

  current_streak INTEGER NOT NULL DEFAULT 0,

  longest_streak INTEGER NOT NULL DEFAULT 0,

  last_complete_date TEXT,

  total_points INTEGER NOT NULL DEFAULT 0,

  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,

  FOREIGN KEY (student_id)
    REFERENCES students(id)
    ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS streak_badge_definitions (
  code TEXT PRIMARY KEY,

  title TEXT NOT NULL,

  description TEXT,

  threshold_days INTEGER NOT NULL CHECK (threshold_days > 0),

  icon TEXT
);

INSERT OR IGNORE INTO streak_badge_definitions
  (code, title, description, threshold_days, icon)
VALUES
  ('streak_3', 'ثلاثة أيام', 'ثلاثة أيام متتالية من الورد والكتابة والرفيقة والتسميع', 3, '🌱'),
  ('streak_7', 'أسبوع كامل', 'سبعة أيام متتالية بلا انقطاع', 7, '🌿'),
  ('streak_30', 'شهر ثابت', 'ثلاثون يومًا متتالية', 30, '🌳'),
  ('streak_100', 'مئة يوم', 'مئة يوم متتالية من الثبات', 100, '💎'),
  ('streak_365', 'سنة كاملة', 'سنة كاملة من الالتزام اليومي', 365, '👑');

CREATE TABLE IF NOT EXISTS student_streak_badges (
  id INTEGER PRIMARY KEY AUTOINCREMENT,

  student_id INTEGER NOT NULL,

  badge_code TEXT NOT NULL,

  awarded_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,

  UNIQUE(student_id, badge_code),

  FOREIGN KEY (student_id)
    REFERENCES students(id)
    ON DELETE CASCADE,

  FOREIGN KEY (badge_code)
    REFERENCES streak_badge_definitions(code)
    ON DELETE CASCADE
);

ALTER TABLE admission_applications
  ADD COLUMN requested_package_id INTEGER;

ALTER TABLE admission_applications
  ADD COLUMN requested_fee REAL;

ALTER TABLE admission_applications
  ADD COLUMN requested_schedule TEXT;

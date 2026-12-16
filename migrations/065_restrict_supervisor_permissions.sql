-- =========================================================
-- الأوَّابين — Phase 5 follow-up
-- Restrict supervisor role permissions to read-only follow-up
-- scopes. No finance, prices, settings, role admin, deletion or
-- write permissions outside notifications.
-- Admin/owner keep full access.
-- =========================================================

DELETE FROM role_permissions WHERE role = 'supervisor';

INSERT OR IGNORE INTO role_permissions (role, permission, enabled) VALUES
  ('supervisor', 'notifications.read', 1),
  ('supervisor', 'notifications.write', 1),
  ('supervisor', 'reports.read', 1),
  ('supervisor', 'students.read', 1),
  ('supervisor', 'circles.read', 1),
  ('supervisor', 'teachers.read', 1),
  ('supervisor', 'attendance.read', 1),
  ('supervisor', 'quran.read', 1),
  ('supervisor', 'wird.read', 1),
  ('supervisor', 'tests.read', 1),
  ('supervisor', 'documents.read', 1),
  ('supervisor', 'sessions.read', 1),
  ('supervisor', 'schedule.series.read', 1),
  ('supervisor', 'schedule.leave.read', 1);

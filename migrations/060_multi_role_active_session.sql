/*
 * الأوَّابين
 * 060 — Active role per session (multi-role switching).
 *
 * A user may own several roles in `user_roles`. The active role is
 * kept per login session, so she can switch between her roles from
 * the same account without creating a second account.
 * The legacy `users.role` column is not changed.
 *
 * One new column on auth_sessions only. No row is deleted.
 *
 * NOT APPLIED to the production database yet.
 */

ALTER TABLE auth_sessions ADD COLUMN active_role TEXT;

CREATE INDEX IF NOT EXISTS idx_auth_sessions_active_role
ON auth_sessions(active_role);

/*
 * الأوَّابين
 * 055 — Owner and sponsor role permissions
 *
 * The six roles live in `user_roles`, which has no CHECK
 * constraint. The legacy `users.role` column keeps one base role
 * for backward compatibility.
 *
 * The `role_permissions.role` CHECK only knew five roles, so it is
 * rebuilt here with the six roles. Only this small lookup table is
 * rebuilt. No user, student, teacher, guardian, session, payment or
 * notification row is touched.
 *
 * This migration also copies the legacy `users.role` value into
 * `user_roles` for every user that has no role row yet, so the
 * active role always comes from `user_roles`.
 *
 * NOT APPLIED to the production database yet.
 */

CREATE TABLE role_permissions_055 (
  id INTEGER PRIMARY KEY AUTOINCREMENT,

  role TEXT NOT NULL
    CHECK (
      role IN (
        'admin',
        'supervisor',
        'teacher',
        'student',
        'guardian',
        'owner',
        'sponsor'
      )
    ),

  permission TEXT NOT NULL,

  enabled INTEGER NOT NULL DEFAULT 1
    CHECK (enabled IN (0, 1)),

  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,

  UNIQUE(role, permission)
);

INSERT INTO role_permissions_055 (
  id,
  role,
  permission,
  enabled,
  created_at
)
SELECT
  id,
  role,
  permission,
  enabled,
  created_at
FROM role_permissions;

DROP TABLE role_permissions;

ALTER TABLE role_permissions_055 RENAME TO role_permissions;

CREATE INDEX IF NOT EXISTS idx_role_permissions_permission
ON role_permissions(permission);

/* ---------- Backfill explicit roles ---------- */

INSERT INTO user_roles (user_id, role, enabled)
SELECT u.id, u.role, 1
FROM users u
WHERE u.role IS NOT NULL
  AND u.role != ''
  AND NOT EXISTS (
    SELECT 1
    FROM user_roles r
    WHERE r.user_id = u.id
  );

/* ---------- Owner permissions ---------- */

/*
 * The owner has full control. She gets every permission the admin
 * role already has, plus the report and settings permissions.
 */
INSERT OR IGNORE INTO role_permissions (role, permission, enabled)
SELECT 'owner', permission, 1
FROM role_permissions
WHERE role = 'admin';

INSERT OR IGNORE INTO role_permissions (role, permission, enabled)
VALUES
  ('owner', 'reports.read', 1),
  ('owner', 'reports.write', 1),
  ('owner', 'settings.read', 1),
  ('owner', 'settings.write', 1);

/*
 * The sponsor reads her own sponsorships and the reports released
 * to her. The API limits every row to sponsor_user_id, and the
 * auth layer also allows this one permission for the sponsor role.
 */
INSERT OR IGNORE INTO role_permissions (role, permission, enabled)
VALUES
  ('sponsor', 'sponsorships.read', 1),
  ('sponsor', 'reports.read', 1),
  ('sponsor', 'notifications.read', 1),
  ('sponsor', 'notifications.write', 1);

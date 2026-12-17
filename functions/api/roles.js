// =========================================================
// الأوَّابين — Role management from settings (migration 020)
// functions/api/roles.js
//
// GET  admin/owner: users with their enabled roles
// POST admin/owner: { user_id, roles: [...] } replace roles
// Owner role can be granted/revoked only by an owner.
// The last admin/owner of the academy cannot be removed.
// =========================================================

import {
  json,
  requirePermission,
  getUserRoles,
  writeAudit,
} from "./_auth.js";

const ALLOWED_ROLES = [
  "student",
  "guardian",
  "teacher",
  "supervisor",
  "admin",
  "owner",
  "sponsor",
];

const ROLE_LABELS = {
  student: "طالبة",
  guardian: "ولي أمر",
  teacher: "معلمة",
  supervisor: "مشرفة",
  admin: "إدارة",
  owner: "مالكة",
  sponsor: "كافلة",
};

function errorResponse(code, status = 400, message = "") {
  return json({ success: false, error: code, ...(message ? { message } : {}) }, status);
}

function activeRoleOf(user) {
  return user?.active_role || user?.role || "";
}

function isAdminActor(user) {
  return ["admin", "owner"].includes(activeRoleOf(user));
}

async function listUsers(db) {
  const result = await db
    .prepare(`
      SELECT id, full_name, phone, email, status, role AS legacy_role, created_at
      FROM users
      ORDER BY id ASC
      LIMIT 1000
    `)
    .all();

  const rows = result?.results || [];
  const users = [];

  for (const user of rows) {
    const roles = await getUserRoles(db, user.id, user.legacy_role);
    users.push({
      id: user.id,
      full_name: user.full_name,
      phone: user.phone,
      email: user.email,
      status: user.status,
      legacy_role: user.legacy_role,
      roles,
      active_role: roles.includes("owner")
        ? "owner"
        : roles.includes("admin")
          ? "admin"
          : roles[0] || user.legacy_role || null,
      created_at: user.created_at,
    });
  }

  return users;
}

export async function onRequestGet({ request, env }) {
  const auth = await requirePermission(request, env, "settings.read");
  if (!auth.ok) return auth.response;

  if (!isAdminActor(auth.user)) {
    return errorResponse("ADMIN_ONLY", 403);
  }

  const users = await listUsers(env.DB);
  return json({
    success: true,
    roles: ALLOWED_ROLES.map((role) => ({ role, label: ROLE_LABELS[role] })),
    users,
  });
}

export async function onRequestPost({ request, env }) {
  const auth = await requirePermission(request, env, "settings.write");
  if (!auth.ok) return auth.response;

  if (!isAdminActor(auth.user)) {
    return errorResponse("ADMIN_ONLY", 403);
  }

  const db = env.DB;
  const body = await request.json().catch(() => ({}));
  const userId = Number(body?.user_id);

  if (!Number.isInteger(userId) || userId <= 0) {
    return errorResponse("USER_ID_REQUIRED");
  }

  if (!Array.isArray(body?.roles)) {
    return errorResponse("ROLES_REQUIRED");
  }

  const roles = [...new Set(
    body.roles
      .map((role) => String(role ?? "").trim())
      .filter(Boolean)
  )];

  if (!roles.length) {
    return errorResponse("AT_LEAST_ONE_ROLE_REQUIRED");
  }

  const invalid = roles.find((role) => !ALLOWED_ROLES.includes(role));
  if (invalid) {
    return errorResponse("INVALID_ROLE", 400, `الدور غير معروف: ${invalid}`);
  }

  const target = await db
    .prepare(`SELECT id, full_name, role, status FROM users WHERE id = ?1 LIMIT 1`)
    .bind(userId)
    .first();

  if (!target) {
    return errorResponse("USER_NOT_FOUND", 404);
  }

  const oldRoles = await getUserRoles(db, target.id, target.role);
  const actorIsOwner = activeRoleOf(auth.user) === "owner";

  if (!actorIsOwner && (oldRoles.includes("owner") || roles.includes("owner"))) {
    return errorResponse("OWNER_ROLE_REQUIRES_OWNER", 403, "دور المالكة يُدار من حساب المالكة فقط.");
  }

  const removesOwner = oldRoles.includes("owner") && !roles.includes("owner");
  const removesAdmin = oldRoles.includes("admin") && !roles.includes("admin");

  if (removesOwner || removesAdmin) {
    const others = await db
      .prepare(`
        SELECT COUNT(*) AS count
        FROM users u
        LEFT JOIN user_roles ur ON ur.user_id = u.id AND ur.enabled = 1
        WHERE u.id != ?1
          AND u.status = 'active'
          AND (
            ur.role IN ('admin', 'owner')
            OR (u.role = 'admin' AND NOT EXISTS (
              SELECT 1 FROM user_roles x WHERE x.user_id = u.id AND x.enabled = 1
            ))
          )
      `)
      .bind(target.id)
      .first();

    if (Number(others?.count || 0) === 0) {
      return errorResponse("LAST_ADMIN_CANNOT_BE_REMOVED", 409, "لا يمكن إزالة آخر إدارة/مالكة من الأكاديمية.");
    }
  }

  const oldSet = [...oldRoles].sort();
  const newSet = [...roles].sort();

  if (oldSet.join(",") !== newSet.join(",")) {
    await db.prepare(`DELETE FROM user_roles WHERE user_id = ?1`).bind(target.id).run();

    for (const role of roles) {
      await db
        .prepare(`
          INSERT INTO user_roles (user_id, role, enabled, updated_at)
          VALUES (?1, ?2, 1, CURRENT_TIMESTAMP)
        `)
        .bind(target.id, role)
        .run();
    }

    await writeAudit(env, {
      userId: auth.user.id,
      action: "user.roles_updated",
      entityType: "user",
      entityId: target.id,
      details: {
        target_name: target.full_name,
        old_roles: oldSet,
        new_roles: newSet,
      },
      oldValues: { roles: oldSet },
      newValues: { roles: newSet },
      status: "success",
      request,
    });
  }

  const updatedRoles = await getUserRoles(db, target.id, target.role);

  return json({
    success: true,
    message: "تم حفظ أدوار المستخدمة.",
    user: {
      id: target.id,
      full_name: target.full_name,
      roles: updatedRoles,
    },
  });
}

export async function onRequest(context) {
  const method = context.request.method.toUpperCase();
  if (method === "GET") return onRequestGet(context);
  if (method === "POST") return onRequestPost(context);
  return errorResponse("METHOD_NOT_ALLOWED", 405);
}

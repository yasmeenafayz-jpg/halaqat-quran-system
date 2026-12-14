// =========================================================
// الأوَّابين — Administrative audit log
// functions/api/audit-logs.js
//
// Read only. Staff with `settings.read` can follow the
// sensitive operations that the APIs already record in
// `audit_logs`.
// =========================================================

import {
  json,
  requirePermission,
} from "./_auth.js";

function errorResponse(code, status = 400) {
  return json({ success: false, error: code }, status);
}

function clean(value) {
  return typeof value === "string" ? value.trim() : "";
}

function validId(value) {
  const id = Number(value);
  return Number.isInteger(id) && id > 0;
}

export async function onRequestGet(context) {
  const { request, env } = context;

  const db = env?.DB;
  if (!db) return errorResponse("DATABASE_NOT_CONFIGURED", 503);

  const permission = await requirePermission(
    request,
    env,
    "settings.read"
  );

  if (!permission.ok) return permission.response;

  const url = new URL(request.url);

  const action = clean(url.searchParams.get("action"));
  const userId = Number(url.searchParams.get("user_id"));
  const limitRaw = Number(url.searchParams.get("limit"));
  const limit =
    Number.isInteger(limitRaw) && limitRaw > 0
      ? Math.min(limitRaw, 200)
      : 100;

  const params = [];
  const where = [];

  if (action) {
    params.push(action);
    where.push(`a.action = ?${params.length}`);
  }

  if (validId(userId)) {
    params.push(userId);
    where.push(`a.user_id = ?${params.length}`);
  }

  params.push(limit);

  const result = await db
    .prepare(`
      SELECT
        a.id,
        a.user_id,
        a.action,
        a.entity_type,
        a.entity_id,
        a.details,
        a.ip_address,
        a.created_at,
        u.full_name AS user_name
      FROM audit_logs a
      LEFT JOIN users u ON u.id = a.user_id
      ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
      ORDER BY a.created_at DESC, a.id DESC
      LIMIT ?${params.length}
    `)
    .bind(...params)
    .all();

  return json({
    success: true,
    data: result?.results || [],
  });
}

export async function onRequest(context) {
  if (context.request.method.toUpperCase() === "GET") {
    return onRequestGet(context);
  }

  return errorResponse("METHOD_NOT_ALLOWED", 405);
}

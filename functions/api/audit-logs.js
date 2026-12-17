// =========================================================
// الأوَّابين — Administrative audit log
// functions/api/audit-logs.js
//
// Read only. Admin/owner (settings.read) follow sensitive
// operations recorded in audit_logs. Supports action/user/
// entity/status/date/search filters and CSV export.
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

function csvCell(value) {
  const text = String(value ?? "");
  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

function csvResponse(rows, filename) {
  const body =
    "\uFEFF" +
    rows
      .map((row) => row.map(csvCell).join(","))
      .join("\r\n");
  return new Response(body, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
}

export async function onRequestGet(context) {
  const { request, env } = context;

  const db = env?.DB;
  if (!db) return errorResponse("DATABASE_NOT_CONFIGURED", 503);

  const permission = await requirePermission(request, env, "settings.read");
  if (!permission.ok) return permission.response;

  const url = new URL(request.url);
  const action = clean(url.searchParams.get("action"));
  const entityType = clean(url.searchParams.get("entity_type"));
  const status = clean(url.searchParams.get("status"));
  const search = clean(url.searchParams.get("search"));
  const from = clean(url.searchParams.get("from"));
  const to = clean(url.searchParams.get("to"));
  const userId = Number(url.searchParams.get("user_id"));
  const format = clean(url.searchParams.get("format"));
  const limitRaw = Number(url.searchParams.get("limit"));
  const limit =
    Number.isInteger(limitRaw) && limitRaw > 0
      ? Math.min(limitRaw, format === "csv" ? 5000 : 500)
      : format === "csv"
        ? 2000
        : 150;

  const params = [];
  const where = [];

  if (action) {
    params.push(`%${action}%`);
    where.push(`a.action LIKE ?${params.length}`);
  }

  if (entityType) {
    params.push(entityType);
    where.push(`a.entity_type = ?${params.length}`);
  }

  if (status) {
    params.push(status);
    where.push(`COALESCE(a.status, 'success') = ?${params.length}`);
  }

  if (validId(userId)) {
    params.push(userId);
    where.push(`a.user_id = ?${params.length}`);
  }

  if (/^\d{4}-\d{2}-\d{2}$/.test(from)) {
    params.push(from);
    where.push(`date(a.created_at) >= ?${params.length}`);
  }

  if (/^\d{4}-\d{2}-\d{2}$/.test(to)) {
    params.push(to);
    where.push(`date(a.created_at) <= ?${params.length}`);
  }

  if (search) {
    params.push(`%${search}%`, `%${search}%`, `%${search}%`, `%${search}%`);
    where.push(`(
      a.details LIKE ?${params.length - 3}
      OR a.action LIKE ?${params.length - 2}
      OR a.entity_type LIKE ?${params.length - 1}
      OR COALESCE(u.full_name, '') LIKE ?${params.length}
    )`);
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
        a.status,
        a.old_values,
        a.new_values,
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

  const rows = result?.results || [];

  if (format === "csv") {
    const header = [
      "id",
      "created_at",
      "user_id",
      "user_name",
      "action",
      "entity_type",
      "entity_id",
      "status",
      "details",
      "old_values",
      "new_values",
      "ip_address",
    ];
    const csvRows = [header];
    for (const row of rows) csvRows.push(header.map((key) => row[key] ?? ""));
    return csvResponse(csvRows, `audit-log-${new Date().toISOString().slice(0, 10)}.csv`);
  }

  const statuses = await db
    .prepare(`SELECT DISTINCT COALESCE(status, 'success') AS status FROM audit_logs ORDER BY status`)
    .all()
    .catch(() => ({ results: [] }));

  return json({
    success: true,
    data: rows,
    count: rows.length,
    filters: {
      actions: [],
      statuses: (statuses?.results || []).map((row) => row.status),
    },
  });
}

export async function onRequest(context) {
  if (context.request.method.toUpperCase() === "GET") {
    return onRequestGet(context);
  }

  return errorResponse("METHOD_NOT_ALLOWED", 405);
}

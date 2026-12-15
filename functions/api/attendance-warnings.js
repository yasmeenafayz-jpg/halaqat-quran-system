// =========================================================
// الأوَّابين — Attendance warnings (>3 unexcused absences/month)
// functions/api/attendance-warnings.js
//
// GET   ?student_id=&include_resolved=1
// PATCH { id, action: "notify_guardian" | "separate" | "resolve" | "acknowledge" }
// =========================================================

import { requireAuth, writeAudit, json } from "./_auth.js";
import { resolveUserScope, hasGlobalScope } from "./_scope.js";
import { createNotification } from "./_notifications.js";

function ok(data, status = 200) {
  return json({ success: true, ...data }, status);
}

function fail(error, message, status = 400) {
  return json({ success: false, error, message }, status);
}

function validId(value) {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function activeRole(user) {
  return user?.active_role || user?.role || null;
}

async function teacherIdFor(db, user) {
  if (validId(user?.teacher_id)) return Number(user.teacher_id);
  const row = await db
    .prepare(`SELECT id FROM teachers WHERE user_id = ? LIMIT 1`)
    .bind(Number(user?.id))
    .first()
    .catch(() => null);
  return validId(row?.id);
}

async function canManageWarning(db, user, warning) {
  if (hasGlobalScope(user)) return true;
  if (activeRole(user) !== "teacher") return false;
  const teacherId = await teacherIdFor(db, user);
  if (!teacherId) return false;
  const circle = await db
    .prepare(`SELECT teacher_id FROM circles WHERE id = ? LIMIT 1`)
    .bind(Number(warning.circle_id))
    .first()
    .catch(() => null);
  return Number(circle?.teacher_id) === Number(teacherId);
}

export async function onRequestGet({ request, env }) {
  const auth = await requireAuth(request, env);
  if (!auth.ok) return auth.response;
  const user = auth.user;
  if (activeRole(user) === "sponsor") {
    return fail("FORBIDDEN", "الكافلة لا تملك صلاحية قراءة تنبيهات الغياب.", 403);
  }

  const db = env.DB;
  const url = new URL(request.url);
  const scope = await resolveUserScope(db, user);
  const includeResolved = ["1", "true"].includes(url.searchParams.get("include_resolved") || "");

  let requestedStudentId = null;
  const rawStudent = url.searchParams.get("student_id");
  if (rawStudent !== null && rawStudent !== "") {
    requestedStudentId = validId(rawStudent);
    if (!requestedStudentId) return fail("INVALID_STUDENT_ID", "معرّف الطالبة غير صحيح.");
    if (!scope.all && !scope.studentIds.includes(requestedStudentId)) {
      return fail("FORBIDDEN", "لا يمكنك الوصول إلى تنبيهات هذه الطالبة.", 403);
    }
  }

  const where = [];
  const bindings = [];

  if (!includeResolved) where.push("w.status IN ('open', 'acknowledged')");
  if (requestedStudentId) {
    bindings.push(requestedStudentId);
    where.push(`w.student_id = ?${bindings.length}`);
  } else if (!scope.all) {
    if (!scope.studentIds.length) return ok({ data: [], warnings: [], count: 0 });
    const marks = scope.studentIds.map((id) => {
      bindings.push(id);
      return `?${bindings.length}`;
    });
    where.push(`w.student_id IN (${marks.join(", ")})`);
  }

  let teacherFilter = "";
  if (!scope.all && activeRole(user) === "teacher") {
    const teacherId = await teacherIdFor(db, user);
    if (teacherId) {
      bindings.push(teacherId);
      teacherFilter = ` AND c.teacher_id = ?${bindings.length}`;
    }
  }

  const rows = await db
    .prepare(
      `SELECT w.*, s.full_name AS student_name, s.status AS student_status,
              c.name AS circle_name, c.teacher_id,
              u.full_name AS action_by_name
       FROM attendance_warnings w
       LEFT JOIN students s ON s.id = w.student_id
       LEFT JOIN circles c ON c.id = w.circle_id
       LEFT JOIN users u ON u.id = w.action_by
       ${where.length ? `WHERE ${where.join(" AND ")}` : "WHERE 1=1"}
       ${teacherFilter}
       ORDER BY w.month_key DESC, w.absence_count DESC, w.id DESC
       LIMIT 200`
    )
    .bind(...bindings)
    .all();

  const data = (rows.results || []).map((row) => ({
    ...row,
    suggested_action: "notify_guardian",
    available_actions:
      hasGlobalScope(user)
        ? ["notify_guardian", "separate", "acknowledge", "resolve"]
        : ["notify_guardian", "acknowledge", "resolve"],
  }));

  return ok({ data, warnings: data, count: data.length });
}

export async function onRequestPatch({ request, env }) {
  const auth = await requireAuth(request, env);
  if (!auth.ok) return auth.response;
  const user = auth.user;
  const role = activeRole(user);
  if (role === "sponsor" || (!hasGlobalScope(user) && role !== "teacher")) {
    return fail("FORBIDDEN", "إجراءات تنبيهات الغياب متاحة للمعلمة والإدارة فقط.", 403);
  }

  const db = env.DB;
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object") return fail("INVALID_BODY", "بيانات الطلب غير صالحة.");

  const id = validId(body.id ?? body.warning_id);
  if (!id) return fail("WARNING_ID_REQUIRED", "معرّف التنبيه مطلوب.");

  const warning = await db
    .prepare(`SELECT * FROM attendance_warnings WHERE id = ? LIMIT 1`)
    .bind(id)
    .first();
  if (!warning) return fail("WARNING_NOT_FOUND", "التنبيه غير موجود.", 404);

  if (!(await canManageWarning(db, user, warning))) {
    return fail("FORBIDDEN", "لا يمكنك إدارة تنبيه خارج نطاقك.", 403);
  }

  const action = String(body.action || body.action_taken || "").trim();
  if (!["notify_guardian", "separate", "acknowledge", "resolve"].includes(action)) {
    return fail(
      "INVALID_ACTION",
      "الإجراء يجب أن يكون notify_guardian أو separate أو acknowledge أو resolve."
    );
  }

  if (action === "separate" && !hasGlobalScope(user)) {
    return fail("FORBIDDEN", "إجراء الفصل متاح للإدارة فقط.", 403);
  }

  const nowIso = new Date().toISOString();
  const student = await db
    .prepare(`SELECT id, full_name, user_id, status FROM students WHERE id = ? LIMIT 1`)
    .bind(warning.student_id)
    .first();

  let updated;

  if (action === "notify_guardian") {
    const guardians = await db
      .prepare(
        `SELECT g.user_id, g.full_name
         FROM student_guardians sg
         INNER JOIN guardians g ON g.id = sg.guardian_id
         WHERE sg.student_id = ?1 AND g.user_id IS NOT NULL`
      )
      .bind(warning.student_id)
      .all()
      .catch(() => ({ results: [] }));

    const recipients = new Set();
    for (const g of guardians.results || []) {
      if (g.user_id) recipients.add(Number(g.user_id));
    }
    if (student?.user_id) recipients.add(Number(student.user_id));

    const titleText = "تنبيه غياب غير معذور";
    const messageText =
      `تنبيه لولي الأمر: الطالبة ${student?.full_name || ""} لديها ${warning.absence_count} غيابات ` +
      `غير معذورة في شهر ${warning.month_key}. يُرجى متابعة الحضور أو تقديم عذر خلال 24 ساعة من الغياب.`;

    for (const userId of recipients) {
      try {
        await createNotification(db, {
          userId,
          studentId: warning.student_id,
          type: "attendance_warning_guardian",
          title: titleText,
          message: messageText,
          priority: "high",
          sourceType: "attendance_warning",
          sourceId: warning.id,
          dedupeKey: `attendance_warning_guardian:${warning.id}:${warning.absence_count}`,
        });
      } catch (error) {
        console.error("WARNING_GUARDIAN_NOTIFY_ERROR", error?.message || error);
      }
    }

    updated = await db
      .prepare(
        `UPDATE attendance_warnings
         SET guardian_notified_at = ?2, action_taken = 'notify_guardian',
             action_by = ?3, action_at = ?2,
             status = CASE WHEN status = 'open' THEN 'acknowledged' ELSE status END,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = ?1 RETURNING *`
      )
      .bind(id, nowIso, Number(user.id))
      .first();
  } else if (action === "separate") {
    if (student) {
      await db
        .prepare(`UPDATE students SET status = 'suspended', updated_at = CURRENT_TIMESTAMP WHERE id = ?`)
        .bind(warning.student_id)
        .run();
    }
    updated = await db
      .prepare(
        `UPDATE attendance_warnings
         SET action_taken = 'separate', action_by = ?2, action_at = ?3,
             status = 'acknowledged', updated_at = CURRENT_TIMESTAMP
         WHERE id = ?1 RETURNING *`
      )
      .bind(id, Number(user.id), nowIso)
      .first();
  } else if (action === "resolve") {
    updated = await db
      .prepare(
        `UPDATE attendance_warnings
         SET action_taken = 'resolve', action_by = ?2, action_at = ?3,
             status = 'resolved', updated_at = CURRENT_TIMESTAMP
         WHERE id = ?1 RETURNING *`
      )
      .bind(id, Number(user.id), nowIso)
      .first();
  } else {
    updated = await db
      .prepare(
        `UPDATE attendance_warnings
         SET action_taken = 'acknowledge', action_by = ?2, action_at = ?3,
             status = 'acknowledged', updated_at = CURRENT_TIMESTAMP
         WHERE id = ?1 RETURNING *`
      )
      .bind(id, Number(user.id), nowIso)
      .first();
  }

  await writeAudit(env, {
    userId: user.id,
    action: `attendance_warning.${action}`,
    entityType: "attendance_warning",
    entityId: id,
    details: {
      student_id: warning.student_id,
      month_key: warning.month_key,
      absence_count: warning.absence_count,
    },
    requestSource: request,
    request,
  });

  return ok({ message: "تم تنفيذ الإجراء على التنبيه.", data: updated });
}

export async function onRequest(context) {
  const method = context.request.method.toUpperCase();
  if (method === "GET") return onRequestGet(context);
  if (method === "PATCH") return onRequestPatch(context);
  return fail("METHOD_NOT_ALLOWED", "العملية غير مدعومة.", 405);
}

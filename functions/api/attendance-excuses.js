// =========================================================
// الأوَّابين — Attendance excuses (24-hour window)
// functions/api/attendance-excuses.js
//
// GET   ?student_id=&attendance_id=&session_id=
// POST  student or guardian submits an excuse for an absence,
//       only within 24 hours from the session start (Cairo time).
// PATCH admin/teacher approves or rejects; approval makes the
//       absence excused and removes it from attendance warnings.
// =========================================================

import { requireAuth, json, writeAudit } from "./_auth.js";
import { resolveUserScope, hasGlobalScope } from "./_scope.js";
import { cairoWallTimeToUtc } from "./_cairo.js";
import { recomputeAttendanceWarnings } from "./_attendance-warnings.js";
import { createNotification } from "./_notifications.js";
import { supervisorScopeIds } from "./_supervisor.js";

function clean(value) {
  if (value === undefined || value === null) return null;
  const text = String(value).trim();
  return text || null;
}

function validId(value) {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function activeRole(user) {
  return user?.active_role || user?.role || null;
}

function ok(data, status = 200) {
  return json({ success: true, ...data }, status);
}

function fail(error, status = 400, extra = {}) {
  return json({ success: false, error, message: extra.message || error, ...extra }, status);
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

export async function onRequestGet(context) {
  const { env, request } = context;
  try {
    const auth = await requireAuth(request, env);
    if (!auth.ok) return auth.response;

    const user = auth.user;
    const role = activeRole(user);
    if (role === "sponsor") {
      return fail("FORBIDDEN", 403, { message: "الكافلة لا تملك صلاحية قراءة الاعتذارات." });
    }

    const db = env.DB;
    const url = new URL(request.url);
    const scope = await resolveUserScope(db, user);
    const studentId = validId(url.searchParams.get("student_id"));
    const attendanceId = validId(url.searchParams.get("attendance_id"));
    const sessionId = validId(url.searchParams.get("session_id"));

    const where = [];
    const params = [];

    if (studentId) {
      if (!scope.all && !scope.studentIds.includes(studentId)) {
        return fail("FORBIDDEN", 403, { message: "لا يمكنك الوصول إلى اعتذارات هذه الطالبة." });
      }
      params.push(studentId);
      where.push(`ae.student_id = ?${params.length}`);
    } else if (!scope.all) {
      if (!scope.studentIds.length) return ok({ data: [], excuses: [] });
      const marks = scope.studentIds.map((id) => {
        params.push(id);
        return `?${params.length}`;
      });
      where.push(`ae.student_id IN (${marks.join(", ")})`);
    }

    if (attendanceId) {
      params.push(attendanceId);
      where.push(`ae.attendance_id = ?${params.length}`);
    }
    if (sessionId) {
      params.push(sessionId);
      where.push(`ae.session_id = ?${params.length}`);
    }

    if (!scope.all && role === "teacher") {
      const teacherId = await teacherIdFor(db, user);
      if (!teacherId) return ok({ data: [], excuses: [] });
      params.push(teacherId);
      where.push(
        `EXISTS (SELECT 1 FROM sessions s WHERE s.id = ae.session_id AND s.teacher_id = ?${params.length})`
      );
    }

    const result = await db
      .prepare(
        `SELECT ae.*, s.full_name AS student_name, ss.session_date, ss.start_time, ss.circle_id,
                c.name AS circle_name
         FROM attendance_excuses ae
         LEFT JOIN students s ON s.id = ae.student_id
         LEFT JOIN sessions ss ON ss.id = ae.session_id
         LEFT JOIN circles c ON c.id = ss.circle_id
         ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
         ORDER BY ae.submitted_at DESC, ae.id DESC
         LIMIT 300`
      )
      .bind(...params)
      .all();

    return ok({ data: result.results || [], excuses: result.results || [] });
  } catch (e) {
    console.error("ATTENDANCE_EXCUSE_GET_ERROR", e);
    return fail("ATTENDANCE_EXCUSE_GET_FAILED", 500, { message: "تعذر تحميل الاعتذارات." });
  }
}

export async function onRequestPost(context) {
  const { env, request } = context;
  try {
    const auth = await requireAuth(request, env);
    if (!auth.ok) return auth.response;

    const user = auth.user;
    const role = activeRole(user);
    if (role === "sponsor") {
      return fail("FORBIDDEN", 403, { message: "الكافلة لا تستطيع تقديم اعتذار." });
    }
    if (!["student", "guardian", "admin", "owner", "supervisor"].includes(role)) {
      return fail("FORBIDDEN", 403, { message: "تقديم الاعتذار متاح للطالبة أو ولي الأمر فقط." });
    }

    const db = env.DB;
    const data = await request.json().catch(() => null);
    if (!data || typeof data !== "object") return fail("INVALID_BODY", 400);

    const scope = await resolveUserScope(db, user);
    const attendanceId = validId(data.attendance_id ?? data.attendanceId);
    let studentId = validId(data.student_id ?? data.studentId);
    const sessionId = validId(data.session_id ?? data.sessionId);

    if (!attendanceId) return fail("INVALID_EXCUSE_REFERENCE", 400);

    if (role === "student") {
      const own = validId(user?.student_id) || scope.studentIds[0] || null;
      if (!own) return fail("FORBIDDEN", 403);
      if (studentId && studentId !== own) return fail("FORBIDDEN", 403);
      studentId = own;
    } else if (role === "guardian") {
      if (!studentId || !scope.studentIds.includes(studentId)) {
        return fail("FORBIDDEN", 403, { message: "يمكنك تقديم اعتذار لأبنائك فقط." });
      }
    } else if (!scope.all) {
      return fail("FORBIDDEN", 403);
    }

    const attendance = await db
      .prepare(
        `SELECT a.*, s.session_date, s.start_time, s.circle_id
         FROM attendance a
         LEFT JOIN sessions s ON s.id = a.session_id
         WHERE a.id = ? AND a.student_id = ? LIMIT 1`
      )
      .bind(attendanceId, studentId || 0)
      .first();

    if (!attendance) return fail("ATTENDANCE_NOT_FOUND", 404, { message: "سجل الحضور غير موجود." });
    if (sessionId && Number(attendance.session_id) !== Number(sessionId)) {
      return fail("INVALID_EXCUSE_REFERENCE", 400);
    }
    if (attendance.status !== "absent") {
      return fail("ATTENDANCE_NOT_ABSENT", 400, {
        message: "الاعتذار متاح لسجل الغياب فقط.",
      });
    }

    const existing = await db
      .prepare(`SELECT id FROM attendance_excuses WHERE attendance_id = ? LIMIT 1`)
      .bind(attendanceId)
      .first();
    if (existing) {
      return fail("EXCUSE_ALREADY_SUBMITTED", 409, { message: "تم تقديم اعتذار لهذا الغياب بالفعل." });
    }

    const excuseText = clean(data.excuse_text ?? data.excuse);
    if (!excuseText) {
      return fail("EXCUSE_TEXT_REQUIRED", 400, { message: "سبب الاعتذار مطلوب." });
    }

    const rules = await db
      .prepare(
        `SELECT excuse_deadline_hours FROM attendance_excuse_rules
         WHERE id = 1 AND active = 1 LIMIT 1`
      )
      .first()
      .catch(() => null);
    const deadlineHours = Number(rules?.excuse_deadline_hours ?? 24);
    const sessionStart = attendance.session_date && attendance.start_time
      ? cairoWallTimeToUtc(`${attendance.session_date}T${attendance.start_time}`)
      : null;

    const submittedAt = new Date();
    if (sessionStart) {
      if (submittedAt.getTime() < sessionStart.getTime()) {
        return fail("EXCUSE_NOT_OPEN", 409, {
          message: "لم يبدأ وقت الغياب بعد.",
          session_start: sessionStart.toISOString(),
        });
      }
      const deadline = new Date(sessionStart.getTime() + deadlineHours * 60 * 60 * 1000);
      if (submittedAt.getTime() > deadline.getTime()) {
        return fail("EXCUSE_DEADLINE_PASSED", 409, {
          message: `انتهت مهلة تقديم العذر (${deadlineHours} ساعة من بداية الغياب).`,
          deadline: deadline.toISOString(),
          deadline_hours: deadlineHours,
        });
      }
    }

    const result = await db
      .prepare(
        `INSERT INTO attendance_excuses
          (attendance_id, student_id, session_id, excuse_text, submitted_at, status)
         VALUES (?, ?, ?, ?, ?, 'pending')
         RETURNING *`
      )
      .bind(
        attendanceId,
        Number(attendance.student_id),
        Number(attendance.session_id),
        excuseText.slice(0, 2000),
        submittedAt.toISOString()
      )
      .first();

    await writeAudit(env, {
      userId: user.id,
      action: "attendance_excuse.submitted",
      entityType: "attendance_excuse",
      entityId: result?.id ?? null,
      details: { attendance_id: attendanceId, student_id: attendance.student_id },
      request,
    });

    return ok({ message: "تم إرسال الاعتذار وهو بانتظار المراجعة.", data: result }, 201);
  } catch (e) {
    console.error("ATTENDANCE_EXCUSE_POST_ERROR", e);
    return fail("ATTENDANCE_EXCUSE_CREATE_FAILED", 500, { message: "تعذر تقديم الاعتذار." });
  }
}

export async function onRequestPatch(context) {
  const { env, request } = context;
  try {
    const auth = await requireAuth(request, env);
    if (!auth.ok) return auth.response;

    const user = auth.user;
    const role = activeRole(user);
    const admin = hasGlobalScope(user);
    if (role === "sponsor" || (!admin && !["teacher", "supervisor"].includes(role))) {
      return fail("FORBIDDEN", 403, { message: "مراجعة الاعتذارات متاحة للإدارة والمعلمة والمشرفة فقط." });
    }

    const data = await request.json().catch(() => null);
    const excuseId = validId(data?.id ?? data?.excuse_id ?? data?.excuseId);
    if (!excuseId) return fail("INVALID_EXCUSE_ID", 400);

    const escalateAction = clean(data?.action) === "escalate" || clean(data?.status) === "escalated";
    const status = clean(data?.status);
    if (!escalateAction && !["approved", "rejected", "pending"].includes(status)) {
      return fail("INVALID_EXCUSE_STATUS", 400);
    }

    const db = env.DB;
    const existing = await db
      .prepare(
        `SELECT ae.*, s.session_date, s.start_time, s.circle_id
         FROM attendance_excuses ae
         LEFT JOIN sessions s ON s.id = ae.session_id
         WHERE ae.id = ? LIMIT 1`
      )
      .bind(excuseId)
      .first();
    if (!existing) return fail("EXCUSE_NOT_FOUND", 404, { message: "الاعتذار غير موجود." });

    if (!admin && role === "supervisor") {
      const scope = await supervisorScopeIds(db, user.id);
      if (!scope.studentIds.includes(Number(existing.student_id))) {
        return fail("FORBIDDEN", 403, { message: "لا يمكنك مراجعة اعتذار خارج حلقاتك المسندة." });
      }
      if (escalateAction) {
        if (existing.status !== "pending") return fail("EXCUSE_ALREADY_REVIEWED", 409);
        const updated = await db
          .prepare(`UPDATE attendance_excuses SET escalated_by = ?2, escalated_at = ?3, escalation_note = ?4, updated_at = CURRENT_TIMESTAMP WHERE id = ?1 RETURNING *`)
          .bind(excuseId, user.id, new Date().toISOString(), clean(data?.note) || null)
          .first();
        const admins = await db.prepare(`SELECT DISTINCT user_id FROM user_roles WHERE role IN ('admin','owner') AND enabled = 1`).all().catch(() => ({ results: [] }));
        for (const adminRow of admins?.results || []) {
          try {
            await createNotification(db, {
              userId: adminRow.user_id, studentId: existing.student_id, type: "attendance_excuse_escalated",
              title: "عذر مرفوع من المشرفة", message: "رفعت المشرفة عذر غياب للإدارة.", priority: "high",
              sourceType: "attendance_excuse", sourceId: excuseId, dedupeKey: `attendance_excuse_escalated:${excuseId}`,
            });
          } catch {}
        }
        await writeAudit(env, { userId: user.id, action: "supervisor.excuse_escalated", entityType: "attendance_excuse", entityId: excuseId, details: { student_id: existing.student_id }, request });
        return ok({ message: "تم رفع الاعتذار للإدارة.", data: updated });
      }
    } else if (!admin) {
      const teacherId = await teacherIdFor(db, user);
      if (!teacherId) return fail("FORBIDDEN", 403);
      const owns = await db
        .prepare(
          `SELECT 1 FROM attendance_excuses ae
           INNER JOIN sessions s ON s.id = ae.session_id
           WHERE ae.id = ? AND s.teacher_id = ? LIMIT 1`
        )
        .bind(excuseId, teacherId)
        .first();
      if (!owns) return fail("FORBIDDEN", 403, { message: "لا يمكنك مراجعة اعتذار خارج حلقاتك." });
    }

    const reviewedAt = new Date().toISOString();
    const updated = await db
      .prepare(
        `UPDATE attendance_excuses
         SET status = ?2, reviewed_at = ?3, reviewed_by = ?4, updated_at = CURRENT_TIMESTAMP
         WHERE id = ?1 RETURNING *`
      )
      .bind(excuseId, status, reviewedAt, Number(user.id))
      .first();

    if (status === "approved") {
      await db
        .prepare(
          `UPDATE attendance
           SET status = 'excused',
               note = COALESCE(note, '') || CASE WHEN COALESCE(note, '') = '' THEN '' ELSE ' · ' END || 'غياب معذور',
               updated_at = CURRENT_TIMESTAMP
           WHERE id = ?`
        )
        .bind(existing.attendance_id)
        .run();
    } else if (status === "rejected") {
      await db
        .prepare(
          `UPDATE attendance SET status = 'absent', updated_at = CURRENT_TIMESTAMP
           WHERE id = ? AND status = 'excused'`
        )
        .bind(existing.attendance_id)
        .run();
    }

    await recomputeAttendanceWarnings(env, {
      studentId: existing.student_id,
      circleId: existing.circle_id || null,
      date: existing.session_date || null,
    });

    const student = await db
      .prepare(`SELECT user_id, full_name FROM students WHERE id = ? LIMIT 1`)
      .bind(existing.student_id)
      .first()
      .catch(() => null);
    if (student?.user_id) {
      try {
        await createNotification(db, {
          userId: Number(student.user_id),
          studentId: existing.student_id,
          type: "attendance_excuse_reviewed",
          title: status === "approved" ? "تم قبول الاعتذار" : "تم رفض الاعتذار",
          message:
            status === "approved"
              ? "تم قبول عذر الغياب، وأصبح الغياب معذورًا."
              : "تم رفض عذر الغياب، وبقي الغياب غير معذور.",
          priority: "normal",
          sourceType: "attendance_excuse",
          sourceId: excuseId,
          dedupeKey: `attendance_excuse_review:${excuseId}:${status}`,
        });
      } catch (error) {
        console.error("EXCUSE_REVIEW_NOTIFY_ERROR", error?.message || error);
      }
    }

    await writeAudit(env, {
      userId: user.id,
      action: role === "supervisor" ? "supervisor.excuse_reviewed" : "attendance_excuse.reviewed",
      entityType: "attendance_excuse",
      entityId: excuseId,
      details: { status, student_id: existing.student_id, by_role: role },
      request,
    });

    return ok({ message: "تم تحديث حالة الاعتذار.", data: updated });
  } catch (e) {
    console.error("ATTENDANCE_EXCUSE_PATCH_ERROR", e);
    return fail("ATTENDANCE_EXCUSE_UPDATE_FAILED", 500, { message: "تعذر تحديث الاعتذار." });
  }
}

export async function onRequest(context) {
  const method = context.request.method.toUpperCase();
  if (method === "GET") return onRequestGet(context);
  if (method === "POST") return onRequestPost(context);
  if (method === "PATCH") return onRequestPatch(context);
  return fail("METHOD_NOT_ALLOWED", 405);
}

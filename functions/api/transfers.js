// =========================================================
// الأوَّابين — Unified student transfer between circles
// functions/api/transfers.js
//
// GET  /api/transfers[?student_id=&circle_id=]
// POST /api/transfers  { student_id, from_circle_id, to_circle_id,
//                        reason, effective_date }
//
// - One unified transfer operation with reason, date and history.
// - Prevents duplicate transfer on the same date and active enrollment
//   in the target circle.
// - Prevents schedule conflicts between the target circle and the
//   student's other active circles.
// - Checks target capacity with the shared capacity helper.
// - Admin/owner/supervisor only; sponsor/student/guardian/teacher 403 on write.
// =========================================================

import { getCurrentUser, writeAudit } from "./_auth.js";
import { hasGlobalScope, resolveUserScope } from "./_scope.js";
import { canAddStudentToCircle, getCircleType } from "./_circle-capacity.js";

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

function fail(code, status = 400, extra = {}) {
  return json({ success: false, error: code, ...extra }, status);
}

function clean(value) {
  return String(value ?? "").trim();
}

function validId(value) {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : null;
}

function todayCairo() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Cairo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function validDate(value) {
  return /^\d{4}-\d{2}-\d{2}$/.test(clean(value));
}

function parseWeekdays(series) {
  let days = null;
  if (series.weekdays_json) {
    try {
      const parsed = JSON.parse(series.weekdays_json);
      if (Array.isArray(parsed)) {
        days = parsed.map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6);
      }
    } catch {
      days = null;
    }
  }
  if (!days || !days.length) {
    if (series.recurrence_type === "daily") {
      days = [0, 1, 2, 3, 4, 5, 6];
    } else if (series.start_date) {
      days = [new Date(`${series.start_date}T00:00:00Z`).getUTCDay()];
    } else {
      days = [];
    }
  }
  return [...new Set(days)];
}

function minutes(value) {
  const match = /^(\d{1,2}):(\d{2})/.exec(clean(value));
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

async function circleSlots(db, circleId) {
  const slots = [];

  const series = await db
    .prepare(`
      SELECT id, title, weekdays_json, recurrence_type, start_time, end_time, start_date
      FROM schedule_series
      WHERE circle_id = ?1 AND status IN ('active', 'paused')
    `)
    .bind(circleId)
    .all();

  for (const row of series.results || []) {
    for (const weekday of parseWeekdays(row)) {
      slots.push({
        source: "schedule_series",
        series_id: row.id,
        title: row.title,
        weekday,
        start_time: row.start_time,
        end_time: row.end_time,
      });
    }
  }

  const recurring = await db
    .prepare(`
      SELECT id, weekday, start_time, end_time, notes
      FROM recurring_schedules
      WHERE circle_id = ?1 AND active = 1
    `)
    .bind(circleId)
    .all()
    .catch(() => ({ results: [] }));

  for (const row of recurring.results || []) {
    slots.push({
      source: "recurring_schedules",
      series_id: null,
      title: row.notes || null,
      weekday: Number(row.weekday),
      start_time: row.start_time,
      end_time: row.end_time,
    });
  }

  return slots;
}

function slotsConflict(a, b) {
  if (Number(a.weekday) !== Number(b.weekday)) return false;
  const aStart = minutes(a.start_time);
  const aEnd = minutes(a.end_time);
  const bStart = minutes(b.start_time);
  const bEnd = minutes(b.end_time);
  if ([aStart, aEnd, bStart, bEnd].some((n) => n === null)) return false;
  return aStart < bEnd && bStart < aEnd;
}

async function serializeTransfer(db, row) {
  const fromCircle = await db
    .prepare(`SELECT id, name, circle_type FROM circles WHERE id = ?1`)
    .bind(row.from_circle_id)
    .first();
  const toCircle = await db
    .prepare(`SELECT id, name, circle_type FROM circles WHERE id = ?1`)
    .bind(row.to_circle_id)
    .first();
  const student = await db
    .prepare(`SELECT id, full_name, student_code FROM students WHERE id = ?1`)
    .bind(row.student_id)
    .first();

  return {
    ...row,
    student_name: student?.full_name || null,
    student_code: student?.student_code || null,
    from_circle_name: fromCircle?.name || row.from_circle_id,
    from_circle_type: fromCircle?.circle_type || null,
    to_circle_name: toCircle?.name || row.to_circle_id,
    to_circle_type: toCircle?.circle_type || null,
  };
}

export async function onRequestGet(context) {
  const { request, env } = context;
  const db = env?.DB;
  if (!db) return fail("DATABASE_NOT_CONFIGURED", 503);

  const user = await getCurrentUser(request, env);
  if (!user) return fail("UNAUTHORIZED", 401);

  const activeRole = user.active_role || user.role;
  if (activeRole === "sponsor") return fail("FORBIDDEN", 403);

  const staff = hasGlobalScope(user);
  const scope = await resolveUserScope(db, user);
  const url = new URL(request.url);
  const studentId = validId(url.searchParams.get("student_id"));
  const circleId = validId(url.searchParams.get("circle_id"));

  let sql = `SELECT * FROM student_circle_transfers WHERE 1 = 1`;
  const params = [];

  if (studentId) {
    params.push(studentId);
    sql += ` AND student_id = ?${params.length}`;
  }

  if (circleId) {
    params.push(circleId, circleId);
    sql += ` AND (from_circle_id = ?${params.length - 1} OR to_circle_id = ?${params.length})`;
  }

  if (!staff) {
    if (scope.studentIds.length) {
      const marks = scope.studentIds.map((id) => {
        params.push(id);
        return `?${params.length}`;
      });
      sql += ` AND student_id IN (${marks.join(", ")})`;
    } else {
      return fail("FORBIDDEN", 403);
    }
  }

  sql += ` ORDER BY created_at DESC, id DESC LIMIT 300`;
  const rows = await db.prepare(sql).bind(...params).all();
  const data = [];
  for (const row of rows.results || []) data.push(await serializeTransfer(db, row));

  return json({ success: true, data, count: data.length });
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const db = env?.DB;
  if (!db) return fail("DATABASE_NOT_CONFIGURED", 503);

  const user = await getCurrentUser(request, env);
  if (!user) return fail("UNAUTHORIZED", 401);

  if (!hasGlobalScope(user)) return fail("FORBIDDEN", 403);

  let body;
  try {
    body = await request.json();
  } catch {
    return fail("INVALID_JSON");
  }

  if (!body || typeof body !== "object") return fail("INVALID_REQUEST_BODY");

  const studentId = validId(body.student_id);
  const fromCircleId = validId(body.from_circle_id);
  const toCircleId = validId(body.to_circle_id);
  const reason = clean(body.reason);
  const effectiveDate = validDate(body.effective_date) ? clean(body.effective_date) : todayCairo();

  if (!studentId || !fromCircleId || !toCircleId) {
    return fail("STUDENT_AND_BOTH_CIRCLES_REQUIRED");
  }
  if (!reason) return fail("TRANSFER_REASON_REQUIRED");
  if (fromCircleId === toCircleId) return fail("SAME_CIRCLE", 400);

  try {
    const student = await db
      .prepare(`SELECT id, full_name, status FROM students WHERE id = ?1 AND status != 'deleted' LIMIT 1`)
      .bind(studentId)
      .first();
    if (!student) return fail("STUDENT_NOT_FOUND", 404);

    const fromCircle = await db.prepare(`SELECT * FROM circles WHERE id = ?1 LIMIT 1`).bind(fromCircleId).first();
    const toCircle = await db.prepare(`SELECT * FROM circles WHERE id = ?1 LIMIT 1`).bind(toCircleId).first();
    if (!fromCircle) return fail("FROM_CIRCLE_NOT_FOUND", 404);
    if (!toCircle) return fail("TO_CIRCLE_NOT_FOUND", 404);

    if (["closed", "completed", "archived", "inactive"].includes(clean(toCircle.status))) {
      return fail("TARGET_CIRCLE_NOT_OPEN", 409, { target_status: toCircle.status });
    }

    const fromEnrollment = await db
      .prepare(`
        SELECT * FROM circle_enrollments
        WHERE student_id = ?1 AND circle_id = ?2
          AND status IN ('active', 'paused', 'pending')
        LIMIT 1
      `)
      .bind(studentId, fromCircleId)
      .first();
    if (!fromEnrollment) return fail("NOT_ENROLLED_IN_FROM_CIRCLE", 404);

    const targetEnrollment = await db
      .prepare(`SELECT * FROM circle_enrollments WHERE student_id = ?1 AND circle_id = ?2 LIMIT 1`)
      .bind(studentId, toCircleId)
      .first();

    if (targetEnrollment && ["active", "paused", "pending"].includes(clean(targetEnrollment.status))) {
      return fail("ALREADY_ENROLLED_IN_TARGET", 409);
    }

    if ([...new Set((await db.prepare(`SELECT * FROM student_circle_transfers WHERE student_id = ?1`).bind(studentId).all()).results?.map((r) => r.effective_date) || [])].includes(effectiveDate)) {
      return fail("DUPLICATE_TRANSFER", 409, {
        message: "توجد عملية نقل مسجلة لهذه الطالبة في نفس التاريخ.",
      });
    }

    const capacity = await canAddStudentToCircle(db, toCircle, studentId);
    if (!capacity.allowed) {
      return fail("TARGET_CIRCLE_FULL", 409, {
        capacity: capacity.capacity,
        count: capacity.count,
        message: "لا يوجد مقعد متاح في الحلقة الهدف.",
      });
    }

    /* ---------- schedule conflict check ---------- */
    const targetSlots = await circleSlots(db, toCircleId);
    const otherRows = await db
      .prepare(`
        SELECT ce.circle_id, c.name AS circle_name
        FROM circle_enrollments ce
        INNER JOIN circles c ON c.id = ce.circle_id
        WHERE ce.student_id = ?1
          AND ce.circle_id NOT IN (?2, ?3)
          AND ce.status IN ('active', 'paused', 'pending')
      `)
      .bind(studentId, fromCircleId, toCircleId)
      .all();

    const conflicts = [];

    for (const other of otherRows.results || []) {
      const otherSlots = await circleSlots(db, other.circle_id);
      for (const target of targetSlots) {
        for (const existing of otherSlots) {
          if (slotsConflict(target, existing)) {
            conflicts.push({
              circle_id: other.circle_id,
              circle_name: other.circle_name,
              target_weekday: target.weekday,
              target_start_time: target.start_time,
              target_end_time: target.end_time,
              existing_start_time: existing.start_time,
              existing_end_time: existing.end_time,
            });
          }
        }
      }
    }

    if (conflicts.length) {
      return fail("SCHEDULE_CONFLICT", 409, {
        message: "مواعيد الحلقة الهدف تتعارض مع حلقة أخرى للطالبة.",
        conflicts,
      });
    }

    const now = new Date().toISOString();

    await db
      .prepare(`
        UPDATE circle_enrollments
        SET status = 'completed', end_date = ?3, notes = TRIM(COALESCE(notes,'') || ' | نقل إلى ' || ?4), updated_at = ?5
        WHERE id = ?1 AND student_id = ?2
      `)
      .bind(fromEnrollment.id, studentId, effectiveDate, String(toCircle.name || toCircleId), now)
      .run();

    let toEnrollmentId = targetEnrollment?.id || null;

    if (targetEnrollment) {
      await db
        .prepare(`
          UPDATE circle_enrollments
          SET status = 'active', start_date = ?2, end_date = NULL,
              joined_via = 'transfer', notes = ?3, updated_at = ?4
          WHERE id = ?1
        `)
        .bind(targetEnrollment.id, effectiveDate, `نقل من ${fromCircle.name || fromCircleId}: ${reason}`, now)
        .run();
    } else {
      const inserted = await db
        .prepare(`
          INSERT INTO circle_enrollments (circle_id, student_id, start_date, status, joined_via, notes, created_at, updated_at)
          VALUES (?1, ?2, ?3, 'active', 'transfer', ?4, ?5, ?5)
          RETURNING id
        `)
        .bind(toCircleId, studentId, effectiveDate, `نقل من ${fromCircle.name || fromCircleId}: ${reason}`, now)
        .first();
      toEnrollmentId = inserted.id;
    }

    await db
      .prepare(`
        UPDATE subscriptions
        SET circle_id = ?3, updated_at = CURRENT_TIMESTAMP
        WHERE student_id = ?1 AND circle_id = ?2 AND status IN ('active', 'trial', 'paused')
      `)
      .bind(studentId, fromCircleId, toCircleId)
      .run()
      .catch(() => null);

    const transfer = await db
      .prepare(`
        INSERT INTO student_circle_transfers
          (student_id, from_circle_id, to_circle_id, from_enrollment_id, to_enrollment_id, reason, effective_date, transferred_by, created_at)
        VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
        RETURNING *
      `)
      .bind(studentId, fromCircleId, toCircleId, fromEnrollment.id, toEnrollmentId, reason, effectiveDate, Number(user.id), now)
      .first();

    /* update full/open status for affected circles when they are open */
    for (const circleId of [fromCircleId, toCircleId]) {
      const circle = circleId === fromCircleId ? fromCircle : toCircle;
      if (["closed", "completed", "archived", "inactive"].includes(clean(circle.status))) continue;
      const stats = await canAddStudentToCircle(db, circle, -1);
      const cap = Math.max(1, Number(circle.capacity) || 1);
      const nextStatus = stats.count >= cap ? "full" : "active";
      await db.prepare(`UPDATE circles SET status = ?2, updated_at = ?3 WHERE id = ?1`).bind(circleId, nextStatus, now).run();
    }

    await writeAudit(env, {
      userId: user.id,
      action: "student.transferred",
      entityType: "student",
      entityId: studentId,
      details: {
        from_circle_id: fromCircleId,
        to_circle_id: toCircleId,
        reason,
        effective_date: effectiveDate,
      },
      request,
    });

    return json(
      {
        success: true,
        message: "تم نقل الطالبة بين الحلقتين وحفظ سجل النقل.",
        data: await serializeTransfer(db, transfer),
      },
      201
    );
  } catch (error) {
    console.error("TRANSFERS_POST_FAILED", error);
    return fail("TRANSFER_FAILED", 500);
  }
}

export async function onRequest(context) {
  const method = context.request.method.toUpperCase();
  if (method === "GET") return onRequestGet(context);
  if (method === "POST") return onRequestPost(context);
  return fail("METHOD_NOT_ALLOWED", 405);
}

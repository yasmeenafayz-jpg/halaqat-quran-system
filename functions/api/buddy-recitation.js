// =========================================================
// الأوَّابين — Daily recitation with the buddy
// functions/api/buddy-recitation.js
//
// GET  ?student_id=&date=   today's pair, followup, substitute,
//                           buddy absence alert, available substitutes.
// POST action=confirm            buddy records done / not done + note
// POST action=approve            teacher reviews and approves (streak)
// POST action=request-substitute student asks for a buddy for today
// POST action=match-substitute   teacher assigns a substitute for today
//
// A substitute changes only today's followup; tomorrow the original
// pair returns automatically because pairs are never rewritten here.
// =========================================================

import {
  json,
  requireAuth,
  writeAudit,
} from "./_auth.js";

import {
  hasGlobalScope,
  resolveUserScope,
  scopeAllowsStudent,
} from "./_scope.js";
import { cairoDateString, isValidDateString } from "./_cairo.js";
import { createNotification } from "./_notifications.js";

function errorResponse(code, status = 400, message = null, extra = {}) {
  return json({ success: false, error: code, message: message || code, ...extra }, status);
}

function activeRole(user) {
  return user?.active_role || user?.role || null;
}

async function pairForStudent(db, studentId, date) {
  const pair = await db
    .prepare(`
      SELECT bp.*, s1.full_name AS student_name,
             s2.full_name AS buddy_name,
             c.name AS circle_name, c.teacher_id AS circle_teacher_id
      FROM buddy_pairs bp
      LEFT JOIN students s1 ON s1.id = bp.student_id
      LEFT JOIN students s2 ON s2.id = bp.buddy_student_id
      LEFT JOIN circles c ON c.id = bp.circle_id
      WHERE bp.status = 'active'
        AND (bp.student_id = ?1 OR bp.buddy_student_id = ?1)
      ORDER BY bp.id DESC
      LIMIT 1
    `)
    .bind(studentId)
    .first();

  if (!pair) return null;

  const followup = await db
    .prepare(`
      SELECT * FROM buddy_daily_followups
      WHERE buddy_pair_id = ?1 AND followup_date = ?2
      LIMIT 1
    `)
    .bind(pair.id, date)
    .first();

  const substitute = await db
    .prepare(`
      SELECT r.*, s.full_name AS substitute_name,
             rp.full_name AS requester_name
      FROM buddy_substitute_requests r
      LEFT JOIN students s ON s.id = r.substitute_student_id
      LEFT JOIN students rp ON rp.id = r.student_id
      WHERE r.student_id = ?1 AND r.request_date = ?2
      ORDER BY r.id DESC
      LIMIT 1
    `)
    .bind(studentId, date)
    .first();

  return { pair, followup, substitute };
}

function partnerIdFor(pair, studentId) {
  return Number(pair.student_id) === Number(studentId)
    ? Number(pair.buddy_student_id)
    : Number(pair.student_id);
}

async function isAbsentToday(db, studentId, circleId, date) {
  const row = await db
    .prepare(`
      SELECT a.id, a.status, a.note, s.id AS session_id, s.session_date, s.start_time, s.end_time
      FROM attendance a
      INNER JOIN sessions s ON s.id = a.session_id
      WHERE a.student_id = ?1
        AND s.circle_id = ?2
        AND s.session_date = ?3
        AND a.status = 'absent'
      ORDER BY a.id DESC
      LIMIT 1
    `)
    .bind(studentId, circleId, date)
    .first();
  return row || null;
}

async function availableSubstitutes(db, circleId, excludeStudentId, date) {
  if (!circleId) return [];
  const rows = await db
    .prepare(`
      SELECT ce.student_id, s.full_name
      FROM circle_enrollments ce
      INNER JOIN students s ON s.id = ce.student_id
      WHERE ce.circle_id = ?1
        AND ce.status = 'active'
        AND ce.student_id != ?2
        AND s.status = 'active'
      ORDER BY s.full_name
      LIMIT 50
    `)
    .bind(circleId, excludeStudentId)
    .all();
  // Exclude students who are also absent today in this circle.
  const absentRows = await db
    .prepare(`
      SELECT DISTINCT a.student_id
      FROM attendance a
      INNER JOIN sessions s ON s.id = a.session_id
      WHERE s.circle_id = ?1
        AND s.session_date = ?2
        AND a.status = 'absent'
    `)
    .bind(circleId, date || cairoDateString())
    .all()
    .catch(() => ({ results: [] }));
  const absentIds = new Set((absentRows.results || []).map((r) => Number(r.student_id)));
  return (rows?.results || []).filter((row) => !absentIds.has(Number(row.student_id)));
}

async function logBuddyActivity(db, studentId, date) {
  await db
    .prepare(`
      INSERT INTO daily_activity_logs
        (student_id, activity_date, activity_type, source, points)
      VALUES (?1, ?2, 'buddy', 'system', 15)
      ON CONFLICT(student_id, activity_date, activity_type) DO NOTHING
    `)
    .bind(studentId, date)
    .run();
}

async function teacherCanApprove(db, user, studentId) {
  if (hasGlobalScope(user)) return true;
  const scope = await resolveUserScope(db, user);
  if (activeRole(user) === "teacher") {
    return scope.teacherIds.length > 0 && scope.studentIds.includes(Number(studentId));
  }
  return scope.all;
}

async function notifyBuddyAbsent(db, pair, date, alerts) {
  if (!alerts.length) return;
  try {
    const recipients = new Set();
    const teacher = await db
      .prepare(`SELECT user_id FROM teachers WHERE id = ? LIMIT 1`)
      .bind(pair.circle_teacher_id || 0)
      .first()
      .catch(() => null);
    if (teacher?.user_id) recipients.add(Number(teacher.user_id));
    const admins = await db
      .prepare(`SELECT DISTINCT user_id FROM user_roles WHERE role IN ('admin', 'owner')`)
      .all()
      .catch(() => ({ results: [] }));
    for (const a of admins.results || []) {
      if (a.user_id) recipients.add(Number(a.user_id));
    }
    for (const alert of alerts) {
      for (const userId of recipients) {
        await createNotification(db, {
          userId,
          studentId: alert.student_id,
          type: "buddy_absent",
          title: "تنبيه غياب الرفيقة",
          message: alert.message,
          priority: "high",
          sourceType: "buddy_pair",
          sourceId: pair.id,
          dedupeKey: `buddy_absent:${pair.id}:${date}:${alert.absent_student_id}`,
        });
      }
    }
  } catch (error) {
    console.error("BUDDY_ABSENT_NOTIFY_ERROR", error?.message || error);
  }
}

async function buildAlerts(db, pair, studentId, date) {
  const alerts = [];
  const partnerId = partnerIdFor(pair, studentId);
  const partnerAbsent = await isAbsentToday(db, partnerId, pair.circle_id, date);
  if (partnerAbsent) {
    const partnerName =
      Number(partnerId) === Number(pair.student_id) ? pair.student_name : pair.buddy_name;
    alerts.push({
      student_id: Number(studentId),
      absent_student_id: partnerId,
      absent_student_name: partnerName || `طالبة #${partnerId}`,
      date,
      message: `الرفيقة ${partnerName || `#${partnerId}`} غائبة اليوم (${date}). اطلبي رفيقة بديلة لليوم أو عيّني بديلة من نفس الحلقة.`,
    });
  }
  return alerts;
}

export async function onRequestGet({ request, env }) {
  const auth = await requireAuth(request, env);
  if (!auth.ok) return auth.response;

  const db = env.DB;
  const user = auth.user;
  const role = activeRole(user);
  const url = new URL(request.url);
  const requested = Number(url.searchParams.get("student_id"));
  const dateParam = url.searchParams.get("date");
  const date = isValidDateString(dateParam) ? dateParam : cairoDateString();
  const scope = await resolveUserScope(db, user);
  const global = hasGlobalScope(user);
  const canApproveGlobal = global || role === "teacher";

  if (role === "sponsor") {
    // Sponsor keeps a limited view of her sponsored students' buddy rows only.
    if (Number.isInteger(requested) && requested > 0) {
      if (!(await scopeAllowsStudent(db, user, requested))) return errorResponse("FORBIDDEN", 403);
    }
  }

  let studentId = null;

  if (Number.isInteger(requested) && requested > 0) {
    if (!(await scopeAllowsStudent(db, user, requested))) {
      return errorResponse("FORBIDDEN", 403);
    }
    studentId = requested;
  } else if ((scope.all || (canApproveGlobal && scope.studentIds.length >= 1)) && !studentId) {
    const students = await db
      .prepare(`SELECT id, full_name FROM students WHERE status = 'active' ORDER BY full_name LIMIT 300`)
      .all();
    const list = (students?.results || []).filter(
      (s) => global || scope.studentIds.includes(Number(s.id))
    );

    // Teacher/admin alerts for today's absent buddies.
    let alerts = [];
    if (canApproveGlobal) {
      const pairs = await db
        .prepare(`
          SELECT bp.*, s1.full_name AS student_name, s2.full_name AS buddy_name,
                 c.name AS circle_name, c.teacher_id AS circle_teacher_id
          FROM buddy_pairs bp
          LEFT JOIN students s1 ON s1.id = bp.student_id
          LEFT JOIN students s2 ON s2.id = bp.buddy_student_id
          LEFT JOIN circles c ON c.id = bp.circle_id
          WHERE bp.status = 'active'
        `)
        .all();
      for (const pair of pairs?.results || []) {
        if (!global && !scope.teacherIds.includes(Number(pair.circle_teacher_id))) continue;
        for (const sid of [Number(pair.student_id), Number(pair.buddy_student_id)]) {
          if (!global && !scope.studentIds.includes(sid)) continue;
          const pairAlerts = await buildAlerts(db, pair, sid, date);
          for (const alert of pairAlerts) {
            if (!alerts.some((a) => a.pair_id === pair.id && a.student_id === sid)) {
              alerts.push({ ...alert, pair_id: pair.id, circle_id: pair.circle_id, circle_name: pair.circle_name });
            }
          }
        }
        if (alerts.length) await notifyBuddyAbsent(db, pair, date, alerts);
      }
      // Pending/matched substitute requests for today.
      const pending = await db
        .prepare(`
          SELECT r.*, s.full_name AS requester_name, sub.full_name AS substitute_name,
                 c.name AS circle_name
          FROM buddy_substitute_requests r
          LEFT JOIN students s ON s.id = r.student_id
          LEFT JOIN students sub ON sub.id = r.substitute_student_id
          LEFT JOIN circles c ON c.id = r.circle_id
          WHERE r.request_date = ? AND r.status IN ('pending', 'matched')
          ORDER BY r.id DESC
        `)
        .bind(date)
        .all()
        .catch(() => ({ results: [] }));
      return json({
        success: true,
        students: list,
        student_id: null,
        today: date,
        alerts,
        substitute_requests: pending?.results || [],
      });
    }

    return json({
      success: true,
      students: list.map((s) => ({ id: s.id, full_name: s.full_name })),
      student_id: null,
      today: date,
    });
  } else if (scope.studentIds.length >= 1 && !studentId) {
    if (role === "student" || scope.studentIds.length === 1) {
      studentId = scope.studentIds[0];
    } else {
      const marks = scope.studentIds.map((_, i) => `?${i + 1}`).join(",");
      const rows = await db
        .prepare(`SELECT id, full_name FROM students WHERE id IN (${marks}) ORDER BY full_name`)
        .bind(...scope.studentIds)
        .all()
        .catch(() => ({ results: [] }));
      return json({
        success: true,
        students: (rows?.results || []).map((s) => ({ id: s.id, full_name: s.full_name })),
        student_id: null,
        today: date,
      });
    }
  }

  if (!studentId) {
    return json({ success: true, student_id: null, students: [], today: date });
  }

  const found = await pairForStudent(db, studentId, date);

  if (!found) {
    return json({
      success: true,
      student_id: studentId,
      today: date,
      pair: null,
      followup: null,
      alerts: [],
      can_approve: await teacherCanApprove(db, auth.user, studentId),
    });
  }

  const alerts = await buildAlerts(db, found.pair, studentId, date);
  if (canApproveGlobal) {
    try {
      await notifyBuddyAbsent(db, found.pair, date, alerts);
    } catch (error) {
      console.error("BUDDY_ALERT_NOTIFY_ERROR", error?.message || error);
    }
  }

  const partnerId = partnerIdFor(found.pair, studentId);

  return json({
    success: true,
    student_id: studentId,
    today: date,
    pair: found.pair,
    partner_id: partnerId,
    followup: found.followup,
    substitute: found.substitute || null,
    buddy_absent: alerts.length > 0,
    alerts,
    available_substitutes: await availableSubstitutes(
      db,
      found.pair.circle_id,
      studentId,
      date
    ),
    can_approve: await teacherCanApprove(db, auth.user, studentId),
  });
}

export async function onRequestPost({ request, env }) {
  const auth = await requireAuth(request, env);
  if (!auth.ok) return auth.response;

  const db = env.DB;
  const user = auth.user;
  const body = await request.json().catch(() => ({}));
  const action = String(body.action || "").trim();
  const date = cairoDateString();

  if (action === "confirm") {
    const studentId = Number(body.student_id);
    const pairId = Number(body.pair_id);
    const result = String(body.result || "done");
    const note = body.note ? String(body.note).slice(0, 500) : null;
    const audioUrl = body.audio_url ? String(body.audio_url).slice(0, 1000) : null;

    if (!["done", "not_done", "missed"].includes(result)) {
      return errorResponse("INVALID_RESULT", 400, "النتيجة يجب أن تكون done أو not_done.");
    }
    if (!Number.isInteger(pairId) || pairId <= 0) return errorResponse("PAIR_ID_REQUIRED");

    const pair = await db
      .prepare(`SELECT * FROM buddy_pairs WHERE id = ?1 AND status = 'active' LIMIT 1`)
      .bind(pairId)
      .first();
    if (!pair) return errorResponse("PAIR_NOT_FOUND", 404);

    const ownStudentId = Number(user.student_id) || (await resolveUserScope(db, user)).studentIds[0] || null;
    const isMember = Number(pair.student_id) === ownStudentId || Number(pair.buddy_student_id) === ownStudentId;
    let isSubstitute = false;
    if (!isMember && ownStudentId) {
      const sub = await db
        .prepare(
          `SELECT id FROM buddy_substitute_requests
           WHERE request_date = ?1 AND status = 'matched' AND substitute_student_id = ?2
             AND student_id IN (?3, ?4)
           LIMIT 1`
        )
        .bind(date, ownStudentId, pair.student_id, pair.buddy_student_id)
        .first();
      isSubstitute = Boolean(sub);
    }
    if (!isMember && !isSubstitute) {
      if (!(await scopeAllowsStudent(db, user, studentId))) return errorResponse("FORBIDDEN", 403);
      return errorResponse("FORBIDDEN", 403);
    }
    if (!Number.isInteger(studentId) || studentId <= 0) {
      return errorResponse("STUDENT_ID_REQUIRED");
    }
    if (Number(pair.student_id) !== studentId && Number(pair.buddy_student_id) !== studentId) {
      return errorResponse("FORBIDDEN", 403);
    }

    const isPrimary = Number(pair.student_id) === ownStudentId;
    const completed = result === "done";
    const status = completed ? "completed" : "missed";

    const savedNote = isSubstitute
      ? [note, `بديلة اليوم: ${ownStudentId}`].filter(Boolean).join(" · ")
      : note;

    await db
      .prepare(`
        INSERT INTO buddy_daily_followups
          (buddy_pair_id, circle_id, student_id, buddy_student_id,
           followup_date, status, student_confirmed, buddy_confirmed,
           student_note, buddy_note, audio_url, completed_at)
        VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
        ON CONFLICT(buddy_pair_id, followup_date)
        DO UPDATE SET
          status = ?6,
          student_confirmed = MAX(student_confirmed, ?7),
          buddy_confirmed = MAX(buddy_confirmed, ?8),
          student_note = COALESCE(?9, student_note),
          buddy_note = COALESCE(?10, buddy_note),
          audio_url = COALESCE(?11, audio_url),
          completed_at = CASE WHEN ?6 = 'completed' THEN COALESCE(completed_at, ?12) ELSE completed_at END,
          updated_at = CURRENT_TIMESTAMP
      `)
      .bind(
        pair.id,
        pair.circle_id,
        pair.student_id,
        pair.buddy_student_id,
        date,
        status,
        isPrimary && !isSubstitute ? 1 : 0,
        !isPrimary || isSubstitute ? 1 : 0,
        isPrimary ? savedNote : null,
        !isPrimary || isSubstitute ? savedNote : null,
        audioUrl,
        completed ? new Date().toISOString() : null
      )
      .run();

    // Streak activity is written when the buddy confirms "done";
    // teacher approval also upserts it idempotently.
    if (completed) {
      await logBuddyActivity(db, pair.student_id, date);
      await logBuddyActivity(db, pair.buddy_student_id, date);
      if (isSubstitute && ownStudentId) await logBuddyActivity(db, ownStudentId, date);
    }

    await writeAudit(env, {
      userId: user.id,
      action: "buddy_recitation.recorded",
      entityType: "buddy_followup",
      entityId: pair.id,
      details: { student_id: studentId, result, substitute: isSubstitute },
      request,
    });

    const fresh = await db
      .prepare(`SELECT * FROM buddy_daily_followups WHERE buddy_pair_id = ?1 AND followup_date = ?2`)
      .bind(pair.id, date)
      .first();

    return json({ success: true, today: date, followup: fresh }, 201);
  }

  if (action === "approve") {
    const followupId = Number(body.followup_id);

    if (!Number.isInteger(followupId) || followupId <= 0) {
      return errorResponse("FOLLOWUP_ID_REQUIRED");
    }

    const followup = await db
      .prepare(`SELECT * FROM buddy_daily_followups WHERE id = ?1 LIMIT 1`)
      .bind(followupId)
      .first();
    if (!followup) return errorResponse("FOLLOWUP_NOT_FOUND", 404);

    if (!(await teacherCanApprove(db, user, followup.student_id))) {
      return errorResponse("FORBIDDEN", 403);
    }
    if (followup.status !== "completed") {
      return errorResponse("FOLLOWUP_NOT_COMPLETED", 409, "لا يمكن اعتماد تسميع لم يتم.");
    }

    await db
      .prepare(`
        UPDATE buddy_daily_followups
        SET teacher_approved_at = CURRENT_TIMESTAMP,
            teacher_approved_by = ?2,
            note = COALESCE(?3, note),
            updated_at = CURRENT_TIMESTAMP
        WHERE id = ?1
      `)
      .bind(followupId, user.id, body.note ? String(body.note).slice(0, 500) : null)
      .run();

    await logBuddyActivity(db, followup.student_id, followup.followup_date);
    await logBuddyActivity(db, followup.buddy_student_id, followup.followup_date);

    await writeAudit(env, {
      userId: user.id,
      action: "buddy_recitation.approved",
      entityType: "buddy_followup",
      entityId: followupId,
      details: { student_id: followup.student_id },
      request,
    });

    return json({ success: true, message: "تم اعتماد التسميع." });
  }

  if (action === "request-substitute") {
    const studentId = Number(body.student_id || user.student_id);
    if (!Number.isInteger(studentId) || studentId <= 0) {
      return errorResponse("STUDENT_ID_REQUIRED");
    }
    if (!(await scopeAllowsStudent(db, user, studentId))) {
      return errorResponse("FORBIDDEN", 403);
    }

    const pair = await db
      .prepare(`SELECT * FROM buddy_pairs WHERE status = 'active' AND (student_id = ?1 OR buddy_student_id = ?1) LIMIT 1`)
      .bind(studentId)
      .first();
    const circleId = pair?.circle_id || Number(body.circle_id) || null;

    const created = await db
      .prepare(`
        INSERT INTO buddy_substitute_requests
          (student_id, circle_id, request_date, status)
        VALUES (?1, ?2, ?3, 'pending')
        ON CONFLICT(student_id, request_date)
        DO UPDATE SET
          status = CASE WHEN buddy_substitute_requests.status = 'matched' THEN 'matched' ELSE 'pending' END,
          updated_at = CURRENT_TIMESTAMP
        RETURNING *
      `)
      .bind(studentId, circleId, date)
      .first();

    // Notify the circle teacher.
    if (circleId && pair) {
      try {
        const teacher = await db
          .prepare(`SELECT t.user_id FROM circles c JOIN teachers t ON t.id = c.teacher_id WHERE c.id = ? LIMIT 1`)
          .bind(circleId)
          .first();
        if (teacher?.user_id) {
          await createNotification(db, {
            userId: teacher.user_id,
            studentId,
            type: "buddy_substitute_requested",
            title: "طلب رفيقة بديلة",
            message: "طلبت إحدى الطالبات رفيقة بديلة لليوم بسبب غياب رفيقتها.",
            priority: "high",
            sourceType: "buddy_substitute_request",
            sourceId: created?.id ?? null,
            dedupeKey: `buddy_substitute_request:${studentId}:${date}`,
          });
        }
      } catch (error) {
        console.error("BUDDY_SUB_NOTIFY_ERROR", error?.message || error);
      }
    }

    await writeAudit(env, {
      userId: user.id,
      action: "buddy_substitute.requested",
      entityType: "buddy_substitute_request",
      entityId: created?.id ?? null,
      details: { student_id: studentId },
      request,
    });

    return json({ success: true, request: created }, 201);
  }

  if (action === "match-substitute") {
    const requestId = Number(body.request_id);
    const substituteId = Number(body.substitute_student_id);

    if (!Number.isInteger(requestId) || requestId <= 0) return errorResponse("REQUEST_ID_REQUIRED");
    if (!Number.isInteger(substituteId) || substituteId <= 0) return errorResponse("SUBSTITUTE_ID_REQUIRED");

    const requestRow = await db
      .prepare(`SELECT * FROM buddy_substitute_requests WHERE id = ?1 LIMIT 1`)
      .bind(requestId)
      .first();
    if (!requestRow) return errorResponse("REQUEST_NOT_FOUND", 404);

    if (!(await teacherCanApprove(db, user, requestRow.student_id))) {
      return errorResponse("FORBIDDEN", 403);
    }
    if (substituteId === Number(requestRow.student_id)) {
      return errorResponse("INVALID_SUBSTITUTE", 400, "لا يمكن أن تكون الطالبة بديلة لنفسها.");
    }

    const enrolled = await db
      .prepare(
        `SELECT 1 FROM circle_enrollments
         WHERE circle_id = ?1 AND student_id = ?2 AND status = 'active'
         LIMIT 1`
      )
      .bind(requestRow.circle_id || 0, substituteId)
      .first();
    if (!enrolled) {
      return errorResponse("INVALID_SUBSTITUTE", 400, "البديلة يجب أن تكون طالبة نشطة في نفس الحلقة.");
    }
    if (requestRow.request_date) {
      const absent = await isAbsentToday(db, substituteId, requestRow.circle_id, requestRow.request_date);
      if (absent) {
        return errorResponse("SUBSTITUTE_ABSENT", 400, "البديلة غائبة اليوم أيضًا.");
      }
    }

    await db
      .prepare(`
        UPDATE buddy_substitute_requests
        SET status = 'matched', substitute_student_id = ?2, updated_at = CURRENT_TIMESTAMP
        WHERE id = ?1
      `)
      .bind(requestId, substituteId)
      .run();

    await writeAudit(env, {
      userId: user.id,
      action: "buddy_substitute.matched",
      entityType: "buddy_substitute_request",
      entityId: requestId,
      details: { substitute_student_id: substituteId, date: requestRow.request_date },
      request,
    });

    return json({
      success: true,
      message: "تم تعيين رفيقة بديلة لهذا اليوم. تعود الرفيقة الأصلية تلقائيًا في اليوم التالي.",
    });
  }

  return errorResponse("INVALID_ACTION");
}

export async function onRequest(context) {
  switch (context.request.method.toUpperCase()) {
    case "GET":
      return onRequestGet(context);
    case "POST":
      return onRequestPost(context);
    default:
      return errorResponse("METHOD_NOT_ALLOWED", 405);
  }
}

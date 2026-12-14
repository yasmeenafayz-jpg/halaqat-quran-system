// =========================================================
// الأوَّابين — Daily recitation with the buddy
// functions/api/buddy-recitation.js
//
// GET  ?student_id=   today's pair, followup, substitute request,
//                     available substitutes and approval right.
// POST action=confirm            the buddy records done / not done
// POST action=approve            the teacher approves a record
// POST action=request-substitute the student asks for a buddy
// POST action=match-substitute   the teacher assigns a substitute
//
// A completed day is added to the streak activity log.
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

function errorResponse(code, status = 400) {
  return json({ success: false, error: code }, status);
}

function cairoDate() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Cairo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

async function pairForStudent(db, studentId, date) {
  const pair = await db
    .prepare(`
      SELECT bp.*, s1.full_name AS student_name,
             s2.full_name AS buddy_name
      FROM buddy_pairs bp
      LEFT JOIN students s1 ON s1.id = bp.student_id
      LEFT JOIN students s2 ON s2.id = bp.buddy_student_id
      WHERE bp.status = 'active'
        AND (bp.student_id = ?1 OR bp.buddy_student_id = ?1)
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
      SELECT r.*, s.full_name AS substitute_name
      FROM buddy_substitute_requests r
      LEFT JOIN students s ON s.id = r.substitute_student_id
      WHERE r.student_id = ?1 AND r.request_date = ?2
      ORDER BY r.id DESC
      LIMIT 1
    `)
    .bind(studentId, date)
    .first();

  return { pair, followup, substitute };
}

async function availableSubstitutes(db, circleId, excludeStudentId) {
  if (!circleId) return [];

  const rows = await db
    .prepare(`
      SELECT ce.student_id, s.full_name
      FROM circle_enrollments ce
      INNER JOIN students s ON s.id = ce.student_id
      WHERE ce.circle_id = ?1
        AND ce.status = 'active'
        AND ce.student_id != ?2
      ORDER BY s.full_name
      LIMIT 50
    `)
    .bind(circleId, excludeStudentId)
    .all();

  return rows?.results || [];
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
  return scope.teacherIds.length > 0 && scope.studentIds.includes(Number(studentId));
}

export async function onRequestGet({ request, env }) {
  const auth = await requireAuth(request, env);

  if (!auth.ok) return auth.response;

  const db = env.DB;
  const url = new URL(request.url);
  const requested = Number(url.searchParams.get("student_id"));
  const date = cairoDate();

  let studentId = null;

  if (Number.isInteger(requested) && requested > 0) {
    if (!(await scopeAllowsStudent(db, auth.user, requested))) {
      return errorResponse("FORBIDDEN", 403);
    }
    studentId = requested;
  } else {
    const scope = await resolveUserScope(db, auth.user);

    if (scope.studentIds.length === 1) {
      studentId = scope.studentIds[0];
    } else if (scope.all) {
      const students = await db
        .prepare(`SELECT id, full_name FROM students WHERE status = 'active' ORDER BY full_name LIMIT 300`)
        .all();

      return json({ success: true, students: students?.results || [], student_id: null });
    } else if (scope.studentIds.length > 1) {
      return json({ success: true, students: scope.studentIds, student_id: null });
    }
  }

  if (!studentId) return json({ success: true, student_id: null, students: [] });

  const found = await pairForStudent(db, studentId, date);

  if (!found) {
    return json({
      success: true,
      student_id: studentId,
      today: date,
      pair: null,
      followup: null,
      can_approve: await teacherCanApprove(db, auth.user, studentId),
    });
  }

  return json({
    success: true,
    student_id: studentId,
    today: date,
    pair: found.pair,
    followup: found.followup,
    substitute: found.substitute || null,
    available_substitutes: await availableSubstitutes(
      db,
      found.pair.circle_id,
      studentId
    ),
    can_approve: await teacherCanApprove(db, auth.user, studentId),
  });
}

export async function onRequestPost({ request, env }) {
  const auth = await requireAuth(request, env);

  if (!auth.ok) return auth.response;

  const db = env.DB;
  const body = await request.json().catch(() => ({}));
  const action = String(body.action || "").trim();
  const date = cairoDate();

  if (action === "confirm") {
    const studentId = Number(body.student_id);
    const pairId = Number(body.pair_id);
    const result = String(body.result || "done");
    const note = body.note ? String(body.note).slice(0, 500) : null;
    const audioUrl = body.audio_url ? String(body.audio_url).slice(0, 1000) : null;

    if (!(await scopeAllowsStudent(db, auth.user, studentId))) {
      return errorResponse("FORBIDDEN", 403);
    }

    if (!Number.isInteger(pairId) || pairId <= 0) return errorResponse("PAIR_ID_REQUIRED");

    const pair = await db
      .prepare(`SELECT * FROM buddy_pairs WHERE id = ?1 AND status = 'active' LIMIT 1`)
      .bind(pairId)
      .first();

    if (!pair) return errorResponse("PAIR_NOT_FOUND", 404);

    if (Number(pair.student_id) !== studentId && Number(pair.buddy_student_id) !== studentId) {
      return errorResponse("FORBIDDEN", 403);
    }

    const isPrimary = Number(pair.student_id) === studentId;
    const completed = result === "done";
    const status = completed ? "completed" : "missed";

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
          completed_at = ?12,
          updated_at = CURRENT_TIMESTAMP
      `)
      .bind(
        pair.id,
        pair.circle_id,
        pair.student_id,
        pair.buddy_student_id,
        date,
        status,
        isPrimary ? 1 : 0,
        isPrimary ? 0 : 1,
        isPrimary ? note : null,
        isPrimary ? null : note,
        audioUrl,
        completed ? new Date().toISOString() : null
      )
      .run();

    if (completed) {
      await logBuddyActivity(db, pair.student_id, date);
      await logBuddyActivity(db, pair.buddy_student_id, date);
    }

    await writeAudit(env, {
      userId: auth.user.id,
      action: "buddy_recitation.recorded",
      entityType: "buddy_followup",
      entityId: pair.id,
      details: { student_id: studentId, result },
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

    if (!(await teacherCanApprove(db, auth.user, followup.student_id))) {
      return errorResponse("FORBIDDEN", 403);
    }

    await db
      .prepare(`
        UPDATE buddy_daily_followups
        SET teacher_approved_at = CURRENT_TIMESTAMP,
            teacher_approved_by = ?2,
            updated_at = CURRENT_TIMESTAMP
        WHERE id = ?1
      `)
      .bind(followupId, auth.user.id)
      .run();

    await writeAudit(env, {
      userId: auth.user.id,
      action: "buddy_recitation.approved",
      entityType: "buddy_followup",
      entityId: followupId,
      details: { student_id: followup.student_id },
      request,
    });

    return json({ success: true, message: "تم اعتماد التسميع." });
  }

  if (action === "request-substitute") {
    const studentId = Number(body.student_id || auth.user.student_id);

    if (!(await scopeAllowsStudent(db, auth.user, studentId))) {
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
        DO UPDATE SET status = 'pending', updated_at = CURRENT_TIMESTAMP
        RETURNING *
      `)
      .bind(studentId, circleId, date)
      .first();

    await writeAudit(env, {
      userId: auth.user.id,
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

    if (!Number.isInteger(requestId) || requestId <= 0) {
      return errorResponse("REQUEST_ID_REQUIRED");
    }

    if (!Number.isInteger(substituteId) || substituteId <= 0) {
      return errorResponse("SUBSTITUTE_ID_REQUIRED");
    }

    const requestRow = await db
      .prepare(`SELECT * FROM buddy_substitute_requests WHERE id = ?1 LIMIT 1`)
      .bind(requestId)
      .first();

    if (!requestRow) return errorResponse("REQUEST_NOT_FOUND", 404);

    if (!(await teacherCanApprove(db, auth.user, requestRow.student_id))) {
      return errorResponse("FORBIDDEN", 403);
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
      userId: auth.user.id,
      action: "buddy_substitute.matched",
      entityType: "buddy_substitute_request",
      entityId: requestId,
      details: { substitute_student_id: substituteId },
      request,
    });

    return json({ success: true, message: "تم تعيين رفيقة بديلة لهذا اليوم." });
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

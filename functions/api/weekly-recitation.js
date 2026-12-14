// =========================================================
// الأوَّابين — Weekly recitation (السرد الأسبوعي)
// functions/api/weekly-recitation.js
//
// GET  ?circle_id= / ?student_id=   the week plan and day results
// POST                              create a weekly plan
// POST action=result                record one day result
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
  scopeAllowsCircle,
} from "./_scope.js";

function errorResponse(code, status = 400) {
  return json({ success: false, error: code }, status);
}

function mondayOf(dateString) {
  const date = new Date(`${dateString}T12:00:00Z`);
  const day = date.getUTCDay();
  const diff = day === 0 ? -6 : 1 - day;
  date.setUTCDate(date.getUTCDate() + diff);
  return date.toISOString().slice(0, 10);
}

function addDays(dateString, days) {
  const date = new Date(`${dateString}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

async function planPayload(db, recitationId) {
  const plan = await db
    .prepare(`
      SELECT wr.*, s.full_name AS student_name, c.name AS circle_name
      FROM weekly_recitations wr
      INNER JOIN students s ON s.id = wr.student_id
      LEFT JOIN circles c ON c.id = wr.circle_id
      WHERE wr.id = ?1
      LIMIT 1
    `)
    .bind(recitationId)
    .first();

  if (!plan) return null;

  const days = await db
    .prepare(`
      SELECT * FROM weekly_recitation_days
      WHERE recitation_id = ?1
      ORDER BY day_index
    `)
    .bind(recitationId)
    .all();

  return { plan, days: days?.results || [] };
}

export async function onRequestGet({ request, env }) {
  const auth = await requireAuth(request, env);

  if (!auth.ok) return auth.response;

  const db = env.DB;
  const url = new URL(request.url);
  const scope = await resolveUserScope(db, auth.user);
  const date = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Cairo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  const weekStart = mondayOf(date);

  const requestedStudent = Number(url.searchParams.get("student_id"));
  const requestedCircle = Number(url.searchParams.get("circle_id"));

  let plans;

  if (Number.isInteger(requestedStudent) && requestedStudent > 0) {
    if (!(await scopeAllowsStudent(db, auth.user, requestedStudent))) {
      return errorResponse("FORBIDDEN", 403);
    }

    plans = await db
      .prepare(`SELECT id FROM weekly_recitations WHERE student_id = ?1 ORDER BY week_start DESC LIMIT 20`)
      .bind(requestedStudent)
      .all();
  } else if (Number.isInteger(requestedCircle) && requestedCircle > 0) {
    if (!(await scopeAllowsCircle(db, auth.user, requestedCircle))) {
      return errorResponse("FORBIDDEN", 403);
    }

    plans = await db
      .prepare(`SELECT id FROM weekly_recitations WHERE circle_id = ?1 ORDER BY week_start DESC LIMIT 50`)
      .bind(requestedCircle)
      .all();
  } else if (scope.all || scope.teacherIds.length) {
    plans = await db
      .prepare(`
        SELECT wr.id FROM weekly_recitations wr
        INNER JOIN circles c ON c.id = wr.circle_id
        WHERE c.teacher_id IN (
          SELECT id FROM teachers WHERE user_id = ?1
        ) OR ?2 = 1
        ORDER BY wr.week_start DESC
        LIMIT 100
      `)
      .bind(auth.user.id, scope.all ? 1 : 0)
      .all();
  } else if (scope.studentIds.length) {
    const ids = scope.studentIds.map(() => "?").join(", ");
    plans = await db
      .prepare(`SELECT id FROM weekly_recitations WHERE student_id IN (${ids}) ORDER BY week_start DESC LIMIT 50`)
      .bind(...scope.studentIds)
      .all();
  } else {
    plans = { results: [] };
  }

  const detailed = [];

  for (const row of plans?.results || []) {
    const payload = await planPayload(db, row.id);
    if (payload) detailed.push(payload);
  }

  return json({
    success: true,
    week_start: weekStart,
    today: date,
    plans: detailed,
  });
}

export async function onRequestPost({ request, env }) {
  const auth = await requireAuth(request, env);

  if (!auth.ok) return auth.response;

  const db = env.DB;
  const body = await request.json().catch(() => ({}));
  const action = String(body.action || "create").trim();

  if (action === "result") {
    const dayId = Number(body.day_id);
    const result = String(body.result || "").trim();

    if (!Number.isInteger(dayId) || dayId <= 0) return errorResponse("DAY_ID_REQUIRED");

    if (!["excellent", "good", "weak", "missed", "pending"].includes(result)) {
      return errorResponse("INVALID_RESULT");
    }

    const day = await db
      .prepare(`
        SELECT d.*, wr.student_id, wr.circle_id
        FROM weekly_recitation_days d
        INNER JOIN weekly_recitations wr ON wr.id = d.recitation_id
        WHERE d.id = ?1
        LIMIT 1
      `)
      .bind(dayId)
      .first();

    if (!day) return errorResponse("DAY_NOT_FOUND", 404);

    if (!(await scopeAllowsStudent(db, auth.user, day.student_id))) {
      return errorResponse("FORBIDDEN", 403);
    }

    await db
      .prepare(`
        UPDATE weekly_recitation_days
        SET result = ?2, teacher_note = ?3, recorded_by = ?4, recorded_at = CURRENT_TIMESTAMP
        WHERE id = ?1
      `)
      .bind(
        dayId,
        result,
        body.note ? String(body.note).slice(0, 500) : null,
        auth.user.id
      )
      .run();

    await writeAudit(env, {
      userId: auth.user.id,
      action: "weekly_recitation.result",
      entityType: "weekly_recitation_day",
      entityId: dayId,
      details: { result },
      request,
    });

    return json({ success: true, message: "تم تسجيل نتيجة السرد." });
  }

  if (!hasGlobalScope(auth.user) && !(await resolveUserScope(db, auth.user)).teacherIds.length) {
    return errorResponse("FORBIDDEN", 403);
  }

  const studentId = Number(body.student_id);

  if (!Number.isInteger(studentId) || studentId <= 0) {
    return errorResponse("STUDENT_ID_REQUIRED");
  }

  if (!(await scopeAllowsStudent(db, auth.user, studentId))) {
    return errorResponse("FORBIDDEN", 403);
  }

  const student = await db
    .prepare(`
      SELECT s.id, s.full_name, ce.circle_id, c.teacher_id
      FROM students s
      LEFT JOIN circle_enrollments ce ON ce.student_id = s.id AND ce.status = 'active'
      LEFT JOIN circles c ON c.id = ce.circle_id
      WHERE s.id = ?1
      LIMIT 1
    `)
    .bind(studentId)
    .first();

  if (!student) return errorResponse("STUDENT_NOT_FOUND", 404);

  const date = String(body.week_start || new Date().toISOString().slice(0, 10));
  const weekStart = mondayOf(date);
  const scopeType = body.scope === "amount" ? "amount" : "all";
  const totalJuz = body.total_juz ? Number(body.total_juz) : null;
  const totalSurahs = body.total_surahs ? Number(body.total_surahs) : null;
  const portionLabel = body.portion_label ? String(body.portion_label).slice(0, 200) : null;

  const existing = await db
    .prepare(`SELECT id FROM weekly_recitations WHERE student_id = ?1 AND week_start = ?2 LIMIT 1`)
    .bind(studentId, weekStart)
    .first();

  let recitationId = existing?.id;

  if (existing) {
    await db
      .prepare(`
        UPDATE weekly_recitations
        SET scope = ?2, total_juz = ?3, total_surahs = ?4,
            portion_label = ?5, notes = ?6, status = 'active'
        WHERE id = ?1
      `)
      .bind(
        existing.id,
        scopeType,
        totalJuz,
        totalSurahs,
        portionLabel,
        body.notes ? String(body.notes).slice(0, 500) : null
      )
      .run();
  } else {
    const created = await db
      .prepare(`
        INSERT INTO weekly_recitations
          (circle_id, student_id, teacher_id, week_start, scope,
           total_juz, total_surahs, portion_label, notes, created_by)
        VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
        RETURNING id
      `)
      .bind(
        student.circle_id || null,
        studentId,
        student.teacher_id || null,
        weekStart,
        scopeType,
        totalJuz,
        totalSurahs,
        portionLabel,
        body.notes ? String(body.notes).slice(0, 500) : null,
        auth.user.id
      )
      .first();

    recitationId = created.id;
  }

  const existingDays = await db
    .prepare(`SELECT day_index FROM weekly_recitation_days WHERE recitation_id = ?1`)
    .bind(recitationId)
    .all();

  const present = new Set((existingDays?.results || []).map((row) => row.day_index));

  for (let index = 1; index <= 7; index += 1) {
    if (present.has(index)) continue;

    await db
      .prepare(`
        INSERT INTO weekly_recitation_days
          (recitation_id, day_index, day_date, portion_label)
        VALUES (?1, ?2, ?3, ?4)
      `)
      .bind(
        recitationId,
        index,
        addDays(weekStart, index - 1),
        portionLabel
      )
      .run();
  }

  await writeAudit(env, {
    userId: auth.user.id,
    action: "weekly_recitation.created",
    entityType: "weekly_recitation",
    entityId: recitationId,
    details: { student_id: studentId, week_start: weekStart, scope: scopeType },
    request,
  });

  return json(
    {
      success: true,
      message: "تم إعداد السرد الأسبوعي.",
      ...(await planPayload(db, recitationId)),
    },
    201
  );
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

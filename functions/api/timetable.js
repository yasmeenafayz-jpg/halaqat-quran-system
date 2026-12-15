// =========================================================
// الأوَّابين — Role-based timetables
// functions/api/timetable.js
//
// GET ?type=teacher-daily&date=YYYY-MM-DD[&teacher_id=]
//     Daily timetable of one teacher (herself) or all teachers
//     for the admin/owner/supervisor.
// GET ?type=admin&date=YYYY-MM-DD
//     Administration timetable: admin meetings and teacher load.
// GET ?type=weekly&start_date=YYYY-MM-DD
//     Weekly timetable of all circles with teacher, students and
//     weekly times. Scoped by role.
//
// Built from real circles, circle_enrollments, schedule_series,
// recurring_schedules, sessions, teachers and students rows.
// =========================================================

import { json, requireAuth } from "./_auth.js";
import { hasGlobalScope, resolveUserScope } from "./_scope.js";

const WEEKDAYS = [
  "الأحد",
  "الإثنين",
  "الثلاثاء",
  "الأربعاء",
  "الخميس",
  "الجمعة",
  "السبت",
];

function errorResponse(code, status = 400, extra = {}) {
  return json({ success: false, error: code, ...extra }, status);
}

function clean(value) {
  return String(value ?? "").trim();
}

function validDate(value) {
  return /^\d{4}-\d{2}-\d{2}$/.test(clean(value));
}

function parseUtcDate(dateString) {
  if (!validDate(dateString)) return null;
  const date = new Date(`${dateString}T00:00:00Z`);
  return Number.isNaN(date.getTime()) ? null : date;
}

function addDays(dateString, amount) {
  const date = parseUtcDate(dateString);
  if (!date) return null;
  date.setUTCDate(date.getUTCDate() + amount);
  return date.toISOString().slice(0, 10);
}

function todayCairo() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Cairo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function utcWeekday(dateString) {
  const date = parseUtcDate(dateString);
  return date ? date.getUTCDay() : null;
}

function weekStartSaturday(dateString) {
  const date = parseUtcDate(dateString);
  if (!date) return null;
  const shift = (date.getUTCDay() + 1) % 7;
  date.setUTCDate(date.getUTCDate() - shift);
  return date.toISOString().slice(0, 10);
}

function parseWeekdays(series) {
  let days = null;

  if (series.weekdays_json) {
    try {
      const parsed = JSON.parse(series.weekdays_json);
      if (Array.isArray(parsed)) {
        days = parsed.map(Number).filter((day) => Number.isInteger(day) && day >= 0 && day <= 6);
      }
    } catch {
      days = null;
    }
  }

  if (!days || !days.length) {
    if (series.recurrence_type === "daily") {
      days = [0, 1, 2, 3, 4, 5, 6];
    } else if (series.start_date && validDate(series.start_date)) {
      days = [utcWeekday(series.start_date)];
    } else {
      days = [];
    }
  }

  return [...new Set(days)].sort((a, b) => a - b);
}

function occursOn(series, dateString) {
  if (!validDate(dateString)) return false;
  if (series.start_date && dateString < series.start_date) return false;
  if (series.end_date && dateString > series.end_date) return false;
  if (series.recurrence_type === "once") return dateString === series.start_date;
  return parseWeekdays(series).includes(utcWeekday(dateString));
}

function formatMinutes(value) {
  const match = /^(\d{1,2}):(\d{2})/.exec(clean(value));
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

function sortSlots(slots) {
  return slots.sort((a, b) => {
    const aStart = formatMinutes(a.start_time) ?? 0;
    const bStart = formatMinutes(b.start_time) ?? 0;
    if (aStart !== bStart) return aStart - bStart;
    return String(a.circle_name || a.title || "").localeCompare(String(b.circle_name || b.title || ""), "ar");
  });
}

async function circleStudents(db, circleId) {
  const result = await db
    .prepare(`
      SELECT st.id, st.full_name, st.student_code, ce.status AS enrollment_status
      FROM circle_enrollments ce
      INNER JOIN students st ON st.id = ce.student_id
      WHERE ce.circle_id = ?1
        AND ce.status IN ('active', 'paused', 'pending')
        AND st.status != 'deleted'
      ORDER BY st.full_name
    `)
    .bind(circleId)
    .all();
  return result.results || [];
}

async function seriesWithStudents(db, rows) {
  const out = [];

  for (const row of rows) {
    let students = [];

    if (row.student_id) {
      const student = await db
        .prepare(`SELECT id, full_name, student_code FROM students WHERE id = ?1 LIMIT 1`)
        .bind(row.student_id)
        .first();
      if (student) students = [{ ...student, enrollment_status: "active" }];
    } else if (row.circle_id) {
      students = await circleStudents(db, row.circle_id);
    }

    out.push({
      ...row,
      students,
      student_names: students.map((student) => student.full_name),
    });
  }

  return out;
}

/* =========================================================
   Daily timetable for one teacher or all teachers
========================================================= */

async function teacherDailySlots(db, teacherId, date) {
  const weekday = utcWeekday(date);

  const sessions = await db
    .prepare(`
      SELECT s.id, s.session_date, s.start_time, s.end_time, s.session_type,
             s.status, s.circle_id, s.student_id, s.series_id, s.notes,
             s.meeting_url,
             c.name AS circle_name,
             st.full_name AS student_name
      FROM sessions s
      LEFT JOIN circles c ON c.id = s.circle_id
      LEFT JOIN students st ON st.id = s.student_id
      WHERE s.teacher_id = ?1
        AND s.session_date = ?2
        AND s.status != 'cancelled'
      ORDER BY s.start_time, s.id
    `)
    .bind(teacherId, date)
    .all();

  const sessionRows = sessions.results || [];
  const coveredSeries = new Set(
    sessionRows.map((row) => Number(row.series_id)).filter((id) => id > 0)
  );

  const series = await db
    .prepare(`
      SELECT ss.id, ss.title, ss.circle_id, ss.teacher_id, ss.student_id,
             ss.session_type, ss.recurrence_type, ss.weekdays_json,
             ss.start_date, ss.end_date, ss.start_time, ss.end_time,
             ss.status, ss.notes,
             c.name AS circle_name,
             st.full_name AS student_name
      FROM schedule_series ss
      LEFT JOIN circles c ON c.id = ss.circle_id
      LEFT JOIN students st ON st.id = ss.student_id
      WHERE ss.teacher_id = ?1
        AND ss.status IN ('active', 'paused')
        AND ss.start_date <= ?2
        AND (ss.end_date IS NULL OR ss.end_date >= ?2)
      ORDER BY ss.start_time, ss.id
    `)
    .bind(teacherId, date)
    .all();

  const seriesSlots = [];

  for (const row of series.results || []) {
    if (coveredSeries.has(Number(row.id))) continue;
    if (!occursOn(row, date)) continue;
    seriesSlots.push({
      source: "series",
      series_id: row.id,
      title: row.title,
      start_time: row.start_time,
      end_time: row.end_time,
      session_type: row.session_type,
      status: row.status,
      circle_id: row.circle_id,
      circle_name: row.circle_name,
      student_id: row.student_id,
      student_name: row.student_name,
      notes: row.notes,
    });
  }

  const enrichedSeries = await seriesWithStudents(db, seriesSlots);

  const sessionSlots = [];

  for (const row of sessionRows) {
    let students = [];
    if (row.student_id) {
      const student = await db
        .prepare(`SELECT id, full_name, student_code FROM students WHERE id = ?1 LIMIT 1`)
        .bind(row.student_id)
        .first();
      if (student) students = [{ ...student, enrollment_status: "active" }];
    } else if (row.circle_id) {
      students = await circleStudents(db, row.circle_id);
    }

    sessionSlots.push({
      source: "session",
      session_id: row.id,
      series_id: row.series_id || null,
      title:
        row.circle_name ||
        row.student_name ||
        (row.session_type === "admin_meeting"
          ? row.notes || "اجتماع إدارة"
          : row.session_type || "جلسة"),
      start_time: row.start_time,
      end_time: row.end_time,
      session_type: row.session_type,
      status: row.status,
      circle_id: row.circle_id,
      circle_name: row.circle_name,
      student_id: row.student_id,
      student_name: row.student_name,
      notes: row.notes,
      meeting_url: row.meeting_url,
      students,
      student_names: students.map((student) => student.full_name),
    });
  }

  return sortSlots([...sessionSlots, ...enrichedSeries]);
}

async function teacherDailyTimetable(db, user, date, requestedTeacherId) {
  const global = hasGlobalScope(user);
  const activeRole = user.active_role || user.role;

  let teacherIds = [];

  if (activeRole === "teacher") {
    const own = Number(user.teacher_id);
    if (!Number.isInteger(own) || own <= 0) {
      return errorResponse("TEACHER_PROFILE_NOT_LINKED", 404);
    }
    teacherIds = [own];
  } else if (global) {
    if (requestedTeacherId) {
      teacherIds = [Number(requestedTeacherId)];
    } else {
      const rows = await db
        .prepare(`
          SELECT id FROM teachers
          WHERE status IS NULL OR status NOT IN ('inactive', 'deleted')
          ORDER BY full_name
        `)
        .all();
      teacherIds = (rows.results || []).map((row) => Number(row.id));
    }
  } else {
    return errorResponse("FORBIDDEN", 403);
  }

  const teachers = [];

  for (const teacherId of teacherIds) {
    if (!Number.isInteger(teacherId) || teacherId <= 0) continue;

    const teacher = await db
      .prepare(`SELECT id, full_name FROM teachers WHERE id = ?1 LIMIT 1`)
      .bind(teacherId)
      .first();

    if (!teacher) continue;

    const leave = await db
      .prepare(`
        SELECT id, leave_type, start_date, end_date, reason, status
        FROM teacher_leave_requests
        WHERE teacher_id = ?1
          AND status = 'approved'
          AND start_date <= ?2
          AND end_date >= ?2
        LIMIT 1
      `)
      .bind(teacherId, date)
      .first();

    const slots = await teacherDailySlots(db, teacherId, date);

    teachers.push({
      teacher_id: teacher.id,
      teacher_name: teacher.full_name,
      on_leave: Boolean(leave),
      leave: leave || null,
      slots,
      slot_count: slots.length,
    });
  }

  return json({
    success: true,
    type: "teacher-daily",
    date,
    weekday: WEEKDAYS[utcWeekday(date)],
    scope: global ? "all" : "own",
    teachers,
    count: teachers.reduce((sum, teacher) => sum + teacher.slot_count, 0),
  });
}

/* =========================================================
   Administration timetable
========================================================= */

async function adminTimetable(db, date) {
  const weekday = utcWeekday(date);

  const sessions = await db
    .prepare(`
      SELECT s.id, s.session_date, s.start_time, s.end_time, s.session_type,
             s.status, s.notes, s.meeting_url, s.series_id,
             COALESCE(s.notes, 'اجتماع إدارة') AS title,
             c.name AS circle_name,
             t.full_name AS teacher_name
      FROM sessions s
      LEFT JOIN circles c ON c.id = s.circle_id
      LEFT JOIN teachers t ON t.id = s.teacher_id
      WHERE s.session_date = ?1
        AND s.session_type = 'admin_meeting'
        AND s.status != 'cancelled'
      ORDER BY s.start_time, s.id
    `)
    .bind(date)
    .all();

  const meetings = sessions.results || [];
  const coveredSeries = new Set(
    meetings.map((row) => Number(row.series_id)).filter((id) => id > 0)
  );

  const series = await db
    .prepare(`
      SELECT ss.id, ss.title, ss.start_time, ss.end_time, ss.session_type,
             ss.recurrence_type, ss.weekdays_json, ss.start_date, ss.end_date,
             ss.status, ss.notes, t.full_name AS teacher_name
      FROM schedule_series ss
      LEFT JOIN teachers t ON t.id = ss.teacher_id
      WHERE ss.session_type = 'admin_meeting'
        AND ss.status IN ('active', 'paused')
        AND ss.start_date <= ?1
        AND (ss.end_date IS NULL OR ss.end_date >= ?1)
      ORDER BY ss.start_time, ss.id
    `)
    .bind(date)
    .all();

  for (const row of series.results || []) {
    if (coveredSeries.has(Number(row.id))) continue;
    if (!occursOn(row, date)) continue;
    meetings.push({
      id: null,
      series_id: row.id,
      source: "series",
      session_date: date,
      start_time: row.start_time,
      end_time: row.end_time,
      session_type: "admin_meeting",
      status: row.status,
      title: row.title || "اجتماع إدارة",
      notes: row.notes,
      teacher_name: row.teacher_name,
    });
  }

  sortSlots(meetings);

  const teacherRows = await db
    .prepare(`
      SELECT id, full_name FROM teachers
      WHERE status IS NULL OR status NOT IN ('inactive', 'deleted')
      ORDER BY full_name
    `)
    .all();

  const teachers = [];

  for (const teacher of teacherRows.results || []) {
    const slots = await teacherDailySlots(db, teacher.id, date);
    teachers.push({
      teacher_id: teacher.id,
      teacher_name: teacher.full_name,
      slot_count: slots.length,
      first_time: slots[0]?.start_time || null,
      last_time: slots[slots.length - 1]?.end_time || null,
      slots,
    });
  }

  return json({
    success: true,
    type: "admin",
    date,
    weekday: WEEKDAYS[weekday],
    meetings,
    teachers,
    total_day_sessions: teachers.reduce((sum, teacher) => sum + teacher.slot_count, 0),
  });
}

/* =========================================================
   Weekly timetable of circles
========================================================= */

async function weeklyTimetable(db, user, startDate) {
  const global = hasGlobalScope(user);
  const activeRole = user.active_role || user.role;
  const scope = await resolveUserScope(db, user);

  let weekStart = weekStartSaturday(startDate);
  const weekEnd = addDays(weekStart, 6);

  const days = [];
  for (let index = 0; index <= 6; index += 1) {
    const date = addDays(weekStart, index);
    days.push({
      date,
      weekday: utcWeekday(date),
      weekday_name: WEEKDAYS[utcWeekday(date)],
    });
  }

  let circlesSql = `
    SELECT c.id, c.name, c.circle_type, c.status, c.teacher_id, c.capacity,
           c.schedule_note, c.level_name, c.path_name,
           t.full_name AS teacher_name,
           p.name AS package_name, p.price AS package_price, p.currency AS package_currency
    FROM circles c
    LEFT JOIN teachers t ON t.id = c.teacher_id
    LEFT JOIN packages p ON p.id = c.package_id
  `;

  const params = [];
  const where = [];

  if (global) {
    // all circles
  } else if (activeRole === "teacher" && scope.teacherIds.length) {
    where.push(`
      (
        c.teacher_id IN (${scope.teacherIds.map((_, i) => `?${i + 1}`).join(", ")})
        OR EXISTS (
          SELECT 1 FROM schedule_series ss
          WHERE ss.circle_id = c.id
            AND ss.teacher_id IN (${scope.teacherIds.map((_, i) => `?${i + 1}`).join(", ")})
        )
      )
    `);
    params.push(...scope.teacherIds);
  } else if (scope.studentIds.length) {
    where.push(`
      (
        EXISTS (
          SELECT 1 FROM circle_enrollments ce
          WHERE ce.circle_id = c.id
            AND ce.student_id IN (${scope.studentIds.map((_, i) => `?${i + 1}`).join(", ")})
            AND ce.status IN ('active', 'paused', 'pending')
        )
        OR EXISTS (
          SELECT 1 FROM schedule_series ss
          WHERE ss.circle_id = c.id
            AND ss.student_id IN (${scope.studentIds.map((_, i) => `?${i + 1}`).join(", ")})
        )
      )
    `);
    params.push(...scope.studentIds);
  } else {
    return errorResponse("FORBIDDEN", 403);
  }

  if (where.length) {
    circlesSql += ` WHERE ${where.join(" AND ")}`;
  }

  circlesSql += ` ORDER BY c.name`;

  const circleRows = await db.prepare(circlesSql).bind(...params).all();
  const circles = [];

  const canSeeAllStudents = global || activeRole === "teacher";

  for (const circle of circleRows.results || []) {
    let students = await circleStudents(db, circle.id);

    if (!canSeeAllStudents) {
      students = students.filter((student) =>
        scope.studentIds.includes(Number(student.id))
      );
    }

    const seriesRows = await db
      .prepare(`
        SELECT ss.id, ss.title, ss.circle_id, ss.teacher_id, ss.student_id,
               ss.session_type, ss.recurrence_type, ss.weekdays_json,
               ss.start_date, ss.end_date, ss.start_time, ss.end_time,
               ss.status, ss.notes,
               st.full_name AS student_name
        FROM schedule_series ss
        LEFT JOIN students st ON st.id = ss.student_id
        WHERE ss.circle_id = ?1
          AND ss.status IN ('active', 'paused')
      `)
      .bind(circle.id)
      .all();

    const slots = [];

    for (const row of seriesRows.results || []) {
      const daysList = parseWeekdays(row);

      for (const day of daysList) {
        slots.push({
          series_id: row.id,
          weekday: day,
          weekday_name: WEEKDAYS[day],
          start_time: row.start_time,
          end_time: row.end_time,
          title: row.title || circle.name,
          session_type: row.session_type,
          status: row.status,
          student_id: row.student_id || null,
          student_name: row.student_name || null,
          source: "schedule_series",
        });
      }
    }

    const recurring = await db
      .prepare(`
        SELECT id, weekday, start_time, end_time, notes
        FROM recurring_schedules
        WHERE circle_id = ?1 AND active = 1
      `)
      .bind(circle.id)
      .all()
      .catch(() => ({ results: [] }));

    for (const row of recurring.results || []) {
      const hasSame = slots.some(
        (slot) =>
          Number(slot.weekday) === Number(row.weekday) &&
          slot.start_time === row.start_time &&
          slot.end_time === row.end_time
      );

      if (!hasSame) {
        slots.push({
          series_id: null,
          weekday: Number(row.weekday),
          weekday_name: WEEKDAYS[Number(row.weekday)] || "",
          start_time: row.start_time,
          end_time: row.end_time,
          title: circle.name,
          session_type: "quran",
          status: "active",
          source: "recurring_schedules",
        });
      }
    }

    slots.sort((a, b) => {
      if (a.weekday !== b.weekday) return a.weekday - b.weekday;
      return (formatMinutes(a.start_time) ?? 0) - (formatMinutes(b.start_time) ?? 0);
    });

    circles.push({
      id: circle.id,
      name: circle.name,
      circle_type: circle.circle_type,
      status: circle.status,
      teacher_id: circle.teacher_id,
      teacher_name: circle.teacher_name,
      package_name: circle.package_name,
      capacity: circle.capacity,
      level_name: circle.level_name,
      path_name: circle.path_name,
      schedule_note: circle.schedule_note,
      students,
      student_count: students.length,
      slots,
      missing_schedule: slots.length === 0,
    });
  }

  return json({
    success: true,
    type: "weekly",
    week_start: weekStart,
    week_end: weekEnd,
    days,
    circles,
    count: circles.length,
  });
}

/* =========================================================
   Router
========================================================= */

export async function onRequestGet({ request, env }) {
  const auth = await requireAuth(request, env);

  if (!auth.ok) return auth.response;

  const db = env.DB;
  const url = new URL(request.url);
  const type = clean(url.searchParams.get("type") || "weekly");
  const activeRole = auth.user.active_role || auth.user.role;

  if (type === "teacher-daily") {
    const requested = clean(url.searchParams.get("date")) || todayCairo();
    const date = validDate(requested) ? requested : todayCairo();
    const teacherId = clean(url.searchParams.get("teacher_id"));

    if (
      activeRole === "teacher" ||
      hasGlobalScope(auth.user)
    ) {
      return teacherDailyTimetable(
        db,
        auth.user,
        date,
        teacherId ? Number(teacherId) : null
      );
    }

    return errorResponse("FORBIDDEN", 403);
  }

  if (type === "admin") {
    if (!hasGlobalScope(auth.user)) {
      return errorResponse("FORBIDDEN", 403);
    }

    const requested = clean(url.searchParams.get("date")) || todayCairo();
    const date = validDate(requested) ? requested : todayCairo();
    return adminTimetable(db, date);
  }

  if (type === "weekly") {
    const requested =
      clean(url.searchParams.get("start_date")) ||
      clean(url.searchParams.get("date")) ||
      todayCairo();
    const startDate = validDate(requested) ? requested : todayCairo();
    return weeklyTimetable(db, auth.user, startDate);
  }

  return errorResponse("INVALID_TIMETABLE_TYPE", 400);
}

export async function onRequest(context) {
  if (context.request.method.toUpperCase() === "GET") {
    return onRequestGet(context);
  }

  return errorResponse("METHOD_NOT_ALLOWED", 405);
}

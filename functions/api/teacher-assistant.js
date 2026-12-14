// =========================================================
// الأوَّابين — Teacher assistant
// functions/api/teacher-assistant.js
//
// GET  ?circle_id=          a real picture of one circle:
//                           next sessions, students, review
//                           distribution, recitation count,
//                           strengths, weak areas, discipline.
// GET  ?action=recitation   bank questions for an oral
//      &student_id=         recitation in the circle room.
//
// Read only. Every number comes from existing tables.
// Teacher scope: her own circles. Admin/owner: all.
// =========================================================

import {
  json,
  requireAuth,
} from "./_auth.js";

import {
  resolveUserScope,
  hasGlobalScope,
  scopeAllowsStudent,
} from "./_scope.js";

function errorResponse(code, status = 400) {
  return json({ success: false, error: code }, status);
}

function number(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function cairoDate(date = new Date()) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Cairo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

function addDays(dateString, days) {
  const date = new Date(`${dateString}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

async function canUseAssistant(db, user, circle) {
  if (!circle) return false;
  if (hasGlobalScope(user)) return true;

  const scope = await resolveUserScope(db, user);

  return scope.teacherIds.includes(Number(circle.teacher_id));
}

async function circleRows(db, user) {
  const scope = await resolveUserScope(db, user);
  const today = cairoDate();

  if (scope.all) {
    const rows = await db
      .prepare(`
        SELECT c.id, c.name, c.circle_type, c.teacher_id, c.status,
               c.level_name, c.schedule_note,
               t.full_name AS teacher_name,
               (SELECT COUNT(*) FROM circle_enrollments ce
                 WHERE ce.circle_id = c.id
                   AND ce.status IN ('active', 'paused')) AS students_count,
               (SELECT COUNT(*) FROM sessions s
                 WHERE s.circle_id = c.id AND s.session_date >= ?1) AS upcoming_sessions
        FROM circles c
        LEFT JOIN teachers t ON t.id = c.teacher_id
        WHERE c.status IN ('active', 'full')
        ORDER BY c.name
      `)
      .bind(today)
      .all();

    return rows?.results || [];
  }

  if (!scope.teacherIds.length) return [];

  const ids = scope.teacherIds.map(() => "?").join(", ");

  const rows = await db
    .prepare(`
      SELECT c.id, c.name, c.circle_type, c.teacher_id, c.status,
             c.level_name, c.schedule_note,
             t.full_name AS teacher_name,
             (SELECT COUNT(*) FROM circle_enrollments ce
               WHERE ce.circle_id = c.id
                 AND ce.status IN ('active', 'paused')) AS students_count,
             (SELECT COUNT(*) FROM sessions s
               WHERE s.circle_id = c.id AND s.session_date >= ?1) AS upcoming_sessions
      FROM circles c
      LEFT JOIN teachers t ON t.id = c.teacher_id
      WHERE c.teacher_id IN (${ids})
        AND c.status IN ('active', 'full')
      ORDER BY c.name
    `)
    .bind(today, ...scope.teacherIds)
    .all();

  return rows?.results || [];
}

async function recitationQuestions(db, user, url) {
  const studentId = Number(url.searchParams.get("student_id"));

  if (!Number.isInteger(studentId) || studentId <= 0) {
    return errorResponse("STUDENT_ID_REQUIRED");
  }

  if (!(await scopeAllowsStudent(db, user, studentId))) {
    return errorResponse("FORBIDDEN", 403);
  }

  const surah = Number(url.searchParams.get("surah_number"));
  const limit = Math.min(Math.max(Number(url.searchParams.get("limit")) || 5, 1), 20);

  const params = [];
  let where = `
    is_active = 1
    AND question_type IN ('oral', 'memorization', 'short_answer')
  `;

  if (Number.isInteger(surah) && surah > 0) {
    where += ` AND surah_number = ?${params.length + 1}`;
    params.push(surah);
  }

  const rows = await db
    .prepare(`
      SELECT id, question_text, question_type, difficulty,
             surah_number, ayah_start, ayah_end, correct_answer, explanation
      FROM question_bank
      WHERE ${where}
      ORDER BY RANDOM()
      LIMIT ${limit}
    `)
    .bind(...params)
    .all();

  const student = await db
    .prepare(`
      SELECT id, full_name,
             (SELECT MAX(surah_number) FROM quran_progress
              WHERE student_id = students.id) AS last_surah
      FROM students
      WHERE id = ?1
      LIMIT 1
    `)
    .bind(studentId)
    .first();

  return json({
    success: true,
    student,
    questions: rows?.results || [],
  });
}

export async function onRequestGet({ request, env }) {
  const auth = await requireAuth(request, env);

  if (!auth.ok) return auth.response;

  const db = env.DB;
  const url = new URL(request.url);
  const action = url.searchParams.get("action") || "summary";

  if (!hasGlobalScope(auth.user)) {
    const scope = await resolveUserScope(db, auth.user);

    if (!scope.teacherIds.length) {
      return errorResponse("FORBIDDEN", 403);
    }
  }

  if (action === "recitation") {
    return recitationQuestions(db, auth.user, url);
  }

  if (action === "circles") {
    return json({
      success: true,
      circles: await circleRows(db, auth.user),
    });
  }

  const requestedCircle = Number(url.searchParams.get("circle_id"));
  const circles = await circleRows(db, auth.user);

  let circle = null;

  if (Number.isInteger(requestedCircle) && requestedCircle > 0) {
    circle = circles.find((row) => Number(row.id) === requestedCircle) || null;

    if (!circle) {
      const raw = await db
        .prepare(`SELECT * FROM circles WHERE id = ?1 LIMIT 1`)
        .bind(requestedCircle)
        .first();

      if (!raw || !(await canUseAssistant(db, auth.user, raw))) {
        return errorResponse("CIRCLE_NOT_FOUND", 404);
      }

      circle = raw;
    }
  } else {
    circle = circles[0] || null;
  }

  if (!circle) {
    return json({
      success: true,
      circles,
      circle: null,
      students: [],
      sessions: [],
      review_plan: [],
    });
  }

  const today = cairoDate();

  const sessions = await db
    .prepare(`
      SELECT id, session_date, start_time, end_time, session_type, status
      FROM sessions
      WHERE circle_id = ?1
        AND session_date >= ?2
      ORDER BY session_date ASC, start_time ASC
      LIMIT 8
    `)
    .bind(circle.id, today)
    .all();

  const enrollment = await db
    .prepare(`
      SELECT ce.student_id, ce.status AS enrollment_status,
             s.full_name, s.student_code
      FROM circle_enrollments ce
      INNER JOIN students s ON s.id = ce.student_id
      WHERE ce.circle_id = ?1
        AND ce.status IN ('active', 'paused')
      ORDER BY s.full_name
    `)
    .bind(circle.id)
    .all();

  const studentIds = (enrollment?.results || []).map((row) => Number(row.student_id));

  const attendanceByStudent = new Map();
  const testsByStudent = new Map();
  const progressByStudent = new Map();
  const tasksByStudent = new Map();
  const assignmentsByStudent = new Map();

  if (studentIds.length) {
    const ids = studentIds.map(() => "?").join(", ");

    const attendance = await db
      .prepare(`
        SELECT student_id,
               SUM(CASE WHEN status = 'present' THEN 1 ELSE 0 END) AS present,
               SUM(CASE WHEN status = 'late' THEN 1 ELSE 0 END) AS late,
               SUM(CASE WHEN status = 'absent' THEN 1 ELSE 0 END) AS absent,
               SUM(CASE WHEN status = 'excused' THEN 1 ELSE 0 END) AS excused
        FROM attendance
        WHERE student_id IN (${ids})
        GROUP BY student_id
      `)
      .bind(...studentIds)
      .all();

    for (const row of attendance?.results || []) {
      attendanceByStudent.set(Number(row.student_id), row);
    }

    const tests = await db
      .prepare(`
        SELECT student_id, AVG(percentage) AS average, COUNT(*) AS count
        FROM tests
        WHERE student_id IN (${ids})
        GROUP BY student_id
      `)
      .bind(...studentIds)
      .all();

    for (const row of tests?.results || []) {
      testsByStudent.set(Number(row.student_id), row);
    }

    const progress = await db
      .prepare(`
        SELECT student_id,
               SUM(CASE WHEN activity_type = 'new_memorization' THEN 1 ELSE 0 END) AS memorization,
               SUM(CASE WHEN activity_type IN ('review', 'memorization_review', 'tamkeen') THEN 1 ELSE 0 END) AS review,
               SUM(CASE WHEN activity_type = 'cumulative_recitation' THEN 1 ELSE 0 END) AS recitation,
               AVG(quality_score) AS quality,
               MAX(surah_number) AS last_surah
        FROM quran_progress
        WHERE student_id IN (${ids})
        GROUP BY student_id
      `)
      .bind(...studentIds)
      .all();

    for (const row of progress?.results || []) {
      progressByStudent.set(Number(row.student_id), row);
    }

    const tasks = await db
      .prepare(`
        SELECT student_id,
               SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending,
               SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS completed,
               SUM(CASE WHEN status = 'missed' THEN 1 ELSE 0 END) AS missed
        FROM weekly_wird_daily_tasks
        WHERE student_id IN (${ids})
        GROUP BY student_id
      `)
      .bind(...studentIds)
      .all();

    for (const row of tasks?.results || []) {
      tasksByStudent.set(Number(row.student_id), row);
    }

    const assignments = await db
      .prepare(`
        SELECT student_id,
               SUM(CASE WHEN status IN ('submitted', 'reviewed') THEN 1 ELSE 0 END) AS done,
               SUM(CASE WHEN status = 'late' THEN 1 ELSE 0 END) AS late,
               COUNT(*) AS total
        FROM assignments
        WHERE student_id IN (${ids})
        GROUP BY student_id
      `)
      .bind(...studentIds)
      .all();

    for (const row of assignments?.results || []) {
      assignmentsByStudent.set(Number(row.student_id), row);
    }
  }

  const students = (enrollment?.results || []).map((row) => {
    const id = Number(row.student_id);
    const list = attendanceByStudent.get(id) || {};
    const present = number(list.present);
    const late = number(list.late);
    const absent = number(list.absent);
    const excused = number(list.excused);
    const totalAttendance = present + late + absent + excused;

    const discipline = totalAttendance
      ? Math.round(((present + late * 0.5) / totalAttendance) * 100)
      : null;

    const test = testsByStudent.get(id) || {};
    const progress = progressByStudent.get(id) || {};
    const task = tasksByStudent.get(id) || {};
    const assignment = assignmentsByStudent.get(id) || {};

    const assignmentTotal = number(assignment.total);
    const assignmentRate = assignmentTotal
      ? Math.round(
          ((number(assignment.done) + number(assignment.late) * 0.5) / assignmentTotal) * 100
        )
      : null;

    const quality = progress.quality === null || progress.quality === undefined
      ? null
      : Math.round(number(progress.quality));

    const testAverage = test.average === null || test.average === undefined
      ? null
      : Math.round(number(test.average));

    const areas = [
      { key: "discipline", label: "الانضباط", value: discipline, target: 85 },
      { key: "tests", label: "الاختبارات", value: testAverage, target: 75 },
      { key: "quality", label: "جودة التسميع", value: quality, target: 80 },
      {
        key: "tasks",
        label: "إنجاز الورد",
        value:
          number(task.pending) + number(task.completed) > 0
            ? Math.round(
                (number(task.completed) /
                  (number(task.pending) + number(task.completed) + number(task.missed))) *
                  100
              )
            : null,
        target: 80,
      },
      { key: "assignments", label: "التكليفات", value: assignmentRate, target: 80 },
    ];

    const strong = areas
      .filter((area) => area.value !== null && area.value >= area.target)
      .sort((a, b) => b.value - a.value);

    const weak = areas
      .filter((area) => area.value !== null && area.value < area.target)
      .sort((a, b) => a.value - b.value);

    return {
      id,
      full_name: row.full_name,
      student_code: row.student_code,
      enrollment_status: row.enrollment_status,
      recitations_count: number(progress.recitation) + number(task.completed),
      memorization_count: number(progress.memorization),
      review_count: number(progress.review),
      last_surah: progress.last_surah || null,
      quality,
      test_average: testAverage,
      tests_count: number(test.count),
      discipline,
      attendance: { present, late, absent, excused },
      tasks: {
        pending: number(task.pending),
        completed: number(task.completed),
        missed: number(task.missed),
      },
      assignments: {
        total: assignmentTotal,
        done: number(assignment.done),
        late: number(assignment.late),
        rate: assignmentRate,
      },
      strengths: strong.slice(0, 2),
      weaknesses: weak.slice(0, 3),
    };
  });

  const reviewPlan = await db
    .prepare(`
      SELECT w.id AS wird_id, w.title, w.surah_name, w.from_ayah, w.to_ayah,
             w.week_start_date, w.amount_label,
             t.task_date, t.status, t.task_type, t.student_id,
             s.full_name AS student_name
      FROM weekly_wirds w
      LEFT JOIN weekly_wird_daily_tasks t ON t.weekly_wird_id = w.id
      LEFT JOIN students s ON s.id = t.student_id
      WHERE w.circle_id = ?1
        AND w.week_start_date >= ?2
      ORDER BY w.week_start_date ASC, t.task_date ASC
      LIMIT 120
    `)
    .bind(circle.id, addDays(today, -14))
    .all();

  const byDate = new Map();

  for (const row of reviewPlan?.results || []) {
    const key = row.task_date || row.week_start_date || "بدون تاريخ";
    if (!byDate.has(key)) byDate.set(key, []);
    byDate.get(key).push(row);
  }

  return json({
    success: true,
    circles,
    circle: {
      id: circle.id,
      name: circle.name,
      circle_type: circle.circle_type,
      teacher_id: circle.teacher_id,
      teacher_name: circle.teacher_name || null,
      level_name: circle.level_name || null,
      schedule_note: circle.schedule_note || null,
      status: circle.status,
    },
    today,
    sessions: (sessions?.results || []).map((row) => ({
      ...row,
      label: `${row.session_date} ${row.start_time}–${row.end_time}`,
    })),
    students,
    review_plan: [...byDate.entries()].map(([date, rows]) => ({
      date,
      rows,
    })),
    summary: {
      students_count: students.length,
      average_discipline: students.filter((s) => s.discipline !== null).length
        ? Math.round(
            students.reduce((sum, s) => sum + (s.discipline || 0), 0) /
              students.filter((s) => s.discipline !== null).length
          )
        : null,
      average_tests: students.filter((s) => s.test_average !== null).length
        ? Math.round(
            students.reduce((sum, s) => sum + (s.test_average || 0), 0) /
              students.filter((s) => s.test_average !== null).length
          )
        : null,
      total_recitations: students.reduce((sum, s) => sum + s.recitations_count, 0),
      weak_students: students
        .filter((s) => s.weaknesses.length > 0)
        .sort((a, b) => (b.weaknesses[0]?.target - b.weaknesses[0]?.value) - (a.weaknesses[0]?.target - a.weaknesses[0]?.value))
        .slice(0, 5)
        .map((s) => ({
          id: s.id,
          full_name: s.full_name,
          top_gap: s.weaknesses[0] || null,
        })),
    },
  });
}

export async function onRequest(context) {
  if (context.request.method.toUpperCase() === "GET") {
    return onRequestGet(context);
  }

  return errorResponse("METHOD_NOT_ALLOWED", 405);
}

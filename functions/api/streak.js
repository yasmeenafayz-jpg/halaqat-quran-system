// =========================================================
// الأوَّابين — Daily streak, badges, achievements and gaps
// functions/api/streak.js
//
// GET  ?student_id=  daily ring, streak, badges, achievements,
//                    weak areas (for the student, guardian,
//                    teacher and admin, each within its scope).
// POST action=log    student records her daily writing or
//                    recitation practice.
//
// Every number comes from real existing tables. The API adds
// rows to the new 056 tables only.
// =========================================================

import {
  json,
  requireAuth,
  writeAudit,
} from "./_auth.js";

import {
  resolveUserScope,
  hasGlobalScope,
} from "./_scope.js";

const ACTIVITIES = ["wird", "writing", "buddy", "recitation"];

const POINTS = {
  wird: 20,
  writing: 10,
  buddy: 15,
  recitation: 25,
};

const ARABIC = {
  wird: "الورد القرآني",
  writing: "الكتابة اليومية",
  buddy: "الرفيقة",
  recitation: "التسميع",
};

function errorResponse(code, status = 400) {
  return json({ success: false, error: code }, status);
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

function number(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

async function getStudent(db, studentId) {
  return db
    .prepare(`
      SELECT id, full_name, student_code, status
      FROM students
      WHERE id = ?1 AND status != 'deleted'
      LIMIT 1
    `)
    .bind(studentId)
    .first();
}

async function canReadStudent(db, user, studentId) {
  if (hasGlobalScope(user)) return true;
  const scope = await resolveUserScope(db, user);
  return scope.studentIds.includes(Number(studentId));
}

async function scopeStudents(db, user) {
  const scope = await resolveUserScope(db, user);

  if (scope.all) {
    const rows = await db
      .prepare(`
        SELECT id, full_name, student_code
        FROM students
        WHERE status = 'active'
        ORDER BY full_name
        LIMIT 500
      `)
      .all();
    return rows?.results || [];
  }

  if (!scope.studentIds.length) return [];

  const ids = scope.studentIds.map(() => "?").join(", ");

  const rows = await db
    .prepare(`
      SELECT id, full_name, student_code
      FROM students
      WHERE id IN (${ids}) AND status != 'deleted'
      ORDER BY full_name
    `)
    .bind(...scope.studentIds)
    .all();

  return rows?.results || [];
}

/* ---------- Detect the real daily activity ---------- */

async function detectActivities(db, studentId, date) {
  const found = {
    wird: false,
    writing: false,
    buddy: false,
    recitation: false,
  };

  const wird = await db
    .prepare(`
      SELECT 1 AS found
      FROM weekly_wird_daily_tasks
      WHERE student_id = ?1
        AND status = 'completed'
        AND (
          task_date = ?2
          OR date(completed_at) = ?2
        )
      LIMIT 1
    `)
    .bind(studentId, date)
    .first();
  found.wird = !!wird;

  const writing = await db
    .prepare(`
      SELECT 1 AS found
      FROM daily_activity_logs
      WHERE student_id = ?1
        AND activity_date = ?2
        AND activity_type = 'writing'
      LIMIT 1
    `)
    .bind(studentId, date)
    .first();
  found.writing = !!writing;

  const buddy = await db
    .prepare(`
      SELECT 1 AS found
      FROM buddy_daily_followups
      WHERE student_id = ?1
        AND followup_date = ?2
        AND (
          status = 'completed'
          OR student_confirmed = 1
          OR buddy_confirmed = 1
        )
      LIMIT 1
    `)
    .bind(studentId, date)
    .first();
  found.buddy = !!buddy;

  const recitation = await db
    .prepare(`
      SELECT 1 AS found
      FROM quran_progress
      WHERE student_id = ?1
        AND date(recorded_at) = ?2
        AND activity_type IN (
          'review',
          'memorization_review',
          'tamkeen',
          'cumulative_recitation'
        )
      LIMIT 1
    `)
    .bind(studentId, date)
    .first();

  const recitationLog = await db
    .prepare(`
      SELECT 1 AS found
      FROM daily_activity_logs
      WHERE student_id = ?1
        AND activity_date = ?2
        AND activity_type = 'recitation'
      LIMIT 1
    `)
    .bind(studentId, date)
    .first();

  found.recitation = !!recitation || !!recitationLog;

  return found;
}

async function logIfFound(db, studentId, date, found) {
  for (const type of ACTIVITIES) {
    if (!found[type]) continue;

    await db
      .prepare(`
        INSERT INTO daily_activity_logs
          (student_id, activity_date, activity_type, source, points)
        VALUES (?1, ?2, ?3, 'system', ?4)
        ON CONFLICT(student_id, activity_date, activity_type)
        DO NOTHING
      `)
      .bind(studentId, date, type, POINTS[type])
      .run();
  }
}

async function dayComplete(db, studentId, date) {
  const row = await db
    .prepare(`
      SELECT COUNT(DISTINCT activity_type) AS count
      FROM daily_activity_logs
      WHERE student_id = ?1
        AND activity_date = ?2
    `)
    .bind(studentId, date)
    .first();

  return number(row?.count) >= ACTIVITIES.length;
}

async function recomputeStreak(db, studentId) {
  const dates = await db
    .prepare(`
      SELECT activity_date
      FROM daily_activity_logs
      WHERE student_id = ?1
      GROUP BY activity_date
      HAVING COUNT(DISTINCT activity_type) >= ?2
      ORDER BY activity_date DESC
      LIMIT 400
    `)
    .bind(studentId, ACTIVITIES.length)
    .all();

  const completeDates = (dates?.results || []).map((row) => row.activity_date);
  const completeSet = new Set(completeDates);

  const today = cairoDate();
  const yesterday = addDays(today, -1);

  let cursor = completeSet.has(today) ? today : yesterday;

  if (!completeSet.has(cursor)) {
    const existing = await db
      .prepare(`SELECT * FROM student_streaks WHERE student_id = ?1`)
      .bind(studentId)
      .first();

    const total = await db
      .prepare(`
        SELECT COALESCE(SUM(points), 0) AS total
        FROM daily_activity_logs
        WHERE student_id = ?1
      `)
      .bind(studentId)
      .first();

    await db
      .prepare(`
        INSERT INTO student_streaks
          (student_id, current_streak, longest_streak, last_complete_date, total_points)
        VALUES (?1, 0, ?2, ?3, ?4)
        ON CONFLICT(student_id) DO UPDATE SET
          current_streak = 0,
          longest_streak = MAX(longest_streak, ?2),
          last_complete_date = COALESCE(?3, last_complete_date),
          total_points = ?4,
          updated_at = CURRENT_TIMESTAMP
      `)
      .bind(
        studentId,
        number(existing?.longest_streak),
        completeDates[0] || existing?.last_complete_date || null,
        number(total?.total)
      )
      .run();

    return {
      current: 0,
      longest: Math.max(number(existing?.longest_streak), 0),
      last_complete_date: completeDates[0] || existing?.last_complete_date || null,
    };
  }

  let current = 0;

  while (completeSet.has(cursor)) {
    current += 1;
    cursor = addDays(cursor, -1);
  }

  const existing = await db
    .prepare(`SELECT * FROM student_streaks WHERE student_id = ?1`)
    .bind(studentId)
    .first();

  const longest = Math.max(number(existing?.longest_streak), current);

  const total = await db
    .prepare(`
      SELECT COALESCE(SUM(points), 0) AS total
      FROM daily_activity_logs
      WHERE student_id = ?1
    `)
    .bind(studentId)
    .first();

  await db
    .prepare(`
      INSERT INTO student_streaks
        (student_id, current_streak, longest_streak, last_complete_date, total_points)
      VALUES (?1, ?2, ?3, ?4, ?5)
      ON CONFLICT(student_id) DO UPDATE SET
        current_streak = ?2,
        longest_streak = ?3,
        last_complete_date = ?4,
        total_points = ?5,
        updated_at = CURRENT_TIMESTAMP
    `)
    .bind(studentId, current, longest, completeDates[0] || null, number(total?.total))
    .run();

  await awardBadges(db, studentId, longest);

  return {
    current,
    longest,
    last_complete_date: completeDates[0] || null,
  };
}

async function awardBadges(db, studentId, longest) {
  const badges = await db
    .prepare(`
      SELECT code, threshold_days
      FROM streak_badge_definitions
      WHERE threshold_days <= ?1
    `)
    .bind(longest)
    .all();

  for (const badge of badges?.results || []) {
    await db
      .prepare(`
        INSERT INTO student_streak_badges (student_id, badge_code)
        VALUES (?1, ?2)
        ON CONFLICT(student_id, badge_code) DO NOTHING
      `)
      .bind(studentId, badge.code)
      .run();
  }
}

/* ---------- Weak area report ---------- */

async function weaknessReport(db, studentId) {
  const attendance = await db
    .prepare(`
      SELECT
        SUM(CASE WHEN status = 'present' THEN 1 ELSE 0 END) AS present,
        SUM(CASE WHEN status = 'late' THEN 1 ELSE 0 END) AS late,
        SUM(CASE WHEN status = 'absent' THEN 1 ELSE 0 END) AS absent,
        SUM(CASE WHEN status = 'excused' THEN 1 ELSE 0 END) AS excused
      FROM attendance
      WHERE student_id = ?1
    `)
    .bind(studentId)
    .first();

  const present = number(attendance?.present);
  const late = number(attendance?.late);
  const absent = number(attendance?.absent);
  const excused = number(attendance?.excused);
  const totalAttendance = present + late + absent + excused;

  const discipline = totalAttendance
    ? Math.round(((present + late * 0.5) / totalAttendance) * 100)
    : null;

  const tasks = await db
    .prepare(`
      SELECT
        SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS completed,
        SUM(CASE WHEN status = 'missed' THEN 1 ELSE 0 END) AS missed,
        SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending
      FROM weekly_wird_daily_tasks
      WHERE student_id = ?1
    `)
    .bind(studentId)
    .first();

  const completedTasks = number(tasks?.completed);
  const missedTasks = number(tasks?.missed);
  const totalTasks = completedTasks + missedTasks + number(tasks?.pending);
  const wirdRate = totalTasks
    ? Math.round((completedTasks / totalTasks) * 100)
    : null;

  const tests = await db
    .prepare(`
      SELECT AVG(percentage) AS average, COUNT(*) AS count
      FROM tests
      WHERE student_id = ?1
    `)
    .bind(studentId)
    .first();

  const testAverage = tests?.average === null || tests?.average === undefined
    ? null
    : Math.round(number(tests.average));

  const quality = await db
    .prepare(`
      SELECT AVG(quality_score) AS average, COUNT(*) AS count
      FROM quran_progress
      WHERE student_id = ?1
        AND quality_score IS NOT NULL
    `)
    .bind(studentId)
    .first();

  const qualityAverage = quality?.average === null || quality?.average === undefined
    ? null
    : Math.round(number(quality.average));

  const buddy = await db
    .prepare(`
      SELECT
        SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS completed,
        COUNT(*) AS total
      FROM buddy_daily_followups
      WHERE student_id = ?1
    `)
    .bind(studentId)
    .first();

  const buddyRate = number(buddy?.total)
    ? Math.round((number(buddy.completed) / number(buddy.total)) * 100)
    : null;

  const assignments = await db
    .prepare(`
      SELECT
        SUM(CASE WHEN status IN ('submitted', 'reviewed') THEN 1 ELSE 0 END) AS done,
        SUM(CASE WHEN status = 'late' THEN 1 ELSE 0 END) AS late,
        COUNT(*) AS total
      FROM assignments
      WHERE student_id = ?1
    `)
    .bind(studentId)
    .first();

  const assignmentTotal = number(assignments?.total);
  const assignmentRate = assignmentTotal
    ? Math.round(
        ((number(assignments?.done) + number(assignments?.late) * 0.5) / assignmentTotal) * 100
      )
    : null;

  const areas = [
    { key: "attendance", label: "الحضور والانضباط", value: discipline, target: 85 },
    { key: "wird", label: "إنجاز الورد", value: wirdRate, target: 80 },
    { key: "tests", label: "نتائج الاختبارات", value: testAverage, target: 75 },
    { key: "quality", label: "جودة التسميع", value: qualityAverage, target: 80 },
    { key: "buddy", label: "متابعة الرفيقة", value: buddyRate, target: 75 },
    { key: "assignments", label: "التكليفات", value: assignmentRate, target: 80 },
  ];

  return {
    areas,
    weak: areas.filter((area) => area.value !== null && area.value < area.target),
    discipline: {
      present,
      late,
      absent,
      excused,
      rate: discipline,
    },
    support: {
      completed_tasks: completedTasks,
      missed_tasks: missedTasks,
      test_count: number(tests?.count),
      quality_count: number(quality?.count),
    },
  };
}

async function dayMap(db, studentId, days = 30) {
  const today = cairoDate();
  const from = addDays(today, -(days - 1));

  const rows = await db
    .prepare(`
      SELECT activity_date, activity_type
      FROM daily_activity_logs
      WHERE student_id = ?1
        AND activity_date >= ?2
      ORDER BY activity_date ASC
    `)
    .bind(studentId, from)
    .all();

  const map = new Map();

  for (const row of rows?.results || []) {
    if (!map.has(row.activity_date)) map.set(row.activity_date, new Set());
    map.get(row.activity_date).add(row.activity_type);
  }

  const out = [];

  for (let index = 0; index < days; index += 1) {
    const date = addDays(from, index);
    const set = map.get(date) || new Set();
    out.push({
      date,
      activities: [...set],
      complete: ACTIVITIES.every((type) => set.has(type)),
    });
  }

  return out;
}

async function buildPayload(db, studentId) {
  const today = cairoDate();

  const found = await detectActivities(db, studentId, today);
  await logIfFound(db, studentId, today, found);

  const streak = await recomputeStreak(db, studentId);

  const todayRows = await db
    .prepare(`
      SELECT activity_type, points
      FROM daily_activity_logs
      WHERE student_id = ?1
        AND activity_date = ?2
    `)
    .bind(studentId, today)
    .all();

  const done = new Set((todayRows?.results || []).map((row) => row.activity_type));

  const todayPoints = (todayRows?.results || []).reduce(
    (sum, row) => sum + number(row.points),
    0
  );

  const state = await db
    .prepare(`SELECT * FROM student_streaks WHERE student_id = ?1`)
    .bind(studentId)
    .first();

  const badges = await db
    .prepare(`
      SELECT b.code, b.title, b.description, b.icon, b.threshold_days,
             sb.awarded_at
      FROM student_streak_badges sb
      INNER JOIN streak_badge_definitions b
        ON b.code = sb.badge_code
      WHERE sb.student_id = ?1
      ORDER BY b.threshold_days ASC
    `)
    .bind(studentId)
    .all();

  const nextBadge = await db
    .prepare(`
      SELECT code, title, icon, threshold_days
      FROM streak_badge_definitions
      WHERE threshold_days > ?1
      ORDER BY threshold_days ASC
      LIMIT 1
    `)
    .bind(number(streak.longest))
    .first();

  const achievements = await db
    .prepare(`
      SELECT a.code, a.name, a.description, a.icon, sa.awarded_at, sa.notes
      FROM student_achievements sa
      INNER JOIN achievement_definitions a
        ON a.id = sa.achievement_id
      WHERE sa.student_id = ?1
      ORDER BY sa.awarded_at DESC
      LIMIT 50
    `)
    .bind(studentId)
    .all();

  const recentDays = await db
    .prepare(`
      SELECT activity_date, activity_type, points
      FROM daily_activity_logs
      WHERE student_id = ?1
      ORDER BY activity_date DESC, id DESC
      LIMIT 20
    `)
    .bind(studentId)
    .all();

  const gaps = await weaknessReport(db, studentId);
  const days = await dayMap(db, studentId);

  return {
    student_id: studentId,
    today,
    activities: ACTIVITIES.map((type) => ({
      type,
      label: ARABIC[type],
      done: done.has(type),
      points: number(todayRows?.results?.find((row) => row.activity_type === type)?.points),
    })),
    points_today: todayPoints,
    points_total: number(state?.total_points),
    streak: {
      current: number(streak.current ?? state?.current_streak),
      longest: number(streak.longest ?? state?.longest_streak),
      last_complete_date: streak.last_complete_date || state?.last_complete_date || null,
    },
    badges: badges?.results || [],
    next_badge: nextBadge || null,
    achievements: achievements?.results || [],
    recent_days: recentDays?.results || [],
    days,
    gaps: gaps.areas,
    weak_areas: gaps.weak,
    discipline: gaps.discipline,
    support: gaps.support,
  };
}

export async function onRequestGet({ request, env }) {
  const auth = await requireAuth(request, env);

  if (!auth.ok) return auth.response;

  const db = env.DB;
  const url = new URL(request.url);
  const requested = Number(url.searchParams.get("student_id"));

  let studentId = null;

  if (Number.isInteger(requested) && requested > 0) {
    if (!(await canReadStudent(db, auth.user, requested))) {
      return errorResponse("FORBIDDEN", 403);
    }
    studentId = requested;
  } else {
    const students = await scopeStudents(db, auth.user);

    if (students.length === 1) {
      studentId = Number(students[0].id);
    } else {
      return json({
        success: true,
        students,
        student_id: null,
      });
    }
  }

  const student = await getStudent(db, studentId);

  if (!student) return errorResponse("STUDENT_NOT_FOUND", 404);

  return json({
    success: true,
    student,
    ...(await buildPayload(db, studentId)),
  });
}

export async function onRequestPost({ request, env }) {
  const auth = await requireAuth(request, env);

  if (!auth.ok) return auth.response;

  const db = env.DB;
  const body = await request.json().catch(() => null);

  if (!body || typeof body !== "object") {
    return errorResponse("INVALID_BODY");
  }

  const action = String(body.action || "log").trim();
  const studentId = Number(body.student_id || auth.user.student_id);

  if (!Number.isInteger(studentId) || studentId <= 0) {
    return errorResponse("STUDENT_REQUIRED");
  }

  if (!(await canReadStudent(db, auth.user, studentId))) {
    return errorResponse("FORBIDDEN", 403);
  }

  if (action === "log") {
    const type = String(body.activity_type || "").trim();

    if (!["writing", "recitation"].includes(type)) {
      return errorResponse("INVALID_ACTIVITY");
    }

    const today = cairoDate();

    await db
      .prepare(`
        INSERT INTO daily_activity_logs
          (student_id, activity_date, activity_type, source, points, note)
        VALUES (?1, ?2, ?3, ?4, ?5, ?6)
        ON CONFLICT(student_id, activity_date, activity_type)
        DO NOTHING
      `)
      .bind(
        studentId,
        today,
        type,
        hasGlobalScope(auth.user) ? "admin" : "student",
        POINTS[type],
        body.note ? String(body.note).slice(0, 300) : null
      )
      .run();

    await writeAudit(env, {
      userId: auth.user.id,
      action: "streak.activity_logged",
      entityType: "student",
      entityId: studentId,
      details: { type, date: today },
      request,
    });

    return json({
      success: true,
      message: "تم تسجيل النشاط.",
      ...(await buildPayload(db, studentId)),
    }, 201);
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

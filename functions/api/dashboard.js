import { requireAuth } from "./_auth.js";
import {
  resolveUserScope,
  hasGlobalScope,
} from "./_scope.js";
import { supervisorDashboardData } from "./_supervisor.js";

const HEADERS = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store",
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: HEADERS,
  });
}

async function getCount(db, sql, ...params) {
  const row = await db.prepare(sql).bind(...params).first();
  return Number(row?.count || 0);
}

async function getSum(db, sql, ...params) {
  const row = await db.prepare(sql).bind(...params).first();
  return Number(row?.total || 0);
}

async function allRows(db, sql, ...params) {
  const result = await db.prepare(sql).bind(...params).all();
  return result?.results || [];
}

async function firstRow(db, sql, ...params) {
  return await db.prepare(sql).bind(...params).first();
}

/* ---------------------------------------------------------
   Staff overview
--------------------------------------------------------- */

async function staffDashboard(db) {
  const students = await getCount(
    db,
    `SELECT COUNT(*) AS count FROM students WHERE status = 'active'`
  );

  const teachers = await getCount(
    db,
    `SELECT COUNT(*) AS count FROM teachers WHERE status = 'active'`
  );

  const circles = await getCount(
    db,
    `SELECT COUNT(*) AS count FROM circles WHERE status = 'active'`
  );

  const sessionsToday = await getCount(
    db,
    `SELECT COUNT(*) AS count FROM sessions
     WHERE session_date = date('now') AND status != 'cancelled'`
  );

  const pendingEnrollments = await getCount(
    db,
    `SELECT COUNT(*) AS count FROM enrollment_requests
     WHERE status IN ('pending','introductory')`
  );

  const pendingAdmissions = await getCount(
    db,
    `SELECT COUNT(*) AS count FROM admission_applications
     WHERE decision_status IN ('pending','under_review') AND status = 'active'`
  );

  const activeSubscriptions = await getCount(
    db,
    `SELECT COUNT(*) AS count FROM subscriptions WHERE status = 'active'`
  );

  const expiredSubscriptions = await getCount(
    db,
    `SELECT COUNT(*) AS count FROM subscriptions WHERE status = 'expired'`
  );

  const absentToday = await getCount(
    db,
    `SELECT COUNT(*) AS count FROM attendance a
     INNER JOIN sessions s ON s.id = a.session_id
     WHERE s.session_date = date('now') AND a.status = 'absent'`
  );

  const excusedToday = await getCount(
    db,
    `SELECT COUNT(*) AS count FROM attendance a
     INNER JOIN sessions s ON s.id = a.session_id
     WHERE s.session_date = date('now') AND a.status = 'excused'`
  );

  const paymentsToday = await getSum(
    db,
    `SELECT COALESCE(SUM(amount),0) AS total FROM payments
     WHERE paid_at >= date('now') AND paid_at < date('now','+1 day')
       AND status = 'completed'`
  );

  const paymentsThisMonth = await getSum(
    db,
    `SELECT COALESCE(SUM(amount),0) AS total FROM payments
     WHERE paid_at >= date('now','start of month')
       AND paid_at < date('now','+1 day')
       AND status = 'completed'`
  );

  const pendingFinesAmount = await getSum(
    db,
    `SELECT COALESCE(SUM(amount),0) AS total FROM fines WHERE status = 'pending'`
  );

  const recentPayments = await allRows(
    db,
    `SELECT p.id, p.amount, p.currency, p.paid_at, p.status, s.full_name AS student_name
     FROM payments p
     LEFT JOIN students s ON s.id = p.student_id
     ORDER BY p.paid_at DESC
     LIMIT 5`
  );

  return {
    counts: {
      students,
      teachers,
      circles,
      today: sessionsToday,
      pending_enrollments: pendingEnrollments,
      pending_admissions: pendingAdmissions,
      active_subscriptions: activeSubscriptions,
      expired_subscriptions: expiredSubscriptions,
      absent_today: absentToday,
      excused_today: excusedToday,
    },
    financial: {
      payments_today: paymentsToday,
      payments_this_month: paymentsThisMonth,
      pending_fines_amount: pendingFinesAmount,
    },
    recent_payments: recentPayments,
  };
}

/* ---------------------------------------------------------
   Student
--------------------------------------------------------- */

async function studentDashboard(db, studentId) {
  if (!studentId) {
    return { student: null, message: "NO_STUDENT_RECORD" };
  }

  const student = await firstRow(
    db,
    `SELECT * FROM students WHERE id = ?1 LIMIT 1`,
    studentId
  );

  const circles = await allRows(
    db,
    `SELECT c.id, c.name, c.level_name, c.path_name, c.status,
            ce.status AS enrollment_status,
            t.full_name AS teacher_name
     FROM circle_enrollments ce
     INNER JOIN circles c ON c.id = ce.circle_id
     LEFT JOIN teachers t ON t.id = c.teacher_id
     WHERE ce.student_id = ?1
       AND ce.status IN ('pending','active','paused')
     ORDER BY c.name`,
    studentId
  );

  const upcoming = await allRows(
    db,
    `SELECT s.id, s.session_date, s.start_time, s.end_time, s.status,
            s.session_type, s.meeting_provider,
            c.name AS circle_name,
            t.full_name AS teacher_name
     FROM sessions s
     LEFT JOIN circles c ON c.id = s.circle_id
     LEFT JOIN teachers t ON t.id = s.teacher_id
     WHERE s.session_date >= date('now')
       AND s.status != 'cancelled'
       AND (
         s.student_id = ?1
         OR s.circle_id IN (
           SELECT circle_id FROM circle_enrollments
           WHERE student_id = ?1 AND status IN ('pending','active','paused')
         )
       )
     ORDER BY s.session_date, s.start_time
     LIMIT 8`,
    studentId
  );

  const attendance = await firstRow(
    db,
    `SELECT
       SUM(CASE WHEN a.status = 'present' THEN 1 ELSE 0 END) AS present,
       SUM(CASE WHEN a.status = 'absent' THEN 1 ELSE 0 END) AS absent,
       SUM(CASE WHEN a.status = 'excused' THEN 1 ELSE 0 END) AS excused,
       SUM(CASE WHEN a.status = 'late' THEN 1 ELSE 0 END) AS late,
       COUNT(*) AS total
     FROM attendance a
     WHERE a.student_id = ?1`,
    studentId
  );

  const quran = await allRows(
    db,
    `SELECT id, activity_type, surah_name, from_ayah, to_ayah,
            amount_label, amount_value, quality_score, teacher_note, recorded_at
     FROM quran_progress
     WHERE student_id = ?1
     ORDER BY recorded_at DESC
     LIMIT 8`,
    studentId
  );

  const payments = await allRows(
    db,
    `SELECT id, amount, currency, paid_at, status, payment_method
     FROM payments
     WHERE student_id = ?1
     ORDER BY paid_at DESC
     LIMIT 6`,
    studentId
  );

  const paidTotal = await getSum(
    db,
    `SELECT COALESCE(SUM(amount),0) AS total FROM payments
     WHERE student_id = ?1 AND status = 'completed'`,
    studentId
  );

  const tests = await allRows(
    db,
    `SELECT id, title, test_type, score, max_score, percentage, result, tested_at
     FROM tests
     WHERE student_id = ?1
     ORDER BY tested_at DESC
     LIMIT 5`,
    studentId
  );

  return {
    student: student
      ? {
          id: student.id,
          full_name: student.full_name,
          student_code: student.student_code,
          educational_level: student.educational_level,
          status: student.status,
        }
      : null,
    circles,
    upcoming,
    attendance: {
      present: Number(attendance?.present || 0),
      absent: Number(attendance?.absent || 0),
      excused: Number(attendance?.excused || 0),
      late: Number(attendance?.late || 0),
      total: Number(attendance?.total || 0),
    },
    quran,
    payments,
    paid_total: paidTotal,
    tests,
  };
}

/* ---------------------------------------------------------
   Teacher
--------------------------------------------------------- */

async function teacherDashboard(db, teacherId) {
  if (!teacherId) {
    return { teacher: null, message: "NO_TEACHER_RECORD" };
  }

  const teacher = await firstRow(
    db,
    `SELECT * FROM teachers WHERE id = ?1 LIMIT 1`,
    teacherId
  );

  const circles = await allRows(
    db,
    `SELECT c.id, c.name, c.level_name, c.status,
            (SELECT COUNT(*) FROM circle_enrollments ce
             WHERE ce.circle_id = c.id
               AND ce.status IN ('pending','active','paused')) AS students
     FROM circles c
     WHERE c.teacher_id = ?1
     ORDER BY c.name`,
    teacherId
  );

  const students = await getCount(
    db,
    `SELECT COUNT(DISTINCT ce.student_id) AS count
     FROM circle_enrollments ce
     INNER JOIN circles c ON c.id = ce.circle_id
     WHERE c.teacher_id = ?1
       AND ce.status IN ('pending','active','paused')`,
    teacherId
  );

  const today = await allRows(
    db,
    `SELECT s.id, s.session_date, s.start_time, s.end_time, s.status,
            c.name AS circle_name
     FROM sessions s
     LEFT JOIN circles c ON c.id = s.circle_id
     WHERE s.teacher_id = ?1
       AND s.session_date = date('now')
       AND s.status != 'cancelled'
     ORDER BY s.start_time`,
    teacherId
  );

  const upcoming = await allRows(
    db,
    `SELECT s.id, s.session_date, s.start_time, s.end_time, s.status,
            c.name AS circle_name
     FROM sessions s
     LEFT JOIN circles c ON c.id = s.circle_id
     WHERE s.teacher_id = ?1
       AND s.session_date > date('now')
       AND s.status != 'cancelled'
     ORDER BY s.session_date, s.start_time
     LIMIT 8`,
    teacherId
  );

  const pendingExcuses = await getCount(
    db,
    `SELECT COUNT(*) AS count
     FROM attendance_excuses e
     WHERE e.status = 'pending'
       AND e.student_id IN (
         SELECT ce.student_id
         FROM circle_enrollments ce
         INNER JOIN circles c ON c.id = ce.circle_id
         WHERE c.teacher_id = ?1
       )`,
    teacherId
  );

  return {
    teacher: teacher
      ? {
          id: teacher.id,
          full_name: teacher.full_name,
          teacher_code: teacher.teacher_code,
          specialization: teacher.specialization,
        }
      : null,
    circles,
    students,
    today,
    upcoming,
    pending_excuses: pendingExcuses,
  };
}

/* ---------------------------------------------------------
   Guardian
--------------------------------------------------------- */

async function guardianDashboard(db, userId) {
  const children = await allRows(
    db,
    `SELECT DISTINCT s.id, s.full_name, s.student_code,
            s.educational_level, s.status
     FROM student_guardians sg
     INNER JOIN guardians g ON g.id = sg.guardian_id
     INNER JOIN students s ON s.id = sg.student_id
     WHERE g.user_id = ?1
     ORDER BY s.full_name`,
    userId
  );

  const detailed = [];

  for (const child of children) {
    const attendance = await firstRow(
      db,
      `SELECT
         SUM(CASE WHEN status = 'present' THEN 1 ELSE 0 END) AS present,
         SUM(CASE WHEN status = 'absent' THEN 1 ELSE 0 END) AS absent,
         SUM(CASE WHEN status = 'excused' THEN 1 ELSE 0 END) AS excused,
         COUNT(*) AS total
       FROM attendance
       WHERE student_id = ?1`,
      child.id
    );

    const next = await firstRow(
      db,
      `SELECT s.id, s.session_date, s.start_time, s.end_time, s.status,
              c.name AS circle_name
       FROM sessions s
       LEFT JOIN circles c ON c.id = s.circle_id
       WHERE s.session_date >= date('now')
         AND s.status != 'cancelled'
         AND (
           s.student_id = ?1
           OR s.circle_id IN (
             SELECT circle_id FROM circle_enrollments
             WHERE student_id = ?1 AND status IN ('pending','active','paused')
           )
         )
       ORDER BY s.session_date, s.start_time
       LIMIT 1`,
      child.id
    );

    const dues = await firstRow(
      db,
      `SELECT COALESCE(SUM(amount),0) AS total
       FROM payments
       WHERE student_id = ?1
         AND status = 'completed'
         AND paid_at >= date('now','start of month')`,
      child.id
    );

    detailed.push({
      ...child,
      attendance: {
        present: Number(attendance?.present || 0),
        absent: Number(attendance?.absent || 0),
        excused: Number(attendance?.excused || 0),
        total: Number(attendance?.total || 0),
      },
      next_session: next || null,
      paid_this_month: Number(dues?.total || 0),
    });
  }

  return { children: detailed };
}

/* ---------------------------------------------------------
   Sponsor
--------------------------------------------------------- */

async function sponsorDashboard(db, userId) {
  const sponsorships = await allRows(
    db,
    `SELECT id, title, scope_type, allocated_seats, allocated_months,
            total_amount, remaining_amount, currency, start_date, end_date, status
     FROM sponsorships
     WHERE sponsor_user_id = ?1
     ORDER BY created_at DESC
     LIMIT 50`,
    userId
  );

  const beneficiaries = await allRows(
    db,
    `SELECT b.sponsorship_id, s.id AS student_id, s.full_name,
            s.student_code, s.status
     FROM sponsorship_beneficiaries b
     INNER JOIN students s ON s.id = b.student_id
     INNER JOIN sponsorships sp ON sp.id = b.sponsorship_id
     WHERE sp.sponsor_user_id = ?1
     ORDER BY s.full_name
     LIMIT 200`,
    userId
  );

  const totalRemaining = sponsorships.reduce(
    (sum, row) => sum + Number(row.remaining_amount || 0),
    0
  );

  return {
    sponsorships,
    beneficiaries,
    total_remaining: totalRemaining,
  };
}

/* ---------------------------------------------------------
   Router
--------------------------------------------------------- */

export async function onRequestGet(context) {
  const auth = await requireAuth(context.request, context.env);

  if (!auth.ok) {
    return auth.response;
  }

  const db = context.env?.DB;

  if (!db) {
    return json({
      ok: true,
      database: false,
      role: auth.user.role,
      roles: auth.user.roles || [],
      counts: {},
      financial: {},
    });
  }

  const user = auth.user;

  try {
    const payload = {
      ok: true,
      database: true,
      role: user.role,
      roles: user.roles || [user.role],
      today: new Date().toISOString().slice(0, 10),
    };

    if (hasGlobalScope(user)) {
      Object.assign(payload, await staffDashboard(db));
      return json(payload);
    }

    const activeRole = user.active_role || user.role;

    if (activeRole === "supervisor") {
      payload.supervisor = await supervisorDashboardData(db, user.id);
      return json(payload);
    }

    const scope = await resolveUserScope(db, user);

    if (scope.studentIds.length > 0) {
      payload.student = await studentDashboard(
        db,
        scope.studentIds[0]
      );
      payload.student_ids = scope.studentIds;
    }

    if (scope.teacherIds.length > 0) {
      payload.teacher_view = await teacherDashboard(
        db,
        scope.teacherIds[0]
      );
    }

    if (activeRole === "guardian") {
      payload.guardian = await guardianDashboard(db, user.id);
    }

    if (activeRole === "sponsor") {
      payload.sponsor = await sponsorDashboard(db, user.id);
    }

    return json(payload);
  } catch (error) {
    console.error("Dashboard query error:", error);

    return json(
      {
        ok: false,
        database: true,
        error: "DASHBOARD_QUERY_FAILED",
        message:
          error instanceof Error ? error.message : String(error),
      },
      500
    );
  }
}

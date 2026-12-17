// =========================================================
// الأوَّابين — Full reports
// functions/api/reports.js
//
// GET ?type=student&student_id=   one full student report
// GET ?type=teachers              teachers comparison for admin
// GET ?type=insights              admin dashboard numbers
// POST action=feedback            student/guardian rates a teacher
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
  scopeAllowsTeacher,
} from "./_scope.js";

import { walletAlerts } from "./_finance.js";

function errorResponse(code, status = 400) {
  return json({ success: false, error: code }, status);
}

function todayString(timeZone = "Africa/Cairo") {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function daysAgoString(days) {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() - days);
  return date.toISOString().slice(0, 10);
}

function ageFromBirthDate(value) {
  if (!value) return null;
  const birth = new Date(value);
  if (Number.isNaN(birth.getTime())) return null;
  const now = new Date();
  let age = now.getUTCFullYear() - birth.getUTCFullYear();
  const monthDiff = now.getUTCMonth() - birth.getUTCMonth();
  if (monthDiff < 0 || (monthDiff === 0 && now.getUTCDate() < birth.getUTCDate())) age -= 1;
  return age >= 0 ? age : null;
}

/* ---------- one student ---------- */

async function studentReport(db, studentId) {
  const student = await db
    .prepare(`
      SELECT s.*, u.email AS user_email
      FROM students s
      LEFT JOIN users u ON u.id = s.user_id
      WHERE s.id = ?1 AND s.status != 'deleted'
      LIMIT 1
    `)
    .bind(studentId)
    .first();

  if (!student) return null;

  const circle = await db
    .prepare(`
      SELECT c.id, c.name, c.circle_type, c.teacher_id, ce.start_date, ce.status,
             t.full_name AS teacher_name
      FROM circle_enrollments ce
      INNER JOIN circles c ON c.id = ce.circle_id
      LEFT JOIN teachers t ON t.id = c.teacher_id
      WHERE ce.student_id = ?1 AND ce.status IN ('active', 'paused')
      ORDER BY ce.id DESC LIMIT 1
    `)
    .bind(studentId)
    .first();

  const progress = await db
    .prepare(`
      SELECT sps.*, qp.name AS path_name, ql.name AS level_name
      FROM student_progress_summary sps
      LEFT JOIN quran_paths qp ON qp.id = sps.current_path_id
      LEFT JOIN quran_levels ql ON ql.id = sps.current_level_id
      WHERE sps.student_id = ?1 LIMIT 1
    `)
    .bind(studentId)
    .first();

  const memorization = await db
    .prepare(`
      SELECT activity_type, COUNT(*) AS entries,
             COALESCE(SUM(amount_value), 0) AS amount,
             COALESCE(AVG(quality_score), 0) AS quality,
             MAX(recorded_at) AS last_at
      FROM quran_progress
      WHERE student_id = ?1
      GROUP BY activity_type
    `)
    .bind(studentId)
    .all();

  const surahs = await db
    .prepare(`
      SELECT surah_number, surah_name, MAX(recorded_at) AS last_at,
             COUNT(*) AS entries,
             COALESCE(AVG(quality_score), 0) AS quality
      FROM quran_progress
      WHERE student_id = ?1
      GROUP BY surah_number
      ORDER BY surah_number
    `)
    .bind(studentId)
    .all();

  const recitations = await db
    .prepare(`
      SELECT wr.*, 
             (SELECT COUNT(*) FROM weekly_recitation_days d
              WHERE d.recitation_id = wr.id AND d.result != 'pending') AS recorded_days,
             (SELECT COUNT(*) FROM weekly_recitation_days d
              WHERE d.recitation_id = wr.id AND d.result IN ('excellent','good')) AS good_days
      FROM weekly_recitations wr
      WHERE wr.student_id = ?1
      ORDER BY wr.week_start DESC LIMIT 8
    `)
    .bind(studentId)
    .all();

  const recitationIds = (recitations?.results || []).map((row) => row.id);
  let recitationDays = [];

  if (recitationIds.length) {
    const placeholders = recitationIds.map(() => "?").join(", ");
    const rows = await db
      .prepare(`
        SELECT * FROM weekly_recitation_days
        WHERE recitation_id IN (${placeholders})
        ORDER BY recitation_id DESC, day_index
      `)
      .bind(...recitationIds)
      .all();
    recitationDays = rows?.results || [];
  }

  const buddy = await db
    .prepare(`
      SELECT f.*, bp.buddy_student_id, bs.full_name AS buddy_name
      FROM buddy_daily_followups f
      LEFT JOIN buddy_pairs bp ON bp.id = f.buddy_pair_id
      LEFT JOIN students bs ON bs.id = bp.buddy_student_id
      WHERE f.student_id = ?1
      ORDER BY f.followup_date DESC LIMIT 14
    `)
    .bind(studentId)
    .all();

  const attendance = await db
    .prepare(`
      SELECT status, COUNT(*) AS total
      FROM attendance WHERE student_id = ?1
      GROUP BY status
    `)
    .bind(studentId)
    .all();

  const tests = await db
    .prepare(`
      SELECT id, title, test_type, status, score, max_score, created_at
      FROM test_attempts
      WHERE student_id = ?1 AND status IN ('submitted', 'graded')
      ORDER BY created_at DESC LIMIT 5
    `)
    .bind(studentId)
    .all();

  const streak = await db
    .prepare(`
      SELECT ss.*, 
        (SELECT COUNT(*) FROM student_streak_badges b WHERE b.student_id = ss.student_id) AS badges
      FROM student_streaks ss WHERE ss.student_id = ?1 LIMIT 1
    `)
    .bind(studentId)
    .first();

  const wallet = await db
    .prepare(`SELECT balance, currency FROM student_wallets WHERE student_id = ?1 LIMIT 1`)
    .bind(studentId)
    .first();

  const payments = await db
    .prepare(`
      SELECT id, amount, currency, payment_method, paid_at, status, notes
      FROM payments WHERE student_id = ?1
      ORDER BY paid_at DESC LIMIT 10
    `)
    .bind(studentId)
    .all();

  const paidTotal = await db
    .prepare(`
      SELECT COALESCE(SUM(amount), 0) AS total FROM payments
      WHERE student_id = ?1 AND status = 'completed'
    `)
    .bind(studentId)
    .first();

  const teacherNotes = await db
    .prepare(`
      SELECT teacher_note, recorded_at, activity_type, surah_name
      FROM quran_progress
      WHERE student_id = ?1 AND teacher_note IS NOT NULL AND TRIM(teacher_note) != ''
      ORDER BY recorded_at DESC LIMIT 8
    `)
    .bind(studentId)
    .all();

  const transfers = await db
    .prepare(`
      SELECT t.id, t.from_circle_id, t.to_circle_id, t.effective_date, t.reason, t.created_at,
             cf.name AS from_circle_name, ct.name AS to_circle_name
      FROM student_circle_transfers t
      LEFT JOIN circles cf ON cf.id = t.from_circle_id
      LEFT JOIN circles ct ON ct.id = t.to_circle_id
      WHERE t.student_id = ?1
      ORDER BY t.created_at DESC, t.id DESC
    `)
    .bind(studentId)
    .all()
    .catch(() => ({ results: [] }));

  const recitationRecords = await db
    .prepare(`
      SELECT id, recitation_type, recitation_date, from_page, to_page, grade,
             memorization_score, review_score, tamkeen_score, error_count,
             error_type, teacher_note
      FROM recitation_records
      WHERE student_id = ?1
      ORDER BY recitation_date DESC, id DESC LIMIT 12
    `)
    .bind(studentId)
    .all()
    .catch(() => ({ results: [] }));

  const exams = await db
    .prepare(`
      SELECT id, title, test_type, part_label, score, max_score, percentage,
             passing_percentage, result, status, tested_at
      FROM tests
      WHERE student_id = ?1
      ORDER BY tested_at DESC, id DESC LIMIT 12
    `)
    .bind(studentId)
    .all()
    .catch(() => ({ results: [] }));

  const attendanceWarnings = await db
    .prepare(`
      SELECT w.*, c.name AS circle_name
      FROM attendance_warnings w
      LEFT JOIN circles c ON c.id = w.circle_id
      WHERE w.student_id = ?1
      ORDER BY w.month_key DESC, w.id DESC LIMIT 12
    `)
    .bind(studentId)
    .all()
    .catch(() => ({ results: [] }));

  const curricula = await db
    .prepare(`
      SELECT cur.id, cur.title, cur.level_name,
             (SELECT COUNT(*) FROM curriculum_items i WHERE i.curriculum_id = cur.id) AS total_count,
             (SELECT COUNT(*) FROM curriculum_progress p
              WHERE p.curriculum_id = cur.id AND p.student_id = ?1 AND p.status = 'completed') AS completed_count,
             (SELECT c.title FROM curriculum_certificates cc
              JOIN certificates c ON c.id = cc.certificate_id
              WHERE cc.curriculum_id = cur.id AND cc.student_id = ?1 LIMIT 1) AS certificate_title
      FROM curricula cur
      WHERE cur.status = 'active'
      ORDER BY cur.id DESC LIMIT 12
    `)
    .bind(studentId)
    .all()
    .catch(() => ({ results: [] }));

  const absences = (attendance?.results || []).find((row) => row.status === "absent")?.total || 0;
  const totalSessions = (attendance?.results || []).reduce((sum, row) => sum + Number(row.total || 0), 0);
  const qualityRows = memorization?.results || [];
  const qualityAvg = qualityRows.length
    ? qualityRows.reduce((sum, row) => sum + Number(row.quality || 0), 0) / qualityRows.length
    : 0;

  const weakPoints = [];

  if (absences >= 3) weakPoints.push(`غياب متكرر: ${absences} حصة`);
  if (qualityAvg > 0 && qualityAvg < 70) weakPoints.push(`متوسط جودة التسميع ${qualityAvg.toFixed(1)}٪`);
  const missedBuddy = (buddy?.results || []).filter((row) => row.status === "missed").length;
  if (missedBuddy >= 3) weakPoints.push(`تسميع رفيقة غير مكتمل ${missedBuddy} مرة`);
  if (!circle) weakPoints.push("غير مرتبطة بحلقة نشطة");

  return {
    student: {
      id: student.id,
      full_name: student.full_name,
      student_code: student.student_code,
      birth_date: student.birth_date,
      age: ageFromBirthDate(student.birth_date),
      phone: student.phone,
      guardian_name: student.guardian_name,
      guardian_phone: student.guardian_phone,
      educational_level: student.educational_level,
      quran_level: student.quran_level || null,
      tajweed_level: student.tajweed_level || null,
      memorized_juz: student.memorized_juz ?? null,
      memorized_surahs_count: student.memorized_surahs_count ?? null,
      reviewed_juz: student.reviewed_juz ?? null,
      notes: student.notes,
      created_at: student.created_at,
    },
    transfers: transfers?.results || [],
    circle: circle || null,
    enrolled_on: circle?.start_date || null,
    path: progress
      ? {
          path_name: progress.path_name,
          level_name: progress.level_name,
          memorized_juz_count: progress.memorized_juz_count,
          cumulative_score: progress.cumulative_score,
        }
      : null,
    memorization: qualityRows,
    surahs: surahs?.results || [],
    weekly_recitation: {
      plans: recitations?.results || [],
      days: recitationDays,
    },
    buddy: buddy?.results || [],
    attendance: {
      by_status: attendance?.results || [],
      absences,
      total_sessions: totalSessions,
      rate: totalSessions ? Math.round(((totalSessions - absences) / totalSessions) * 100) : null,
    },
    tests: tests?.results || [],
    exams: exams?.results || [],
    recitation_records: recitationRecords?.results || [],
    attendance_warnings: attendanceWarnings?.results || [],
    curricula: (curricula?.results || []).map((row) => ({
      ...row,
      percentage: Number(row.total_count)
        ? Math.round((Number(row.completed_count) / Number(row.total_count)) * 10000) / 100
        : 0,
    })),
    streak: streak || null,
    finance: {
      balance: Number(wallet?.balance || 0),
      currency: wallet?.currency || "EGP",
      paid_total: Number(paidTotal?.total || 0),
      payments: payments?.results || [],
    },
    teacher_notes: teacherNotes?.results || [],
    weak_points: weakPoints,
  };
}

/* ---------- sponsor-safe report (no private contact or money) ---------- */

function sponsorSafeReport(report) {
  const student = report.student || {};

  return {
    privacy: "sponsor_limited",
    student: {
      id: student.id,
      full_name: student.full_name,
      student_code: student.student_code,
      educational_level: student.educational_level ?? null,
    },
    circle: report.circle
      ? {
          id: report.circle.id,
          name: report.circle.name,
          teacher_name: report.circle.teacher_name || null,
        }
      : null,
    enrolled_on: report.enrolled_on,
    path: report.path,
    memorization: report.memorization,
    surahs: report.surahs,
    weekly_recitation: report.weekly_recitation,
    attendance: report.attendance,
    tests: report.tests,
    streak: report.streak,
    transfers: report.transfers || [],
    weak_points: report.weak_points,
  };
}

/* ---------- all teachers ---------- */

async function teachersReport(db) {
  const teachers = await db
    .prepare(`
      SELECT t.*, u.email AS user_email
      FROM teachers t
      LEFT JOIN users u ON u.id = t.user_id
      WHERE t.status = 'active'
      ORDER BY t.full_name
    `)
    .all();

  const since = daysAgoString(30);
  const rows = [];

  for (const teacher of teachers?.results || []) {
    const circles = await db
      .prepare(`SELECT id, name FROM circles WHERE teacher_id = ?1`)
      .bind(teacher.id)
      .all();

    const circleIds = (circles?.results || []).map((row) => row.id);

    const students = circleIds.length
      ? await db
          .prepare(`
            SELECT COUNT(DISTINCT ce.student_id) AS total
            FROM circle_enrollments ce
            WHERE ce.circle_id IN (${circleIds.map(() => "?").join(", ")})
              AND ce.status = 'active'
          `)
          .bind(...circleIds)
          .first()
      : { total: 0 };

    const sessions = await db
      .prepare(`
        SELECT
          COUNT(*) AS total,
          SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS completed,
          SUM(CASE WHEN status = 'cancelled' THEN 1 ELSE 0 END) AS cancelled
        FROM sessions
        WHERE teacher_id = ?1 AND session_date >= ?2
      `)
      .bind(teacher.id, since)
      .first();

    const reports = circleIds.length
      ? await db
          .prepare(`
            SELECT COUNT(*) AS total FROM quran_progress
            WHERE session_id IN (
              SELECT id FROM sessions WHERE teacher_id = ?1 AND session_date >= ?2
            )
          `)
          .bind(teacher.id, since)
          .first()
      : { total: 0 };

    const quality = circleIds.length
      ? await db
          .prepare(`
            SELECT COALESCE(AVG(qp.quality_score), 0) AS avg_score
            FROM quran_progress qp
            INNER JOIN students s ON s.id = qp.student_id
            INNER JOIN circle_enrollments ce ON ce.student_id = s.id
            WHERE ce.circle_id IN (${circleIds.map((_, index) => `?${index + 1}`).join(", ")})
              AND qp.recorded_at >= ?${circleIds.length + 1}
          `)
          .bind(...circleIds, since)
          .first()
      : { avg_score: 0 };

    const feedback = await db
      .prepare(`
        SELECT COUNT(*) AS total, COALESCE(AVG(rating), 0) AS avg_rating
        FROM teacher_feedback WHERE teacher_id = ?1
      `)
      .bind(teacher.id)
      .first();

    const recitations = await db
      .prepare(`
        SELECT COUNT(*) AS total FROM weekly_recitation_days
        WHERE recorded_by = ?1
      `)
      .bind(teacher.user_id || 0)
      .first();

    const dues = await db
      .prepare(`
        SELECT COALESCE(SUM(amount), 0) AS pending
        FROM teacher_payments
        WHERE teacher_id = ?1 AND status IN ('pending', 'approved')
      `)
      .bind(teacher.id)
      .first();

    const rate = await db
      .prepare(`SELECT hour_rate, share_percent FROM teacher_rates WHERE teacher_id = ?1`)
      .bind(teacher.id)
      .first();

    const sessionTotal = Number(sessions?.total || 0);
    const completed = Number(sessions?.completed || 0);

    rows.push({
      teacher: {
        id: teacher.id,
        full_name: teacher.full_name,
        phone: teacher.phone,
        specialization: teacher.specialization,
        experience_years: teacher.experience_years,
      },
      circles: circles?.results?.length || 0,
      students: Number(students?.total || 0),
      sessions_30d: sessionTotal,
      completed_30d: completed,
      commitment: sessionTotal ? Math.round((completed / sessionTotal) * 100) : null,
      reports_30d: Number(reports?.total || 0),
      student_quality: Math.round(Number(quality?.avg_score || 0) * 10) / 10,
      feedback_count: Number(feedback?.total || 0),
      feedback_rating: Math.round(Number(feedback?.avg_rating || 0) * 10) / 10,
      recitations_recorded: Number(recitations?.total || 0),
      dues_pending: Number(dues?.pending || 0),
      hour_rate: rate?.hour_rate ?? null,
      share_percent: rate?.share_percent ?? null,
    });
  }

  return rows.sort((a, b) => (b.students || 0) - (a.students || 0));
}

/* ---------- programs & circles performance ---------- */

const CIRCLE_TYPE_LABELS = {
  group: "جماعي",
  individual: "فردي",
  pair: "ثنائي",
  trial: "تجريبي",
  azhari: "أزهري",
  intensive: "مكثف",
};

async function programsReport(db) {
  const circlesResult = await db
    .prepare(`
      SELECT
        c.id,
        c.name,
        COALESCE(NULLIF(c.extended_type, ''), c.circle_type) AS circle_type,
        COALESCE(NULLIF(c.lifecycle_status, ''), c.status) AS status,
        c.level_name,
        c.capacity,
        t.full_name AS teacher_name,
        (SELECT COUNT(DISTINCT ce.student_id) FROM circle_enrollments ce
          WHERE ce.circle_id = c.id AND ce.status IN ('active', 'pending')) AS students,
        (SELECT COUNT(*) FROM sessions s WHERE s.circle_id = c.id) AS sessions_total,
        (SELECT COUNT(*) FROM sessions s WHERE s.circle_id = c.id AND s.status = 'completed') AS sessions_completed,
        (SELECT COUNT(*) FROM attendance a INNER JOIN sessions s ON s.id = a.session_id
          WHERE s.circle_id = c.id AND a.status = 'present') AS present,
        (SELECT COUNT(*) FROM attendance a INNER JOIN sessions s ON s.id = a.session_id
          WHERE s.circle_id = c.id AND a.status = 'absent') AS absent,
        (SELECT COUNT(*) FROM recitation_records rr WHERE rr.circle_id = c.id) AS recitations,
        (SELECT COALESCE(AVG(rr.grade), 0) FROM recitation_records rr WHERE rr.circle_id = c.id AND rr.grade IS NOT NULL) AS avg_recitation_grade,
        (SELECT COALESCE(AVG(CAST(t2.percentage AS REAL)), 0) FROM tests t2 WHERE t2.circle_id = c.id) AS avg_exam
      FROM circles c
      LEFT JOIN teachers t ON t.id = c.teacher_id
      ORDER BY students DESC, c.id DESC
      LIMIT 500
    `)
    .all()
    .catch(() => ({ results: [] }));

  const circles = (circlesResult?.results || []).map((row) => {
    const marked = Number(row.present || 0) + Number(row.absent || 0);
    return {
      ...row,
      circle_type: row.circle_type || "group",
      circle_type_label: CIRCLE_TYPE_LABELS[row.circle_type] || row.circle_type || "جماعي",
      attendance_rate: marked ? Math.round((Number(row.present || 0) / marked) * 100) : null,
      completion_rate: Number(row.sessions_total || 0)
        ? Math.round((Number(row.sessions_completed || 0) / Number(row.sessions_total || 0)) * 100)
        : null,
      avg_recitation_grade: Math.round(Number(row.avg_recitation_grade || 0) * 10) / 10,
      avg_exam: Math.round(Number(row.avg_exam || 0) * 10) / 10,
    };
  });

  const programs = {};
  for (const row of circles) {
    const key = row.circle_type;
    if (!programs[key]) {
      programs[key] = {
        type: key,
        label: row.circle_type_label,
        circles: 0,
        active_circles: 0,
        students: 0,
        sessions_total: 0,
        sessions_completed: 0,
        present: 0,
        absent: 0,
        recitations: 0,
      };
    }
    const item = programs[key];
    item.circles += 1;
    if (row.status === "active") item.active_circles += 1;
    item.students += Number(row.students || 0);
    item.sessions_total += Number(row.sessions_total || 0);
    item.sessions_completed += Number(row.sessions_completed || 0);
    item.present += Number(row.present || 0);
    item.absent += Number(row.absent || 0);
    item.recitations += Number(row.recitations || 0);
  }

  const summaries = Object.values(programs).map((item) => {
    const marked = item.present + item.absent;
    return {
      ...item,
      attendance_rate: marked ? Math.round((item.present / marked) * 100) : null,
      completion_rate: item.sessions_total
        ? Math.round((item.sessions_completed / item.sessions_total) * 100)
        : null,
    };
  }).sort((a, b) => b.students - a.students);

  return { programs: summaries, circles };
}

function csvCell(value) {
  const text = String(value ?? "");
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function csvResponse(rows, filename) {
  const body = "\uFEFF" + rows.map((row) => row.map(csvCell).join(",")).join("\r\n");
  return new Response(body, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
}

/* ---------- admin insights ---------- */

async function insightsReport(db) {
  const today = todayString();
  const weekAgo = daysAgoString(7);

  const todaySessions = await db
    .prepare(`
      SELECT COUNT(*) AS total,
             SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS completed
      FROM sessions WHERE session_date = ?1
    `)
    .bind(today)
    .first();

  const todayAttendance = await db
    .prepare(`
      SELECT
        SUM(CASE WHEN a.status = 'present' THEN 1 ELSE 0 END) AS present,
        SUM(CASE WHEN a.status = 'absent' THEN 1 ELSE 0 END) AS absent
      FROM attendance a
      INNER JOIN sessions s ON s.id = a.session_id
      WHERE s.session_date = ?1
    `)
    .bind(today)
    .first();

  const daily = [];

  for (let offset = 6; offset >= 0; offset -= 1) {
    const date = daysAgoString(offset);

    const totals = await db
      .prepare(`
        SELECT
          (SELECT COUNT(*) FROM sessions WHERE session_date = ?1) AS sessions,
          (SELECT COUNT(*) FROM attendance a INNER JOIN sessions s ON s.id = a.session_id
             WHERE s.session_date = ?1 AND a.status = 'present') AS present,
          (SELECT COALESCE(SUM(amount), 0) FROM wallet_transactions
             WHERE tx_type = 'deposit' AND DATE(created_at) = ?1) AS deposits,
          (SELECT COUNT(*) FROM daily_activity_logs WHERE activity_date = ?1) AS activities
      `)
      .bind(date)
      .first();

    daily.push({ date, ...totals });
  }

  const lateStudents = await db
    .prepare(`
      SELECT s.id, s.full_name, sw.balance
      FROM student_wallets sw
      INNER JOIN students s ON s.id = sw.student_id
      WHERE sw.balance <= 0 AND s.status = 'active'
      ORDER BY sw.balance ASC LIMIT 20
    `)
    .all();

  const frequentAbsence = await db
    .prepare(`
      SELECT s.id, s.full_name, COUNT(*) AS absences
      FROM attendance a
      INNER JOIN sessions se ON se.id = a.session_id
      INNER JOIN students s ON s.id = a.student_id
      WHERE a.status = 'absent' AND se.session_date >= ?1
      GROUP BY s.id
      HAVING COUNT(*) >= 2
      ORDER BY absences DESC LIMIT 20
    `)
    .bind(weekAgo)
    .all();

  const circlesWithoutTeacher = await db
    .prepare(`
      SELECT id, name FROM circles
      WHERE status = 'active' AND (teacher_id IS NULL OR teacher_id = 0)
      LIMIT 20
    `)
    .all();

  const studentsWithoutBuddy = await db
    .prepare(`
      SELECT s.id, s.full_name
      FROM students s
      WHERE s.status = 'active'
        AND NOT EXISTS (
          SELECT 1 FROM buddy_pairs bp
          WHERE bp.status = 'active'
            AND (bp.student_id = s.id OR bp.buddy_student_id = s.id)
        )
      LIMIT 20
    `)
    .all();

  const pendingApplications = await db
    .prepare(`
      SELECT id, full_name, created_at,
             CAST((julianday('now') - julianday(created_at)) * 24 AS INTEGER) AS hours_waiting
      FROM admission_applications
      WHERE status IN ('pending', 'new', 'review')
        AND created_at <= datetime('now', '-48 hours')
      ORDER BY created_at ASC LIMIT 20
    `)
    .all();

  const overdueInvoices = await db
    .prepare(`
      SELECT i.id, i.invoice_number, i.student_id, i.net_amount, i.currency,
             i.due_at, i.status, s.full_name AS student_name
      FROM invoices i LEFT JOIN students s ON s.id = i.student_id
      WHERE i.status IN ('due', 'overdue')
        AND i.due_at IS NOT NULL AND date(i.due_at) < ?1
      ORDER BY i.due_at ASC LIMIT 20
    `)
    .bind(today)
    .all()
    .catch(() => ({ results: [] }));

  const financeAlerts = await walletAlerts(db, null).catch(() => ({
    low_balance: [],
    prepaid_low: [],
    prepaid_renewal: [],
  }));

  return {
    today,
    today_sessions: Number(todaySessions?.total || 0),
    today_completed: Number(todaySessions?.completed || 0),
    today_present: Number(todayAttendance?.present || 0),
    today_absent: Number(todayAttendance?.absent || 0),
    weekly: daily,
    needs_action: {
      low_balance: lateStudents?.results || [],
      frequent_absence: frequentAbsence?.results || [],
      circles_without_teacher: circlesWithoutTeacher?.results || [],
      students_without_buddy: studentsWithoutBuddy?.results || [],
      pending_applications: pendingApplications?.results || [],
      overdue_invoices: overdueInvoices?.results || [],
      prepaid_renewal: financeAlerts.prepaid_renewal || [],
      prepaid_low: financeAlerts.prepaid_low || [],
      low_balance_alerts: financeAlerts.low_balance || [],
    },
  };
}

export async function onRequestGet({ request, env }) {
  const auth = await requireAuth(request, env);

  if (!auth.ok) return auth.response;

  const db = env.DB;
  const url = new URL(request.url);
  const type = String(url.searchParams.get("type") || "student");

  if (type === "student") {
    const studentId = Number(url.searchParams.get("student_id"));

    if (!Number.isInteger(studentId) || studentId <= 0) {
      return errorResponse("STUDENT_ID_REQUIRED");
    }

    const activeRole = auth.user.active_role || auth.user.role;
    let sponsorAllowed = false;

    if (activeRole === "sponsor") {
      const link = await db
        .prepare(`
          SELECT 1 AS found
          FROM sponsorship_beneficiaries sb
          INNER JOIN sponsorships sp ON sp.id = sb.sponsorship_id
          WHERE sb.student_id = ?1
            AND sp.sponsor_user_id = ?2
            AND sb.status != 'cancelled'
          LIMIT 1
        `)
        .bind(studentId, auth.user.id)
        .first();

      sponsorAllowed = Boolean(link?.found);
    }

    if (!sponsorAllowed && !(await scopeAllowsStudent(db, auth.user, studentId))) {
      return errorResponse("FORBIDDEN", 403);
    }

    const report = await studentReport(db, studentId);

    if (!report) return errorResponse("STUDENT_NOT_FOUND", 404);

    const finalReport = sponsorAllowed ? sponsorSafeReport(report) : report;

    return json({ success: true, type, report: finalReport });
  }

  if (!hasGlobalScope(auth.user)) {
    const scope = await resolveUserScope(db, auth.user);

    if (type === "teachers" && scope.teacherIds.length === 1) {
      const all = await teachersReport(db);
      return json({
        success: true,
        type,
        teachers: all.filter((row) => row.teacher.id === scope.teacherIds[0]),
      });
    }

    return errorResponse("FORBIDDEN", 403);
  }

  if (type === "teachers") {
    const teachers = await teachersReport(db);
    if (url.searchParams.get("format") === "csv") {
      const rows = [[
        "teacher_name", "phone", "specialization", "circles", "students",
        "sessions_30d", "completed_30d", "commitment_percent", "reports_30d",
        "student_quality", "feedback_rating", "recitations_recorded", "dues_pending",
      ]];
      for (const row of teachers) {
        rows.push([
          row.teacher.full_name, row.teacher.phone, row.teacher.specialization,
          row.circles, row.students, row.sessions_30d, row.completed_30d,
          row.commitment, row.reports_30d, row.student_quality,
          row.feedback_rating, row.recitations_recorded, row.dues_pending,
        ]);
      }
      return csvResponse(rows, `teachers-report-${todayString()}.csv`);
    }
    return json({ success: true, type, teachers });
  }

  if (type === "programs") {
    const report = await programsReport(db);
    if (url.searchParams.get("format") === "csv") {
      const rows = [[
        "circle_name", "program", "status", "teacher_name", "level_name",
        "students", "sessions_total", "sessions_completed", "completion_percent",
        "present", "absent", "attendance_percent", "recitations",
        "avg_recitation_grade", "avg_exam",
      ]];
      for (const row of report.circles) {
        rows.push([
          row.name, row.circle_type_label, row.status, row.teacher_name,
          row.level_name, row.students, row.sessions_total, row.sessions_completed,
          row.completion_rate, row.present, row.absent, row.attendance_rate,
          row.recitations, row.avg_recitation_grade, row.avg_exam,
        ]);
      }
      return csvResponse(rows, `programs-performance-${todayString()}.csv`);
    }
    return json({ success: true, type, report });
  }

  if (type === "insights") {
    return json({ success: true, type, insights: await insightsReport(db) });
  }

  return errorResponse("INVALID_REPORT_TYPE");
}

export async function onRequestPost({ request, env }) {
  const auth = await requireAuth(request, env);

  if (!auth.ok) return auth.response;

  const db = env.DB;
  const body = await request.json().catch(() => ({}));
  const action = String(body.action || "").trim();

  if (action !== "feedback") return errorResponse("INVALID_ACTION");

  const teacherId = Number(body.teacher_id);
  const rating = Number(body.rating);

  if (!Number.isInteger(teacherId) || teacherId <= 0) {
    return errorResponse("TEACHER_ID_REQUIRED");
  }

  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    return errorResponse("INVALID_RATING");
  }

  const scope = await resolveUserScope(db, auth.user);

  if (!scope.all && !scope.teacherIds.length && !scope.studentIds.length) {
    return errorResponse("FORBIDDEN", 403);
  }

  if (scope.teacherIds.length && !(await scopeAllowsTeacher(db, auth.user, teacherId))) {
    return errorResponse("FORBIDDEN", 403);
  }

  const created = await db
    .prepare(`
      INSERT INTO teacher_feedback (teacher_id, student_id, user_id, rating, comment)
      VALUES (?1, ?2, ?3, ?4, ?5)
      RETURNING *
    `)
    .bind(
      teacherId,
      scope.studentIds[0] || null,
      auth.user.id,
      rating,
      body.comment ? String(body.comment).slice(0, 500) : null
    )
    .first();

  await writeAudit(env, {
    userId: auth.user.id,
    action: "teacher.feedback",
    entityType: "teacher_feedback",
    entityId: created?.id ?? null,
    details: { teacher_id: teacherId, rating },
    request,
  });

  return json({ success: true, message: "تم إرسال التقييم.", feedback: created }, 201);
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

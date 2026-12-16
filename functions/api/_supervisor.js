// =========================================================
// الأوَّابين — Supervisor scope, dashboard and reports
// A supervisor only sees circles/teachers assigned to her
// by admin/owner, plus the students enrolled in those circles.
// =========================================================

export async function supervisorScopeIds(db, userId) {
  const circleIds = new Set();
  const teacherIds = new Set();
  const rows = await db
    .prepare(`SELECT circle_id, teacher_id FROM supervisor_assignments WHERE supervisor_user_id = ?1 AND status = 'active'`)
    .bind(Number(userId))
    .all()
    .catch(() => ({ results: [] }));
  for (const row of rows?.results || []) {
    if (Number(row.circle_id) > 0) circleIds.add(Number(row.circle_id));
    if (Number(row.teacher_id) > 0) teacherIds.add(Number(row.teacher_id));
  }
  if (teacherIds.size) {
    const circles = await db
      .prepare(`SELECT id, teacher_id FROM circles WHERE teacher_id IN (${[...teacherIds].map(() => "?").join(",")})`)
      .bind(...teacherIds)
      .all()
      .catch(() => ({ results: [] }));
    for (const row of circles?.results || []) {
      if (Number(row.id) > 0) circleIds.add(Number(row.id));
      if (Number(row.teacher_id) > 0) teacherIds.add(Number(row.teacher_id));
    }
  }
  if (circleIds.size) {
    const circles = await db
      .prepare(`SELECT id, teacher_id FROM circles WHERE id IN (${[...circleIds].map(() => "?").join(",")})`)
      .bind(...circleIds)
      .all()
      .catch(() => ({ results: [] }));
    for (const row of circles?.results || []) {
      if (Number(row.teacher_id) > 0) teacherIds.add(Number(row.teacher_id));
    }
  }
  const studentIds = new Set();
  if (circleIds.size) {
    const students = await db
      .prepare(`
        SELECT DISTINCT student_id FROM circle_enrollments
        WHERE circle_id IN (${[...circleIds].map(() => "?").join(",")})
          AND status IN ('pending', 'active', 'paused')
      `)
      .bind(...circleIds)
      .all()
      .catch(() => ({ results: [] }));
    for (const row of students?.results || []) {
      if (Number(row.student_id) > 0) studentIds.add(Number(row.student_id));
    }
  }
  return {
    circleIds: [...circleIds],
    teacherIds: [...teacherIds],
    studentIds: [...studentIds],
  };
}

export async function supervisorDashboardData(db, userId) {
  const scope = await supervisorScopeIds(db, userId);
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" }).format(new Date());
  const inCircles = scope.circleIds.length ? scope.circleIds : [0];
  const inTeachers = scope.teacherIds.length ? scope.teacherIds : [0];
  const inStudents = scope.studentIds.length ? scope.studentIds : [0];

  const circles = await db
    .prepare(`
      SELECT c.id, c.name, c.circle_type, c.status, c.teacher_id,
             t.full_name AS teacher_name,
             (SELECT COUNT(*) FROM circle_enrollments ce
              WHERE ce.circle_id = c.id AND ce.status IN ('pending','active','paused')) AS students_count,
             (SELECT COUNT(*) FROM sessions s WHERE s.circle_id = c.id) AS sessions_total,
             (SELECT COUNT(*) FROM sessions s WHERE s.circle_id = c.id AND s.status = 'completed') AS sessions_completed,
             (SELECT MIN(s.session_date) FROM sessions s WHERE s.circle_id = c.id AND s.session_date >= ?1 AND s.status != 'cancelled') AS next_session_date
      FROM circles c
      LEFT JOIN teachers t ON t.id = c.teacher_id
      WHERE c.id IN (${scope.circleIds.map(() => "?").join(",") || "NULL"})
      ORDER BY c.name
    `)
    .bind(today, ...inCircles)
    .all()
    .catch(() => ({ results: [] }));

  const teachers = await db
    .prepare(`
      SELECT t.id, t.full_name, t.phone, t.specialization, t.user_id,
             (SELECT COUNT(*) FROM circles c WHERE c.teacher_id = t.id AND c.status = 'active') AS circles_count,
             (SELECT COUNT(*) FROM sessions s WHERE s.teacher_id = t.id) AS sessions_total,
             (SELECT COUNT(*) FROM sessions s WHERE s.teacher_id = t.id AND s.status = 'completed') AS sessions_completed,
             (SELECT COUNT(*) FROM recitation_records r WHERE r.teacher_id = t.id) AS recitations_count,
             (SELECT MAX(r.recitation_date) FROM recitation_records r WHERE r.teacher_id = t.id) AS last_recitation_date,
             (SELECT COUNT(*) FROM teacher_attendance ta WHERE ta.teacher_id = t.id AND ta.status = 'present') AS attendance_present,
             (SELECT COUNT(*) FROM teacher_attendance ta WHERE ta.teacher_id = t.id AND ta.status = 'absent') AS attendance_absent,
             (SELECT COUNT(*) FROM teacher_leave_requests lr WHERE lr.teacher_id = t.id AND lr.status = 'pending') AS pending_leaves
      FROM teachers t
      WHERE t.id IN (${scope.teacherIds.map(() => "?").join(",") || "NULL"})
      ORDER BY t.full_name
    `)
    .bind(...inTeachers)
    .all()
    .catch(() => ({ results: [] }));

  const students = await db
    .prepare(`
      SELECT s.id, s.full_name, s.student_code, s.status,
             (SELECT COUNT(*) FROM attendance a WHERE a.student_id = s.id) AS attendance_total,
             (SELECT COUNT(*) FROM attendance a WHERE a.student_id = s.id AND a.status = 'present') AS attendance_present,
             (SELECT COUNT(*) FROM attendance a WHERE a.student_id = s.id AND a.status = 'absent') AS attendance_absent,
             (SELECT COUNT(*) FROM attendance_warnings w WHERE w.student_id = s.id AND w.status != 'resolved') AS warnings_count,
             (SELECT COUNT(*) FROM recitation_records r WHERE r.student_id = s.id) AS recitations_count,
             (SELECT COALESCE(AVG(r.grade), 0) FROM recitation_records r WHERE r.student_id = s.id) AS recitation_avg,
             (SELECT MAX(r.recitation_date) FROM recitation_records r WHERE r.student_id = s.id) AS last_recitation_date,
             (SELECT COUNT(*) FROM tests te WHERE te.student_id = s.id) AS exams_count,
             (SELECT COALESCE(AVG(te.percentage), 0) FROM tests te WHERE te.student_id = s.id) AS exam_avg,
             (SELECT COUNT(*) FROM curriculum_progress cp WHERE cp.student_id = s.id AND cp.status = 'completed') AS curriculum_completed,
             (SELECT COUNT(*) FROM attendance_excuses ae WHERE ae.student_id = s.id AND ae.status = 'pending') AS pending_excuses,
             (SELECT COUNT(*) FROM student_learning_plans lp WHERE lp.student_id = s.id) AS plans_count,
             (SELECT COUNT(*) FROM weekly_wirds ww WHERE ww.circle_id IN (SELECT ce.circle_id FROM circle_enrollments ce WHERE ce.student_id = s.id)) AS wirds_count
      FROM students s
      WHERE s.id IN (${scope.studentIds.map(() => "?").join(",") || "NULL"})
      ORDER BY s.full_name
    `)
    .bind(...inStudents)
    .all()
    .catch(() => ({ results: [] }));

  const excuses = await db
    .prepare(`
      SELECT ae.*, s.full_name AS student_name, ss.session_date, ss.start_time, ss.circle_id,
             c.name AS circle_name, u.full_name AS reviewed_by_name
      FROM attendance_excuses ae
      LEFT JOIN students s ON s.id = ae.student_id
      LEFT JOIN sessions ss ON ss.id = ae.session_id
      LEFT JOIN circles c ON c.id = ss.circle_id
      LEFT JOIN users u ON u.id = ae.reviewed_by
      WHERE ae.student_id IN (${scope.studentIds.map(() => "?").join(",") || "NULL"})
      ORDER BY ae.submitted_at DESC, ae.id DESC LIMIT 100
    `)
    .bind(...inStudents)
    .all()
    .catch(() => ({ results: [] }));

  const notices = await db
    .prepare(`SELECT * FROM supervisor_notices WHERE supervisor_user_id = ?1 ORDER BY created_at DESC, id DESC LIMIT 30`)
    .bind(Number(userId))
    .all()
    .catch(() => ({ results: [] }));

  const teacherAttendance = await db
    .prepare(`
      SELECT ta.*, t.full_name AS teacher_name, u.full_name AS recorded_by_name
      FROM teacher_attendance ta
      INNER JOIN teachers t ON t.id = ta.teacher_id
      LEFT JOIN users u ON u.id = ta.recorded_by
      WHERE ta.teacher_id IN (${scope.teacherIds.map(() => "?").join(",") || "NULL"})
      ORDER BY ta.attendance_date DESC, ta.id DESC LIMIT 60
    `)
    .bind(...inTeachers)
    .all()
    .catch(() => ({ results: [] }));

  const circleList = circles?.results || [];
  const teacherList = teachers?.results || [];
  const studentList = students?.results || [];
  const excuseList = excuses?.results || [];

  return {
    today,
    summary: {
      circles: circleList.length,
      teachers: teacherList.length,
      students: studentList.length,
      pending_excuses: excuseList.filter((e) => e.status === "pending").length,
      escalated_excuses: excuseList.filter((e) => e.status === "pending" && e.escalated_at).length,
      attendance_warnings: studentList.reduce((sum, s) => sum + Number(s.warnings_count || 0), 0),
      sessions_completed: circleList.reduce((sum, c) => sum + Number(c.sessions_completed || 0), 0),
      recitations: studentList.reduce((sum, s) => sum + Number(s.recitations_count || 0), 0),
    },
    circles: circleList,
    teachers: teacherList,
    students: studentList,
    excuses: excuseList,
    notices: notices?.results || [],
    teacher_attendance: teacherAttendance?.results || [],
    assignments: scope,
  };
}

export async function supervisorReportData(db, userId, range) {
  const scope = await supervisorScopeIds(db, userId);
  const inCircles = scope.circleIds.length ? scope.circleIds : [0];
  const inTeachers = scope.teacherIds.length ? scope.teacherIds : [0];
  const inStudents = scope.studentIds.length ? scope.studentIds : [0];

  const attendance = await db
    .prepare(`
      SELECT COUNT(*) AS total,
             SUM(CASE WHEN a.status = 'present' THEN 1 ELSE 0 END) AS present,
             SUM(CASE WHEN a.status = 'absent' THEN 1 ELSE 0 END) AS absent,
             SUM(CASE WHEN a.status = 'late' THEN 1 ELSE 0 END) AS late,
             SUM(CASE WHEN a.status = 'excused' THEN 1 ELSE 0 END) AS excused
      FROM attendance a INNER JOIN sessions s ON s.id = a.session_id
      WHERE a.student_id IN (${scope.studentIds.map(() => "?").join(",") || "NULL"})
        AND s.session_date >= ?${inStudents.length + 1}
        AND s.session_date <= ?${inStudents.length + 2}
    `)
    .bind(...inStudents, range.start, range.end)
    .first()
    .catch(() => ({}));

  const recitations = await db
    .prepare(`
      SELECT COUNT(*) AS total, COALESCE(AVG(grade), 0) AS avg_grade
      FROM recitation_records
      WHERE student_id IN (${scope.studentIds.map(() => "?").join(",") || "NULL"})
        AND recitation_date >= ?${inStudents.length + 1}
        AND recitation_date <= ?${inStudents.length + 2}
    `)
    .bind(...inStudents, range.start, range.end)
    .first()
    .catch(() => ({}));

  const exams = await db
    .prepare(`
      SELECT COUNT(*) AS total, COALESCE(AVG(percentage), 0) AS avg_percentage,
             SUM(CASE WHEN result = 'pass' THEN 1 ELSE 0 END) AS passed
      FROM tests
      WHERE student_id IN (${scope.studentIds.map(() => "?").join(",") || "NULL"})
        AND tested_at IS NOT NULL
        AND date(tested_at) >= ?${inStudents.length + 1}
        AND date(tested_at) <= ?${inStudents.length + 2}
    `)
    .bind(...inStudents, range.start, range.end)
    .first()
    .catch(() => ({}));

  const excuses = await db
    .prepare(`
      SELECT COUNT(*) AS total,
             SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending,
             SUM(CASE WHEN status = 'approved' THEN 1 ELSE 0 END) AS approved,
             SUM(CASE WHEN status = 'rejected' THEN 1 ELSE 0 END) AS rejected,
             SUM(CASE WHEN escalated_at IS NOT NULL THEN 1 ELSE 0 END) AS escalated
      FROM attendance_excuses
      WHERE student_id IN (${scope.studentIds.map(() => "?").join(",") || "NULL"})
        AND date(submitted_at) >= ?${inStudents.length + 1}
        AND date(submitted_at) <= ?${inStudents.length + 2}
    `)
    .bind(...inStudents, range.start, range.end)
    .first()
    .catch(() => ({}));

  const sessions = await db
    .prepare(`
      SELECT COUNT(*) AS total, SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS completed
      FROM sessions
      WHERE circle_id IN (${scope.circleIds.map(() => "?").join(",") || "NULL"})
        AND session_date >= ?${inCircles.length + 1}
        AND session_date <= ?${inCircles.length + 2}
    `)
    .bind(...inCircles, range.start, range.end)
    .first()
    .catch(() => ({}));

  const teacherAttendance = await db
    .prepare(`
      SELECT COUNT(*) AS total,
             SUM(CASE WHEN status = 'present' THEN 1 ELSE 0 END) AS present,
             SUM(CASE WHEN status = 'absent' THEN 1 ELSE 0 END) AS absent,
             SUM(CASE WHEN status = 'late' THEN 1 ELSE 0 END) AS late,
             SUM(CASE WHEN status = 'excused' THEN 1 ELSE 0 END) AS excused
      FROM teacher_attendance
      WHERE teacher_id IN (${scope.teacherIds.map(() => "?").join(",") || "NULL"})
        AND attendance_date >= ?${inTeachers.length + 1}
        AND attendance_date <= ?${inTeachers.length + 2}
    `)
    .bind(...inTeachers, range.start, range.end)
    .first()
    .catch(() => ({}));

  const teachers = await db
    .prepare(`
      SELECT t.id, t.full_name,
             (SELECT COUNT(*) FROM recitation_records r WHERE r.teacher_id = t.id
                AND r.recitation_date >= ?${scope.teacherIds.length + 1}
                AND r.recitation_date <= ?${scope.teacherIds.length + 2}) AS recitations,
             (SELECT COUNT(*) FROM sessions s WHERE s.teacher_id = t.id AND s.status = 'completed'
                AND s.session_date >= ?${scope.teacherIds.length + 1}
                AND s.session_date <= ?${scope.teacherIds.length + 2}) AS completed_sessions
      FROM teachers t
      WHERE t.id IN (${scope.teacherIds.map(() => "?").join(",") || "NULL"})
      ORDER BY t.full_name
    `)
    .bind(range.start, range.end, ...inTeachers)
    .all()
    .catch(() => ({ results: [] }));

  const warnings = await db
    .prepare(`
      SELECT COUNT(*) AS total FROM attendance_warnings
      WHERE student_id IN (${scope.studentIds.map(() => "?").join(",") || "NULL"})
        AND status != 'resolved'
    `)
    .bind(...inStudents)
    .first()
    .catch(() => ({}));

  return {
    range,
    scope: {
      circles: scope.circleIds.length,
      teachers: scope.teacherIds.length,
      students: scope.studentIds.length,
    },
    students: {
      attendance_total: Number(attendance?.total || 0),
      attendance_present: Number(attendance?.present || 0),
      attendance_absent: Number(attendance?.absent || 0),
      attendance_late: Number(attendance?.late || 0),
      attendance_excused: Number(attendance?.excused || 0),
      attendance_percent: Number(attendance?.total || 0)
        ? Math.round((Number(attendance.present || 0) / Number(attendance.total)) * 100)
        : null,
      recitations_count: Number(recitations?.total || 0),
      recitation_average: Number(recitations?.total || 0)
        ? Math.round(Number(recitations.avg_grade || 0) * 10) / 10
        : null,
      exams_count: Number(exams?.total || 0),
      exam_average: Number(exams?.total || 0)
        ? Math.round(Number(exams.avg_percentage || 0) * 10) / 10
        : null,
      exams_passed: Number(exams?.passed || 0),
      warnings: Number(warnings?.total || 0),
    },
    excuses: {
      total: Number(excuses?.total || 0),
      pending: Number(excuses?.pending || 0),
      approved: Number(excuses?.approved || 0),
      rejected: Number(excuses?.rejected || 0),
      escalated: Number(excuses?.escalated || 0),
    },
    teachers: {
      sessions_total: Number(sessions?.total || 0),
      sessions_completed: Number(sessions?.completed || 0),
      attendance_total: Number(teacherAttendance?.total || 0),
      attendance_present: Number(teacherAttendance?.present || 0),
      attendance_absent: Number(teacherAttendance?.absent || 0),
      attendance_late: Number(teacherAttendance?.late || 0),
      attendance_excused: Number(teacherAttendance?.excused || 0),
      list: teachers?.results || [],
    },
  };
}

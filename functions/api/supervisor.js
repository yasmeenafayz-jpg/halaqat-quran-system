// =========================================================
// الأوَّابين — Supervisor role API (Phase 5)
// Admin/owner: grant supervisor role and assign circles/teachers.
// Supervisor: own dashboard, assigned circles/teachers/students,
// excuses review/escalation, notices, teacher attendance,
// plans/wirds follow-up and periodic reports.
// No finance, prices, settings, role admin or deletion.
// =========================================================

import { json, requireAuth, writeAudit } from "./_auth.js";
import { hasGlobalScope } from "./_scope.js";
import {
  supervisorScopeIds,
  supervisorDashboardData,
  supervisorReportData,
} from "./_supervisor.js";
import { resolvePeriod, csvResponse } from "./_finance.js";
import { createNotification } from "./_notifications.js";

function errorResponse(code, status = 400, extra = {}) {
  return json({ success: false, error: code, ...extra }, status);
}

function roleOf(user) {
  return user?.active_role || user?.role || "";
}

function clean(value, max = 500) {
  return String(value ?? "").trim().slice(0, max);
}

function validId(value) {
  const n = Number(value);
  return Number.isInteger(n) && n > 0;
}

function validDate(value) {
  return /^\d{4}-\d{2}-\d{2}$/.test(clean(value));
}

function todayCairo() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" }).format(new Date());
}

async function hasSupervisorRole(db, userId) {
  const row = await db
    .prepare(`
      SELECT 1 AS found FROM user_roles
      WHERE user_id = ?1 AND role = 'supervisor' AND enabled = 1 LIMIT 1
    `)
    .bind(Number(userId))
    .first();
  return Boolean(row?.found);
}

async function supervisorDirectory(db) {
  const supervisors = await db
    .prepare(`
      SELECT u.id, u.full_name, u.phone, u.email, u.status,
             ur.enabled AS role_enabled,
             (SELECT COUNT(*) FROM supervisor_assignments sa WHERE sa.supervisor_user_id = u.id AND sa.status = 'active') AS assignments_count
      FROM user_roles ur INNER JOIN users u ON u.id = ur.user_id
      WHERE ur.role = 'supervisor' AND ur.enabled = 1
      ORDER BY u.full_name
    `)
    .all();
  const assignments = await db
    .prepare(`
      SELECT sa.*, c.name AS circle_name, t.full_name AS teacher_name,
             u.full_name AS assigned_by_name
      FROM supervisor_assignments sa
      LEFT JOIN circles c ON c.id = sa.circle_id
      LEFT JOIN teachers t ON t.id = sa.teacher_id
      LEFT JOIN users u ON u.id = sa.assigned_by
      WHERE sa.status = 'active'
      ORDER BY sa.id DESC
    `)
    .all();
  const circles = await db
    .prepare(`SELECT c.id, c.name, c.teacher_id, t.full_name AS teacher_name FROM circles c LEFT JOIN teachers t ON t.id = c.teacher_id ORDER BY c.name`)
    .all();
  const teachers = await db
    .prepare(`SELECT id, full_name, specialization FROM teachers ORDER BY full_name`)
    .all();
  const users = await db
    .prepare(`
      SELECT u.id, u.full_name, u.phone, u.email, u.role
      FROM users u WHERE u.status = 'active'
        AND NOT EXISTS (SELECT 1 FROM user_roles ur WHERE ur.user_id = u.id AND ur.role = 'supervisor' AND ur.enabled = 1)
      ORDER BY u.full_name LIMIT 300
    `)
    .all();
  return {
    supervisors: supervisors?.results || [],
    assignments: assignments?.results || [],
    circles: circles?.results || [],
    teachers: teachers?.results || [],
    assignable_users: users?.results || [],
  };
}

async function upsertAssignment(db, supervisorId, circleId, teacherId, assignedBy, notes = null) {
  if (circleId) {
    const existing = await db
      .prepare(`SELECT * FROM supervisor_assignments WHERE supervisor_user_id = ?1 AND circle_id = ?2 LIMIT 1`)
      .bind(supervisorId, circleId)
      .first();
    if (existing) {
      return db
        .prepare(`UPDATE supervisor_assignments SET status = 'active', assigned_by = ?2, notes = COALESCE(?3, notes), updated_at = CURRENT_TIMESTAMP WHERE id = ?1 RETURNING *`)
        .bind(existing.id, assignedBy, notes)
        .first();
    }
    const circle = await db.prepare(`SELECT id, teacher_id FROM circles WHERE id = ?1 LIMIT 1`).bind(circleId).first();
    return db
      .prepare(`INSERT INTO supervisor_assignments (supervisor_user_id, circle_id, teacher_id, status, notes, assigned_by) VALUES (?1, ?2, ?3, 'active', ?4, ?5) RETURNING *`)
      .bind(supervisorId, circleId, circle?.teacher_id || null, notes, assignedBy)
      .first();
  }
  const existing = await db
    .prepare(`SELECT * FROM supervisor_assignments WHERE supervisor_user_id = ?1 AND teacher_id = ?2 LIMIT 1`)
    .bind(supervisorId, teacherId)
    .first();
  if (existing) {
    return db
      .prepare(`UPDATE supervisor_assignments SET status = 'active', assigned_by = ?2, notes = COALESCE(?3, notes), updated_at = CURRENT_TIMESTAMP WHERE id = ?1 RETURNING *`)
      .bind(existing.id, assignedBy, notes)
      .first();
  }
  return db
    .prepare(`INSERT INTO supervisor_assignments (supervisor_user_id, teacher_id, status, notes, assigned_by) VALUES (?1, ?2, 'active', ?3, ?4) RETURNING *`)
    .bind(supervisorId, teacherId, notes, assignedBy)
    .first();
}

async function recordTeacherAttendance(db, env, user, body) {
  const teacherId = Number(body.teacher_id || body.teacherId);
  const status = ["present", "absent", "late", "excused"].includes(body.status) ? body.status : null;
  if (!validId(teacherId)) return errorResponse("TEACHER_REQUIRED");
  if (!status) return errorResponse("INVALID_ATTENDANCE_STATUS");
  const teacher = await db.prepare(`SELECT id, full_name FROM teachers WHERE id = ?1 LIMIT 1`).bind(teacherId).first();
  if (!teacher) return errorResponse("TEACHER_NOT_FOUND", 404);
  if (roleOf(user) === "supervisor") {
    const scope = await supervisorScopeIds(db, user.id);
    if (!scope.teacherIds.includes(teacherId)) return errorResponse("FORBIDDEN", 403);
  }
  const date = validDate(body.attendance_date) ? clean(body.attendance_date) : todayCairo();
  const sessionId = validId(body.session_id) ? Number(body.session_id) : null;
  const existing = await db
    .prepare(`
      SELECT id FROM teacher_attendance
      WHERE teacher_id = ?1 AND attendance_date = ?2 AND COALESCE(session_id, 0) = COALESCE(?3, 0)
      LIMIT 1
    `)
    .bind(teacherId, date, sessionId)
    .first();
  let row;
  if (existing) {
    row = await db
      .prepare(`UPDATE teacher_attendance SET status = ?2, note = ?3, recorded_by = ?4, updated_at = CURRENT_TIMESTAMP WHERE id = ?1 RETURNING *`)
      .bind(existing.id, status, clean(body.note, 300) || null, user.id)
      .first();
  } else {
    row = await db
      .prepare(`
        INSERT INTO teacher_attendance (teacher_id, session_id, attendance_date, status, note, recorded_by)
        VALUES (?1, ?2, ?3, ?4, ?5, ?6) RETURNING *
      `)
      .bind(teacherId, sessionId, date, status, clean(body.note, 300) || null, user.id)
      .first();
  }
  await writeAudit(env, {
    userId: user.id,
    action: "teacher_attendance.recorded",
    entityType: "teacher_attendance",
    entityId: row.id,
    details: { teacher_id: teacherId, attendance_date: date, status },
    request: body._request || null,
  });
  return json({ success: true, data: row }, existing ? 200 : 201);
}

/* ========================= GET ========================= */

export async function onRequestGet({ request, env }) {
  const auth = await requireAuth(request, env);
  if (!auth.ok) return auth.response;
  const db = env.DB;
  const user = auth.user;
  const role = roleOf(user);
  const url = new URL(request.url);
  const action = clean(url.searchParams.get("action"), 60);

  if (hasGlobalScope(user)) {
    if (action === "supervisors" || action === "assignments" || action === "") {
      return json({ success: true, ...(await supervisorDirectory(db)) });
    }
    if (action === "notices") {
      const rows = await db
        .prepare(`
          SELECT n.*, u.full_name AS supervisor_name
          FROM supervisor_notices n LEFT JOIN users u ON u.id = n.supervisor_user_id
          ORDER BY n.created_at DESC, n.id DESC LIMIT 300
        `)
        .all()
        .catch(() => ({ results: [] }));
      return json({ success: true, notices: rows?.results || [] });
    }
    if (action === "reports") {
      const supervisorId = Number(url.searchParams.get("supervisor_user_id"));
      if (!validId(supervisorId)) return errorResponse("SUPERVISOR_REQUIRED");
      const range = resolvePeriod(url.searchParams.get("period"), url.searchParams.get("date"), url.searchParams.get("start"), url.searchParams.get("end"));
      const report = await supervisorReportData(db, supervisorId, range);
      if (url.searchParams.get("format") === "csv") {
        return csvResponse([
          ["القسم", "البند", "القيمة"],
          ["الفترة", "من", range.start],
          ["الفترة", "إلى", range.end],
          ["الطلاب", "نسبة الحضور", report.students.attendance_percent ?? ""],
          ["الطلاب", "عدد التسميعات", report.students.recitations_count],
          ["الطلاب", "متوسط الاختبارات", report.students.exam_average ?? ""],
          ["الأعذار", "قيد المراجعة", report.excuses.pending],
          ["الأعذار", "مرفوعة للإدارة", report.excuses.escalated],
          ["المعلمات", "حضور", report.teachers.attendance_present],
          ["المعلمات", "غياب", report.teachers.attendance_absent],
        ], `supervisor-report-${range.label}.csv`);
      }
      return json({ success: true, report });
    }
    return errorResponse("INVALID_ACTION");
  }

  if (role !== "supervisor") return errorResponse("FORBIDDEN", 403);

  const data = await supervisorDashboardData(db, user.id);

  if (action === "" || action === "dashboard") {
    return json({ success: true, ...data });
  }
  if (action === "circles") return json({ success: true, circles: data.circles, assignments: data.assignments });
  if (action === "teachers") return json({ success: true, teachers: data.teachers, teacher_attendance: data.teacher_attendance, assignments: data.assignments });
  if (action === "teacher-attendance") {
    const teacherId = Number(url.searchParams.get("teacher_id")) || null;
    if (teacherId && !data.assignments.teacherIds.includes(teacherId)) return errorResponse("FORBIDDEN", 403);
    return json({ success: true, teacher_attendance: teacherId ? data.teacher_attendance.filter((r) => Number(r.teacher_id) === teacherId) : data.teacher_attendance });
  }
  if (action === "students") {
    const studentId = Number(url.searchParams.get("student_id")) || null;
    if (studentId && !data.assignments.studentIds.includes(studentId)) return errorResponse("FORBIDDEN", 403);
    return json({ success: true, students: studentId ? data.students.filter((s) => Number(s.id) === studentId) : data.students });
  }
  if (action === "excuses") {
    return json({ success: true, excuses: data.excuses, pending: data.excuses.filter((e) => e.status === "pending") });
  }
  if (action === "notices") return json({ success: true, notices: data.notices });
  if (action === "assignments") return json({ success: true, assignments: data.assignments });
  if (action === "plans") {
    const inStudents = data.assignments.studentIds.length ? data.assignments.studentIds : [0];
    const marks = inStudents.map(() => "?").join(",");
    const plans = await db
      .prepare(`
        SELECT lp.*, s.full_name AS student_name
        FROM student_learning_plans lp LEFT JOIN students s ON s.id = lp.student_id
        WHERE lp.student_id IN (${marks}) ORDER BY lp.id DESC LIMIT 100
      `)
      .bind(...inStudents)
      .all()
      .catch(() => ({ results: [] }));
    const wirds = await db
      .prepare(`
        SELECT ww.*, c.name AS circle_name
        FROM weekly_wirds ww LEFT JOIN circles c ON c.id = ww.circle_id
        WHERE ww.circle_id IN (SELECT ce.circle_id FROM circle_enrollments ce WHERE ce.student_id IN (${marks}))
        ORDER BY ww.id DESC LIMIT 100
      `)
      .bind(...inStudents)
      .all()
      .catch(() => ({ results: [] }));
    const weekly = await db
      .prepare(`
        SELECT wr.*, s.full_name AS student_name
        FROM weekly_recitations wr LEFT JOIN students s ON s.id = wr.student_id
        WHERE wr.student_id IN (${marks}) ORDER BY wr.id DESC LIMIT 100
      `)
      .bind(...inStudents)
      .all()
      .catch(() => ({ results: [] }));
    return json({ success: true, plans: plans?.results || [], wirds: wirds?.results || [], weekly_recitations: weekly?.results || [] });
  }
  if (action === "reports") {
    const range = resolvePeriod(url.searchParams.get("period"), url.searchParams.get("date"), url.searchParams.get("start"), url.searchParams.get("end"));
    const report = await supervisorReportData(db, user.id, range);
    if (url.searchParams.get("format") === "csv") {
      return csvResponse([
        ["القسم", "البند", "القيمة"],
        ["الفترة", "من", range.start],
        ["الفترة", "إلى", range.end],
        ["النطاق", "الحلقات", report.scope.circles],
        ["النطاق", "المعلمات", report.scope.teachers],
        ["النطاق", "الطالبات", report.scope.students],
        ["الطلاب", "نسبة الحضور", report.students.attendance_percent ?? ""],
        ["الطلاب", "عدد التسميعات", report.students.recitations_count],
        ["الطلاب", "متوسط الاختبارات", report.students.exam_average ?? ""],
        ["الأعذار", "قيد المراجعة", report.excuses.pending],
        ["الأعذار", "مرفوعة للإدارة", report.excuses.escalated],
        ["المعلمات", "حضور", report.teachers.attendance_present],
        ["المعلمات", "غياب", report.teachers.attendance_absent],
      ], `supervisor-report-${range.label}.csv`);
    }
    return json({ success: true, report });
  }
  if (action === "activity") {
    const rows = await db
      .prepare(`
        SELECT id, action, entity_type, entity_id, details, created_at
        FROM audit_logs WHERE user_id = ?1 ORDER BY id DESC LIMIT 100
      `)
      .bind(Number(user.id))
      .all()
      .catch(() => ({ results: [] }));
    return json({ success: true, activity: rows?.results || [] });
  }
  return errorResponse("INVALID_ACTION");
}

/* ========================= POST ========================= */

export async function onRequestPost({ request, env }) {
  const auth = await requireAuth(request, env);
  if (!auth.ok) return auth.response;
  const db = env.DB;
  const user = auth.user;
  const role = roleOf(user);
  const body = await request.json().catch(() => ({}));
  const action = clean(body.action, 60);
  const isStaff = hasGlobalScope(user);

  if (isStaff) {
    if (action === "grant-role") {
      let userId = Number(body.user_id);
      if (!validId(userId) && clean(body.phone)) {
        const found = await db.prepare(`SELECT id FROM users WHERE phone = ?1 LIMIT 1`).bind(clean(body.phone)).first();
        userId = Number(found?.id);
      }
      if (!validId(userId)) return errorResponse("USER_REQUIRED");
      const target = await db.prepare(`SELECT id, full_name FROM users WHERE id = ?1 LIMIT 1`).bind(userId).first();
      if (!target) return errorResponse("USER_NOT_FOUND", 404);
      const existing = await db.prepare(`SELECT id, enabled FROM user_roles WHERE user_id = ?1 AND role = 'supervisor' LIMIT 1`).bind(userId).first();
      if (existing) {
        await db.prepare(`UPDATE user_roles SET enabled = 1, updated_at = CURRENT_TIMESTAMP WHERE id = ?1`).bind(existing.id).run();
      } else {
        await db.prepare(`INSERT INTO user_roles (user_id, role, enabled) VALUES (?1, 'supervisor', 1)`).bind(userId).run();
      }
      await writeAudit(env, { userId: user.id, action: "supervisor.role_granted", entityType: "user", entityId: userId, details: { full_name: target.full_name }, request });
      return json({ success: true, user_id: userId, role: "supervisor", message: "تم إسناد دور المشرفة." }, 201);
    }
    if (action === "revoke-role") {
      const userId = Number(body.user_id);
      if (!validId(userId)) return errorResponse("USER_REQUIRED");
      await db.prepare(`UPDATE user_roles SET enabled = 0, updated_at = CURRENT_TIMESTAMP WHERE user_id = ?1 AND role = 'supervisor'`).bind(userId).run();
      await db.prepare(`UPDATE supervisor_assignments SET status = 'inactive', updated_at = CURRENT_TIMESTAMP WHERE supervisor_user_id = ?1 AND status = 'active'`).bind(userId).run();
      await writeAudit(env, { userId: user.id, action: "supervisor.role_revoked", entityType: "user", entityId: userId, details: {}, request });
      return json({ success: true, message: "تم إيقاف دور المشرفة وإسناداتها." });
    }
    if (action === "assign-circle" || action === "assign-teacher") {
      const supervisorId = Number(body.supervisor_user_id);
      const circleId = action === "assign-circle" ? Number(body.circle_id) : null;
      const teacherId = action === "assign-teacher" ? Number(body.teacher_id) : null;
      if (!validId(supervisorId)) return errorResponse("SUPERVISOR_REQUIRED");
      if (!(await hasSupervisorRole(db, supervisorId))) return errorResponse("SUPERVISOR_ROLE_REQUIRED", 400);
      if (action === "assign-circle") {
        const circle = await db.prepare(`SELECT id FROM circles WHERE id = ?1 LIMIT 1`).bind(circleId).first();
        if (!circle) return errorResponse("CIRCLE_NOT_FOUND", 404);
      } else {
        const teacher = await db.prepare(`SELECT id FROM teachers WHERE id = ?1 LIMIT 1`).bind(teacherId).first();
        if (!teacher) return errorResponse("TEACHER_NOT_FOUND", 404);
      }
      const assignment = await upsertAssignment(db, supervisorId, circleId, teacherId, user.id, clean(body.notes, 300) || null);
      await writeAudit(env, {
        userId: user.id,
        action: action === "assign-circle" ? "supervisor.circle_assigned" : "supervisor.teacher_assigned",
        entityType: "supervisor_assignment",
        entityId: assignment.id,
        details: { supervisor_user_id: supervisorId, circle_id: circleId, teacher_id: teacherId },
        request,
      });
      return json({ success: true, assignment }, 201);
    }
    if (action === "set-assignments") {
      const supervisorId = Number(body.supervisor_user_id);
      if (!validId(supervisorId)) return errorResponse("SUPERVISOR_REQUIRED");
      if (!(await hasSupervisorRole(db, supervisorId))) return errorResponse("SUPERVISOR_ROLE_REQUIRED", 400);
      const circleIds = Array.isArray(body.circle_ids) ? body.circle_ids.map(Number).filter(validId) : [];
      const teacherIds = Array.isArray(body.teacher_ids) ? body.teacher_ids.map(Number).filter(validId) : [];
      await db.prepare(`UPDATE supervisor_assignments SET status = 'inactive', updated_at = CURRENT_TIMESTAMP WHERE supervisor_user_id = ?1 AND status = 'active'`).bind(supervisorId).run();
      for (const cid of circleIds) {
        const circle = await db.prepare(`SELECT id FROM circles WHERE id = ?1 LIMIT 1`).bind(cid).first();
        if (circle) await upsertAssignment(db, supervisorId, cid, null, user.id, null);
      }
      for (const tid of teacherIds) {
        const teacher = await db.prepare(`SELECT id FROM teachers WHERE id = ?1 LIMIT 1`).bind(tid).first();
        if (teacher) await upsertAssignment(db, supervisorId, null, tid, user.id, null);
      }
      await writeAudit(env, { userId: user.id, action: "supervisor.assignments_set", entityType: "user", entityId: supervisorId, details: { circle_ids: circleIds, teacher_ids: teacherIds }, request });
      return json({ success: true, message: "تم تحديث إسناد المشرفة.", ...(await supervisorDirectory(db)) });
    }
    if (action === "unassign") {
      const id = Number(body.id || body.assignment_id);
      if (!validId(id)) return errorResponse("ASSIGNMENT_REQUIRED");
      const updated = await db.prepare(`UPDATE supervisor_assignments SET status = 'inactive', updated_at = CURRENT_TIMESTAMP WHERE id = ?1 RETURNING *`).bind(id).first();
      if (!updated) return errorResponse("ASSIGNMENT_NOT_FOUND", 404);
      await writeAudit(env, { userId: user.id, action: "supervisor.assignment_removed", entityType: "supervisor_assignment", entityId: id, details: { supervisor_user_id: updated.supervisor_user_id }, request });
      return json({ success: true, assignment: updated });
    }
  }

  if (action === "teacher-attendance" && (isStaff || role === "supervisor")) {
    body._request = request;
    return recordTeacherAttendance(db, env, user, body);
  }

  if (!isStaff && role === "supervisor") {
    if (action === "notice") {
      const targetType = body.target_type === "circle" ? "circle" : "teacher";
      const targetId = Number(body.target_id);
      const noticeType = ["note", "alert", "announcement"].includes(body.notice_type) ? body.notice_type : "note";
      const message = clean(body.message, 1000);
      if (!validId(targetId)) return errorResponse("TARGET_REQUIRED");
      if (!message) return errorResponse("MESSAGE_REQUIRED");
      const scope = await supervisorScopeIds(db, user.id);
      if (targetType === "teacher" && !scope.teacherIds.includes(targetId)) return errorResponse("FORBIDDEN", 403);
      if (targetType === "circle" && !scope.circleIds.includes(targetId)) return errorResponse("FORBIDDEN", 403);
      const title = clean(body.title, 200) || (noticeType === "announcement" ? "إعلان من المشرفة" : noticeType === "alert" ? "تنبيه من المشرفة" : "ملاحظة من المشرفة");
      const notice = await db
        .prepare(`
          INSERT INTO supervisor_notices (supervisor_user_id, target_type, target_id, notice_type, title, message)
          VALUES (?1, ?2, ?3, ?4, ?5, ?6) RETURNING *
        `)
        .bind(user.id, targetType, targetId, noticeType, title, message)
        .first();

      let recipients = 0;
      const notify = async (opts) => {
        try {
          const r = await createNotification(db, {
            ...opts,
            type: "supervisor_notice",
            title,
            message,
            priority: noticeType === "alert" ? "high" : "normal",
            sourceType: "supervisor_notice",
            sourceId: notice.id,
            dedupeKey: `supervisor_notice:${notice.id}:${opts.userId || opts.studentId}`,
          });
          if (r?.created) recipients += 1;
        } catch (e) {
          console.error("SUPERVISOR_NOTIFY_ERROR", e?.message || e);
        }
      };

      if (targetType === "teacher") {
        const teacher = await db.prepare(`SELECT id, user_id, full_name FROM teachers WHERE id = ?1 LIMIT 1`).bind(targetId).first();
        if (teacher?.user_id) await notify({ userId: teacher.user_id, title, message });
      } else {
        const circle = await db.prepare(`SELECT id, name, teacher_id FROM circles WHERE id = ?1 LIMIT 1`).bind(targetId).first();
        if (circle?.teacher_id) {
          const teacher = await db.prepare(`SELECT user_id FROM teachers WHERE id = ?1 LIMIT 1`).bind(circle.teacher_id).first();
          if (teacher?.user_id) await notify({ userId: teacher.user_id, title, message });
        }
        const students = await db
          .prepare(`
            SELECT s.id, s.user_id FROM students s
            INNER JOIN circle_enrollments ce ON ce.student_id = s.id
            WHERE ce.circle_id = ?1 AND ce.status IN ('pending','active','paused')
          `)
          .bind(targetId)
          .all();
        for (const st of students?.results || []) {
          if (st.user_id) await notify({ userId: st.user_id, studentId: st.id, title, message });
        }
      }

      await writeAudit(env, {
        userId: user.id,
        action: "supervisor.notice_sent",
        entityType: "supervisor_notice",
        entityId: notice.id,
        details: { target_type: targetType, target_id: targetId, notice_type: noticeType, recipients },
        request,
      });
      return json({ success: true, notice, recipients }, 201);
    }

    if (action === "escalate-excuse") {
      const excuseId = Number(body.excuse_id || body.id);
      if (!validId(excuseId)) return errorResponse("EXCUSE_REQUIRED");
      const excuse = await db
        .prepare(`SELECT ae.*, s.full_name AS student_name FROM attendance_excuses ae LEFT JOIN students s ON s.id = ae.student_id WHERE ae.id = ?1 LIMIT 1`)
        .bind(excuseId)
        .first();
      if (!excuse) return errorResponse("EXCUSE_NOT_FOUND", 404);
      const scope = await supervisorScopeIds(db, user.id);
      if (!scope.studentIds.includes(Number(excuse.student_id))) return errorResponse("FORBIDDEN", 403);
      if (excuse.status !== "pending") return errorResponse("EXCUSE_ALREADY_REVIEWED", 409);
      const updated = await db
        .prepare(`
          UPDATE attendance_excuses
          SET escalated_by = ?2, escalated_at = ?3, escalation_note = ?4, updated_at = CURRENT_TIMESTAMP
          WHERE id = ?1 RETURNING *
        `)
        .bind(excuseId, user.id, new Date().toISOString(), clean(body.note, 500) || null)
        .first();
      const admins = await db
        .prepare(`SELECT DISTINCT user_id FROM user_roles WHERE role IN ('admin','owner') AND enabled = 1`)
        .all()
        .catch(() => ({ results: [] }));
      for (const admin of admins?.results || []) {
        try {
          await createNotification(db, {
            userId: admin.user_id,
            studentId: excuse.student_id,
            type: "attendance_excuse_escalated",
            title: "عذر مرفوع من المشرفة",
            message: `رفعت المشرفة عذر ${excuse.student_name || "طالبة"} للإدارة${body.note ? `: ${clean(body.note, 200)}` : ""}`,
            priority: "high",
            sourceType: "attendance_excuse",
            sourceId: excuseId,
            dedupeKey: `attendance_excuse_escalated:${excuseId}`,
          });
        } catch {}
      }
      await writeAudit(env, {
        userId: user.id,
        action: "supervisor.excuse_escalated",
        entityType: "attendance_excuse",
        entityId: excuseId,
        details: { student_id: excuse.student_id },
        request,
      });
      return json({ success: true, data: updated });
    }
  }

  return errorResponse("FORBIDDEN", 403);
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

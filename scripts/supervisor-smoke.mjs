// Phase 5 smoke test: seventh role `supervisor` (المشرفة) with
// multi-role switching, admin/owner assignment of circles and teachers,
// scoped reads (assigned only), excuse review/escalation, teacher
// attendance, notices/notifications, plans/wirds, periodic reports/CSV,
// activity audit, and 403 on finance/prices/settings/role admin/deletion.
// Run against local wrangler on 8790 with local D1.
// Creates temporary __P5_ fixtures and removes them before and after.

import { execFileSync } from "node:child_process";

const BASE = process.env.BASE || "http://127.0.0.1:8790";
const PREFIX = "__P5_";
const PHONE = "01044445555";
const PASSWORD = "mPNB3eZ9hy";
const START_SQL = new Date().toISOString().slice(0, 19).replace("T", " ");

let pass = 0;
let fail = 0;
const failures = [];

function check(name, condition, extra = "") {
  if (condition) {
    pass += 1;
    console.log(`PASS ${name}`);
  } else {
    fail += 1;
    failures.push(`${name} ${extra}`);
    console.log(`FAIL ${name} ${String(extra).slice(0, 600)}`);
  }
}

function sql(statement) {
  return execFileSync(
    "npx",
    ["wrangler", "d1", "execute", "alawabin-db", "--local", "--command", statement, "--json"],
    { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 120000 }
  );
}

function sqlRows(statement) {
  try {
    const parsed = JSON.parse(sql(statement));
    const list = Array.isArray(parsed) ? parsed : [parsed];
    return list[0]?.results || [];
  } catch (error) {
    console.log("SQL_WARN", statement.slice(0, 100), String(error?.stderr || error?.message || "").slice(0, 250));
    return [];
  }
}

function sqlOne(statement) {
  return sqlRows(statement)[0] || null;
}

function cairoToday() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}
const TODAY = cairoToday();

function cleanup() {
  const tempUser = `SELECT id FROM users WHERE phone = '${PHONE}'`;
  const p5Sessions = `SELECT id FROM sessions WHERE notes LIKE '${PREFIX}%'`;
  const p5Notices = `SELECT id FROM supervisor_notices WHERE supervisor_user_id IN (${tempUser}) OR message LIKE '${PREFIX}%' OR title LIKE '${PREFIX}%'`;
  const stmts = [
    `DELETE FROM notifications WHERE source_type = 'supervisor_notice' OR dedupe_key LIKE 'supervisor_notice:%' OR dedupe_key LIKE 'attendance_excuse_escalated:%'`,
    `DELETE FROM attendance_excuses WHERE excuse_text LIKE '${PREFIX}%' OR session_id IN (${p5Sessions}) OR attendance_id IN (SELECT id FROM attendance WHERE session_id IN (${p5Sessions}))`,
    `DELETE FROM attendance WHERE note LIKE '${PREFIX}%' OR session_id IN (${p5Sessions})`,
    `DELETE FROM sessions WHERE notes LIKE '${PREFIX}%'`,
    `DELETE FROM teacher_attendance WHERE note LIKE '${PREFIX}%' OR recorded_by IN (${tempUser})`,
    `DELETE FROM supervisor_notices WHERE supervisor_user_id IN (${tempUser}) OR message LIKE '${PREFIX}%' OR title LIKE '${PREFIX}%'`,
    `DELETE FROM supervisor_assignments WHERE supervisor_user_id IN (${tempUser})`,
    `DELETE FROM user_roles WHERE user_id IN (${tempUser}) AND role = 'supervisor'`,
    `DELETE FROM auth_sessions WHERE user_id IN (${tempUser})`,
    `DELETE FROM users WHERE phone = '${PHONE}'`,
    `DELETE FROM audit_logs WHERE created_at >= '${START_SQL}' AND (action LIKE 'supervisor.%' OR action = 'teacher_attendance.recorded')`,
  ];
  void p5Notices;
  try {
    sql(stmts.join(";\n"));
  } catch (error) {
    console.log("CLEANUP_WARN", String(error?.stderr || error?.message || "").slice(0, 300));
  }
}

async function login(identifier, password) {
  const response = await fetch(`${BASE}/api/auth?action=login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ identifier, password }),
  });
  const cookie = (response.headers.get("set-cookie") || "").split(";")[0];
  const body = await response.json().catch(() => ({}));
  return { cookie: response.ok ? cookie : "", body, status: response.status };
}

async function call(path, cookie, method = "GET", body) {
  const headers = {};
  const cookieValue = cookie && typeof cookie === "object" ? cookie.cookie : cookie;
  if (cookieValue) headers.Cookie = cookieValue;
  let payload = body;
  if (body !== undefined && body !== null) {
    headers["Content-Type"] = "application/json";
    payload = JSON.stringify(body);
  }
  let response;
  for (let attempt = 0; attempt < 6; attempt += 1) {
    try {
      response = await fetch(`${BASE}${path}`, { method, headers, body: payload });
      break;
    } catch (error) {
      if (attempt === 5) throw error;
      await new Promise((resolve) => setTimeout(resolve, 700));
    }
  }
  const text = await response.text();
  let parsed = {};
  try { parsed = JSON.parse(text); } catch { parsed = { raw: text }; }
  return { status: response.status, body: parsed, text, headers: response.headers };
}

let admin, owner, teacher1, teacher2, student, sponsor, supervisor;
let tempUserId = 0, circleAssignId = 0, teacherAssignId = 0, extraTeacherAssignId = 0;
let excuse1 = 0, excuse2 = 0, excuse3 = 0, excuseOther = 0;

try {
  cleanup();

  /* ---------- Fixtures: temp user + P5 sessions/attendance/excuses ---------- */
  const insertSql = `
    INSERT INTO users (role, full_name, phone, password_hash, status)
      SELECT 'teacher', '${PREFIX}مشرفة__', '${PHONE}', password_hash, 'active'
      FROM users WHERE phone = '01077776666' LIMIT 1;
    INSERT INTO sessions (circle_id, teacher_id, session_date, start_time, end_time, session_type, status, notes)
      VALUES (1, 1, '${TODAY}', '08:00', '08:30', 'quran', 'completed', '${PREFIX}s1__');
    INSERT INTO sessions (circle_id, teacher_id, session_date, start_time, end_time, session_type, status, notes)
      VALUES (1, 1, '${TODAY}', '08:30', '09:00', 'quran', 'completed', '${PREFIX}s2__');
    INSERT INTO sessions (circle_id, teacher_id, session_date, start_time, end_time, session_type, status, notes)
      VALUES (1, 1, '${TODAY}', '09:00', '09:30', 'quran', 'completed', '${PREFIX}s3__');
    INSERT INTO sessions (circle_id, teacher_id, session_date, start_time, end_time, session_type, status, notes)
      VALUES (2, 2, '${TODAY}', '10:00', '10:30', 'quran', 'completed', '${PREFIX}s4__');
    INSERT INTO attendance (session_id, student_id, status, note)
      SELECT id, 1, 'absent', '${PREFIX}att1__' FROM sessions WHERE notes = '${PREFIX}s1__';
    INSERT INTO attendance (session_id, student_id, status, note)
      SELECT id, 1, 'absent', '${PREFIX}att2__' FROM sessions WHERE notes = '${PREFIX}s2__';
    INSERT INTO attendance (session_id, student_id, status, note)
      SELECT id, 1, 'absent', '${PREFIX}att3__' FROM sessions WHERE notes = '${PREFIX}s3__';
    INSERT INTO attendance (session_id, student_id, status, note)
      SELECT id, 2, 'absent', '${PREFIX}att4__' FROM sessions WHERE notes = '${PREFIX}s4__';
    INSERT INTO attendance_excuses (attendance_id, student_id, session_id, excuse_text, status)
      SELECT a.id, a.student_id, a.session_id, '${PREFIX}excuse1__', 'pending' FROM attendance a JOIN sessions s ON s.id = a.session_id WHERE s.notes = '${PREFIX}s1__';
    INSERT INTO attendance_excuses (attendance_id, student_id, session_id, excuse_text, status)
      SELECT a.id, a.student_id, a.session_id, '${PREFIX}excuse2__', 'pending' FROM attendance a JOIN sessions s ON s.id = a.session_id WHERE s.notes = '${PREFIX}s2__';
    INSERT INTO attendance_excuses (attendance_id, student_id, session_id, excuse_text, status)
      SELECT a.id, a.student_id, a.session_id, '${PREFIX}excuse3__', 'pending' FROM attendance a JOIN sessions s ON s.id = a.session_id WHERE s.notes = '${PREFIX}s3__';
    INSERT INTO attendance_excuses (attendance_id, student_id, session_id, excuse_text, status)
      SELECT a.id, a.student_id, a.session_id, '${PREFIX}excuse4__', 'pending' FROM attendance a JOIN sessions s ON s.id = a.session_id WHERE s.notes = '${PREFIX}s4__';
  `;
  sql(insertSql);
  tempUserId = Number(sqlOne(`SELECT id FROM users WHERE phone = '${PHONE}'`)?.id || 0);
  excuse1 = Number(sqlOne(`SELECT id FROM attendance_excuses WHERE excuse_text = '${PREFIX}excuse1__'`)?.id || 0);
  excuse2 = Number(sqlOne(`SELECT id FROM attendance_excuses WHERE excuse_text = '${PREFIX}excuse2__'`)?.id || 0);
  excuse3 = Number(sqlOne(`SELECT id FROM attendance_excuses WHERE excuse_text = '${PREFIX}excuse3__'`)?.id || 0);
  excuseOther = Number(sqlOne(`SELECT id FROM attendance_excuses WHERE excuse_text = '${PREFIX}excuse4__'`)?.id || 0);
  check("fixtures: temp supervisor user, sessions, excuses", tempUserId > 0 && excuse1 > 0 && excuseOther > 0, `${tempUserId}/${excuse1}/${excuseOther}`);

  admin = await login("01000000000", "Admin12345");
  owner = await login("01022220000", "Owner12345");
  student = await login("01099998888", "NewPass123");
  sponsor = await login("01033330001", "Sponsor12345");
  teacher1 = { cookie: "alawabin_session=t1token" };
  teacher2 = { cookie: "alawabin_session=t2token" };
  check("admin/owner/student/sponsor login", Boolean(admin.cookie) && Boolean(owner.cookie) && Boolean(student.cookie) && Boolean(sponsor.cookie), `${admin.status}/${owner.status}/${student.status}/${sponsor.status}`);

  /* ---------- 1. Admin/owner grant role + assignments ---------- */
  let r = await call("/api/supervisor", teacher1.cookie, "POST", { action: "grant-role", user_id: tempUserId });
  check("teacher cannot grant supervisor role", r.status === 403, r.status);

  r = await call("/api/supervisor", admin, "POST", { action: "grant-role", user_id: tempUserId });
  check("admin grants supervisor role", r.status === 201 || r.status === 200, `${r.status} ${r.text.slice(0, 180)}`);
  const roleRow = sqlOne(`SELECT enabled FROM user_roles WHERE user_id = ${tempUserId} AND role = 'supervisor'`);
  check("supervisor role stored in user_roles", Number(roleRow?.enabled) === 1, JSON.stringify(roleRow));

  r = await call("/api/supervisor?action=supervisors", owner.cookie);
  check("owner lists supervisors directory", r.status === 200 && (r.body?.supervisors || []).some((s) => Number(s.id) === tempUserId), `${r.status} ${r.text.slice(0, 180)}`);
  r = await call("/api/supervisor?action=supervisors", teacher1.cookie);
  check("teacher cannot list supervisor directory", r.status === 403 || r.status === 400, r.status);

  r = await call("/api/supervisor", admin, "POST", { action: "assign-circle", supervisor_user_id: tempUserId, circle_id: 1 });
  check("admin assigns circle 1 to supervisor", r.status === 201 && Boolean(r.body?.assignment?.id), `${r.status} ${r.text.slice(0, 180)}`);
  circleAssignId = Number(r.body?.assignment?.id || 0);
  r = await call("/api/supervisor", admin, "POST", { action: "assign-teacher", supervisor_user_id: tempUserId, teacher_id: 1 });
  check("admin assigns teacher 1 to supervisor", r.status === 201 && Boolean(r.body?.assignment?.id), `${r.status} ${r.text.slice(0, 180)}`);
  teacherAssignId = Number(r.body?.assignment?.id || 0);
  r = await call("/api/supervisor", admin, "POST", { action: "assign-teacher", supervisor_user_id: tempUserId, teacher_id: 2 });
  extraTeacherAssignId = Number(r.body?.assignment?.id || 0);
  check("admin assigns then will unassign teacher 2", r.status === 201 && extraTeacherAssignId > 0, r.status);
  r = await call("/api/supervisor", admin, "POST", { action: "unassign", id: extraTeacherAssignId });
  check("admin removes extra assignment", r.status === 200, `${r.status} ${r.text.slice(0, 160)}`);

  r = await call("/api/supervisor", admin, "POST", { action: "assign-circle", supervisor_user_id: tempUserId, circle_id: 999999 });
  check("assigning unknown circle is rejected", r.status === 404, r.status);

  /* ---------- 2. Supervisor login + role switch ---------- */
  supervisor = await login(PHONE, PASSWORD);
  check("supervisor account can login", Boolean(supervisor.cookie), supervisor.status);
  check("login response includes supervisor in roles", (supervisor.body?.user?.roles || []).includes("supervisor"), JSON.stringify(supervisor.body?.user || {}).slice(0, 200));
  r = await call("/api/auth?action=switch-role", supervisor, "POST", { role: "supervisor" });
  check("switch-role to supervisor succeeds", r.status === 200 && (r.body?.user?.active_role === "supervisor" || r.body?.active_role === "supervisor"), `${r.status} ${r.text.slice(0, 200)}`);
  r = await call("/api/auth?action=me", supervisor);
  check("active role is now supervisor", r.status === 200 && r.body?.user?.active_role === "supervisor" && (r.body?.user?.roles || []).includes("supervisor"), JSON.stringify(r.body?.user || {}).slice(0, 220));

  /* ---------- 3. Scoped dashboard/reads ---------- */
  r = await call("/api/supervisor", supervisor);
  const dash = r.body || {};
  const circleIds = (dash.circles || []).map((c) => Number(c.id));
  const teacherIds = (dash.teachers || []).map((t) => Number(t.id));
  const studentIds = (dash.students || []).map((s) => Number(s.id));
  check("supervisor dashboard returns assigned scope",
    r.status === 200 && circleIds.includes(1) && !circleIds.includes(2) && teacherIds.includes(1) && !teacherIds.includes(2) && studentIds.includes(1) && !studentIds.includes(2),
    `${r.status} circles=${circleIds} teachers=${teacherIds} students=${studentIds}`);
  check("dashboard summary counts match scope", Number(dash.summary?.circles) === 1 && Number(dash.summary?.teachers) === 1 && Number(dash.summary?.students) === 1, JSON.stringify(dash.summary || {}));

  r = await call("/api/supervisor?action=students", supervisor);
  check("students endpoint returns assigned only", r.status === 200 && (r.body?.students || []).length === 1 && Number(r.body.students[0].id) === 1, r.text.slice(0, 220));
  r = await call("/api/supervisor?action=students&student_id=2", supervisor);
  check("supervisor cannot open unassigned student", r.status === 403, r.status);
  r = await call("/api/supervisor?action=teacher-attendance&teacher_id=2", supervisor);
  check("supervisor cannot read unassigned teacher attendance", r.status === 403, r.status);
  r = await call("/api/supervisor?action=circles", supervisor);
  check("circles endpoint returns assigned only", r.status === 200 && (r.body?.circles || []).every((c) => Number(c.id) === 1), r.text.slice(0, 180));

  r = await call("/api/students", supervisor);
  const scopedStudents = r.body?.students || r.body?.data || [];
  check("students API is scoped for supervisor", r.status === 200 && Array.isArray(scopedStudents) && scopedStudents.some((s) => Number(s.id) === 1) && !scopedStudents.some((s) => Number(s.id) === 2), `${r.status} ${r.text.slice(0, 220)}`);
  r = await call("/api/students?id=2", supervisor);
  check("students API denies unassigned student by id", r.status === 403 || r.status === 404, r.status);

  /* ---------- 4. Forbidden areas: finance, prices, settings, roles, audit ---------- */
  for (const path of ["/api/wallet", "/api/finance-center", "/api/referrals", "/api/payments", "/api/settings", "/api/audit-logs"]) {
    r = await call(path, supervisor);
    check(`supervisor gets 403 on ${path}`, r.status === 403, r.status);
  }
  r = await call("/api/wallet", supervisor, "POST", { action: "pricing", sibling_discount_percentage: 99 });
  check("supervisor cannot change prices", r.status === 403, r.status);
  r = await call("/api/finance-center", supervisor, "POST", { action: "invoice", student_id: 1, amount: 10 });
  check("supervisor cannot create financial records", r.status === 403, r.status);
  r = await call("/api/supervisor", supervisor, "POST", { action: "grant-role", user_id: 2 });
  check("supervisor cannot grant roles", r.status === 403, r.status);
  r = await call("/api/supervisor", supervisor, "POST", { action: "assign-circle", supervisor_user_id: tempUserId, circle_id: 2 });
  check("supervisor cannot assign circles", r.status === 403, r.status);
  r = await call("/api/supervisor", supervisor, "POST", { action: "revoke-role", user_id: 1 });
  check("supervisor cannot revoke roles", r.status === 403, r.status);

  /* ---------- 5. Teacher attendance + notices ---------- */
  r = await call("/api/supervisor", supervisor, "POST", { action: "teacher-attendance", teacher_id: 1, attendance_date: TODAY, status: "present", note: `${PREFIX}حضور__` });
  check("supervisor records attendance for assigned teacher", r.status === 201 || r.status === 200, `${r.status} ${r.text.slice(0, 180)}`);
  r = await call("/api/supervisor", supervisor, "POST", { action: "teacher-attendance", teacher_id: 2, status: "present", note: `${PREFIX}ممنوع__` });
  check("supervisor cannot record attendance for unassigned teacher", r.status === 403, r.status);
  r = await call("/api/supervisor", supervisor);
  check("teacher attendance appears in supervisor dashboard", (r.body?.teacher_attendance || []).some((a) => a.note === `${PREFIX}حضور__`), JSON.stringify(r.body?.teacher_attendance || []).slice(0, 200));

  r = await call("/api/supervisor", supervisor, "POST", {
    action: "notice", target_type: "teacher", target_id: 1, notice_type: "note",
    title: `${PREFIX}ملاحظة معلمة__`, message: `${PREFIX}رسالة للمعلمة__`,
  });
  check("supervisor sends note to assigned teacher", r.status === 201 && Number(r.body?.recipients) >= 1, `${r.status} ${r.text.slice(0, 200)}`);
  const noticeId = Number(r.body?.notice?.id || 0);
  r = await call("/api/supervisor", supervisor, "POST", {
    action: "notice", target_type: "circle", target_id: 1, notice_type: "announcement",
    title: `${PREFIX}إعلان حلقة__`, message: `${PREFIX}رسالة للحلقة__`,
  });
  check("supervisor sends announcement to assigned circle", r.status === 201 && Number(r.body?.recipients) >= 1, `${r.status} ${r.text.slice(0, 200)}`);
  r = await call("/api/supervisor", supervisor, "POST", {
    action: "notice", target_type: "teacher", target_id: 2, notice_type: "alert", message: `${PREFIX}ممنوع__`,
  });
  check("supervisor cannot message unassigned teacher", r.status === 403, r.status);
  r = await call("/api/supervisor", supervisor, "POST", {
    action: "notice", target_type: "circle", target_id: 2, notice_type: "alert", message: `${PREFIX}ممنوع__`,
  });
  check("supervisor cannot announce to unassigned circle", r.status === 403, r.status);

  r = await call("/api/notifications", teacher1.cookie);
  check("teacher receives supervisor note notification", r.status === 200 && r.text.includes(`${PREFIX}ملاحظة معلمة__`), `${r.status} ${r.text.slice(0, 200)}`);
  r = await call("/api/supervisor?action=notices", supervisor);
  check("supervisor notices list includes sent notices", r.status === 200 && (r.body?.notices || []).some((n) => Number(n.id) === noticeId), r.text.slice(0, 200));

  /* ---------- 6. Excuses: approve / escalate / reject; unassigned 403 ---------- */
  r = await call("/api/attendance-excuses", supervisor, "PATCH", { id: excuse1, status: "approved" });
  check("supervisor approves excuse for assigned student", r.status === 200 && r.body?.data?.status === "approved", `${r.status} ${r.text.slice(0, 200)}`);
  const att1 = sqlOne(`SELECT status FROM attendance WHERE note LIKE '${PREFIX}att1%'`);
  check("approved excuse marks attendance excused", att1?.status === "excused", JSON.stringify(att1));

  r = await call("/api/attendance-excuses", supervisor, "PATCH", { id: excuse2, action: "escalate", note: `${PREFIX}رفعت للإدارة__` });
  check("supervisor escalates excuse to admin", r.status === 200 && Number(r.body?.data?.escalated_by) === tempUserId && Boolean(r.body?.data?.escalated_at), `${r.status} ${r.text.slice(0, 220)}`);
  const adminNotif = sqlRows(`SELECT id, user_id, title FROM notifications WHERE dedupe_key = 'attendance_excuse_escalated:${excuse2}'`);
  check("escalation notifies admins", adminNotif.length >= 1, JSON.stringify(adminNotif).slice(0, 160));

  r = await call("/api/attendance-excuses", supervisor, "PATCH", { id: excuse3, status: "rejected" });
  check("supervisor rejects excuse for assigned student", r.status === 200 && r.body?.data?.status === "rejected", `${r.status} ${r.text.slice(0, 180)}`);
  r = await call("/api/attendance-excuses", supervisor, "PATCH", { id: excuseOther, status: "approved" });
  check("supervisor cannot review unassigned student's excuse", r.status === 403, `${r.status} ${r.text.slice(0, 160)}`);
  r = await call("/api/attendance-excuses", admin, "PATCH", { id: excuseOther, status: "approved" });
  check("admin can still review any excuse", r.status === 200 && r.body?.data?.status === "approved", `${r.status} ${r.text.slice(0, 180)}`);

  /* ---------- 7. Plans/wirds, periodic reports, CSV, activity ---------- */
  r = await call("/api/supervisor?action=plans", supervisor);
  check("supervisor reads plans/wirds endpoint", r.status === 200 && Array.isArray(r.body?.plans) && Array.isArray(r.body?.wirds), `${r.status} ${r.text.slice(0, 160)}`);
  r = await call("/api/supervisor?action=reports&period=month", supervisor);
  const rep = r.body?.report || {};
  check("supervisor periodic report is scoped",
    r.status === 200 && Number(rep.scope?.circles) === 1 && Number(rep.scope?.teachers) === 1 && Number(rep.scope?.students) === 1 && Number(rep.excuses?.approved) >= 1 && Number(rep.excuses?.rejected) >= 1 && Number(rep.excuses?.escalated) >= 1,
    `${r.status} ${r.text.slice(0, 300)}`);
  r = await call("/api/supervisor?action=reports&period=month&format=csv", supervisor);
  check("supervisor report CSV downloads",
    r.status === 200 && String(r.headers.get("content-type") || "").includes("text/csv") && r.text.includes("الفترة") && r.text.includes("الحلقات"),
    `${r.status} ${String(r.headers.get("content-type") || "")}`);
  r = await call(`/api/supervisor?action=reports&period=month&supervisor_user_id=${tempUserId}`, admin);
  check("admin reads any supervisor report", r.status === 200 && Number(r.body?.report?.scope?.students) === 1, `${r.status} ${r.text.slice(0, 180)}`);
  r = await call(`/api/supervisor?action=reports&period=month&supervisor_user_id=${tempUserId}&format=csv`, owner.cookie);
  check("owner exports supervisor report CSV", r.status === 200 && String(r.headers.get("content-type") || "").includes("text/csv"), r.status);
  r = await call("/api/supervisor", teacher1.cookie);
  check("teacher gets 403 on supervisor API", r.status === 403, r.status);
  r = await call("/api/supervisor", student.cookie);
  check("student gets 403 on supervisor API", r.status === 403, r.status);
  r = await call("/api/supervisor", sponsor.cookie);
  check("sponsor gets 403 on supervisor API", r.status === 403, r.status);

  r = await call("/api/supervisor?action=activity", supervisor);
  const actions = (r.body?.activity || []).map((a) => a.action);
  check("supervisor activity log records notices/reviews/escalation/attendance",
    r.status === 200 && actions.includes("supervisor.notice_sent") && actions.includes("supervisor.excuse_reviewed") && actions.includes("supervisor.excuse_escalated") && actions.includes("teacher_attendance.recorded"),
    JSON.stringify(actions.slice(0, 15)));
  const auditCount = Number(sqlOne(`SELECT COUNT(*) AS c FROM audit_logs WHERE user_id = ${tempUserId} AND action LIKE 'supervisor.%'`)?.c || 0);
  check("supervisor actions stored in audit_logs", auditCount >= 4, auditCount);
  const assignAudit = Number(sqlOne(`SELECT COUNT(*) AS c FROM audit_logs WHERE action = 'supervisor.circle_assigned' AND created_at >= '${START_SQL}'`)?.c || 0);
  check("admin assignment stored in audit_logs", assignAudit >= 1, assignAudit);

  /* ---------- 8. Revoke role closes access ---------- */
  r = await call("/api/supervisor", admin, "POST", { action: "revoke-role", user_id: tempUserId });
  check("admin revokes supervisor role", r.status === 200, r.status);
  r = await call("/api/supervisor", supervisor);
  check("revoked supervisor loses supervisor API access", r.status === 403 || r.status === 401, r.status);
  r = await call("/api/supervisor", admin, "POST", { action: "grant-role", user_id: tempUserId });
  check("admin can re-grant supervisor role", r.status === 201 || r.status === 200, r.status);
  r = await call("/api/supervisor?action=assignments", admin);
  check("admin sees assignments directory", r.status === 200 && (r.body?.assignments || []).length >= 0 && Array.isArray(r.body?.circles) && Array.isArray(r.body?.teachers), r.status);

  console.log(`\nSUPERVISOR_RESULT ${pass}/${pass + fail} passed`);
  if (fail > 0) console.log("FAILURES:\n" + failures.join("\n"));
} catch (error) {
  fail += 1;
  console.log("SUPERVISOR_FATAL", error?.stack || error);
} finally {
  try { cleanup(); } catch {}
}
process.exit(fail === 0 ? 0 : 1);

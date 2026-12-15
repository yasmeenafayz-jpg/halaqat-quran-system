// Phase 1 smoke test: role permissions, owner full access, sponsor
// privacy, multi-role switch, and the role-based timetables.
// Run against the local wrangler server on 8790.
//
// Local fixtures needed (cleaned after the run):
// - schedule_series/today sessions for circles 1 and 2, admin meeting
// - one temporary multi-role account (student + guardian)

const BASE = process.env.BASE || "http://127.0.0.1:8790";
const TODAY = process.env.TEST_DATE || "2026-12-15";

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
    console.log(`FAIL ${name} ${extra}`);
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
  const response = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      ...(cookie ? { Cookie: cookie } : {}),
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  let json = null;
  try {
    json = await response.json();
  } catch {
    json = null;
  }
  return { status: response.status, body: json };
}

const admin = (await login("01000000000", "Admin12345")).cookie;
const owner = (await login("01022220000", "Owner12345")).cookie;
const student = (await login("01099998888", "NewPass123")).cookie;
const guardian = (await login("01077776666", "mPNB3eZ9hy")).cookie;
const sponsor1 = (await login("01033330001", "Sponsor12345")).cookie;
const sponsor2 = (await login("01033330002", "Sponsor12345")).cookie;
const teacher1 = "alawabin_session=t1token";
const teacher2 = "alawabin_session=t2token";

check("admin login", Boolean(admin));
check("owner login", Boolean(owner));
check("student login", Boolean(student));
check("guardian login", Boolean(guardian));
check("sponsor login", Boolean(sponsor1) && Boolean(sponsor2));

/* ---------- 1. Owner has full admin rights ---------- */

let r = await call("/api/settings", owner);
check("owner reads settings", r.status === 200, r.status);

r = await call("/api/finance", owner);
check("owner reads finance", r.status === 200, r.status);

r = await call("/api/audit-logs?limit=5", owner);
check("owner reads the audit log", r.status === 200, r.status);

r = await call("/api/reports?type=insights", owner);
check("owner reads admin insights", r.status === 200 && Boolean(r.body?.insights), r.status);

r = await call("/api/schedule-center", owner);
const ownerSessions = r.body?.data?.sessions || [];
const ownerSeries = r.body?.data?.series || [];
check(
  "owner sees the real schedule center data",
  r.status === 200 && ownerSessions.length >= 1 && ownerSeries.length >= 2,
  `status=${r.status} sessions=${ownerSessions.length} series=${ownerSeries.length}`
);

const ownerSettingKey = `__phase1_owner_setting_${Date.now()}__`;
r = await call("/api/settings", owner, "POST", {
  setting_key: ownerSettingKey,
  setting_value: "ok",
  value_type: "text",
  scope_type: "global",
});
check("owner can write a setting", r.status === 201 || r.status === 200, `${r.status} ${JSON.stringify(r.body).slice(0, 120)}`);

r = await call("/api/sponsorships", owner);
check("owner reads all sponsorships", r.status === 200, r.status);

r = await call("/api/circles", owner);
check("owner reads all circles", r.status === 200 && (r.body?.data?.length || 0) >= 2, r.status);

/* ---------- 2. Other roles are rejected on admin operations ---------- */

for (const [name, cookie] of [
  ["teacher", teacher1],
  ["student", student],
  ["guardian", guardian],
  ["sponsor", sponsor1],
]) {
  r = await call("/api/settings", cookie, "POST", {
    setting_key: "__phase1_denied__",
    setting_value: "x",
    value_type: "text",
  });
  check(`${name} cannot write settings`, r.status === 403, r.status);

  r = await call("/api/finance", cookie, "POST", { title: "x", amount: 10 });
  check(`${name} cannot write finance`, r.status === 403, r.status);

  r = await call("/api/audit-logs", cookie);
  check(`${name} cannot read audit logs`, r.status === 403, r.status);

  r = await call("/api/reports?type=insights", cookie);
  check(`${name} cannot read admin insights`, r.status === 403, r.status);

  r = await call("/api/timetable?type=admin&date=" + TODAY, cookie);
  check(`${name} cannot read the admin timetable`, r.status === 403, r.status);
}

/* ---------- 3. Sponsor privacy and allowed reports ---------- */

r = await call("/api/sponsorships", sponsor1);
const spRows = r.body?.data?.sponsorships || r.body?.data || [];
check("sponsor sees her own sponsorship only", r.status === 200 && spRows.length === 1 && Number(spRows[0].id) === 9001, `status=${r.status} ids=${spRows.map((x) => x.id)}`);

r = await call("/api/sponsorships?id=9002", sponsor1);
check("sponsor cannot open another sponsorship", r.status === 404, r.status);

r = await call("/api/payments", sponsor1);
check("sponsor cannot read payments", r.status === 403, r.status);

r = await call("/api/reports?type=student&student_id=1", sponsor1);
const limited = r.body?.report;
check(
  "sponsor reads the report of her sponsored student without private data",
  r.status === 200 &&
    limited?.privacy === "sponsor_limited" &&
    limited?.student?.full_name &&
    limited.student.phone === undefined &&
    limited.student.guardian_phone === undefined &&
    limited.student.birth_date === undefined &&
    limited.finance === undefined &&
    limited.teacher_notes === undefined &&
    Array.isArray(limited.memorization),
  `${r.status} ${JSON.stringify(limited?.student || {}).slice(0, 160)}`
);

r = await call("/api/reports?type=student&student_id=2", sponsor1);
check("sponsor cannot read a non-sponsored student report", r.status === 403, r.status);

r = await call("/api/reports?type=student&student_id=1", sponsor2);
check("the other sponsor cannot read student 1 report", r.status === 403, r.status);

r = await call("/api/reports?type=student&student_id=2", sponsor2);
check("the other sponsor reads her own sponsored student report", r.status === 200 && r.body?.report?.privacy === "sponsor_limited", r.status);

r = await call("/api/timetable?type=weekly&start_date=" + TODAY, sponsor1);
check("sponsor cannot read the academy weekly timetable", r.status === 403, r.status);

/* ---------- 4. Multi-role account and role switch ---------- */

const multi = await login("01088887777", "MultiPass123");
check(
  "multi-role account logs in with both roles",
  multi.status === 200 && Array.isArray(multi.body?.user?.roles) && multi.body.user.roles.includes("student") && multi.body.user.roles.includes("guardian"),
  `${multi.status} ${JSON.stringify(multi.body?.user || {}).slice(0, 160)}`
);

r = await call("/api/auth?action=me", multi.cookie);
check("default active role is student", r.status === 200 && r.body?.user?.active_role === "student", r.body?.user?.active_role);

r = await call("/api/auth?action=switch-role", multi.cookie, "POST", { role: "guardian" });
check("switch to guardian works", r.status === 200 && r.body?.user?.active_role === "guardian" && r.body?.user?.role === "guardian", `${r.status} ${JSON.stringify(r.body?.user || {}).slice(0, 140)}`);

r = await call("/api/auth?action=me", multi.cookie);
check("the session keeps the switched role", r.status === 200 && r.body?.user?.active_role === "guardian", r.body?.user?.active_role);

r = await call("/api/dashboard", multi.cookie);
const guardianChildren = r.body?.guardian?.children || [];
check(
  "guardian view shows only the linked child",
  r.status === 200 &&
    guardianChildren.length === 1 &&
    Number(guardianChildren[0].id) === 2 &&
    (!r.body?.student || Number(r.body.student.student?.id) === 2),
  JSON.stringify(guardianChildren.map((c) => c.id))
);

r = await call("/api/auth?action=switch-role", multi.cookie, "POST", { role: "student" });
check("switch back to student works", r.status === 200 && r.body?.user?.active_role === "student", r.status);

r = await call("/api/dashboard", multi.cookie);
check("student view does not include the guardian block", r.status === 200 && !r.body?.guardian, r.status);

r = await call("/api/auth?action=switch-role", multi.cookie, "POST", { role: "admin" });
check("switch to an unassigned role is rejected", r.status === 403, r.status);

r = await call("/api/auth?action=switch-role", null, "POST", { role: "guardian" });
check("role switch needs login", r.status === 401, r.status);

/* ---------- 5. Timetables ---------- */

r = await call(`/api/timetable?type=teacher-daily&date=${TODAY}`, admin);
const adminDaily = r.body?.teachers || [];
check(
  "admin sees every teacher daily timetable",
  r.status === 200 && adminDaily.length >= 2,
  `status=${r.status} teachers=${adminDaily.length}`
);

r = await call(`/api/timetable?type=teacher-daily&date=${TODAY}`, teacher1);
const t1 = r.body?.teachers || [];
check(
  "teacher 1 sees only her own daily timetable with real slots and students",
  r.status === 200 &&
    t1.length === 1 &&
    Number(t1[0].teacher_id) === 1 &&
    t1[0].slots.length >= 1 &&
    t1[0].slots.some((slot) => slot.start_time === "16:00" && slot.end_time === "17:00" && slot.circle_name === "حلقة أ" && slot.student_names.includes("فاطمة اختبار")),
  `${r.status} ${JSON.stringify(t1[0]?.slots || []).slice(0, 200)}`
);

r = await call(`/api/timetable?type=teacher-daily&date=${TODAY}&teacher_id=1`, teacher2);
const t2 = r.body?.teachers || [];
check(
  "teacher 2 cannot read teacher 1 timetable through the filter",
  r.status === 200 && t2.length === 1 && Number(t2[0].teacher_id) === 2 && t2[0].slots.some((slot) => slot.start_time === "18:00" && slot.end_time === "19:00"),
  `${r.status} ${JSON.stringify(t2.map((x) => x.teacher_id))} ${JSON.stringify(t2[0]?.slots || []).slice(0, 160)}`
);

r = await call(`/api/timetable?type=teacher-daily&date=${TODAY}`, student);
check("student cannot read the teacher daily timetable", r.status === 403, r.status);

r = await call(`/api/timetable?type=teacher-daily&date=${TODAY}`, owner);
check("owner sees the teacher daily timetable", r.status === 200 && (r.body?.teachers || []).length >= 2, r.status);

r = await call(`/api/timetable?type=admin&date=${TODAY}`, admin);
const meetings = r.body?.meetings || [];
check(
  "admin timetable shows the administration meeting and teacher load",
  r.status === 200 &&
    meetings.some((row) => row.start_time === "12:00" && row.notes === "__phase1_admin_meeting__") &&
    Array.isArray(r.body?.teachers) &&
    r.body.teachers.some((row) => Number(row.teacher_id) === 1 && row.slot_count >= 1),
  `${r.status} ${JSON.stringify(meetings).slice(0, 180)}`
);

r = await call(`/api/timetable?type=admin&date=${TODAY}`, owner);
check("owner reads the admin timetable", r.status === 200 && (r.body?.meetings || []).length >= 1, r.status);

r = await call(`/api/timetable?type=weekly&start_date=${TODAY}`, admin);
const weekly = r.body?.circles || [];
const c1 = weekly.find((circle) => Number(circle.id) === 1);
const c2 = weekly.find((circle) => Number(circle.id) === 2);
check(
  "weekly timetable lists all circles with teacher, students and times",
  r.status === 200 &&
    weekly.length >= 2 &&
    c1?.teacher_name === "معلمة أولى" &&
    c1.students.some((s) => s.full_name === "فاطمة اختبار") &&
    c1.slots.some((slot) => slot.start_time === "16:00" && slot.end_time === "17:00") &&
    c2?.teacher_name === "معلمة ثانية" &&
    c2.students.some((s) => s.full_name === "طالبة ثانية") &&
    c2.slots.some((slot) => slot.start_time === "18:00" && slot.end_time === "19:00") &&
    c2.slots.some((slot) => slot.source === "recurring_schedules" && slot.start_time === "14:00"),
  `${r.status} circles=${weekly.length} ${JSON.stringify(c1?.slots || []).slice(0, 180)}`
);

r = await call(`/api/timetable?type=weekly&start_date=${TODAY}`, owner);
check("owner sees all circles in the weekly timetable", r.status === 200 && (r.body?.circles || []).length >= 2, r.status);

r = await call(`/api/timetable?type=weekly&start_date=${TODAY}`, teacher1);
const teacherWeekly = r.body?.circles || [];
check(
  "teacher sees only her own circles in the weekly timetable",
  r.status === 200 && teacherWeekly.length >= 1 && teacherWeekly.every((circle) => Number(circle.id) === 1 || Number(circle.teacher_id) === 1),
  `${r.status} ids=${teacherWeekly.map((c) => c.id)}`
);

r = await call(`/api/timetable?type=weekly&start_date=${TODAY}`, student);
const studentWeekly = r.body?.circles || [];
check(
  "student sees only her own circle and her own student row",
  r.status === 200 &&
    studentWeekly.length >= 1 &&
    studentWeekly.every((circle) => Number(circle.id) === 1) &&
    studentWeekly.every((circle) => circle.students.every((s) => Number(s.id) === 1)),
  `${r.status} ids=${studentWeekly.map((c) => c.id)}`
);

r = await call(`/api/timetable?type=weekly&start_date=${TODAY}`, guardian);
const guardianWeekly = r.body?.circles || [];
check("guardian sees only her child's circle", r.status === 200 && guardianWeekly.length >= 1 && guardianWeekly.every((circle) => Number(circle.id) === 1), `${r.status} ids=${guardianWeekly.map((c) => c.id)}`);

r = await call(`/api/timetable?type=weekly&start_date=${TODAY}`, null);
check("timetable needs login", r.status === 401, r.status);

r = await call(`/api/timetable?type=unknown`, admin);
check("unknown timetable type is rejected", r.status === 400, r.status);

console.log(`\nRESULT ${pass} passed, ${fail} failed`);
if (fail) {
  console.log(failures.join("\n"));
  process.exit(1);
}

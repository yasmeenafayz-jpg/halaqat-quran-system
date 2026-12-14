// Local API smoke test for Al-Awwabeen.
// Run: node scripts/api-smoke.mjs
// It uses the local wrangler server and the local D1 test accounts.

const BASE = process.env.SMOKE_BASE || "http://127.0.0.1:8790";

const results = [];

function record(name, ok, detail = "") {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? " — " + detail : ""}`);
}

async function login(identifier, password) {
  const response = await fetch(`${BASE}/api/auth?action=login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ identifier, password }),
  });

  const cookie = (response.headers.get("set-cookie") || "").split(";")[0];
  const body = await response.json().catch(() => ({}));

  return { status: response.status, cookie, body };
}

async function api(path, cookie, options = {}) {
  const response = await fetch(`${BASE}${path}`, {
    ...options,
    headers: {
      ...(cookie ? { Cookie: cookie } : {}),
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...(options.headers || {}),
    },
  });

  let body = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }

  return { status: response.status, body };
}

function ids(rows, key = "student_id") {
  return [...new Set((rows || []).map((row) => Number(row?.[key])).filter(Boolean))].sort();
}

const accounts = {
  admin: ["01000000000", "Admin12345"],
  student: ["01099998888", "NewPass123"],
  guardian: ["01077776666", "mPNB3eZ9hy"],
  teacher1: ["01011110001", null],
  owner: ["01022220000", "Owner12345"],
  sponsor1: ["01033330001", "Sponsor12345"],
  sponsor2: ["01033330002", "Sponsor12345"],
};

const sessions = {};

/* ---------- Unauthenticated access ---------- */
{
  for (const path of ["/api/dashboard", "/api/students", "/api/payments", "/api/sponsorships", "/api/attendance"]) {
    const response = await api(path, null);
    record(`unauth ${path} is 401`, response.status === 401, `got ${response.status}`);
  }
}

/* ---------- Login ---------- */
for (const [name, [identifier, password]] of Object.entries(accounts)) {
  if (name.startsWith("teacher")) {
    // Teacher sessions were created for the local test data.
    const token = name === "teacher1" ? "t1token" : "t2token";
    const check = await api("/api/dashboard", `alawabin_session=${token}`);
    sessions[name] = { cookie: `alawabin_session=${token}`, status: check.status, body: check.body };
    record(`login ${name} (session token)`, check.status === 200, `got ${check.status}`);
    continue;
  }

  const result = await login(identifier, password);
  sessions[name] = { cookie: result.cookie, status: result.status, body: result.body };
  record(`login ${name}`, result.status === 200 && !!result.cookie, `got ${result.status}`);
}

/* ---------- Dashboards ---------- */
{
  const admin = await api("/api/dashboard", sessions.admin.cookie);
  record(
    "admin dashboard has academy counts",
    admin.status === 200 && admin.body?.counts && typeof admin.body.counts.students === "number",
    JSON.stringify(admin.body?.counts || null)
  );

  const student = await api("/api/dashboard", sessions.student.cookie);
  record(
    "student dashboard returns her own record only",
    student.status === 200 &&
      student.body?.student?.student?.id === 1 &&
      !student.body?.counts,
    JSON.stringify(student.body?.student_ids || null)
  );

  const guardian = await api("/api/dashboard", sessions.guardian.cookie);
  const children = guardian.body?.guardian?.children || [];
  record(
    "guardian dashboard lists linked children only",
    guardian.status === 200 && children.length === 1 && children[0].id === 1,
    `children=${children.map((c) => c.id).join(",")}`
  );

  const teacher = await api("/api/dashboard", sessions.teacher1.cookie);
  const circles = teacher.body?.teacher_view?.circles || [];
  record(
    "teacher dashboard shows her own circles only",
    teacher.status === 200 &&
      circles.length > 0 &&
      circles.every((circle) => Number(circle.id) === 1),
    `circles=${circles.map((c) => c.id).join(",")}`
  );

  const owner = await api("/api/dashboard", sessions.owner.cookie);
  record(
    "owner dashboard has full academy counts",
    owner.status === 200 && owner.body?.counts && owner.body.counts.students >= 2,
    JSON.stringify(owner.body?.counts || null)
  );

  const sponsor = await api("/api/dashboard", sessions.sponsor1.cookie);
  const sponsorshipRows = sponsor.body?.sponsor?.sponsorships || [];
  record(
    "sponsor dashboard shows her own sponsorship only",
    sponsor.status === 200 &&
      sponsorshipRows.length === 1 &&
      Number(sponsorshipRows[0].id) === 9001,
    `ids=${sponsorshipRows.map((s) => s.id).join(",")}`
  );
}

/* ---------- Students ---------- */
{
  const admin = await api("/api/students", sessions.admin.cookie);
  const adminRows = admin.body?.data?.students || admin.body?.data || admin.body?.students || [];
  record("admin reads all students", admin.status === 200 && (Array.isArray(adminRows) ? adminRows.length >= 2 : true), `got ${admin.status}`);

  const student = await api("/api/students", sessions.student.cookie);
  const studentRows = student.body?.data?.students || student.body?.data || student.body?.students || [];
  const studentIds = Array.isArray(studentRows) ? ids(studentRows, "id") : [];
  record(
    "student cannot read other students",
    student.status === 404 || student.status === 403 || (Array.isArray(studentRows) && studentIds.length <= 1 && !studentIds.includes(2)),
    `status=${student.status} ids=${studentIds.join(",")}`
  );

  const teacher = await api("/api/students", sessions.teacher1.cookie);
  const teacherRows = teacher.body?.data?.students || teacher.body?.data || teacher.body?.students || [];
  const teacherIds = Array.isArray(teacherRows) ? ids(teacherRows, "id") : [];
  record(
    "teacher cannot read the other circle students",
    teacher.status === 404 || teacher.status === 403 || (Array.isArray(teacherRows) && !teacherIds.includes(2)),
    `status=${teacher.status} ids=${teacherIds.join(",")}`
  );
}

/* ---------- Attendance ---------- */
{
  const student = await api("/api/attendance", sessions.student.cookie);
  const rows = student.body?.data || student.body?.attendance || [];
  const rowStudentIds = Array.isArray(rows) ? ids(rows) : [];
  record(
    "student attendance list holds her rows only",
    student.status === 200 && rowStudentIds.every((id) => id === 1),
    `status=${student.status} ids=${rowStudentIds.join(",")}`
  );

  const teacher = await api("/api/attendance", sessions.teacher1.cookie);
  const teacherRows = teacher.body?.data || teacher.body?.attendance || [];
  const teacherRowIds = Array.isArray(teacherRows) ? ids(teacherRows) : [];
  record(
    "teacher attendance list holds her students only",
    teacher.status === 200 && teacherRowIds.every((id) => id === 1),
    `status=${teacher.status} ids=${teacherRowIds.join(",")}`
  );

  // Find an attendance row that belongs to student 2.
  const admin = await api("/api/attendance?student_id=2", sessions.admin.cookie);
  const adminRows = admin.body?.data || admin.body?.attendance || [];
  const otherRow = Array.isArray(adminRows) ? adminRows.find((row) => Number(row.student_id) === 2) : null;

  if (otherRow) {
    const attempt = await api(`/api/attendance?id=${otherRow.id}`, sessions.student.cookie);
    record("student cannot read another attendance row", attempt.status === 404, `got ${attempt.status}`);
  }

  record(
    "student cannot write attendance (403)",
    (await api("/api/attendance", sessions.student.cookie, {
      method: "POST",
      body: JSON.stringify({ session_id: 1, student_id: 2, status: "present" }),
    })).status === 403
  );
}

/* ---------- Payments ---------- */
{
  const student = await api("/api/payments", sessions.student.cookie);
  const rows = student.body?.data || student.body?.payments || [];
  const rowIds = Array.isArray(rows) ? ids(rows) : [];
  record(
    "student payment list holds her rows only",
    student.status === 200 && rowIds.every((id) => id === 1),
    `status=${student.status} ids=${rowIds.join(",")}`
  );

  const sponsor = await api("/api/payments", sessions.sponsor1.cookie);
  record("sponsor cannot read payments", sponsor.status === 403, `got ${sponsor.status}`);
}

/* ---------- Sponsorships ---------- */
{
  const sponsor1 = await api("/api/sponsorships", sessions.sponsor1.cookie);
  const rows1 = sponsor1.body?.data?.sponsorships || sponsor1.body?.data || [];
  const ids1 = Array.isArray(rows1) ? rows1.map((row) => Number(row.id)) : [];
  record(
    "sponsor sees her own sponsorship only",
    sponsor1.status === 200 && ids1.length === 1 && ids1[0] === 9001,
    `status=${sponsor1.status} ids=${ids1.join(",")}`
  );

  const sponsor2 = await api("/api/sponsorships", sessions.sponsor2.cookie);
  const rows2 = sponsor2.body?.data?.sponsorships || sponsor2.body?.data || [];
  const ids2 = Array.isArray(rows2) ? rows2.map((row) => Number(row.id)) : [];
  record(
    "the other sponsor sees her own sponsorship only",
    sponsor2.status === 200 && ids2.length === 1 && ids2[0] === 9002,
    `status=${sponsor2.status} ids=${ids2.join(",")}`
  );

  const direct = await api("/api/sponsorships?id=9002", sessions.sponsor1.cookie);
  record("sponsor cannot open another sponsorship", direct.status === 404, `got ${direct.status}`);

  const student = await api("/api/sponsorships", sessions.student.cookie);
  record("student cannot read sponsorships", student.status === 403, `got ${student.status}`);

  const owner = await api("/api/sponsorships", sessions.owner.cookie);
  record("owner reads all sponsorships", owner.status === 200, `got ${owner.status}`);
}

/* ---------- Admissions ---------- */
{
  const admin = await api("/api/admissions", sessions.admin.cookie);
  const adminRows = admin.body?.data || [];
  record(
    "admin reads all admission applications",
    admin.status === 200 && admin.body?.scope === "all" && adminRows.length >= 1,
    `status=${admin.status} count=${adminRows.length}`
  );

  const student = await api("/api/admissions", sessions.student.cookie);
  const studentRows = student.body?.data || [];
  record(
    "student reads her own applications only",
    student.status === 200 && student.body?.scope === "own" &&
      studentRows.every((row) => Number(row.applicant_user_id) === 2 || row.phone === "01099998888"),
    `status=${student.status} count=${studentRows.length}`
  );

  const escalation = await api("/api/admissions?id=1", sessions.student.cookie, {
    method: "PATCH",
    body: JSON.stringify({ decision_status: "accepted" }),
  });
  record("student cannot decide an application", escalation.status === 403, `got ${escalation.status}`);

  const teacherEscalation = await api("/api/admissions?id=1", sessions.teacher1.cookie, {
    method: "PATCH",
    body: JSON.stringify({ decision_status: "accepted" }),
  });
  record("teacher cannot decide an application", teacherEscalation.status === 403, `got ${teacherEscalation.status}`);
}

/* ---------- Finance ---------- */
{
  const admin = await api("/api/finance", sessions.admin.cookie);
  record(
    "admin reads finance summary",
    admin.status === 200 && typeof admin.body?.summary?.payments_this_month === "number",
    `status=${admin.status}`
  );

  const student = await api("/api/finance", sessions.student.cookie);
  record("student cannot read finance", student.status === 403, `got ${student.status}`);

  const teacher = await api("/api/finance", sessions.teacher1.cookie);
  record("teacher cannot read finance", teacher.status === 403, `got ${teacher.status}`);

  const wrongAmount = await api("/api/finance", sessions.admin.cookie, {
    method: "POST",
    body: JSON.stringify({ title: "اختبار بدون مبلغ", amount: 0 }),
  });
  record("finance rejects an empty amount", wrongAmount.status === 400, `got ${wrongAmount.status}`);
}

/* ---------- Audit log ---------- */
{
  const owner = await api("/api/audit-logs?limit=20", sessions.owner.cookie);
  const rows = owner.body?.data || [];
  record(
    "owner reads the audit log",
    owner.status === 200 && rows.length > 0 && rows.every((row) => row.action),
    `status=${owner.status} rows=${rows.length}`
  );

  const teacher = await api("/api/audit-logs", sessions.teacher1.cookie);
  record("teacher cannot read the audit log", teacher.status === 403, `got ${teacher.status}`);

  const student = await api("/api/audit-logs", sessions.student.cookie);
  record("student cannot read the audit log", student.status === 403, `got ${student.status}`);
}

/* ---------- Owner write access ---------- */
{
  const response = await api("/api/settings", sessions.owner.cookie);
  record("owner can open settings", response.status === 200, `got ${response.status}`);
}

/* ---------- Sessions ---------- */
{
  const teacher = await api("/api/sessions", sessions.teacher1.cookie);
  const rows = teacher.body?.data || teacher.body?.sessions || [];
  const list = Array.isArray(rows) ? rows : rows.sessions || [];
  const teacherIdsInRows = [...new Set(list.map((row) => Number(row.teacher_id)).filter(Boolean))];
  record(
    "teacher session list holds her sessions only",
    teacher.status === 200 && teacherIdsInRows.every((id) => id === 1),
    `status=${teacher.status} teacher_ids=${teacherIdsInRows.join(",")}`
  );
}

const failed = results.filter((result) => !result.ok);

console.log(`\n${results.length - failed.length}/${results.length} checks passed.`);

if (failed.length) {
  console.log("FAILED:");
  for (const item of failed) {
    console.log(` - ${item.name} (${item.detail})`);
  }
  process.exit(1);
}

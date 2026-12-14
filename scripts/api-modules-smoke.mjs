// Module smoke test for Al-Awwabeen: the modules that stayed 🟡 in docs/STATUS.md.
// Run: node scripts/api-modules-smoke.mjs
// It reads only. It records status codes and reports any 500 or unexpected denial.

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
  return { status: response.status, cookie };
}

async function api(path, cookie) {
  const response = await fetch(`${BASE}${path}`, {
    headers: cookie ? { Cookie: cookie } : {},
  });
  const text = await response.text();
  let body = null;
  try {
    body = JSON.parse(text);
  } catch {
    body = text.slice(0, 80);
  }
  return { status: response.status, body };
}

const cookies = {};
{
  const admin = await login("01000000000", "Admin12345");
  const student = await login("01099998888", "NewPass123");
  const guardian = await login("01077776666", "mPNB3eZ9hy");
  const owner = await login("01022220000", "Owner12345");
  const sponsor = await login("01033330001", "Sponsor12345");
  cookies.admin = admin.cookie;
  cookies.student = student.cookie;
  cookies.guardian = guardian.cookie;
  cookies.owner = owner.cookie;
  cookies.sponsor = sponsor.cookie;
  cookies.teacher = "alawabin_session=t1token";
  for (const [name, cookie] of Object.entries(cookies)) {
    record(`session ${name}`, !!cookie);
  }
}

const endpoints = [
  "schedule-center",
  "schedule-series",
  "quran-progress",
  "wird",
  "learning-plan",
  "tests",
  "test-engine",
  "question-bank",
  "buddy",
  "notifications",
  "documents",
];

// Read matrix. "scoped" means 200 is fine because the query is limited
// to the user's own rows. "blocked" means 403/404 are both fine.
const allowed = {
  "schedule-center": ["admin", "owner", "teacher", "student", "guardian"],
  "schedule-series": ["admin", "owner", "teacher", "student", "guardian"],
  "quran-progress": ["admin", "owner", "teacher", "student", "guardian", "sponsor"],
  wird: ["admin", "owner", "teacher", "student", "guardian", "sponsor"],
  "learning-plan": ["admin", "owner", "teacher", "student", "guardian", "sponsor"],
  tests: ["admin", "owner", "teacher", "student"],
  "test-engine": ["admin", "owner", "teacher", "student"],
  "question-bank": ["admin", "owner", "teacher"],
  buddy: ["admin", "owner", "teacher", "student", "guardian", "sponsor"],
  notifications: ["admin", "owner", "teacher", "student", "guardian", "sponsor"],
  documents: ["admin", "owner", "teacher", "student", "guardian", "sponsor"],
};

const responses = {};

for (const endpoint of endpoints) {
  responses[endpoint] = {};
  for (const role of Object.keys(cookies)) {
    const response = await api(`/api/${endpoint}`, cookies[role]);
    responses[endpoint][role] = response;
  }

  const statuses = Object.entries(responses[endpoint])
    .map(([role, response]) => `${role}:${response.status}`)
    .join(" ");

  const serverError = Object.values(responses[endpoint]).some((r) => r.status >= 500);
  // A 200 that returns the HTML page means the Function is missing.
  const htmlLeak = Object.values(responses[endpoint]).some(
    (r) => typeof r.body === "string" && r.body.includes("<!doctype html")
  );

  record(`${endpoint} has no server error`, !serverError, statuses);
  record(`${endpoint} answers with JSON`, !htmlLeak, htmlLeak ? "got HTML" : "ok");

  const mayRead = allowed[endpoint];
  for (const role of Object.keys(cookies)) {
    const response = responses[endpoint][role];
    if (mayRead.includes(role)) {
      record(
        `${endpoint} opens for ${role}`,
        response.status === 200 || response.status === 404 || response.status === 400,
        `status=${response.status}`
      );
    } else {
      record(
        `${endpoint} blocked for ${role}`,
        response.status === 403 || response.status === 404,
        `status=${response.status}`
      );
    }
  }
}

/* ---------- Live board needs a session id ---------- */
{
  for (const role of ["admin", "teacher", "student", "guardian", "sponsor"]) {
    const response = await api("/api/live-board?session_id=1", cookies[role]);
    record(
      `live-board answers for ${role}`,
      response.status < 500,
      `status=${response.status}`
    );
  }
}

/* ---------- Schedule generator is a write endpoint ---------- */
{
  const response = await fetch(`${BASE}/api/schedule-generate`, {
    method: "POST",
    headers: { Cookie: cookies.student, "Content-Type": "application/json" },
    body: JSON.stringify({}),
  });
  record("schedule-generate rejects a student write", response.status === 403 || response.status === 400, `status=${response.status}`);
}


/* ---------- Data isolation on the modules ---------- */

function rows(body) {
  if (Array.isArray(body)) return body;
  if (!body || typeof body !== "object") return [];
  for (const key of ["data", "rows", "items", "list", "results"]) {
    if (Array.isArray(body[key])) return body[key];
  }
  return [];
}

{
  // Quran progress: a student must not see another student's rows.
  const student = responses["quran-progress"].student;
  const studentRows = rows(student.body);
  const otherIds = [...new Set(studentRows.map((row) => Number(row.student_id)).filter((id) => id && id !== 1))];
  record("quran-progress keeps the student to her own rows", otherIds.length === 0, `other_students=${otherIds.join(",")}`);

  // Direct access to another student's progress must be denied.
  const direct = await api("/api/quran-progress?student_id=2", cookies.student);
  const directRows = rows(direct.body);
  const leaked = directRows.filter((row) => Number(row.student_id) !== 1);
  record(
    "quran-progress blocks another student's record",
    direct.status === 403 || direct.status === 404 || leaked.length === 0,
    `status=${direct.status} rows=${directRows.length}`
  );

  // Tests: student gets her own tests only.
  const tests = responses.tests.student;
  const testRows = rows(tests.body);
  const foreignTests = testRows.filter((row) => row.student_id && Number(row.student_id) !== 1);
  record("tests keeps the student to her own tests", foreignTests.length === 0, `rows=${testRows.length}`);

  // Documents: student gets her own documents only.
  const documents = responses.documents.student;
  const documentRows = rows(documents.body);
  const foreignDocuments = documentRows.filter((row) => row.student_id && Number(row.student_id) !== 1);
  record("documents keeps the student to her own files", foreignDocuments.length === 0, `rows=${documentRows.length}`);

  // Notifications: every role gets its own list, no server error.
  const notifications = responses.notifications.student;
  record("notifications list loads for the student", notifications.status === 200, `status=${notifications.status}`);

  // Buddy community: student sees only her pairs.
  const buddy = responses.buddy.student;
  record("buddy page loads for the student", buddy.status === 200 || buddy.status === 404, `status=${buddy.status}`);

  const buddyRows = (response) => {
    if (Array.isArray(response.body?.pairs)) return response.body.pairs;
    return rows(response.body);
  };

  const guardianPairs = buddyRows(responses.buddy.guardian);
  record(
    "buddy gives the guardian only her children's pairs",
    guardianPairs.every((pair) => Number(pair.student_id) === 1 || Number(pair.buddy_student_id) === 1),
    `pairs=${guardianPairs.length}`
  );

  const sponsorPairs = buddyRows(responses.buddy.sponsor);
  record(
    "buddy gives the sponsor only sponsored students' pairs",
    sponsorPairs.length === 0,
    `pairs=${sponsorPairs.length}`
  );

  // Wird isolation: a guardian or sponsor never gets the whole academy.
  const wirdRows = (response) => (Array.isArray(response.body?.wirds) ? response.body.wirds : []);
  const guardianWirds = wirdRows(responses.wird.guardian);
  record(
    "wird gives the guardian only her children's circles",
    guardianWirds.every((row) => row.circle_id === 1 || row.circle_id === null || row.circle_id === undefined),
    `rows=${guardianWirds.length}`
  );
  record(
    "wird closes for the sponsor when she has no circle",
    wirdRows(responses.wird.sponsor).length === 0,
    `rows=${wirdRows(responses.wird.sponsor).length}`
  );
}

/* ---------- New modules: teacher assistant, streak, circle room ---------- */
{
  const assistantTeacher = await api("/api/teacher-assistant", cookies.teacher);
  record(
    "teacher assistant opens for the teacher",
    assistantTeacher.status === 200 && Array.isArray(assistantTeacher.body?.circles),
    `status=${assistantTeacher.status}`
  );

  const assistantStudent = await api("/api/teacher-assistant", cookies.student);
  record("teacher assistant blocked for the student", assistantStudent.status === 403, `status=${assistantStudent.status}`);

  const assistantAdmin = await api("/api/teacher-assistant", cookies.admin);
  record(
    "teacher assistant has a report for the admin",
    assistantAdmin.status === 200 && Array.isArray(assistantAdmin.body?.students),
    `status=${assistantAdmin.status}`
  );

  const recitation = await api("/api/teacher-assistant?action=recitation&student_id=1", cookies.teacher);
  record(
    "recitation reads questions from the bank",
    recitation.status === 200 && Array.isArray(recitation.body?.questions),
    `status=${recitation.status} questions=${(recitation.body?.questions || []).length}`
  );

  const streakStudent = await api("/api/streak", cookies.student);
  record(
    "streak opens for the student",
    streakStudent.status === 200 && streakStudent.body?.student_id === 1 && Array.isArray(streakStudent.body?.activities),
    `status=${streakStudent.status}`
  );

  const streakForeign = await api("/api/streak?student_id=2", cookies.student);
  record("streak blocks another student", streakForeign.status === 403, `status=${streakForeign.status}`);

  const streakGuardian = await api("/api/streak", cookies.guardian);
  record(
    "streak opens for the guardian's child",
    streakGuardian.status === 200 && streakGuardian.body?.student_id === 1,
    `status=${streakGuardian.status} student=${streakGuardian.body?.student_id}`
  );

  const streakOwner = await api("/api/streak?student_id=1", cookies.owner);
  record("streak opens for the owner", streakOwner.status === 200, `status=${streakOwner.status}`);

  const roomTeacher = await api("/api/circle-room?session_id=1", cookies.teacher);
  record(
    "circle room opens for the session teacher",
    roomTeacher.status === 200 && roomTeacher.body?.rights?.can_open === true,
    `status=${roomTeacher.status}`
  );

  const roomOtherTeacher = await api("/api/circle-room?session_id=1", `alawabin_session=t2token`);
  record("circle room is hidden from another teacher", roomOtherTeacher.status === 404, `status=${roomOtherTeacher.status}`);

  const roomSponsor = await api("/api/circle-room?session_id=1", cookies.sponsor);
  record("circle room is hidden from the sponsor", roomSponsor.status === 404, `status=${roomSponsor.status}`);

  const roomStudent = await api("/api/circle-room?session_id=1", cookies.student);
  record("circle room opens for the enrolled student", roomStudent.status === 200, `status=${roomStudent.status}`);

  const report = await api("/api/finance?period=month", cookies.admin);
  record(
    "finance report returns totals for the admin",
    report.status === 200 && typeof report.body?.report?.totals?.net === "number",
    `status=${report.status}`
  );

  const reportTeacher = await api("/api/finance?period=month", cookies.teacher);
  record("finance report is blocked for the teacher", reportTeacher.status === 403, `status=${reportTeacher.status}`);

  const csv = await fetch(`${BASE}/api/finance?period=month&format=csv`, {
    headers: { Cookie: cookies.owner },
  });
  const csvText = await csv.text();
  record(
    "finance CSV downloads for the owner",
    csv.status === 200 && (csv.headers.get("content-type") || "").includes("text/csv") && csvText.includes("النوع"),
    `status=${csv.status}`
  );

  const meta = await api("/api/admissions?meta=1", null);
  record(
    "admission form offers the azhari track and packages",
    meta.status === 200 &&
      (meta.body?.tracks || []).some((track) => track.value === "azhari") &&
      Array.isArray(meta.body?.packages),
    `status=${meta.status}`
  );
}

/* ---------- Public page ---------- */
{
  const page = await fetch(`${BASE}/`);
  const html = await page.text();
  record(
    "public page loads with Arabic identity",
    page.status === 200 && html.includes("الأو") && /lang="ar"/.test(html),
    `status=${page.status} bytes=${html.length}`
  );

  const health = await api("/api/health", null);
  record("health endpoint answers without login", health.status === 200, `status=${health.status}`);
}

const failed = results.filter((result) => !result.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed.`);
if (failed.length) {
  console.log("FAILED:");
  for (const item of failed) console.log(` - ${item.name} (${item.detail})`);
  process.exit(1);
}

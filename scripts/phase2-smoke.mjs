// Phase 2 smoke test: admissions waitlist/trial, student/guardian/teacher
// profiles, circle types, unified transfers, shared uploads, and API scopes.
// Run against the local wrangler server on 8790 with local D1.
// Creates temporary __P2_ fixtures and removes them before and after the run.

import { execFileSync } from "node:child_process";

const BASE = process.env.BASE || "http://127.0.0.1:8790";
const PHONE_PREFIX = "0109900";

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
    console.log(`FAIL ${name} ${String(extra).slice(0, 400)}`);
  }
}

function sql(statement) {
  return execFileSync(
    "npx",
    ["wrangler", "d1", "execute", "alawabin-db", "--local", "--command", statement, "--json"],
    { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }
  );
}

function cleanup() {
  const statements = [
    `DELETE FROM admission_application_events WHERE application_id IN (SELECT id FROM admission_applications WHERE phone LIKE '${PHONE_PREFIX}%' OR full_name LIKE '__P2_%')`,
    `DELETE FROM sessions WHERE notes LIKE 'trial:application:%'`,
    `DELETE FROM notifications WHERE user_id IN (SELECT id FROM users WHERE phone LIKE '${PHONE_PREFIX}%')`,
    `DELETE FROM upload_files WHERE storage_key IN (SELECT storage_key FROM documents WHERE file_name LIKE '__P2_%' OR title LIKE '__P2_%')`,
    `DELETE FROM documents WHERE file_name LIKE '__P2_%' OR title LIKE '__P2_%'`,
    `DELETE FROM student_circle_transfers WHERE student_id IN (SELECT id FROM students WHERE full_name LIKE '__P2_%' OR phone LIKE '${PHONE_PREFIX}%') OR from_circle_id IN (SELECT id FROM circles WHERE name LIKE '__P2_%') OR to_circle_id IN (SELECT id FROM circles WHERE name LIKE '__P2_%')`,
    `DELETE FROM circle_enrollments WHERE circle_id IN (SELECT id FROM circles WHERE name LIKE '__P2_%') OR student_id IN (SELECT id FROM students WHERE full_name LIKE '__P2_%' OR phone LIKE '${PHONE_PREFIX}%')`,
    `DELETE FROM schedule_series WHERE circle_id IN (SELECT id FROM circles WHERE name LIKE '__P2_%')`,
    `DELETE FROM recurring_schedules WHERE circle_id IN (SELECT id FROM circles WHERE name LIKE '__P2_%')`,
    `DELETE FROM student_guardians WHERE student_id IN (SELECT id FROM students WHERE full_name LIKE '__P2_%' OR phone LIKE '${PHONE_PREFIX}%') OR guardian_id IN (SELECT id FROM guardians WHERE full_name LIKE '__P2_%' OR phone LIKE '${PHONE_PREFIX}%') OR (guardian_id = 1 AND student_id = 2)`,
    `DELETE FROM admission_applications WHERE phone LIKE '${PHONE_PREFIX}%' OR full_name LIKE '__P2_%'`,
    `DELETE FROM guardians WHERE full_name LIKE '__P2_%' OR phone LIKE '${PHONE_PREFIX}%'`,
    `DELETE FROM students WHERE full_name LIKE '__P2_%' OR phone LIKE '${PHONE_PREFIX}%'`,
    `DELETE FROM teachers WHERE full_name LIKE '__P2_%' OR phone LIKE '${PHONE_PREFIX}%'`,
    `DELETE FROM circles WHERE name LIKE '__P2_%'`,
    `DELETE FROM packages WHERE name LIKE '__P2_%'`,
    `DELETE FROM price_history WHERE price_key LIKE 'package:%' AND item_id NOT IN (SELECT id FROM packages)`,
    `DELETE FROM audit_logs WHERE user_id IN (SELECT id FROM users WHERE phone LIKE '${PHONE_PREFIX}%') OR details LIKE '%__P2_%'`,
    `DELETE FROM user_roles WHERE user_id IN (SELECT id FROM users WHERE phone LIKE '${PHONE_PREFIX}%')`,
    `DELETE FROM users WHERE phone LIKE '${PHONE_PREFIX}%'`,
  ];
  for (const statement of statements) {
    try { sql(statement); } catch (error) {
      console.log("CLEANUP_WARN", statement.slice(0, 70), String(error?.stderr || error?.message || "").slice(0, 160));
    }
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

async function call(path, cookie, method = "GET", body, extraHeaders = {}) {
  const headers = { ...extraHeaders };
  if (cookie) headers.Cookie = cookie;
  let payload = body;
  if (body !== undefined && body !== null && !(body instanceof FormData)) {
    headers["Content-Type"] = "application/json";
    payload = JSON.stringify(body);
  }
  const response = await fetch(`${BASE}${path}`, { method, headers, body: payload });
  const text = await response.text();
  let parsed = {};
  try { parsed = JSON.parse(text); } catch { parsed = { raw: text }; }
  return { status: response.status, body: parsed, text, headers: response.headers };
}

const today = new Date().toISOString().slice(0, 10);
const baseAdmission = {
  guardian_full_name: "ولي أمر اختبار",
  guardian_phone: "01099000090",
  country: "مصر",
};

let admin, owner, student, guardian, sponsor, teacher1, teacher2;

try {
  cleanup();

  // Keep the local teacher smoke-test sessions active.
  sql(`UPDATE auth_sessions SET revoked_at = NULL, expires_at = '2099-01-01T00:00:00.000Z', active_role = 'teacher' WHERE session_token_hash IN ('2d94337ecf53b48752294766548cfa065164cab33e44cc16543c09bea4824149', '7ddc50f22d198b446e6d04b01ae53fd13eebb0bb35c6b85a3e3fb606868e2ff6')`);

  admin = await login("01000000000", "Admin12345");
  owner = await login("01022220000", "Owner12345");
  student = await login("01099998888", "NewPass123");
  guardian = await login("01077776666", "mPNB3eZ9hy");
  sponsor = await login("01033330001", "Sponsor12345");
  teacher1 = { cookie: "alawabin_session=t1token" };
  teacher2 = { cookie: "alawabin_session=t2token" };

  check("admin login", Boolean(admin.cookie), admin.status);
  check("owner login", Boolean(owner.cookie), owner.status);
  check("student login", Boolean(student.cookie), student.status);
  check("guardian login", Boolean(guardian.cookie), guardian.status);
  check("sponsor login", Boolean(sponsor.cookie), sponsor.status);
  check("teacher1 cookie works", (await call("/api/teachers?id=1", teacher1.cookie)).status === 200);

  /* ---------- 1. packages & circle types ---------- */

  let r = await call("/api/packages", admin.cookie, "POST", {
    name: "__P2_group_pkg__",
    package_type: "group",
    price: 200,
    sessions_per_month: 8,
    duration_minutes: 60,
    capacity: 10,
  });
  const groupPkgId = r.body?.id || r.body?.data?.id;
  check("admin creates temporary group package", r.status === 201 && Boolean(groupPkgId), `${r.status} ${r.text.slice(0, 160)}`);

  r = await call("/api/packages", admin.cookie, "POST", {
    name: "__P2_ind_pkg__",
    package_type: "individual",
    price: 250,
    sessions_per_month: 4,
    duration_minutes: 45,
  });
  const indPkgId = r.body?.id || r.body?.data?.id;
  check("admin creates temporary individual package", r.status === 201 && Boolean(indPkgId), `${r.status} ${r.text.slice(0, 160)}`);

  async function createCircle(payload) {
    const res = await call("/api/circles", admin.cookie, "POST", payload);
    const id = res.body?.data?.id || res.body?.id || res.body?.circle?.id;
    return { res, id };
  }

  const pair = await createCircle({ name: "__P2_pair__", circle_type: "pair", package_id: groupPkgId, teacher_id: 1 });
  check("pair circle created with default capacity 2", pair.res.status === 201 && Boolean(pair.id), `${pair.res.status} ${pair.res.text.slice(0, 200)}`);
  r = await call(`/api/circles?id=${pair.id}`, admin.cookie);
  check("pair circle default capacity is 2", Number(r.body?.data?.capacity) === 2, JSON.stringify(r.body?.data || r.body));

  const azhari = await createCircle({ name: "__P2_azhari__", circle_type: "azhari", package_id: groupPkgId, teacher_id: 1, capacity: 3 });
  check("azhari circle created", azhari.res.status === 201 && Boolean(azhari.id), `${azhari.res.status} ${azhari.res.text.slice(0, 160)}`);

  const intensive = await createCircle({ name: "__P2_intensive__", circle_type: "intensive", package_id: groupPkgId, teacher_id: 2, capacity: 4 });
  check("intensive circle created", intensive.res.status === 201 && Boolean(intensive.id), `${intensive.res.status} ${intensive.res.text.slice(0, 160)}`);

  const badType = await createCircle({ name: "__P2_bad_type__", circle_type: "individual", package_id: groupPkgId, teacher_id: 1 });
  check("individual circle rejects group package", [400, 409].includes(badType.res.status) && badType.res.body?.error === "PACKAGE_TYPE_DOES_NOT_MATCH_CIRCLE_TYPE", `${badType.res.status} ${badType.res.text.slice(0, 160)}`);

  const individualOk = await createCircle({ name: "__P2_ind_circle__", circle_type: "individual", package_id: indPkgId, teacher_id: 1, capacity: 5 });
  check("individual circle uses individual package and forces capacity 1", individualOk.res.status === 201 && Boolean(individualOk.id), `${individualOk.res.status} ${individualOk.res.text.slice(0, 160)}`);
  r = await call(`/api/circles?id=${individualOk.id}`, admin.cookie);
  check("individual circle capacity forced to 1", Number(r.body?.data?.capacity) === 1, JSON.stringify(r.body?.data || r.body));

  const source = await createCircle({ name: "__P2_source__", circle_type: "group", package_id: groupPkgId, teacher_id: 1, capacity: 10 });
  const target = await createCircle({ name: "__P2_target__", circle_type: "group", package_id: groupPkgId, teacher_id: 1, capacity: 3 });
  const conflictCircle = await createCircle({ name: "__P2_conflict__", circle_type: "group", package_id: groupPkgId, teacher_id: 2, capacity: 3 });
  const fullCircle = await createCircle({ name: "__P2_full__", circle_type: "group", package_id: groupPkgId, teacher_id: 2, capacity: 1 });
  const waitCircle = await createCircle({ name: "__P2_wait_open__", circle_type: "group", package_id: groupPkgId, teacher_id: 1, capacity: 2 });
  check("transfer/lifecycle circles created", [source, target, conflictCircle, fullCircle, waitCircle].every((c) => c.res.status === 201 && c.id), [source, target, conflictCircle, fullCircle, waitCircle].map((c) => c.res.status).join(","));

  r = await call(`/api/circles`, teacher1.cookie, "POST", { name: "__P2_teacher_circle__", circle_type: "group", package_id: groupPkgId, capacity: 3 });
  check("teacher cannot create a circle", r.status === 403, r.status);
  r = await call(`/api/circles`, student.cookie, "POST", { name: "__P2_student_circle__", circle_type: "group", package_id: groupPkgId, capacity: 3 });
  check("student cannot create a circle", r.status === 403, r.status);

  r = await call("/api/circles", admin.cookie, "PATCH", { id: intensive.id, status: "completed" });
  check("circle can be marked completed", r.status === 200, `${r.status} ${r.text.slice(0, 160)}`);
  r = await call(`/api/circles?id=${intensive.id}`, admin.cookie);
  check("completed status persisted", r.body?.data?.status === "completed", JSON.stringify(r.body?.data?.status));
  r = await call("/api/circles", admin.cookie, "PATCH", { id: intensive.id, status: "closed" });
  check("circle can be marked closed", r.status === 200, `${r.status} ${r.text.slice(0, 160)}`);
  r = await call("/api/circles", admin.cookie, "PATCH", { id: intensive.id, status: "active" });
  check("circle can be reopened", r.status === 200, `${r.status} ${r.text.slice(0, 160)}`);

  /* ---------- 2. admissions: public fields, waitlist, trial ---------- */

  r = await call("/api/admissions", null, "POST", {
    ...baseAdmission,
    full_name: "__P2_wait1__",
    phone: `${PHONE_PREFIX}00003`,
    track_type: "group",
    age: 12,
    memorized_juz: 3,
    memorized_surahs_count: 10,
    reviewed_juz: 2,
    reading_level: "جيد",
    tajweed_level: "متوسط",
    referral_source: "whatsapp",
    request_source: "whatsapp",
    notes: "اختبار المرحلة الثانية",
  });
  const wait1Id = r.body?.data?.id || r.body?.id;
  check("public group admission accepted", r.status === 201 && Boolean(wait1Id), `${r.status} ${r.text.slice(0, 200)}`);
  check("public admission response has reference", Boolean(r.body?.data?.reference_code || r.body?.reference_code), r.text.slice(0, 160));

  r = await call("/api/admissions", null, "POST", {
    ...baseAdmission,
    full_name: "__P2_wait2__",
    phone: `${PHONE_PREFIX}00008`,
    track_type: "group",
    referral_source: "social",
  });
  const wait2Id = r.body?.data?.id || r.body?.id;
  check("second public group admission accepted", r.status === 201 && Boolean(wait2Id), `${r.status} ${r.text.slice(0, 160)}`);

  r = await call("/api/admissions", admin.cookie);
  let appRow = (r.body?.data || []).find((row) => Number(row.id) === Number(wait1Id));
  check(
    "admission saves source, memorized and level fields",
    Boolean(appRow) && appRow.referral_source === "whatsapp" && Number(appRow.memorized_juz) === 3 && Number(appRow.memorized_surahs_count) === 10 && appRow.reading_level === "جيد" && appRow.tajweed_level === "متوسط" && Number(appRow.age) === 12,
    JSON.stringify(appRow ? { src: appRow.referral_source, mj: appRow.memorized_juz, ms: appRow.memorized_surahs_count, rl: appRow.reading_level, tl: appRow.tajweed_level, age: appRow.age } : null)
  );

  r = await call(`/api/admissions?id=${wait1Id}`, admin.cookie, "PATCH", { decision_status: "waitlisted" });
  check("waitlist requires a reason", r.status === 400 && r.body?.error === "WAITLIST_REASON_REQUIRED", `${r.status} ${r.body?.error}`);
  r = await call(`/api/admissions?id=${wait1Id}`, admin.cookie, "PATCH", { decision_status: "waitlisted", waitlist_reason: "اكتمال المقاعد" });
  check("admin places first request on waitlist", r.status === 200, `${r.status} ${r.text.slice(0, 160)}`);
  r = await call(`/api/admissions?id=${wait2Id}`, admin.cookie, "PATCH", { decision_status: "waitlisted", waitlist_reason: "ترتيب زمني" });
  check("admin places second request on waitlist", r.status === 200, `${r.status}`);

  r = await call("/api/admissions", admin.cookie);
  const rowsAfterWait = r.body?.data || [];
  const w1 = rowsAfterWait.find((row) => Number(row.id) === Number(wait1Id));
  const w2 = rowsAfterWait.find((row) => Number(row.id) === Number(wait2Id));
  check("waitlist order follows request date", Number(w1?.waitlist_position) === 1 && Number(w2?.waitlist_position) === 2, `${w1?.waitlist_position}/${w2?.waitlist_position}`);
  check("waitlist rows show seat availability note", w1?.seat_available === true && String(w1?.seat_note || "").length > 0, JSON.stringify({ a: w1?.seat_available, n: w1?.seat_note }));

  r = await call("/api/admissions", admin.cookie, "PATCH", { action: "notify-waitlist" });
  check("admin notifies waitlist when seats are open", r.status === 200 && r.body?.success === true && Number(r.body?.seats) > 0, `${r.status} ${r.text.slice(0, 200)}`);
  r = await call("/api/admissions", teacher1.cookie, "PATCH", { action: "notify-waitlist" });
  check("teacher cannot notify waitlist", r.status === 403, r.status);

  r = await call(`/api/admissions?id=${wait1Id}`, admin.cookie, "PATCH", { action: "convert" });
  const waitConvertedStudentId = r.body?.data?.student_id;
  check("one-click accept converts waitlisted request", r.status === 200 && Boolean(waitConvertedStudentId), `${r.status} ${r.text.slice(0, 240)}`);

  r = await call("/api/admissions", admin.cookie);
  const w2After = (r.body?.data || []).find((row) => Number(row.id) === Number(wait2Id));
  check("remaining waitlist position is recalculated", Number(w2After?.waitlist_position) === 1, JSON.stringify(w2After?.waitlist_position));

  r = await call("/api/admissions", null, "POST", {
    ...baseAdmission,
    full_name: "__P2_individual__",
    phone: `${PHONE_PREFIX}00004`,
    track_type: "individual",
    age: 15,
    memorized_juz: 1,
    reading_level: "مبتدئ",
    tajweed_level: "أساسيات",
    guardian_relationship: "الأم",
    referral_source: "website",
    referral_source_other: "اختبار",
  });
  const indAppId = r.body?.data?.id || r.body?.id;
  check("public individual admission accepted", r.status === 201 && Boolean(indAppId), `${r.status} ${r.text.slice(0, 180)}`);

  r = await call(`/api/admissions?id=${wait2Id}`, admin.cookie, "PATCH", {
    action: "schedule-trial", teacher_id: 1, session_date: "2026-12-20", start_time: "10:00", end_time: "11:00",
  });
  check("trial lesson is only for individual track", r.status === 400 && r.body?.error === "TRIAL_ONLY_FOR_INDIVIDUAL", `${r.status} ${r.body?.error}`);

  r = await call(`/api/admissions?id=${indAppId}`, admin.cookie, "PATCH", { action: "convert" });
  check("individual acceptance blocked before trial result", r.status === 409 && r.body?.error === "TRIAL_RESULT_REQUIRED", `${r.status} ${r.body?.error}`);

  r = await call(`/api/admissions?id=${indAppId}`, admin.cookie, "PATCH", {
    action: "schedule-trial", teacher_id: 1, session_date: "2026-12-20", start_time: "10:00", end_time: "11:00",
  });
  check("admin schedules trial lesson with teacher and time", r.status === 200 && Boolean(r.body?.data?.trial_session_id) && r.body?.data?.admission_test_status === "scheduled", `${r.status} ${r.text.slice(0, 200)}`);

  r = await call("/api/admissions?scope=trial", teacher1.cookie);
  check("assigned teacher sees the trial request", r.status === 200 && (r.body?.data || []).some((row) => Number(row.id) === Number(indAppId)), `${r.status} ${r.text.slice(0, 160)}`);
  r = await call("/api/admissions?scope=trial", teacher2.cookie);
  check("other teacher does not see the trial request", r.status === 200 && !(r.body?.data || []).some((row) => Number(row.id) === Number(indAppId)), `${r.status}`);

  for (const [label, auth] of [["student", student], ["guardian", guardian], ["sponsor", sponsor]]) {
    r = await call(`/api/admissions?id=${indAppId}`, auth.cookie, "PATCH", { action: "trial-result", result: "x", recommendation: "y" });
    check(`${label} cannot record trial result`, r.status === 403, r.status);
  }
  r = await call(`/api/admissions?id=${indAppId}`, teacher2.cookie, "PATCH", { action: "trial-result", result: "جيد", recommendation: "متوسط" });
  check("unassigned teacher cannot record trial result", r.status === 403, r.status);
  r = await call(`/api/admissions?id=${indAppId}`, teacher1.cookie, "PATCH", { action: "trial-result" });
  check("trial result requires result and recommendation", r.status === 400 && r.body?.error === "TRIAL_RESULT_AND_RECOMMENDATION_REQUIRED", `${r.status} ${r.body?.error}`);
  r = await call(`/api/admissions?id=${indAppId}`, teacher1.cookie, "PATCH", {
    action: "trial-result", result: "ممتازة", recommendation: "الحلقة المتوسطة", notes: "أداء جيد",
  });
  check("assigned teacher records result and recommendation", r.status === 200 && r.body?.data?.admission_test_status === "completed" && r.body?.data?.trial_recommendation === "الحلقة المتوسطة", `${r.status} ${r.text.slice(0, 200)}`);

  r = await call(`/api/admissions?id=${indAppId}`, teacher1.cookie, "PATCH", { action: "convert" });
  check("teacher cannot accept admission", r.status === 403, r.status);

  r = await call(`/api/admissions?id=${indAppId}`, admin.cookie, "PATCH", { action: "convert" });
  const indStudentId = r.body?.data?.student_id;
  check("admin accepts individual after trial result", r.status === 200 && Boolean(indStudentId), `${r.status} ${r.text.slice(0, 220)}`);

  r = await call(`/api/students?id=${indStudentId}`, admin.cookie);
  const indStudent = r.body?.data;
  check(
    "converted student carries admission profile data",
    r.status === 200 && Number(indStudent?.memorized_juz) === 1 && indStudent?.quran_level === "مبتدئ" && indStudent?.tajweed_level === "أساسيات" && indStudent?.guardian_relationship === "الأم",
    JSON.stringify({ mj: indStudent?.memorized_juz, ql: indStudent?.quran_level, tl: indStudent?.tajweed_level, gr: indStudent?.guardian_relationship })
  );

  r = await call("/api/auth?action=register", null, "POST", { email: "x@example.com", password: "Secret12345" });
  check("no direct email registration endpoint", r.status >= 400 && r.body?.success !== true, r.status);

  /* ---------- 3. student / guardian / teacher files & scopes ---------- */

  const tempStudentCreate = await call("/api/students", admin.cookie, "POST", {
    full_name: "__P2_student__",
    phone: `${PHONE_PREFIX}00005`,
    gender: "female",
    guardian_name: "ولي أمر مؤقت",
    guardian_phone: `${PHONE_PREFIX}00091`,
    guardian_relationship: "الأب",
    quran_level: "متوسطة",
    tajweed_level: "متقدم",
    memorized_juz: 5,
    memorized_surahs_count: 20,
    reviewed_juz: 4,
  });
  const tempStudentId = tempStudentCreate.body?.data?.id || tempStudentCreate.body?.id || tempStudentCreate.body?.student?.id;
  check("admin adds student with full profile fields", tempStudentCreate.status === 201 && Boolean(tempStudentId), `${tempStudentCreate.status} ${tempStudentCreate.text.slice(0, 220)}`);

  r = await call("/api/students", admin.cookie, "PATCH", {
    id: tempStudentId,
    full_name: "__P2_student__",
    guardian_relationship: "الأم",
    quran_level: "متقدمة",
    tajweed_level: "متقدم",
    memorized_juz: 7,
    memorized_surahs_count: 25,
    reviewed_juz: 6,
  });
  check("admin edits student profile fields", r.status === 200 && Number((r.body?.data || {}).memorized_juz) === 7 && (r.body?.data || {}).quran_level === "متقدمة", `${r.status} ${r.text.slice(0, 180)}`);
  const ownerEdit = await call("/api/students", owner.cookie, "PATCH", { id: tempStudentId, notes: "تحديث المالك" });
  check("owner can edit student profile", ownerEdit.status === 200, `${ownerEdit.status} ${ownerEdit.text.slice(0, 160)}`);

  const tempTeacherCreate = await call("/api/teachers", admin.cookie, "POST", {
    full_name: "__P2_teacher__",
    phone: `${PHONE_PREFIX}00006`,
    qualification: "بكالوريوس",
    qualifications: "ليسانس علوم قرآنية",
    riwaya: "حفص عن عاصم",
    ijaza: "إجازة برواية حفص",
    experience_years: 5,
  });
  const tempTeacherId = tempTeacherCreate.body?.data?.id || tempTeacherCreate.body?.id;
  check("admin adds teacher with riwaya and ijaza", tempTeacherCreate.status === 201 && Boolean(tempTeacherId), `${tempTeacherCreate.status} ${tempTeacherCreate.text.slice(0, 220)}`);
  r = await call("/api/teachers", admin.cookie, "PATCH", {
    id: tempTeacherId,
    full_name: "__P2_teacher__",
    qualifications: "ماجستير علوم قرآنية",
    riwaya: "حفص عن عاصم",
    ijaza: "إجازة معتمدة",
  });
  check("admin edits teacher qualification, riwaya and ijaza", r.status === 200 && (r.body?.data || {}).ijaza === "إجازة معتمدة" && (r.body?.data || {}).riwaya === "حفص عن عاصم", `${r.status} ${r.text.slice(0, 200)}`);
  r = await call(`/api/teachers?id=${tempTeacherId}`, admin.cookie);
  check("teacher profile returns circles and leaves collections", r.status === 200 && Array.isArray(r.body?.data?.circles) && Array.isArray(r.body?.data?.leaves) && r.body?.data?.ijaza === "إجازة معتمدة", `${r.status} ${r.text.slice(0, 160)}`);

  r = await call(`/api/teachers?id=${tempTeacherId}`, teacher1.cookie);
  check("teacher cannot read another teacher file", r.status === 403, r.status);
  r = await call("/api/teachers?id=1", teacher1.cookie);
  check("teacher reads own teacher file", r.status === 200, r.status);
  r = await call("/api/teachers", teacher1.cookie, "PATCH", { id: 1, riwaya: "تعديل" });
  check("teacher cannot edit teacher files", r.status === 403, r.status);

  r = await call("/api/students", student.cookie);
  const ownIds = (r.body?.data || []).map((row) => Number(row.id));
  check("student sees own file only in list", r.status === 200 && ownIds.length === 1 && ownIds[0] === 1, `${r.status} ${JSON.stringify(ownIds)}`);
  r = await call("/api/students?id=1", student.cookie);
  check(
    "student reads own full profile with related sections",
    r.status === 200 && Array.isArray(r.body?.data?.circles) && Array.isArray(r.body?.data?.guardians) && Array.isArray(r.body?.data?.transfers) && Array.isArray(r.body?.data?.documents),
    `${r.status} ${r.text.slice(0, 200)}`
  );
  r = await call(`/api/students?id=${tempStudentId}`, student.cookie);
  check("student cannot read another student file", [403, 404].includes(r.status), r.status);

  r = await call("/api/guardians?action=link-child", admin.cookie, "POST", { guardian_id: 1, student_id: 2, is_primary: false });
  check("admin links a second child to the guardian account", r.status === 201 || r.status === 200, `${r.status} ${r.text.slice(0, 200)}`);
  r = await call("/api/guardians", guardian.cookie);
  const guardianSelf = (r.body?.data || []).find((row) => Number(row.user_id) === 3) || (r.body?.data || [])[0];
  check("guardian file lists all children in one account", r.status === 200 && Number(guardianSelf?.children_count || (guardianSelf?.children || []).length) >= 2, `${r.status} ${r.text.slice(0, 260)}`);
  r = await call("/api/students", guardian.cookie);
  const childIds = (r.body?.data || []).map((row) => Number(row.id)).sort((a, b) => a - b);
  check("guardian sees children files", r.status === 200 && childIds.includes(1) && childIds.includes(2) && !childIds.includes(Number(tempStudentId)), `${r.status} ${JSON.stringify(childIds)}`);
  r = await call("/api/students?id=1", guardian.cookie);
  check("guardian reads a child profile", r.status === 200 && Number(r.body?.data?.id) === 1, r.status);
  r = await call(`/api/students?id=${tempStudentId}`, guardian.cookie);
  check("guardian cannot read a non-child file", [403, 404].includes(r.status), r.status);

  const tempGuardianCreate = await call("/api/guardians?action=create", admin.cookie, "POST", {
    full_name: "__P2_guardian__",
    phone: `${PHONE_PREFIX}00007`,
    relationship: "الأم",
    student_id: tempStudentId,
    is_primary: true,
  });
  check("admin creates guardian account and links child", tempGuardianCreate.status === 201 && Boolean(tempGuardianCreate.body?.data?.temporary_password) && Array.isArray(tempGuardianCreate.body?.data?.children), `${tempGuardianCreate.status} ${tempGuardianCreate.text.slice(0, 220)}`);

  r = await call("/api/students", teacher1.cookie);
  const teacherStudentIds = (r.body?.data || []).map((row) => Number(row.id));
  check("teacher sees only students of her circles", r.status === 200 && teacherStudentIds.includes(1) && !teacherStudentIds.includes(Number(tempStudentId)), `${r.status} ${JSON.stringify(teacherStudentIds)}`);
  r = await call(`/api/students?id=${tempStudentId}`, teacher1.cookie);
  check("teacher cannot read a student outside her circles", [403, 404].includes(r.status), r.status);

  for (const [label, path, method, body] of [
    ["students list", "/api/students", "GET"],
    ["student profile", "/api/students?id=1", "GET"],
    ["guardians", "/api/guardians", "GET"],
    ["admissions", "/api/admissions", "GET"],
    ["transfers", "/api/transfers", "GET"],
    ["uploads info", "/api/uploads?action=info", "GET"],
    ["uploads list", "/api/uploads?action=list", "GET"],
  ]) {
    r = await call(path, sponsor.cookie, method, body);
    check(`sponsor gets 403 on ${label}`, r.status === 403, r.status);
  }

  /* ---------- 4. unified transfer ---------- */

  const t1 = await call("/api/students", admin.cookie, "POST", { full_name: "__P2_transfer1__", phone: `${PHONE_PREFIX}00011` });
  const t2 = await call("/api/students", admin.cookie, "POST", { full_name: "__P2_transfer2__", phone: `${PHONE_PREFIX}00012` });
  const t3 = await call("/api/students", admin.cookie, "POST", { full_name: "__P2_transfer3__", phone: `${PHONE_PREFIX}00013` });
  const t4 = await call("/api/students", admin.cookie, "POST", { full_name: "__P2_transfer4__", phone: `${PHONE_PREFIX}00014` });
  const t1Id = t1.body?.data?.id || t1.body?.id;
  const t2Id = t2.body?.data?.id || t2.body?.id;
  const t3Id = t3.body?.data?.id || t3.body?.id;
  const t4Id = t4.body?.data?.id || t4.body?.id;
  check("temporary transfer students created", [t1Id, t2Id, t3Id, t4Id].every(Boolean), [t1.status, t2.status, t3.status, t4.status].join(","));

  // Enrollment fixtures use direct local SQL because the public enrollment API requires a paid subscription/entitlement.
  const enrollPair = (studentId, circleId) => `INSERT OR IGNORE INTO circle_enrollments (circle_id, student_id, start_date, status, joined_via, created_at, updated_at) VALUES (${Number(circleId)}, ${Number(studentId)}, '${today}', 'active', 'admin', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`;
  sql([
    enrollPair(t1Id, source.id),
    enrollPair(t2Id, source.id),
    enrollPair(t3Id, source.id),
    enrollPair(t3Id, conflictCircle.id),
    enrollPair(t4Id, source.id),
    enrollPair(2, fullCircle.id),
  ].join("; "));

  await call("/api/schedule-series", admin.cookie, "POST", {
    session_type: "group", title: "__P2_conflict_slot__", circle_id: conflictCircle.id, teacher_id: 2,
    recurrence_type: "weekly", weekdays: [1], start_date: "2026-12-01", start_time: "14:00", end_time: "15:00", status: "active",
  });
  await call("/api/schedule-series", admin.cookie, "POST", {
    session_type: "group", title: "__P2_target_slot__", circle_id: target.id, teacher_id: 1,
    recurrence_type: "weekly", weekdays: [1], start_date: "2026-12-01", start_time: "14:30", end_time: "15:30", status: "active",
  });

  r = await call(`/api/circles?id=${target.id}`, admin.cookie);
  check("circle detail includes students and schedule slots", r.status === 200 && Array.isArray(r.body?.data?.students) && Array.isArray(r.body?.data?.slots) && (r.body?.data?.slots || []).some((slot) => slot.title === "__P2_target_slot__"), `${r.status} ${r.text.slice(0, 220)}`);

  r = await call("/api/transfers", student.cookie, "POST", { student_id: t1Id, from_circle_id: source.id, to_circle_id: target.id, reason: "x", effective_date: "2026-12-21" });
  check("student cannot transfer", r.status === 403, r.status);
  r = await call("/api/transfers", guardian.cookie, "POST", { student_id: t1Id, from_circle_id: source.id, to_circle_id: target.id, reason: "x", effective_date: "2026-12-21" });
  check("guardian cannot transfer", r.status === 403, r.status);
  r = await call("/api/transfers", teacher1.cookie, "POST", { student_id: t1Id, from_circle_id: source.id, to_circle_id: target.id, reason: "x", effective_date: "2026-12-21" });
  check("teacher cannot transfer", r.status === 403, r.status);
  r = await call("/api/transfers", admin.cookie, "POST", { student_id: t1Id, from_circle_id: source.id, to_circle_id: target.id, effective_date: "2026-12-21" });
  check("transfer requires a reason", r.status === 400 && r.body?.error === "TRANSFER_REASON_REQUIRED", `${r.status} ${r.body?.error}`);
  r = await call("/api/transfers", admin.cookie, "POST", { student_id: t1Id, from_circle_id: source.id, to_circle_id: source.id, reason: "نفس الحلقة", effective_date: "2026-12-21" });
  check("transfer to same circle rejected", r.status === 400 && r.body?.error === "SAME_CIRCLE", `${r.status} ${r.body?.error}`);

  r = await call("/api/transfers", admin.cookie, "POST", {
    student_id: t1Id, from_circle_id: source.id, to_circle_id: target.id, reason: "تغيير المسار", effective_date: "2026-12-21",
  });
  check("admin unified transfer succeeds", r.status === 200 || r.status === 201, `${r.status} ${r.text.slice(0, 220)}`);
  r = await call("/api/transfers", admin.cookie);
  const transferList = r.body?.data || [];
  check("transfer history endpoint lists the transfer", r.status === 200 && transferList.some((row) => Number(row.student_id) === Number(t1Id) && Number(row.to_circle_id) === Number(target.id)), `${r.status} ${r.text.slice(0, 200)}`);
  r = await call(`/api/students?id=${t1Id}`, admin.cookie);
  const t1Profile = r.body?.data;
  check("student profile shows transfer history and new circle", r.status === 200 && (t1Profile?.transfers || []).some((row) => Number(row.to_circle_id) === Number(target.id)) && (t1Profile?.circles || []).some((circle) => Number(circle.id) === Number(target.id)), `${r.status} ${r.text.slice(0, 300)}`);
  r = await call(`/api/reports?type=student&student_id=${t1Id}`, admin.cookie);
  check("student report shows transfer history", r.status === 200 && (r.body?.report?.transfers || []).some((row) => Number(row.to_circle_id) === Number(target.id)), `${r.status} ${r.text.slice(0, 220)}`);

  // duplicate transfer on the same date: move t2 first, re-enroll her in source, then try again on the same date
  r = await call("/api/transfers", admin.cookie, "POST", {
    student_id: t2Id, from_circle_id: source.id, to_circle_id: conflictCircle.id, reason: "نقل أول", effective_date: "2026-12-22",
  });
  check("first transfer for duplicate-date setup succeeds", [200, 201].includes(r.status), `${r.status} ${r.text.slice(0, 180)}`);
  sql(`UPDATE circle_enrollments SET status = 'active', end_date = NULL WHERE circle_id = ${Number(source.id)} AND student_id = ${Number(t2Id)}`);
  r = await call("/api/transfers", admin.cookie, "POST", {
    student_id: t2Id, from_circle_id: source.id, to_circle_id: target.id, reason: "تكرار", effective_date: "2026-12-22",
  });
  check("duplicate transfer on same date is blocked", r.status === 409 && r.body?.error === "DUPLICATE_TRANSFER", `${r.status} ${r.body?.error} ${r.text.slice(0, 140)}`);

  r = await call("/api/transfers", admin.cookie, "POST", {
    student_id: t3Id, from_circle_id: source.id, to_circle_id: target.id, reason: "تعارض مواعيد", effective_date: "2026-12-23",
  });
  check("schedule conflict blocks transfer", r.status === 409 && r.body?.error === "SCHEDULE_CONFLICT" && Array.isArray(r.body?.conflicts), `${r.status} ${r.body?.error} ${r.text.slice(0, 160)}`);

  r = await call("/api/transfers", admin.cookie, "POST", {
    student_id: t4Id, from_circle_id: source.id, to_circle_id: fullCircle.id, reason: "الحلقة ممتلئة", effective_date: "2026-12-24",
  });
  check("full target circle blocks transfer", r.status === 409 && r.body?.error === "TARGET_CIRCLE_FULL", `${r.status} ${r.body?.error}`);

  /* ---------- 5. shared upload storage ---------- */

  r = await call("/api/uploads?action=info", admin.cookie);
  const info = r.body?.data || {};
  check(
    "upload info reports local default, 20MB limit and allowed types",
    r.status === 200 && info.provider === "local" && Number(info.max_bytes) === 20 * 1024 * 1024 && Array.isArray(info.allowed_types) && info.allowed_types.includes("application/pdf") && info.allowed_types.includes("image/png") && info.allowed_types.includes("image/webp") && info.allowed_types.includes("image/jpeg"),
    `${r.status} ${r.text.slice(0, 220)}`
  );

  const pdfBytes = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n__P2__");
  r = await call("/api/uploads", admin.cookie, "POST", {
    file_name: "__P2_test.pdf",
    mime_type: "application/pdf",
    content_base64: pdfBytes.toString("base64"),
    document_type: "student_document",
    student_id: tempStudentId,
    title: "__P2_upload__",
  });
  const uploadId = r.body?.data?.id;
  const uploadUrl = r.body?.data?.url;
  check("admin uploads PDF through local storage layer", r.status === 201 && Boolean(uploadId) && r.body?.data?.storage_type === "local", `${r.status} ${r.text.slice(0, 220)}`);

  if (uploadUrl) {
    const fileResponse = await fetch(`${BASE}${uploadUrl}`, { headers: { Cookie: admin.cookie } });
    const downloaded = Buffer.from(await fileResponse.arrayBuffer());
    check("uploaded file downloads with identical bytes", fileResponse.status === 200 && downloaded.equals(pdfBytes) && String(fileResponse.headers.get("content-type") || "").includes("application/pdf"), `${fileResponse.status} ${downloaded.length}`);
    const noAuth = await fetch(`${BASE}${uploadUrl}`);
    check("download requires authentication", [401, 403].includes(noAuth.status), noAuth.status);
    const sponsorFile = await fetch(`${BASE}${uploadUrl}`, { headers: { Cookie: sponsor.cookie } });
    check("sponsor cannot download uploads", sponsorFile.status === 403, sponsorFile.status);
  } else {
    check("uploaded file downloads with identical bytes", false, "no url");
    check("download requires authentication", false, "no url");
    check("sponsor cannot download uploads", false, "no url");
  }

  r = await call("/api/uploads?action=list", admin.cookie);
  check("uploads list includes the uploaded document", r.status === 200 && (r.body?.data || []).some((row) => Number(row.id) === Number(uploadId)), `${r.status} ${r.text.slice(0, 160)}`);
  r = await call("/api/uploads?action=list", student.cookie);
  check("student upload list excludes unrelated documents", r.status === 200 && !(r.body?.data || []).some((row) => Number(row.id) === Number(uploadId)), `${r.status}`);

  r = await call("/api/uploads", admin.cookie, "POST", {
    file_name: "__P2_bad.exe",
    mime_type: "application/x-msdownload",
    content_base64: Buffer.from("MZ bad").toString("base64"),
    document_type: "other",
    title: "__P2_bad__",
  });
  check("invalid file type is rejected", r.status === 400 && r.body?.error === "UNSUPPORTED_FILE_TYPE", `${r.status} ${r.body?.error}`);

  const large = Buffer.alloc(20 * 1024 * 1024 + 1, 0);
  r = await call("/api/uploads", admin.cookie, "POST", {
    file_name: "__P2_large.pdf",
    mime_type: "application/pdf",
    content_base64: large.toString("base64"),
    document_type: "other",
    title: "__P2_large__",
  });
  check("file over 20MB is rejected with 413", r.status === 413 && r.body?.error === "FILE_TOO_LARGE", `${r.status} ${r.text.slice(0, 160)}`);

  // student uploads only to own profile; other ids are forbidden
  const ownPdf = Buffer.from("%PDF-1.4\n__P2_OWN__\n%%EOF");
  r = await call("/api/uploads", student.cookie, "POST", {
    file_name: "__P2_own.pdf",
    mime_type: "application/pdf",
    content_base64: ownPdf.toString("base64"),
    document_type: "student_document",
    student_id: 1,
    title: "__P2_own_upload__",
  });
  check("student uploads a document to own profile", r.status === 201, `${r.status} ${r.text.slice(0, 200)}`);
  const ownUploadId = r.body?.data?.id;
  r = await call("/api/uploads", student.cookie, "POST", {
    file_name: "__P2_other.pdf",
    mime_type: "application/pdf",
    content_base64: ownPdf.toString("base64"),
    document_type: "student_document",
    student_id: tempStudentId,
  });
  check("student cannot upload for another student", r.status === 403, `${r.status} ${r.body?.error}`);

  // guardian uploads for a child, not for a non-child
  r = await call("/api/uploads", guardian.cookie, "POST", {
    file_name: "__P2_child.pdf",
    mime_type: "application/pdf",
    content_base64: ownPdf.toString("base64"),
    document_type: "student_document",
    student_id: 1,
    title: "__P2_child_upload__",
  });
  check("guardian uploads a document for a child", r.status === 201, `${r.status} ${r.text.slice(0, 200)}`);
  r = await call("/api/uploads", guardian.cookie, "POST", {
    file_name: "__P2_nonchild.pdf",
    mime_type: "application/pdf",
    content_base64: ownPdf.toString("base64"),
    document_type: "student_document",
    student_id: tempStudentId,
  });
  check("guardian cannot upload for a non-child", r.status === 403, `${r.status} ${r.body?.error}`);

  // teacher uploads for her own student only
  r = await call("/api/uploads", teacher1.cookie, "POST", {
    file_name: "__P2_teacher_own.pdf",
    mime_type: "application/pdf",
    content_base64: ownPdf.toString("base64"),
    document_type: "teacher_document",
    student_id: 1,
    title: "__P2_teacher_own__",
  });
  check("teacher uploads for a student in her circle", r.status === 201, `${r.status} ${r.text.slice(0, 200)}`);
  r = await call("/api/uploads", teacher1.cookie, "POST", {
    file_name: "__P2_teacher_other.pdf",
    mime_type: "application/pdf",
    content_base64: ownPdf.toString("base64"),
    document_type: "teacher_document",
    student_id: tempStudentId,
  });
  check("teacher cannot upload for a student outside her circles", r.status === 403, `${r.status} ${r.body?.error}`);

  // sponsor cannot upload at all
  r = await call("/api/uploads", sponsor.cookie, "POST", {
    file_name: "__P2_sponsor.pdf",
    mime_type: "application/pdf",
    content_base64: ownPdf.toString("base64"),
    document_type: "other",
  });
  check("sponsor cannot upload files", r.status === 403, r.status);

  // student sees own uploaded document in own profile
  if (ownUploadId) {
    r = await call("/api/students?id=1", student.cookie);
    check("student profile lists own uploaded document", r.status === 200 && (r.body?.data?.documents || []).some((row) => Number(row.id) === Number(ownUploadId)), `${r.status}`);
  } else {
    check("student profile lists own uploaded document", false, "no own upload id");
  }

  // converting a waitlist applicant without an existing user: notification count is zero but endpoint logs timestamp
  r = await call("/api/uploads?action=file&id=999999", admin.cookie);
  check("missing upload returns 404", r.status === 404, r.status);
} catch (error) {
  console.error("PHASE2_SMOKE_ERROR", error);
  fail += 1;
  failures.push(`fatal ${error?.message || error}`);
} finally {
  cleanup();
}

console.log(`\nPHASE2_SMOKE_RESULT pass=${pass} fail=${fail}`);
if (fail > 0) {
  console.log("FAILURES:", failures.join(" | "));
  process.exit(1);
}

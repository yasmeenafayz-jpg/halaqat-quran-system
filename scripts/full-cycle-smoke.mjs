// Full-cycle smoke test: public admission -> admin acceptance -> package &
// circle -> enrollment -> session & attendance -> recitation -> exam & grade
// -> wallet deposit / invoice / payment -> sponsorship & sponsor report ->
// supervisor assignment & notice -> student report / CSV exports -> headers.
// Runs against local wrangler on 8790 with local D1 only.
// Creates temporary __FC_ fixtures and removes them before and after.

import { execFileSync } from "node:child_process";
const DB_PATH = ".wrangler/state/v3/d1/miniflare-D1DatabaseObject/2d0542a2233b758c59bbebc1288e1be10f0a56488493fd83f0c7c23a7837d32f.sqlite";
import { hashPassword } from "../functions/api/_password.js";

const BASE = process.env.BASE || "http://127.0.0.1:8790";
const PREFIX = "__FC_";
const PHONE = "01066660001";
const GUARDIAN_PHONE = "01066660091";
const SUP_PHONE = "01066660002";
const SUP_PASSWORD = "FullCycle123";
const START_SQL = new Date().toISOString().slice(0, 19).replace("T", " ");
const TODAY = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

let pass = 0;
let fail = 0;
const failures = [];

function check(name, condition, extra = "") {
  if (condition) {
    pass += 1;
    console.log(`PASS ${name}`);
  } else {
    fail += 1;
    failures.push(`${name} ${String(extra).slice(0, 500)}`);
    console.log(`FAIL ${name} ${String(extra).slice(0, 500)}`);
  }
}

function sql(statement) {
  return execFileSync("python3", ["-c", `import sqlite3,sys; c=sqlite3.connect(${JSON.stringify(DB_PATH)}); c.executescript(sys.stdin.read()); c.commit()`], {
    input: statement,
    encoding: "utf8",
    stdio: ["pipe", "pipe", "pipe"],
  });
}

function sqlRows(statement) {
  const raw = execFileSync("python3", ["-c", `import sqlite3,sys,json; c=sqlite3.connect(${JSON.stringify(DB_PATH)}); cur=c.execute(sys.stdin.read()); print(json.dumps([dict(zip([d[0] for d in cur.description], r)) for r in cur.fetchall()]))`], {
    input: statement,
    encoding: "utf8",
    stdio: ["pipe", "pipe", "pipe"],
  });
  return JSON.parse(raw);
}

function sqlOne(statement) {
  return sqlRows(statement)[0] || null;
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
  const text = await response.text();
  let json = null;
  try { json = JSON.parse(text); } catch { json = null; }
  return { status: response.status, body: json, text, headers: response.headers };
}

function cleanup() {
  const students = `SELECT id FROM students WHERE phone = '${PHONE}' OR full_name LIKE '${PREFIX}%'`;
  const circles = `SELECT id FROM circles WHERE name LIKE '${PREFIX}%'`;
  const sponsors = `SELECT id FROM sponsorships WHERE title LIKE '${PREFIX}%'`;
  const users = `SELECT id FROM users WHERE phone IN ('${PHONE}','${SUP_PHONE}')`;
  const stmts = [
    `DELETE FROM notifications WHERE title LIKE '${PREFIX}%' OR dedupe_key LIKE 'supervisor_notice:%' AND title LIKE '${PREFIX}%'`,
    `DELETE FROM supervisor_notices WHERE supervisor_user_id IN (${users}) OR title LIKE '${PREFIX}%'`,
    `DELETE FROM supervisor_assignments WHERE supervisor_user_id IN (${users}) OR circle_id IN (${circles})`,
    `DELETE FROM sponsorship_beneficiaries WHERE sponsorship_id IN (${sponsors}) OR student_id IN (${students})`,
    `DELETE FROM sponsorship_payments WHERE sponsorship_id IN (${sponsors})`,
    `DELETE FROM sponsorship_renewals WHERE sponsorship_id IN (${sponsors})`,
    `DELETE FROM sponsorships WHERE title LIKE '${PREFIX}%'`,
    `DELETE FROM payments WHERE student_id IN (${students})`,
    `DELETE FROM invoices WHERE student_id IN (${students})`,
    `DELETE FROM wallet_transactions WHERE student_id IN (${students})`,
    `DELETE FROM student_wallets WHERE student_id IN (${students})`,
    `DELETE FROM attendance_excuses WHERE student_id IN (${students})`,
    `DELETE FROM attendance WHERE student_id IN (${students})`,
    `DELETE FROM recitation_records WHERE student_id IN (${students}) OR teacher_note LIKE '${PREFIX}%'`,
    `DELETE FROM test_attempt_questions WHERE attempt_id IN (SELECT id FROM test_attempts WHERE test_id IN (SELECT id FROM tests WHERE student_id IN (${students}) OR title LIKE '${PREFIX}%'))`,
    `DELETE FROM test_questions WHERE test_id IN (SELECT id FROM tests WHERE student_id IN (${students}) OR title LIKE '${PREFIX}%')`,
    `DELETE FROM tests WHERE student_id IN (${students}) OR title LIKE '${PREFIX}%'`,
    `DELETE FROM attendance_warnings WHERE student_id IN (${students})`,
    `DELETE FROM circle_enrollments WHERE student_id IN (${students}) OR circle_id IN (${circles})`,
    `DELETE FROM sessions WHERE notes LIKE '${PREFIX}%' OR circle_id IN (${circles})`,
    `DELETE FROM circles WHERE name LIKE '${PREFIX}%'`,
    `DELETE FROM packages WHERE name LIKE '${PREFIX}%'`,
    `DELETE FROM student_guardians WHERE student_id IN (${students}) OR guardian_id IN (SELECT id FROM guardians WHERE phone = '${GUARDIAN_PHONE}')`,
    `DELETE FROM guardians WHERE phone = '${GUARDIAN_PHONE}'`,
    `DELETE FROM students WHERE phone = '${PHONE}' OR full_name LIKE '${PREFIX}%'`,
    `DELETE FROM admission_applications WHERE phone = '${PHONE}' OR full_name LIKE '${PREFIX}%'`,
    `DELETE FROM auth_sessions WHERE user_id IN (${users})`,
    `DELETE FROM user_roles WHERE user_id IN (${users})`,
    `DELETE FROM users WHERE phone IN ('${PHONE}','${SUP_PHONE}')`,
    `DELETE FROM audit_logs WHERE created_at >= '${START_SQL}' AND action LIKE '__FC_%'`,
  ];
  for (const stmt of stmts) {
    try { sql(stmt); } catch (error) {
      console.log("CLEANUP_WARN", stmt.slice(0, 70), String(error?.stderr || error?.message || "").slice(0, 120));
    }
  }
}

let admin, owner, sponsor, teacher;
let appId = 0, studentId = 0, circleId = 0, sessionId = 0, sponsorshipId = 0, supUserId = 0;

try {
  cleanup();

  admin = await login("01000000000", "Admin12345");
  owner = await login("01022220000", "Owner12345");
  sponsor = await login("01033330001", "Sponsor12345");
  teacher = { cookie: "alawabin_session=t1token" };
  check("logins: admin/owner/sponsor/teacher", Boolean(admin.cookie && owner.cookie && sponsor.cookie && teacher.cookie));

  /* 1. Public admission -> admin acceptance -> student */
  let r = await call("/api/admissions", null, "POST", {
    full_name: `${PREFIX}طالبة الدورة`,
    phone: PHONE,
    guardian_full_name: `${PREFIX}ولي الأمر`,
    guardian_phone: GUARDIAN_PHONE,
    country: "مصر",
    track_type: "group",
    age: 12,
    referral_source: "website",
  });
  appId = Number(r.body?.data?.id || r.body?.id || 0);
  check("public admission application submitted", r.status === 201 && appId > 0, `${r.status} ${r.text.slice(0, 180)}`);

  r = await call(`/api/admissions?id=${appId}`, admin.cookie, "PATCH", { action: "convert" });
  studentId = Number(r.body?.data?.student_id || r.body?.student_id || 0);
  check("admin accepts and converts application to student", r.status === 200 && studentId > 0, `${r.status} ${r.text.slice(0, 220)}`);

  /* 2. Package, circle, enrollment fixture, session */
  r = await call("/api/packages", admin.cookie, "POST", {
    name: `${PREFIX}باقة`, package_type: "group", price: 200, sessions_per_month: 8, duration_minutes: 60, capacity: 10,
  });
  const packageId = Number(r.body?.id || r.body?.data?.id || 0);
  check("admin creates package", r.status === 201 && packageId > 0, `${r.status} ${r.text.slice(0, 160)}`);

  r = await call("/api/circles", admin.cookie, "POST", {
    name: `${PREFIX}حلقة`, circle_type: "group", package_id: packageId, teacher_id: 1, capacity: 5,
  });
  circleId = Number(r.body?.data?.id || r.body?.id || r.body?.circle?.id || 0);
  check("admin creates circle", r.status === 201 && circleId > 0, `${r.status} ${r.text.slice(0, 180)}`);

  sql(`INSERT INTO circle_enrollments (circle_id, student_id, start_date, status, joined_via) VALUES (${circleId}, ${studentId}, '${TODAY}', 'active', 'admin');
       INSERT INTO sessions (circle_id, teacher_id, session_type, session_date, start_time, end_time, status, notes) VALUES (${circleId}, 1, 'quran', '${TODAY}', '10:00', '11:00', 'scheduled', '${PREFIX}session__');`);
  sessionId = Number(sqlOne(`SELECT id FROM sessions WHERE notes = '${PREFIX}session__' ORDER BY id DESC LIMIT 1`)?.id || 0);
  check("student enrolled and session scheduled", sessionId > 0, sessionId);

  /* 3. Attendance, recitation, exam & grade */
  r = await call("/api/attendance", admin.cookie, "POST", { session_id: sessionId, student_id: studentId, status: "present" });
  check("attendance recorded", r.status === 201, `${r.status} ${r.text.slice(0, 180)}`);

  r = await call("/api/recitations", teacher.cookie, "POST", {
    student_id: studentId, recitation_type: "daily_wird", recitation_date: TODAY, from_page: 1, to_page: 2,
    grade: 90, error_count: 0, teacher_note: `${PREFIX}تسميع`,
  });
  check("teacher records recitation", r.status === 201, `${r.status} ${r.text.slice(0, 180)}`);

  r = await call("/api/exams", teacher.cookie, "POST", {
    student_id: studentId, title: `${PREFIX}اختبار`, test_type: "quran", max_score: 10, passing_percentage: 60,
    questions: [{ question_text: `${PREFIX}سؤال`, question_type: "short_answer", points: 10 }],
  });
  const examId = Number((r.body?.data?.[0] || r.body?.exam || r.body?.data)?.id || 0);
  check("teacher creates exam", r.status === 201 && examId > 0, `${r.status} ${r.text.slice(0, 200)}`);

  r = await call("/api/exams", teacher.cookie, "PATCH", { id: examId, score: 9 });
  check("teacher grades exam", r.status === 200 && r.body?.data?.result === "pass", `${r.status} ${r.text.slice(0, 180)}`);

  /* 4. Finance: deposit, invoice, payment */
  r = await call("/api/wallet", admin.cookie, "POST", { action: "deposit", student_id: studentId, amount: 500, method: "cash", reason: `${PREFIX}إيداع` });
  check("wallet deposit recorded", r.status === 201 || r.status === 200, `${r.status} ${r.text.slice(0, 180)}`);

  r = await call("/api/finance-center", admin.cookie, "POST", {
    action: "invoice", student_id: studentId, kind: "fee", amount: 100, description: `${PREFIX}فاتورة`, due_at: TODAY,
  });
  const invoiceId = Number(r.body?.invoice?.id || 0);
  check("invoice created with serial", r.status === 201 && invoiceId > 0 && /^AW-INV-/.test(r.body?.invoice?.invoice_number || ""), `${r.status} ${r.text.slice(0, 200)}`);

  r = await call("/api/finance-center", admin.cookie, "POST", { action: "pay-invoice", id: invoiceId, method: "cash" });
  check("invoice paid and receipt created", r.status === 200 && r.body?.invoice?.status === "paid", `${r.status} ${r.text.slice(0, 180)}`);

  /* 5. Sponsorship & sponsor-scoped impact report */
  sql(`INSERT INTO sponsorships (sponsor_user_id, sponsor_name, title, scope_type, target_student_id, total_amount, remaining_amount, currency, start_date, end_date, status, billing_type, created_by)
       SELECT id, full_name, '${PREFIX}كفالة', 'student', ${studentId}, 100, 100, 'EGP', '${TODAY}', '${TODAY}', 'active', 'monthly', 1
       FROM users WHERE phone = '01033330001' LIMIT 1;`);
  sponsorshipId = Number(sqlOne(`SELECT id FROM sponsorships WHERE title = '${PREFIX}كفالة' ORDER BY id DESC LIMIT 1`)?.id || 0);
  r = await call(`/api/finance-center?action=sponsor-report&sponsorship_id=${sponsorshipId}`, sponsor.cookie);
  check("sponsor reads impact report for her sponsorship", r.status === 200 && r.body?.scope === "sponsor", `${r.status} ${r.text.slice(0, 200)}`);

  /* 6. Supervisor role, assignment and circle notice */
  const supHash = await hashPassword(SUP_PASSWORD);
  sql(`INSERT INTO users (role, full_name, phone, password_hash, status) VALUES ('supervisor', '${PREFIX}مشرفة', '${SUP_PHONE}', '${supHash}', 'active');
       INSERT INTO user_roles (user_id, role, enabled) SELECT id, 'supervisor', 1 FROM users WHERE phone = '${SUP_PHONE}';`);
  supUserId = Number(sqlOne(`SELECT id FROM users WHERE phone = '${SUP_PHONE}'`)?.id || 0);
  r = await call("/api/supervisor", admin.cookie, "POST", { action: "grant-role", user_id: supUserId });
  check("admin grants supervisor role", r.status === 200 || r.status === 201, `${r.status} ${r.text.slice(0, 180)}`);

  r = await call("/api/supervisor", admin.cookie, "POST", { action: "assign-circle", supervisor_user_id: supUserId, circle_id: circleId });
  check("admin assigns circle to supervisor", r.status === 201, `${r.status} ${r.text.slice(0, 180)}`);

  const sup = await login(SUP_PHONE, SUP_PASSWORD);
  check("supervisor login works", sup.status === 200 && Boolean(sup.cookie), sup.status);
  r = await call("/api/supervisor", sup.cookie, "POST", {
    action: "notice", target_type: "circle", target_id: circleId, notice_type: "announcement",
    title: `${PREFIX}إعلان`, message: `${PREFIX}رسالة تجربة الدورة الكاملة`,
  });
  check("supervisor sends circle notice", r.status === 201, `${r.status} ${r.text.slice(0, 180)}`);

  /* 7. Reports, exports and security headers */
  r = await call(`/api/reports?type=student&student_id=${studentId}`, admin.cookie);
  check("student full report readable", r.status === 200 && Boolean(r.body?.data || r.body?.report), `${r.status} ${r.text.slice(0, 160)}`);

  r = await call("/api/reports?type=programs&format=csv", admin.cookie);
  check("programs report CSV downloads", r.status === 200 && String(r.headers.get("content-type") || "").includes("text/csv"), `${r.status}`);

  r = await call("/api/students?format=csv", admin.cookie);
  check("students CSV downloads", r.status === 200 && String(r.headers.get("content-type") || "").includes("text/csv"), `${r.status}`);

  r = await call("/api/audit-logs?format=csv&limit=5", admin.cookie);
  check("audit log CSV downloads", r.status === 200 && String(r.headers.get("content-type") || "").includes("text/csv"), `${r.status}`);

  const home = await fetch(`${BASE}/`);
  check("security headers present on app", Boolean(home.headers.get("content-security-policy")) && home.headers.get("x-content-type-options") === "nosniff", home.status);

  console.log(`\nFULL_CYCLE_RESULT ${pass}/${pass + fail} passed`);
  if (fail > 0) console.log("FAILURES:\n" + failures.join("\n"));
} catch (error) {
  fail += 1;
  console.log("FULL_CYCLE_FATAL", error?.stack || error);
} finally {
  try { cleanup(); } catch {}
}

process.exit(fail > 0 ? 1 : 0);

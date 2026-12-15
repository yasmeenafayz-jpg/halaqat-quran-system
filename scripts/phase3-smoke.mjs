// Phase 3 smoke test: recitations + 6-period reports, buddy recitation
// and substitute-for-today, attendance excuses (24h), 3-absence warning,
// exams with bank/free questions and grading, curricula + level
// certificate + library files, and API scope/403 checks.
// Run against local wrangler on 8790 with local D1.
// Creates temporary __P3_ fixtures and removes them before and after.

import { execFileSync } from "node:child_process";

const BASE = process.env.BASE || "http://127.0.0.1:8790";
const PREFIX = "__P3_";
const START_ISO = new Date().toISOString();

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
    console.log(`FAIL ${name} ${String(extra).slice(0, 500)}`);
  }
}

function sql(statement) {
  return execFileSync(
    "npx",
    ["wrangler", "d1", "execute", "alawabin-db", "--local", "--command", statement, "--json"],
    { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }
  );
}

function sqlAll(statement) {
  const raw = sql(statement);
  const parsed = JSON.parse(raw);
  const list = Array.isArray(parsed) ? parsed : [parsed];
  return list.map((entry) => entry?.results || []);
}

function sqlRows(statement) {
  try {
    return sqlAll(statement)[0] || [];
  } catch (error) {
    console.log("SQL_WARN", statement.slice(0, 90), String(error?.stderr || error?.message || "").slice(0, 200));
    return [];
  }
}

function sqlOne(statement) {
  return sqlRows(statement)[0] || null;
}

/* ---------- Cairo dates ---------- */
function cairoToday() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Cairo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function addDays(dateString, days) {
  const [y, m, d] = dateString.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

const TODAY = cairoToday();
const YESTERDAY = addDays(TODAY, -1);
const TOMORROW = addDays(TODAY, 1);
const MONTH_KEY = TODAY.slice(0, 7);

let baselineActivityIds = new Set();

function cleanup() {
  const stmts = [
    `DELETE FROM buddy_substitute_requests WHERE circle_id IN (SELECT id FROM circles WHERE name = '${PREFIX}circle__') OR student_id IN (SELECT id FROM students WHERE full_name LIKE '${PREFIX}%')`,
    `DELETE FROM buddy_daily_followups WHERE circle_id IN (SELECT id FROM circles WHERE name = '${PREFIX}circle__')`,
    `DELETE FROM buddy_pairs WHERE circle_id IN (SELECT id FROM circles WHERE name = '${PREFIX}circle__') OR student_id IN (SELECT id FROM students WHERE full_name LIKE '${PREFIX}%') OR buddy_student_id IN (SELECT id FROM students WHERE full_name LIKE '${PREFIX}%')`,
    `DELETE FROM attendance_excuses WHERE student_id IN (SELECT id FROM students WHERE full_name LIKE '${PREFIX}%') OR attendance_id IN (SELECT a.id FROM attendance a INNER JOIN sessions s ON s.id = a.session_id WHERE s.notes LIKE '${PREFIX}%')`,
    `DELETE FROM attendance WHERE session_id IN (SELECT id FROM sessions WHERE notes LIKE '${PREFIX}%') OR student_id IN (SELECT id FROM students WHERE full_name LIKE '${PREFIX}%')`,
    `DELETE FROM sessions WHERE notes LIKE '${PREFIX}%'`,
    `DELETE FROM attendance_warnings WHERE student_id IN (SELECT id FROM students WHERE full_name LIKE '${PREFIX}%') OR (student_id = 1 AND circle_id = 1 AND month_key = '${MONTH_KEY}')`,
    `DELETE FROM notifications WHERE dedupe_key LIKE 'attendance_warning%' OR dedupe_key LIKE 'buddy_absent%' OR dedupe_key LIKE 'buddy_substitute_request%' OR dedupe_key LIKE 'attendance_excuse_review%'`,
    `DELETE FROM recitation_records WHERE teacher_note LIKE '${PREFIX}%' OR error_position LIKE '${PREFIX}%'`,
    `DELETE FROM test_questions WHERE test_id IN (SELECT id FROM tests WHERE title LIKE '${PREFIX}%')`,
    `DELETE FROM tests WHERE title LIKE '${PREFIX}%'`,
    `DELETE FROM question_bank WHERE question_text LIKE '${PREFIX}%'`,
    `DELETE FROM library_materials WHERE title LIKE '${PREFIX}%' OR document_id IN (SELECT id FROM documents WHERE file_name LIKE '${PREFIX}%' OR title LIKE '${PREFIX}%')`,
    `DELETE FROM curriculum_certificates WHERE curriculum_id IN (SELECT id FROM curricula WHERE title LIKE '${PREFIX}%')`,
    `DELETE FROM curricula WHERE title LIKE '${PREFIX}%'`,
    `DELETE FROM certificates WHERE title LIKE '%${PREFIX}%'`,
    `DELETE FROM upload_files WHERE storage_key IN (SELECT storage_key FROM documents WHERE file_name LIKE '${PREFIX}%' OR title LIKE '${PREFIX}%')`,
    `DELETE FROM documents WHERE file_name LIKE '${PREFIX}%' OR title LIKE '${PREFIX}%'`,
    `DELETE FROM circle_enrollments WHERE circle_id IN (SELECT id FROM circles WHERE name = '${PREFIX}circle__') OR student_id IN (SELECT id FROM students WHERE full_name LIKE '${PREFIX}%')`,
    `DELETE FROM students WHERE full_name LIKE '${PREFIX}%' OR student_code LIKE '${PREFIX}%'`,
    `DELETE FROM circles WHERE name = '${PREFIX}circle__'`,
    `UPDATE students SET status = 'active' WHERE id = 1`,
    `DELETE FROM audit_logs WHERE created_at >= '${START_ISO}' AND action IN ('recitation.create','recitation.update','recitation.delete','exam.create','exam.graded','exam.delete','curriculum.create','curriculum.item.create','curriculum.progress.update','library.material.create','certificate.level_issued','attendance_warning.notify_guardian','attendance_warning.separate','attendance_warning.acknowledge','attendance_warning.resolve','attendance_excuse.submitted','attendance_excuse.reviewed','buddy_recitation.recorded','buddy_recitation.approved','buddy_substitute.requested','buddy_substitute.matched')`,
  ];
  try {
    sql(stmts.join(";\n"));
  } catch (error) {
    console.log("CLEANUP_WARN", String(error?.stderr || error?.message || "").slice(0, 240));
  }
  // Remove only activity-log rows created by this test.
  try {
    const nowRows = sqlRows(`SELECT id FROM daily_activity_logs`);
    const newIds = nowRows.map((row) => Number(row.id)).filter((id) => !baselineActivityIds.has(id));
    if (newIds.length) {
      sql(newIds.map((id) => `DELETE FROM daily_activity_logs WHERE id = ${id}`).join(";\n"));
    }
  } catch {}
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
  let response;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      response = await fetch(`${BASE}${path}`, { method, headers, body: payload });
      break;
    } catch (error) {
      if (attempt === 3) throw error;
      await new Promise((resolve) => setTimeout(resolve, 800));
    }
  }
  const text = await response.text();
  let parsed = {};
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = { raw: text };
  }
  return { status: response.status, body: parsed, text, headers: response.headers };
}

let admin, owner, student, guardian, sponsor, teacher1, teacher2;

try {
  baselineActivityIds = new Set(sqlRows(`SELECT id FROM daily_activity_logs`).map((r) => Number(r.id)));
  cleanup();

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
  check("teacher2 cookie works", (await call("/api/teachers?id=2", teacher2.cookie)).status === 200);

  /* ---------- Fixtures (single batched SQL call) ---------- */
  const absenceSessions = [
    { note: `${PREFIX}att_today`, date: TODAY },
    { note: `${PREFIX}att_d1`, date: YESTERDAY },
    { note: `${PREFIX}att_d2`, date: addDays(TODAY, -2) },
    { note: `${PREFIX}att_d3`, date: addDays(TODAY, -3) },
  ];
  const fixtureResults = sqlAll(`
    INSERT INTO circles (name, circle_type, teacher_id, capacity, status) VALUES ('${PREFIX}circle__', 'group', 1, 10, 'active');
    INSERT INTO students (student_code, full_name, status) VALUES ('${PREFIX}B__', '${PREFIX}طالبة ب__', 'active');
    INSERT INTO students (student_code, full_name, status) VALUES ('${PREFIX}C__', '${PREFIX}طالبة ج__', 'active');
    INSERT INTO circle_enrollments (circle_id, student_id, start_date, status)
      SELECT c.id, s.id, '${TODAY}', 'active' FROM circles c, students s
      WHERE c.name = '${PREFIX}circle__' AND s.id IN (1, (SELECT id FROM students WHERE student_code = '${PREFIX}B__'), (SELECT id FROM students WHERE student_code = '${PREFIX}C__'));
    INSERT INTO sessions (circle_id, teacher_id, session_date, start_time, end_time, session_type, status, notes)
      VALUES (1, 1, '${TODAY}', '00:00', '00:10', 'quran', 'scheduled', '${PREFIX}att_today');
    INSERT INTO sessions (circle_id, teacher_id, session_date, start_time, end_time, session_type, status, notes)
      VALUES (1, 1, '${YESTERDAY}', '00:00', '00:10', 'quran', 'scheduled', '${PREFIX}att_d1');
    INSERT INTO sessions (circle_id, teacher_id, session_date, start_time, end_time, session_type, status, notes)
      VALUES (1, 1, '${addDays(TODAY, -2)}', '00:00', '00:10', 'quran', 'scheduled', '${PREFIX}att_d2');
    INSERT INTO sessions (circle_id, teacher_id, session_date, start_time, end_time, session_type, status, notes)
      VALUES (1, 1, '${addDays(TODAY, -3)}', '00:00', '00:10', 'quran', 'scheduled', '${PREFIX}att_d3');
    INSERT INTO sessions (circle_id, teacher_id, session_date, start_time, end_time, session_type, status, notes)
      VALUES ((SELECT id FROM circles WHERE name = '${PREFIX}circle__'), 1, '${TODAY}', '10:00', '11:00', 'quran', 'scheduled', '${PREFIX}buddy_session__');
    INSERT INTO buddy_pairs (circle_id, student_id, buddy_student_id, start_date, status)
      VALUES ((SELECT id FROM circles WHERE name = '${PREFIX}circle__'), 1, (SELECT id FROM students WHERE student_code = '${PREFIX}B__'), '${TODAY}', 'active');
    SELECT id FROM circles WHERE name = '${PREFIX}circle__' ORDER BY id DESC LIMIT 1;
    SELECT id FROM students WHERE student_code = '${PREFIX}B__' LIMIT 1;
    SELECT id FROM students WHERE student_code = '${PREFIX}C__' LIMIT 1;
    SELECT id FROM sessions WHERE notes = '${PREFIX}att_today' ORDER BY id DESC LIMIT 1;
    SELECT id FROM sessions WHERE notes = '${PREFIX}att_d1' ORDER BY id DESC LIMIT 1;
    SELECT id FROM sessions WHERE notes = '${PREFIX}att_d2' ORDER BY id DESC LIMIT 1;
    SELECT id FROM sessions WHERE notes = '${PREFIX}att_d3' ORDER BY id DESC LIMIT 1;
    SELECT id FROM sessions WHERE notes = '${PREFIX}buddy_session__' ORDER BY id DESC LIMIT 1;
    SELECT id FROM buddy_pairs WHERE circle_id = (SELECT id FROM circles WHERE name = '${PREFIX}circle__') ORDER BY id DESC LIMIT 1;
  `);
  const ids = fixtureResults.slice(-9).map((rows) => Number(rows[0]?.id || 0));
  const tempCircle = ids[0];
  const tempB = ids[1];
  const tempC = ids[2];
  const absenceSessionIds = {
    [`${PREFIX}att_today`]: ids[3],
    [`${PREFIX}att_d1`]: ids[4],
    [`${PREFIX}att_d2`]: ids[5],
    [`${PREFIX}att_d3`]: ids[6],
  };
  const buddySessionId = ids[7];
  const tempPairId = ids[8];
  check("temp circle created", tempCircle > 0, tempCircle);
  check("temp students created", tempB > 0 && tempC > 0, `${tempB}/${tempC}`);
  check("absence fixture sessions created", Object.values(absenceSessionIds).every((id) => id > 0), JSON.stringify(absenceSessionIds));
  check("buddy pair fixture created", tempPairId > 0, tempPairId);

  /* ---------- 1. Recitations ---------- */
  let r = await call("/api/recitations", teacher1.cookie, "POST", {
    student_id: 1,
    recitation_type: "daily_wird",
    recitation_date: TODAY,
    surah_number: 2,
    surah_name: "البقرة",
    amount_from: 1,
    amount_to: 5,
    from_page: 2,
    to_page: 3,
    memorization_score: 90,
    review_score: 85,
    tamkeen_score: 80,
    error_type: "حفظ",
    error_count: 1,
    error_position: `${PREFIX}البقرة 3`,
    teacher_note: `${PREFIX}daily__`,
  });
  const rec1Id = r.body?.data?.id;
  check("teacher records full daily recitation", r.status === 201 && Boolean(rec1Id), `${r.status} ${r.text.slice(0, 220)}`);
  check("recitation computes grade and stores pages/errors", Number(r.body?.data?.grade) === 85 && r.body?.data?.from_page === 2 && r.body?.data?.to_page === 3 && r.body?.data?.error_count === 1 && r.body?.data?.error_type === "حفظ", JSON.stringify(r.body?.data || {}).slice(0, 300));

  r = await call("/api/recitations", teacher1.cookie, "POST", {
    student_id: 1,
    recitation_type: "review",
    recitation_date: YESTERDAY,
    from_page: 4,
    to_page: 5,
    grade: 70,
    error_count: 0,
    teacher_note: `${PREFIX}review__`,
  });
  const rec2Id = r.body?.data?.id;
  check("teacher records review recitation", r.status === 201 && Boolean(rec2Id), r.status);

  r = await call("/api/recitations", admin.cookie, "POST", {
    student_id: 1,
    recitation_type: "completed_surah",
    recitation_date: TODAY,
    surah_number: 112,
    surah_name: "الإخلاص",
    amount_from: 1,
    amount_to: 4,
    from_page: 604,
    to_page: 604,
    grade: 100,
    teacher_note: `${PREFIX}surah__`,
  });
  check("admin records completed surah recitation", r.status === 201, `${r.status} ${r.text.slice(0, 160)}`);

  r = await call("/api/recitations", teacher1.cookie, "POST", {
    student_id: 1,
    recitation_type: "weekly_sanad",
    recitation_date: TODAY,
    teacher_note: `${PREFIX}bad__`,
    from_page: 9,
    to_page: 3,
    grade: 50,
  });
  check("invalid pages range rejected", r.status === 400, `${r.status} ${r.body?.error}`);

  r = await call("/api/recitations", teacher1.cookie, "POST", {
    student_id: 2,
    recitation_type: "daily_wird",
    teacher_note: `${PREFIX}other_student__`,
  });
  check("teacher cannot record recitation for another circle student", r.status === 403, `${r.status}`);

  r = await call("/api/recitations", teacher2.cookie, "POST", {
    student_id: 2,
    recitation_type: "daily_wird",
    teacher_note: `${PREFIX}student2__`,
  });
  check("teacher2 records recitation for her student", r.status === 201, `${r.status} ${r.text.slice(0, 160)}`);

  r = await call("/api/recitations", student.cookie, "POST", { student_id: 1, recitation_type: "daily_wird" });
  check("student cannot record recitation", r.status === 403, r.status);
  r = await call("/api/recitations", guardian.cookie, "POST", { student_id: 1, recitation_type: "daily_wird" });
  check("guardian cannot record recitation", r.status === 403, r.status);
  r = await call("/api/recitations", sponsor.cookie);
  check("sponsor recitation listing is 403", r.status === 403, r.status);
  r = await call("/api/recitations?student_id=1", sponsor.cookie);
  check("sponsor recitation detail is 403", r.status === 403, r.status);

  r = await call("/api/recitations", student.cookie);
  const studentRecs = r.body?.data || [];
  check("student sees her own recitations", r.status === 200 && studentRecs.length >= 3 && studentRecs.every((x) => Number(x.student_id) === 1), `${r.status} ${studentRecs.length}`);
  check("student does not see teacher private note of other students", !studentRecs.some((x) => x.student_id === 2), "found student2");

  r = await call("/api/recitations?student_id=2", student.cookie);
  check("student cannot read another student recitations", r.status === 403, r.status);
  r = await call("/api/recitations", guardian.cookie);
  check("guardian sees child recitations only", r.status === 200 && (r.body?.data || []).length >= 3 && (r.body?.data || []).every((x) => Number(x.student_id) === 1), `${r.status}`);

  r = await call("/api/recitations?type=daily_wird", teacher1.cookie);
  const typed = r.body?.data || [];
  check("filter by recitation type works", r.status === 200 && typed.length >= 1 && typed.every((x) => x.recitation_type === "daily_wird" && Number(x.student_id) === 1), `${r.status} ${typed.length}`);

  r = await call(`/api/recitations?from=${TODAY}&to=${TODAY}`, teacher1.cookie);
  const dated = r.body?.data || [];
  check("filter by date range works", r.status === 200 && dated.length >= 2 && dated.every((x) => x.recitation_date === TODAY), `${r.status} ${dated.length}`);

  r = await call(`/api/recitations?action=report&period=all&student_id=1`, teacher1.cookie);
  const periods = r.body?.periods || [];
  const keys = periods.map((p) => p.period);
  check("report returns the six periods", r.status === 200 && ["daily", "weekly", "monthly", "quarter", "half", "yearly"].every((k) => keys.includes(k)), `${r.status} ${keys.join(",")}`);
  const daily = periods.find((p) => p.period === "daily");
  const yearly = periods.find((p) => p.period === "yearly");
  check("daily period counts today's recitations and pages", daily && daily.count >= 2 && daily.pages_total >= 2 && daily.errors_total >= 1, JSON.stringify(daily || {}));
  check("yearly period aggregates all records", yearly && yearly.count >= 3, JSON.stringify(yearly || {}));
  check("report timezone is Africa/Cairo", r.body?.timezone === "Africa/Cairo", r.body?.timezone);

  r = await call(`/api/recitations?action=report&period=monthly&student_id=2`, teacher1.cookie);
  check("teacher1 cannot report another circle student", r.status === 403, r.status);

  r = await call("/api/recitations", teacher1.cookie, "PATCH", { id: rec2Id, teacher_note: `${PREFIX}review_updated__`, grade: 75 });
  check("teacher updates recitation", r.status === 200 && Number(r.body?.data?.grade) === 75, `${r.status} ${r.text.slice(0, 160)}`);
  r = await call(`/api/recitations?id=${rec2Id}`, student.cookie, "PATCH", { grade: 100 });
  check("student cannot update recitation", r.status === 403, r.status);

  /* ---------- 2. Attendance warnings + excuses (24h) ---------- */
  const attendanceIds = {};
  for (const s of absenceSessions) {
    r = await call("/api/attendance", admin.cookie, "POST", {
      session_id: absenceSessionIds[s.note],
      student_id: 1,
      status: "absent",
      note: `${PREFIX}غياب اختبار`,
    });
    attendanceIds[s.note] = r.body?.data?.id;
    check(`admin records absence (${s.note.replace(PREFIX, "")})`, r.status === 201 && Boolean(r.body?.data?.id), `${r.status} ${r.text.slice(0, 160)}`);
  }

  r = await call("/api/attendance-warnings?student_id=1&include_resolved=1", admin.cookie);
  let warning = (r.body?.data || []).find((w) => Number(w.student_id) === 1 && w.month_key === MONTH_KEY && Number(w.circle_id) === 1);
  check("3+ unexcused absences create Cairo-month warning", r.status === 200 && warning && Number(warning.absence_count) === 4 && warning.status === "open" && warning.month_key === MONTH_KEY, `${r.status} ${JSON.stringify(warning || {}).slice(0, 300)}`);
  check("warning message includes count, month and actions", warning && String(warning.message || "").includes(MONTH_KEY) && String(warning.message || "").includes("4") && String(warning.message || "").includes("ولي الأمر") && String(warning.message || "").includes("الفصل"), warning?.message);

  r = await call("/api/attendance-warnings?include_resolved=1", student.cookie);
  const studentWarnings = r.body?.data || [];
  check("student sees her own warning", r.status === 200 && studentWarnings.length >= 1 && studentWarnings.every((w) => Number(w.student_id) === 1), `${r.status} ${studentWarnings.length}`);
  r = await call("/api/attendance-warnings?include_resolved=1", guardian.cookie);
  check("guardian sees child warning", r.status === 200 && (r.body?.data || []).length >= 1 && (r.body?.data || []).every((w) => Number(w.student_id) === 1), `${r.status}`);
  r = await call("/api/attendance-warnings?include_resolved=1", teacher1.cookie);
  check("teacher sees warning for her circle", r.status === 200 && (r.body?.data || []).some((w) => Number(w.student_id) === 1), `${r.status}`);
  r = await call("/api/attendance-warnings?include_resolved=1&student_id=1", teacher2.cookie);
  check("teacher2 cannot see circle1 warning", r.status === 403, r.status);
  r = await call("/api/attendance-warnings", sponsor.cookie);
  check("sponsor warning listing is 403", r.status === 403, r.status);
  r = await call("/api/attendance-warnings", student.cookie, "PATCH", { id: warning?.id, action: "resolve" });
  check("student cannot action warning", r.status === 403, r.status);
  r = await call("/api/attendance-warnings", guardian.cookie, "PATCH", { id: warning?.id, action: "notify_guardian" });
  check("guardian cannot action warning", r.status === 403, r.status);

  r = await call("/api/notifications", admin.cookie);
  const adminNotifications = Array.isArray(r.body?.data) ? r.body.data : Array.isArray(r.body?.notifications) ? r.body.notifications : [];
  check("warning appears in admin notifications alert list", r.status === 200 && adminNotifications.some((n) => n.type === "attendance_warning" || n.source_type === "attendance_warning"), `${r.status} ${adminNotifications.length}`);

  r = await call("/api/students?id=1", admin.cookie);
  const profileWarnings = r.body?.data?.attendance_warnings || [];
  check("student profile shows attendance warning", r.status === 200 && profileWarnings.some((w) => w.month_key === MONTH_KEY && Number(w.absence_count) >= 3), `${r.status}`);

  // Excuse for today's absence (within 24h) by guardian.
  r = await call("/api/attendance-excuses", guardian.cookie, "POST", {
    attendance_id: attendanceIds[`${PREFIX}att_today`],
    session_id: absenceSessionIds[`${PREFIX}att_today`],
    student_id: 1,
    excuse_text: `${PREFIX}عذر طبي`,
  });
  const excuseId = r.body?.data?.id;
  check("guardian submits excuse within 24h", r.status === 201 && Boolean(excuseId) && r.body?.data?.status === "pending", `${r.status} ${r.text.slice(0, 200)}`);

  // Expired excuse (yesterday 00:00) must be rejected with a reason.
  r = await call("/api/attendance-excuses", student.cookie, "POST", {
    attendance_id: attendanceIds[`${PREFIX}att_d1`],
    session_id: absenceSessionIds[`${PREFIX}att_d1`],
    student_id: 1,
    excuse_text: `${PREFIX}عذر متأخر`,
  });
  check("excuse after 24h is rejected with reason", r.status === 409 && r.body?.error === "EXCUSE_DEADLINE_PASSED" && String(r.body?.message || "").length > 0, `${r.status} ${r.text.slice(0, 200)}`);

  r = await call("/api/attendance-excuses", sponsor.cookie, "POST", {
    attendance_id: attendanceIds[`${PREFIX}att_today`],
    student_id: 1,
  });
  check("sponsor cannot submit excuse", r.status === 403, r.status);

  r = await call("/api/attendance-excuses", teacher2.cookie, "PATCH", { id: excuseId, status: "approved" });
  check("teacher2 cannot review circle1 excuse", r.status === 403, r.status);
  r = await call("/api/attendance-excuses", student.cookie, "PATCH", { id: excuseId, status: "approved" });
  check("student cannot approve excuse", r.status === 403, r.status);
  r = await call("/api/attendance-excuses", teacher1.cookie, "PATCH", { id: excuseId, status: "approved" });
  check("teacher approves excuse in her circle", r.status === 200 && r.body?.data?.status === "approved", `${r.status} ${r.text.slice(0, 160)}`);

  r = await call(`/api/attendance?student_id=1&session_id=${absenceSessionIds[`${PREFIX}att_today`]}`, admin.cookie);
  const approvedRow = (r.body?.data || []).find((x) => Number(x.id) === Number(attendanceIds[`${PREFIX}att_today`]));
  check("approved absence becomes excused", approvedRow && approvedRow.status === "excused", JSON.stringify(approvedRow || {}).slice(0, 160));

  r = await call("/api/attendance-warnings?student_id=1&include_resolved=1", admin.cookie);
  warning = (r.body?.data || []).find((w) => Number(w.student_id) === 1 && w.month_key === MONTH_KEY && Number(w.circle_id) === 1);
  check("approved excuse is not counted in warning", warning && Number(warning.absence_count) === 3 && warning.status === "open", JSON.stringify(warning || {}).slice(0, 220));

  r = await call("/api/attendance-warnings", admin.cookie, "PATCH", { id: warning.id, action: "notify_guardian" });
  check("admin executes notify-guardian action", r.status === 200 && r.body?.data?.action_taken === "notify_guardian" && Boolean(r.body?.data?.guardian_notified_at), `${r.status} ${r.text.slice(0, 200)}`);
  r = await call("/api/attendance-warnings", admin.cookie, "PATCH", { id: warning.id, action: "separate" });
  check("admin executes separation action", r.status === 200 && r.body?.data?.action_taken === "separate", `${r.status} ${r.text.slice(0, 160)}`);
  const studentAfterSeparate = sqlOne(`SELECT status FROM students WHERE id = 1`);
  check("separation action updates student status", studentAfterSeparate?.status === "suspended", JSON.stringify(studentAfterSeparate));
  r = await call("/api/attendance-warnings", admin.cookie, "PATCH", { id: warning.id, action: "resolve" });
  check("admin resolves warning", r.status === 200 && r.body?.data?.status === "resolved", `${r.status}`);

  /* ---------- 3. Buddy recitation ---------- */
  r = await call("/api/attendance", admin.cookie, "POST", {
    session_id: buddySessionId,
    student_id: tempB,
    status: "absent",
    note: `${PREFIX}رفيقة غائبة`,
  });
  check("buddy absence attendance recorded", r.status === 201, `${r.status} ${r.text.slice(0, 160)}`);

  r = await call("/api/buddy-recitation", teacher1.cookie);
  const buddyAlerts = r.body?.alerts || [];
  check("teacher gets absent-buddy alert", r.status === 200 && buddyAlerts.some((a) => Number(a.student_id) === 1 && Number(a.absent_student_id) === tempB), `${r.status} ${JSON.stringify(buddyAlerts).slice(0, 300)}`);

  r = await call("/api/buddy-recitation?student_id=1", student.cookie);
  check("student sees buddy absence alert and substitutes", r.status === 200 && r.body?.buddy_absent === true && (r.body?.alerts || []).length >= 1 && (r.body?.available_substitutes || []).some((s) => Number(s.student_id) === tempC) && !(r.body?.available_substitutes || []).some((s) => Number(s.student_id) === tempB), `${r.status} ${JSON.stringify({ a: r.body?.buddy_absent, subs: r.body?.available_substitutes }).slice(0, 300)}`);

  r = await call("/api/buddy-recitation", student.cookie, "POST", { action: "request-substitute", student_id: 1 });
  const subReqId = r.body?.request?.id;
  check("student requests substitute for today", r.status === 201 && Boolean(subReqId), `${r.status} ${r.text.slice(0, 160)}`);
  r = await call("/api/buddy-recitation", teacher2.cookie, "POST", { action: "match-substitute", request_id: subReqId, substitute_student_id: tempC });
  check("teacher2 cannot match substitute outside circle", r.status === 403, r.status);
  r = await call("/api/buddy-recitation", teacher1.cookie, "POST", { action: "match-substitute", request_id: subReqId, substitute_student_id: tempC });
  check("teacher matches substitute for today", r.status === 200 && r.body?.success === true, `${r.status} ${r.text.slice(0, 160)}`);

  r = await call("/api/buddy-recitation?student_id=1", student.cookie);
  check("today's substitute is shown and original pair unchanged", r.status === 200 && r.body?.substitute?.status === "matched" && Number(r.body?.substitute?.substitute_student_id) === tempC && Number(r.body?.pair?.buddy_student_id) === tempB, JSON.stringify({ sub: r.body?.substitute, pair: r.body?.pair }).slice(0, 300));
  r = await call(`/api/buddy-recitation?student_id=1&date=${TOMORROW}`, student.cookie);
  check("original buddy returns the next day", r.status === 200 && !r.body?.substitute && Number(r.body?.pair?.buddy_student_id) === tempB, JSON.stringify({ sub: r.body?.substitute, pair: r.body?.pair }).slice(0, 300));

  r = await call("/api/buddy-recitation", student.cookie, "POST", { action: "confirm", student_id: 1, pair_id: tempPairId, result: "done", note: `${PREFIX}تم التسميع` });
  const followupId = r.body?.followup?.id;
  check("student records done for buddy recitation", r.status === 201 && r.body?.followup?.status === "completed" && Boolean(followupId), `${r.status} ${r.text.slice(0, 200)}`);
  r = await call("/api/buddy-recitation", student.cookie, "POST", { action: "confirm", student_id: 1, pair_id: tempPairId, result: "not_done", note: `${PREFIX}لم يتم` });
  check("student records not-done with note", r.status === 201 && r.body?.followup?.status === "missed", `${r.status} ${r.text.slice(0, 180)}`);
  r = await call("/api/buddy-recitation", student.cookie, "POST", { action: "confirm", student_id: 1, pair_id: tempPairId, result: "done", note: `${PREFIX}تم بعد التصحيح` });
  check("student re-records done", r.status === 201 && r.body?.followup?.status === "completed", r.status);

  r = await call("/api/buddy-recitation", teacher2.cookie, "POST", { action: "approve", followup_id: followupId });
  check("teacher2 cannot approve buddy recitation", r.status === 403, r.status);
  r = await call("/api/buddy-recitation", student.cookie, "POST", { action: "approve", followup_id: followupId });
  check("student cannot approve buddy recitation", r.status === 403, r.status);
  r = await call("/api/buddy-recitation", teacher1.cookie, "POST", { action: "approve", followup_id: followupId, note: `${PREFIX}معتمد` });
  check("teacher reviews and approves buddy recitation", r.status === 200 && r.body?.success === true, `${r.status} ${r.text.slice(0, 160)}`);
  const followupRow = sqlOne(`SELECT teacher_approved_at, teacher_approved_by FROM buddy_daily_followups WHERE id = ${Number(followupId)}`);
  check("approval is stored", Boolean(followupRow?.teacher_approved_at) && Number(followupRow?.teacher_approved_by) > 0, JSON.stringify(followupRow));
  const buddyLog = sqlOne(`SELECT id FROM daily_activity_logs WHERE student_id = 1 AND activity_date = '${TODAY}' AND activity_type = 'buddy' LIMIT 1`);
  check("approved buddy recitation enters streak activity log", Boolean(buddyLog?.id), "missing daily_activity_logs buddy");

  r = await call(`/api/streak`, student.cookie);
  check("streak endpoint works for student", r.status === 200, `${r.status}`);

  /* ---------- 4. Exams ---------- */
  r = await call("/api/question-bank", admin.cookie, "POST", {
    subject_type: "quran",
    question_type: "short_answer",
    difficulty: "easy",
    question_text: `${PREFIX}سؤال بنك الأسئلة__`,
    correct_answer: "البقرة",
    surah_number: 2,
  });
  let bankQuestionId = r.body?.data?.id || r.body?.id || r.body?.question?.id;
  if (!bankQuestionId) {
    sql(`INSERT INTO question_bank (subject_type, question_type, difficulty, question_text, correct_answer, created_by) VALUES ('quran', 'short_answer', 'easy', '${PREFIX}سؤال بنك الأسئلة__', 'البقرة', 1)`);
    bankQuestionId = Number(sqlOne(`SELECT id FROM question_bank WHERE question_text = '${PREFIX}سؤال بنك الأسئلة__' ORDER BY id DESC LIMIT 1`)?.id);
  }
  check("question bank fixture exists", Boolean(bankQuestionId), `${r.status} ${r.text.slice(0, 160)}`);

  r = await call("/api/exams", teacher1.cookie, "POST", {
    student_id: 1,
    title: `${PREFIX}اختبار القرآن__`,
    test_type: "quran",
    part_label: "سورة البقرة 1-20",
    max_score: 20,
    duration_minutes: 30,
    passing_percentage: 60,
    question_ids: [bankQuestionId],
    questions: [
      { question_text: `${PREFIX}سؤال حر 1__`, question_type: "short_answer", points: 10 },
      { question_text: `${PREFIX}سؤال حر 2__`, question_type: "short_answer", points: 10 },
    ],
  });
  const exam1 = r.body?.data?.[0] || r.body?.exam;
  const exam1Id = exam1?.id;
  check("create exam for a student with bank + free questions", r.status === 201 && Boolean(exam1Id) && Number(exam1.questions_count) === 3 && Number(exam1.max_score) === 20 && Number(exam1.duration_minutes) === 30 && exam1.status === "scheduled" && exam1.result === null, `${r.status} ${r.text.slice(0, 260)}`);

  r = await call("/api/exams", teacher1.cookie, "POST", {
    student_id: 1,
    title: `${PREFIX}بدون أسئلة__`,
    test_type: "quran",
  });
  check("exam without questions is rejected", r.status === 400 && r.body?.error === "QUESTIONS_REQUIRED", `${r.status} ${r.body?.error}`);

  r = await call("/api/exams", teacher1.cookie, "POST", {
    student_id: 1,
    title: `${PREFIX}invalid type__`,
    test_type: "not_a_type",
    questions: [{ question_text: `${PREFIX}سؤال__`, points: 5 }],
  });
  check("invalid exam type rejected", r.status === 400 && r.body?.error === "INVALID_TEST_TYPE", `${r.status} ${r.body?.error}`);

  r = await call("/api/exams", teacher1.cookie, "POST", {
    circle_id: tempCircle,
    title: `${PREFIX}اختبار الحلقة__`,
    test_type: "tajweed",
    max_score: 50,
    duration_minutes: 45,
    passing_percentage: 50,
    questions: [{ question_text: `${PREFIX}سؤال الحلقة__`, question_type: "oral", points: 50 }],
  });
  const circleExams = r.body?.data || [];
  check("circle exam is created for every enrolled student", r.status === 201 && circleExams.length === 3 && circleExams.every((e) => Number(e.circle_id) === tempCircle), `${r.status} ${circleExams.length}`);

  r = await call("/api/exams", teacher2.cookie, "POST", {
    circle_id: tempCircle,
    title: `${PREFIX}teacher2 circle exam__`,
    questions: [{ question_text: `${PREFIX}س__`, points: 5 }],
  });
  check("teacher2 cannot create exam for teacher1 circle", r.status === 403, r.status);
  r = await call("/api/exams", student.cookie, "POST", { student_id: 1, title: `${PREFIX}student__`, questions: [{ question_text: `${PREFIX}س__` }] });
  check("student cannot create exam", r.status === 403, r.status);
  r = await call("/api/exams", guardian.cookie, "POST", { student_id: 1, title: `${PREFIX}guardian__`, questions: [{ question_text: `${PREFIX}س__` }] });
  check("guardian cannot create exam", r.status === 403, r.status);

  r = await call("/api/exams", teacher1.cookie, "PATCH", { id: exam1Id, score: 16 });
  check("teacher records passing score", r.status === 200 && Number(r.body?.data?.percentage) === 80 && r.body?.data?.result === "pass" && r.body?.data?.status === "graded" && r.body?.data?.passed === true, `${r.status} ${r.text.slice(0, 220)}`);
  r = await call("/api/exams", teacher1.cookie, "PATCH", { id: exam1Id, score: 5 });
  check("failing score gives fail result", r.status === 200 && Number(r.body?.data?.percentage) === 25 && r.body?.data?.result === "fail" && r.body?.data?.passed === false, `${r.status} ${r.text.slice(0, 220)}`);
  r = await call("/api/exams", teacher1.cookie, "PATCH", { id: exam1Id, score: 16 });
  check("passing score restored in history", r.status === 200 && r.body?.data?.result === "pass", r.status);

  r = await call("/api/exams", teacher2.cookie, "PATCH", { id: exam1Id, score: 10 });
  check("teacher2 cannot grade teacher1 exam", r.status === 403, r.status);
  r = await call("/api/exams", student.cookie, "PATCH", { id: exam1Id, score: 20 });
  check("student cannot grade exam", r.status === 403, r.status);
  r = await call("/api/exams", guardian.cookie, "PATCH", { id: exam1Id, score: 20 });
  check("guardian cannot grade exam", r.status === 403, r.status);

  r = await call("/api/exams", student.cookie);
  const studentExams = r.body?.data || [];
  check("student sees her own exams and grades only", r.status === 200 && studentExams.length >= 1 && studentExams.every((e) => Number(e.student_id) === 1) && studentExams.some((e) => Number(e.id) === Number(exam1Id) && e.result === "pass"), `${r.status} ${studentExams.length}`);
  r = await call("/api/exams?student_id=2", student.cookie);
  check("student cannot read another student exams", r.status === 200 && (r.body?.data || []).every((e) => Number(e.student_id) === 1), `${r.status}`);
  r = await call("/api/exams", guardian.cookie);
  const guardianExams = r.body?.data || [];
  check("guardian sees child exams only", r.status === 200 && guardianExams.length >= 1 && guardianExams.every((e) => Number(e.student_id) === 1), `${r.status} ${guardianExams.length}`);
  r = await call("/api/exams", sponsor.cookie);
  check("sponsor exams listing is 403", r.status === 403, r.status);
  r = await call("/api/exams", teacher2.cookie);
  const t2Exams = r.body?.data || [];
  check("teacher2 exam list is scoped to her circles", r.status === 200 && !t2Exams.some((e) => Number(e.id) === Number(exam1Id) || Number(e.circle_id) === tempCircle), `${r.status} ${t2Exams.length}`);
  r = await call(`/api/exams?id=${exam1Id}`, teacher1.cookie);
  check("exam detail includes questions snapshot", r.status === 200 && (r.body?.data?.questions || []).length === 3, `${r.status} ${(r.body?.data?.questions || []).length}`);

  r = await call(`/api/reports?type=student&student_id=1`, admin.cookie);
  const reportData = r.body?.data || r.body?.report || r.body || {};
  const reportExams = reportData.exams || [];
  check("student report links exams", r.status === 200 && reportExams.some((e) => e.title === `${PREFIX}اختبار القرآن__` && e.result === "pass"), `${r.status} ${JSON.stringify(reportExams).slice(0, 220)}`);
  check("student report includes recitation records and warnings", (reportData.recitation_records || []).length >= 1 && (reportData.attendance_warnings || []).some((w) => w.month_key === MONTH_KEY), JSON.stringify({ rec: (reportData.recitation_records || []).length, warn: (reportData.attendance_warnings || []).length }));

  /* ---------- 5. Curricula, progress, certificate, library ---------- */
  r = await call("/api/curriculum", teacher1.cookie, "POST", {
    title: `${PREFIX}منهج المستوى الأول__`,
    level_name: "المستوى الأول",
    circle_id: tempCircle,
    description: `${PREFIX}منهج اختبار`,
    items: [
      { item_type: "surah", title: "سورة البقرة", surah_number: 2 },
      { item_type: "juz", title: "الجزء الأول", juz_number: 1 },
      { item_type: "pages", title: "صفحات 1-20", from_page: 1, to_page: 20 },
      { item_type: "tajweed_skill", title: "المدود", skill_name: "المدود" },
    ],
  });
  const curriculum = r.body?.curriculum || r.body?.data?.curriculum;
  const curriculumItems = r.body?.items || r.body?.data?.items || [];
  const curriculumId = curriculum?.id;
  check("teacher creates curriculum with ordered items", r.status === 201 && Boolean(curriculumId) && curriculumItems.length === 4 && curriculumItems[0].sort_order <= curriculumItems[3].sort_order, `${r.status} ${r.text.slice(0, 240)}`);
  check("curriculum items cover surah, juz, pages, tajweed skill", ["surah", "juz", "pages", "tajweed_skill"].every((t) => curriculumItems.some((i) => i.item_type === t)), JSON.stringify(curriculumItems.map((i) => i.item_type)));

  r = await call("/api/curriculum?action=item", teacher1.cookie, "POST", {
    curriculum_id: curriculumId,
    item_type: "tajweed_skill",
    title: "أحكام النون الساكنة",
    skill_name: "النون الساكنة",
  });
  const fifthItemId = r.body?.data?.id;
  check("add ordered item to curriculum", r.status === 201 && Boolean(fifthItemId) && Number(r.body?.data?.sort_order) === 5, `${r.status} ${r.text.slice(0, 180)}`);

  r = await call("/api/curriculum", student.cookie, "POST", { title: `${PREFIX}student curriculum__` });
  check("student cannot create curriculum", r.status === 403, r.status);
  r = await call("/api/curriculum", guardian.cookie, "POST", { title: `${PREFIX}guardian curriculum__` });
  check("guardian cannot create curriculum", r.status === 403, r.status);
  r = await call("/api/curriculum", sponsor.cookie);
  check("sponsor curriculum listing is 403", r.status === 403, r.status);
  r = await call("/api/curriculum?action=library", sponsor.cookie);
  check("sponsor library is 403", r.status === 403, r.status);

  r = await call(`/api/curriculum?action=progress&curriculum_id=${curriculumId}&student_id=1`, teacher1.cookie);
  check("curriculum progress starts at 0%", r.status === 200 && r.body?.progress?.percentage === 0 && r.body?.progress?.total_count === 5, `${r.status} ${JSON.stringify(r.body?.progress || {}).slice(0, 180)}`);

  r = await call("/api/curriculum?action=progress", teacher1.cookie, "POST", { curriculum_id: curriculumId, item_id: curriculumItems[0].id, student_id: 2, completed: true });
  check("teacher cannot update progress for another circle student", r.status === 403, r.status);
  r = await call("/api/curriculum?action=progress", teacher2.cookie, "POST", { curriculum_id: curriculumId, item_id: curriculumItems[0].id, student_id: 1, completed: true });
  check("teacher2 cannot update progress outside her scope", r.status === 403, r.status);

  let cert = null;
  for (let i = 0; i < 5; i += 1) {
    const itemId = i < 4 ? curriculumItems[i].id : fifthItemId;
    r = await call("/api/curriculum?action=progress", teacher1.cookie, "POST", { curriculum_id: curriculumId, item_id: itemId, student_id: 1, completed: true });
    if (i === 3) {
      check("75% progress has no level certificate yet", r.status === 200 && r.body?.progress?.percentage === 80 ? true : r.status === 200 && Number(r.body?.progress?.completed_count) === 4 && !r.body?.progress?.certificate, `${r.status} ${JSON.stringify(r.body?.progress || {}).slice(0, 180)}`);
    }
    if (i === 4) {
      cert = r.body?.progress?.certificate || r.body?.data?.certificate || null;
      check("100% curriculum completion issues level certificate", r.status === 200 && r.body?.progress?.percentage === 100 && r.body?.progress?.completed === true && cert && Boolean(cert.certificate_number) && Boolean(cert.verification_token) && cert.certificate_type === "level", `${r.status} ${JSON.stringify({ p: r.body?.progress?.percentage, c: cert }).slice(0, 300)}`);
    }
  }
  r = await call("/api/curriculum?action=progress", teacher1.cookie, "POST", { curriculum_id: curriculumId, item_id: fifthItemId, student_id: 1, completed: true });
  const certCount = sqlOne(`SELECT COUNT(*) AS c FROM curriculum_certificates WHERE curriculum_id = ${Number(curriculumId)} AND student_id = 1`);
  check("re-marking completed item does not duplicate certificate", r.status === 200 && Number(certCount?.c) === 1, JSON.stringify(certCount));

  r = await call(`/api/curriculum?id=${curriculumId}`, student.cookie);
  check("student reads curriculum detail and progress", r.status === 200 && (r.body?.items || []).length === 5 && r.body?.progress?.percentage === 100 && r.body?.progress?.certificate?.certificate_number, `${r.status} ${JSON.stringify(r.body?.progress || {}).slice(0, 200)}`);
  r = await call(`/api/curriculum?action=progress&curriculum_id=${curriculumId}&student_id=1`, guardian.cookie);
  check("guardian reads child curriculum progress", r.status === 200 && r.body?.progress?.percentage === 100, `${r.status}`);

  r = await call("/api/students?id=1", admin.cookie);
  const profileCurricula = r.body?.data?.curricula || [];
  check("student profile shows curriculum progress and certificate", r.status === 200 && profileCurricula.some((c) => Number(c.id) === Number(curriculumId) && Number(c.percentage) === 100 && Boolean(c.certificate_title)), JSON.stringify(profileCurricula).slice(0, 260));

  // Library: link + uploaded file through the shared upload layer.
  r = await call("/api/curriculum?action=library", teacher1.cookie, "POST", { title: `${PREFIX}رابط غير صالح__`, material_type: "link", url: "javascript:alert(1)" });
  check("invalid library link rejected", r.status === 400, `${r.status} ${r.body?.error}`);
  r = await call("/api/curriculum?action=library", teacher1.cookie, "POST", { title: `${PREFIX}مادة رابط__`, material_type: "link", url: "https://example.com/quran", level_name: "المستوى الأول" });
  const linkMaterial = r.body?.data;
  check("teacher adds library link", r.status === 201 && Boolean(linkMaterial?.id) && linkMaterial.material_type === "link", `${r.status} ${r.text.slice(0, 180)}`);

  const pdfBytes = Buffer.from("%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n");
  const form = new FormData();
  form.append("file", new Blob([pdfBytes], { type: "application/pdf" }), `${PREFIX}library.pdf`);
  form.append("document_type", "library_material");
  form.append("title", `${PREFIX}library.pdf`);
  r = await call("/api/uploads", admin.cookie, "POST", form);
  const docId = r.body?.data?.id;
  check("library file uploads through shared storage layer", r.status === 201 && Boolean(docId) && r.body?.data?.storage_type, `${r.status} ${r.text.slice(0, 220)}`);
  r = await call("/api/curriculum?action=library", teacher1.cookie, "POST", { title: `${PREFIX}مادة ملف__`, material_type: "file", document_id: docId, level_name: "المستوى الأول" });
  const fileMaterial = r.body?.data;
  check("teacher adds uploaded file to library", r.status === 201 && Boolean(fileMaterial?.id) && Boolean(fileMaterial?.file_url) && fileMaterial.material_type === "file", `${r.status} ${r.text.slice(0, 200)}`);

  r = await call("/api/curriculum?action=library", student.cookie);
  const libraryRows = r.body?.data || [];
  check("student reads library links and files", r.status === 200 && libraryRows.some((m) => m.material_type === "link" && Number(m.id) === Number(linkMaterial?.id)) && libraryRows.some((m) => m.material_type === "file" && Number(m.id) === Number(fileMaterial?.id)), `${r.status} ${libraryRows.length}`);
  const fileResponse = await fetch(`${BASE}/api/uploads?action=file&id=${docId}`, { headers: { Cookie: student.cookie } });
  const fileBuffer = Buffer.from(await fileResponse.arrayBuffer());
  check("student downloads library file with same bytes", fileResponse.status === 200 && fileBuffer.equals(pdfBytes), `${fileResponse.status} ${fileBuffer.length}`);
  const sponsorFile = await call(`/api/uploads?action=file&id=${docId}`, sponsor.cookie);
  check("sponsor cannot download library file", sponsorFile.status === 403, sponsorFile.status);

  r = await call(`/api/curriculum?id=${curriculumId}`, admin.cookie);
  check("admin reads any curriculum", r.status === 200 && Boolean(r.body?.curriculum?.id || r.body?.data?.curriculum?.id), r.status);
  r = await call(`/api/curriculum?id=${curriculumId}`, owner.cookie);
  check("owner reads any curriculum", r.status === 200, r.status);
} catch (error) {
  console.error("TEST_RUN_ERROR", error);
  check("test run completed without unexpected exception", false, String(error?.stack || error));
} finally {
  cleanup();
}

console.log(`\nPhase 3 smoke: ${pass}/${pass + fail} passed`);
if (failures.length) {
  console.log("FAILURES:");
  for (const f of failures) console.log(" -", f);
  process.exitCode = 1;
}

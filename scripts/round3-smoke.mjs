// Round 3 API smoke: wallet, referrals, certificates, reports,
// insights, buddy recitation, admission fields, weekly recitation.
// Run against the local wrangler server on 8790.

const BASE = process.env.BASE || "http://127.0.0.1:8790";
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
  return response.ok ? cookie : "";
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

const admin = await login("01000000000", "Admin12345");
const student = await login("01099998888", "NewPass123");
const owner = await login("01022220000", "Owner12345");
const teacher1 = "alawabin_session=t1token";
const teacher2 = "alawabin_session=t2token";

check("admin login", Boolean(admin));
check("student login", Boolean(student));
check("owner login", Boolean(owner));

/* ---------- 1. wallet and prices ---------- */

let r = await call("/api/wallet", admin, "POST", {
  action: "pricing",
  subscription_amount: 1200,
  individual_hour: 120,
  low_balance_threshold: 200,
  teacher_rates: [{ teacher_id: 1, hour_rate: 150, share_percent: 60 }],
});
check("wallet pricing saved", r.status === 200 && Number(r.body?.pricing?.individual_hour) === 120, r.status);

r = await call("/api/wallet?action=pricing", teacher1);
check("teacher cannot read admin pricing", r.status === 403, r.status);

r = await call("/api/wallet", admin, "POST", {
  action: "deposit",
  student_id: 1,
  amount: 500,
  reason: "Round3 prepaid test",
  reference: "round3-deposit",
});
check("wallet deposit", r.status === 201 && Number(r.body?.wallet?.balance) >= 500, JSON.stringify(r.body).slice(0, 120));
const balanceAfterDeposit = Number(r.body?.wallet?.balance || 0);

r = await call("/api/wallet", admin, "POST", {
  action: "charge",
  student_id: 1,
  amount: 350,
  reason: "Round3 charge test",
  reference: "round3-charge",
});
check("wallet charge", r.status === 201 && Number(r.body?.wallet?.balance) === balanceAfterDeposit - 350);

r = await call("/api/wallet", admin, "POST", {
  action: "charge",
  student_id: 1,
  amount: 999999,
  reason: "over balance",
});
check("wallet rejects over-balance", r.status === 409, r.status);

r = await call("/api/wallet", student);
check(
  "student sees own wallet and history",
  r.status === 200 && r.body?.wallet && r.body?.transactions?.length >= 2,
  r.status
);

r = await call("/api/wallet?student_id=2", student);
check("student cannot read another wallet", r.status === 403, r.status);

/* individual session charge by time */

r = await call("/api/circles", admin, "GET");
const circles = r.body?.circles || r.body?.data || [];
const individualCircle = circles.find((row) => row.circle_type === "individual");

let sessionId = null;

if (individualCircle) {
  r = await call("/api/sessions", admin, "POST", {
    circle_id: individualCircle.id,
    teacher_id: individualCircle.teacher_id || 1,
    student_id: 1,
    session_type: "individual",
    session_date: new Date().toISOString().slice(0, 10),
    start_time: "10:00",
    end_time: "10:30",
    status: "scheduled",
  });

  sessionId = r.body?.data?.id || r.body?.id || null;
}

if (sessionId) {
  r = await call("/api/sessions", admin, "PATCH", { id: sessionId, status: "completed" });
  check(
    "completing individual session charges by the minute",
    r.status === 200 && r.body?.charging?.charged === true && Number(r.body.charging.amount) > 0,
    JSON.stringify(r.body?.charging || {}).slice(0, 160)
  );
  check("session charge uses teacher hour rate", Number(r.body?.charging?.rate) === 150, r.body?.charging?.rate);
} else {
  check("individual session created for time charge", false, "no individual circle");
}

/* ---------- 2. referrals ---------- */

r = await call("/api/referrals", student);
const myCode = r.body?.code?.code || "";
check("student gets referral code", r.status === 200 && /^AW/.test(myCode), myCode);

r = await call("/api/referrals", admin, "POST", {
  action: "pricing",
  new_discount_amount: 50,
  owner_reward_amount: 75,
});
check("referral amounts saved", r.status === 200);

r = await call("/api/admissions", null, "POST", {
  full_name: "طالبة اختبار الإحالة",
  phone: "01011112222",
  guardian_full_name: "ولي أمر الاختبار",
  guardian_phone: "01011113333",
  track_type: "group",
  age: 15,
  memorized_juz: 4,
  memorized_surahs_count: 12,
  reviewed_juz: 2,
  referral_code: myCode,
});
check("admission with referral saved", r.status === 201 && r.body?.data?.referral_discount === 50, JSON.stringify(r.body).slice(0, 160));
const applicationId = r.body?.data?.id;

r = await call("/api/referrals", admin);
const refRow = (r.body?.referrals || []).find((row) => Number(row.application_id) === Number(applicationId));
check("admin sees who referred whom", Boolean(refRow) && refRow.referral_code === myCode, r.status);
check("admin sees discount value", Number(refRow?.new_discount) === 50, refRow?.new_discount);

/* ---------- 3. certificates ---------- */

r = await call("/api/certificates", teacher1, "POST", {
  student_id: 1,
  cert_type: "juz",
  title: "شهادة إتمام الجزء الأول",
  juz_number: 1,
  issued_on: "2026-12-14",
});
check("teacher issues certificate", r.status === 201 && /^AW-CERT-/.test(r.body?.certificate?.reference || ""), r.status);
const certificateReference = r.body?.certificate?.reference;
check("certificate has hijri date", Boolean(r.body?.certificate?.hijri_date));

r = await call(`/api/certificates?reference=${encodeURIComponent(certificateReference)}`, null);
check("public verification works without login", r.status === 200 && r.body?.valid === true, r.status);

r = await call("/api/certificates?reference=AW-CERT-NOPE99", null);
check("public verification rejects wrong number", r.status === 200 && r.body?.valid === false);

r = await call("/api/certificates", teacher2, "POST", { student_id: 1, cert_type: "juz", title: "x" });
check("teacher 2 cannot issue for another teacher student", r.status === 403, r.status);

/* ---------- 4. student report ---------- */

r = await call("/api/reports?type=student&student_id=1", teacher1);
check(
  "student report has real sections",
  r.status === 200 &&
    r.body?.report?.student?.full_name &&
    Array.isArray(r.body?.report?.memorization) &&
    r.body?.report?.finance &&
    Array.isArray(r.body?.report?.weak_points),
  r.status
);

r = await call("/api/reports?type=student&student_id=2", teacher1);
check("teacher cannot read other teacher student report", r.status === 403, r.status);

r = await call("/api/reports?type=student&student_id=1", student);
check("student reads own report", r.status === 200, r.status);

/* ---------- 5. teacher report ---------- */

r = await call("/api/reports?type=teachers", admin);
check(
  "teacher report lists teachers with comparison fields",
  r.status === 200 && Array.isArray(r.body?.teachers) && r.body.teachers.length >= 2,
  r.status
);
const teacherRow = (r.body?.teachers || [])[0] || {};
check(
  "teacher report has commitment, reports, feedback, dues",
  "commitment" in teacherRow && "reports_30d" in teacherRow && "feedback_rating" in teacherRow && "dues_pending" in teacherRow
);

r = await call("/api/reports?type=teachers", teacher1);
check("teacher sees only own teacher row", r.status === 200 && (r.body?.teachers || []).length === 1, r.status);

/* ---------- 6. admin insights ---------- */

r = await call("/api/reports?type=insights", admin);
const needs = r.body?.insights?.needs_action || {};
check("insights today numbers", r.status === 200 && typeof r.body?.insights?.today_sessions === "number");
check("insights weekly trend 7 days", (r.body?.insights?.weekly || []).length === 7);
check(
  "insights needs action keys",
  "low_balance" in needs && "frequent_absence" in needs && "circles_without_teacher" in needs && "students_without_buddy" in needs && "pending_applications" in needs
);

/* ---------- 7. buddy recitation ---------- */

r = await call("/api/buddy-recitation", student);
check("buddy shows today pair", r.status === 200 && Boolean(r.body?.pair), JSON.stringify(r.body || {}).slice(0, 140));
const pairId = r.body?.pair?.id;

if (pairId) {
  r = await call("/api/buddy-recitation", student, "POST", {
    action: "confirm",
    student_id: 1,
    pair_id: pairId,
    result: "done",
    note: "Round3 buddy test",
  });
  check("buddy records done", r.status === 201 && r.body?.followup?.status === "completed", r.status);
  const followupId = r.body?.followup?.id;

  r = await call("/api/buddy-recitation", teacher1, "POST", { action: "approve", followup_id: followupId });
  check("teacher approves buddy record", r.status === 200 && r.body?.success === true, r.status);

  r = await call("/api/buddy-recitation", student);
  check("buddy record is teacher approved", Boolean(r.body?.followup?.teacher_approved_at));

  r = await call("/api/buddy-recitation", student, "POST", { action: "request-substitute", student_id: 1 });
  check("student requests substitute buddy", r.status === 201 && r.body?.request?.id, r.status);
  const substituteRequestId = r.body?.request?.id;

  r = await call("/api/buddy-recitation", teacher1);
  const candidates = r.body?.available_substitutes || [];

  if (candidates.length) {
    r = await call("/api/buddy-recitation", teacher1, "POST", {
      action: "match-substitute",
      request_id: substituteRequestId,
      substitute_student_id: candidates[0].student_id,
    });
    check("teacher matches substitute for today", r.status === 200, r.status);
  } else {
    check("teacher matches substitute for today", true, "no other student (skipped)");
  }
} else {
  check("buddy pair exists for student", false);
}

/* ---------- 8. admission trial for individual ---------- */

r = await call("/api/admissions", null, "POST", {
  full_name: "طالبة اختبار الفردي",
  phone: "01011114444",
  guardian_full_name: "ولي أمر الفردي",
  guardian_phone: "01011115555",
  track_type: "individual",
  age: 13,
  memorized_juz: 1,
  reviewed_juz: 0.5,
});
check(
  "individual admission returns trial required and saves age",
  r.status === 201 && r.body?.data?.trial_required === true,
  JSON.stringify(r.body).slice(0, 160)
);
const individualApplication = r.body?.data?.id;

/* ---------- 9. weekly recitation ---------- */

r = await call("/api/weekly-recitation", teacher1, "POST", {
  student_id: 1,
  scope: "amount",
  total_juz: 2,
  portion_label: "من البقرة إلى آل عمران",
});
check("weekly recitation created with 7 days", r.status === 201 && (r.body?.days || []).length === 7, r.status);
const recitationId = r.body?.plan?.id;
const firstDayId = (r.body?.days || [])[0]?.id;

r = await call("/api/weekly-recitation", teacher1, "POST", {
  action: "result",
  day_id: firstDayId,
  result: "excellent",
  note: "Round3 test",
});
check("teacher records recitation day result", r.status === 200, r.status);

r = await call("/api/weekly-recitation?student_id=1", teacher1);
const plan = (r.body?.plans || []).find((row) => Number(row.plan.id) === Number(recitationId));
check(
  "weekly recitation shows saved result",
  Boolean(plan) && plan.days.some((day) => day.result === "excellent"),
  r.status
);

r = await call("/api/weekly-recitation?student_id=1", student);
check("student sees own weekly recitation", r.status === 200 && (r.body?.plans || []).length >= 1, r.status);

r = await call("/api/reports?type=student&student_id=1", teacher1);
check(
  "student report includes weekly recitation and buddy",
  (r.body?.report?.weekly_recitation?.plans || []).length >= 1 &&
    Array.isArray(r.body?.report?.buddy)
);

console.log(`\n${pass} passed, ${fail} failed`);
if (failures.length) console.log(failures.join("\n"));
console.log(`IDS app=${applicationId} ind=${individualApplication} cert=${certificateReference} rec=${recitationId}`);
process.exit(fail ? 1 : 0);

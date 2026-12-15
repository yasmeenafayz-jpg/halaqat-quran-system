// Price administration smoke test.
// Checks admin-only price edits, the price history, and the clear
// "price not set" error instead of a silent zero.
// Run against the local wrangler server on 8790.
//
// It needs one scheduled individual session for teacher 1 and
// student 1 (SESSION_ID below), created in the LOCAL database only.

const BASE = process.env.BASE || "http://127.0.0.1:8790";
const SESSION_ID = Number(process.env.SESSION_ID || 5);
const NOT_SET = "السعر غير محدد، تحدده الإدارة";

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
const owner = await login("01022220000", "Owner12345");
const student = await login("01099998888", "NewPass123");
const guardian = await login("01033330001", "Sponsor12345");
const teacher = "alawabin_session=t1token";

check("admin login", Boolean(admin));
check("owner login", Boolean(owner));
check("student login", Boolean(student));
check("guardian login", Boolean(guardian));

/* ---------- 1. Only admin can change prices ---------- */

let r = await call("/api/wallet?action=pricing", admin);
check("admin reads pricing with history", r.status === 200 && Array.isArray(r.body?.pricing?.history) && Array.isArray(r.body?.pricing?.packages), r.status);

r = await call("/api/wallet?action=pricing", teacher);
check("teacher cannot read pricing", r.status === 403, r.status);

r = await call("/api/wallet", teacher, "POST", { action: "pricing", individual_hour: 1 });
check("teacher cannot change prices", r.status === 403, r.status);

r = await call("/api/wallet", teacher, "POST", {
  action: "pricing",
  teacher_rates: [{ teacher_id: 1, hour_rate: 1 }],
});
check("teacher cannot change her own hour price", r.status === 403, r.status);

r = await call("/api/wallet", student, "POST", { action: "pricing", individual_hour: 1 });
check("student cannot change prices", r.status === 403, r.status);

r = await call("/api/wallet", guardian, "POST", { action: "pricing", individual_hour: 1 });
check("guardian cannot change prices", r.status === 403, r.status);

r = await call("/api/packages", teacher, "POST", { name: "x", package_type: "group", price: 1 });
check("teacher cannot add a package price", r.status === 403, r.status);

r = await call("/api/packages", teacher, "PATCH", { id: 1, status: "inactive" });
check("teacher cannot stop a package", r.status === 403, r.status);

r = await call("/api/individual-session-offerings", teacher, "PATCH", { id: 1, price: 1 });
check("teacher cannot change a session price", r.status === 403, r.status);

r = await call("/api/referrals", teacher, "POST", { action: "pricing", new_discount_amount: 1 });
check("teacher cannot change referral amounts", r.status === 403, r.status);

r = await call("/api/referrals", student, "POST", { action: "pricing", new_discount_amount: 1 });
check("student cannot change referral amounts", r.status === 403, r.status);

/* ---------- 2. Price not set stops the operation ---------- */

r = await call("/api/wallet", admin, "POST", {
  action: "pricing",
  subscription_amount: "",
  individual_hour: "",
  teacher_rates: [{ teacher_id: 1, hour_rate: null }],
});
check(
  "admin can clear the individual hour price",
  r.status === 200 && r.body?.pricing?.individual_hour === null,
  JSON.stringify(r.body?.pricing?.individual_hour)
);

r = await call("/api/sessions", admin, "PATCH", { id: SESSION_ID, status: "completed" });
check(
  "completing a session without a price stops the charge with a clear message",
  r.status === 200 &&
    r.body?.charging?.charged === false &&
    r.body?.charging?.reason === "PRICE_NOT_SET" &&
    r.body?.charging?.message === NOT_SET,
  JSON.stringify(r.body?.charging || {}).slice(0, 200)
);

r = await call("/api/wallet", admin, "POST", { action: "charge-session", session_id: SESSION_ID });
check(
  "direct session charge without a price returns PRICE_NOT_SET",
  r.status === 400 && r.body?.error === "PRICE_NOT_SET" && r.body?.message === NOT_SET,
  `${r.status} ${JSON.stringify(r.body).slice(0, 160)}`
);

/* ---------- 3. Admin sets prices and history keeps who/when/old/new ---------- */

r = await call("/api/wallet", admin, "POST", {
  action: "pricing",
  subscription_amount: 1200,
  individual_hour: 120,
  low_balance_threshold: 200,
  teacher_rates: [{ teacher_id: 1, hour_rate: 150 }],
});
check(
  "admin sets academy prices and teacher rate",
  r.status === 200 &&
    Number(r.body?.pricing?.subscription_amount) === 1200 &&
    Number(r.body?.pricing?.individual_hour) === 120 &&
    Number(r.body?.pricing?.low_balance_threshold) === 200,
  `${r.status} ${JSON.stringify(r.body?.pricing?.individual_hour)}`
);

let history = r.body?.pricing?.history || [];
let hourRow = history.find((row) => row.price_key === "fee.individual_hour" && Number(row.new_value) === 120);
check(
  "history logs who set the hour price, when, old and new",
  Boolean(hourRow) &&
    hourRow.changed_by_name &&
    hourRow.changed_at &&
    (hourRow.old_value === null || hourRow.old_value !== undefined),
  JSON.stringify(hourRow || {}).slice(0, 160)
);

let rateRow = history.find((row) => row.price_key === "teacher_rate:1" && Number(row.new_value) === 150);
check(
  "history logs the teacher hour rate",
  Boolean(rateRow) && rateRow.item_type === "teacher_rate",
  JSON.stringify(rateRow || {}).slice(0, 160)
);

r = await call("/api/wallet", admin, "POST", { action: "pricing", individual_hour: 140 });
history = r.body?.pricing?.history || [];
hourRow = history.find((row) => row.price_key === "fee.individual_hour" && Number(row.old_value) === 120 && Number(row.new_value) === 140);
check(
  "history keeps the old value and the new value on edit",
  Boolean(hourRow),
  JSON.stringify(history.slice(0, 3))
);

/* ---------- 4. New operations use the current price; old ones do not change ---------- */

r = await call("/api/wallet", admin, "POST", {
  action: "deposit",
  student_id: 1,
  amount: 1000,
  reason: "اختبار الأسعار",
  reference: "price-test-deposit",
});
check("deposit for the price test", r.status === 201, `${r.status} ${JSON.stringify(r.body).slice(0, 120)}`);

r = await call("/api/wallet", admin, "POST", { action: "charge-session", session_id: SESSION_ID });
check(
  "session charge uses the current teacher hour rate",
  r.status === 200 && r.body?.charged === true && Number(r.body?.rate) === 150 && Number(r.body?.amount) === 150,
  JSON.stringify(r.body || {}).slice(0, 180)
);

const chargedAmount = Number(r.body?.amount || 0);

r = await call("/api/wallet", admin, "POST", {
  action: "pricing",
  individual_hour: 200,
  teacher_rates: [{ teacher_id: 1, hour_rate: 180 }],
});
check("admin changes the hour price again", r.status === 200, r.status);

r = await call("/api/wallet", admin, "POST", { action: "charge-session", session_id: SESSION_ID });
check(
  "the same session is not charged again after a price change",
  r.status === 200 && r.body?.charged === false && r.body?.reason === "ALREADY_CHARGED",
  JSON.stringify(r.body || {}).slice(0, 160)
);

r = await call("/api/wallet?student_id=1", admin);
const sessionTx = (r.body?.transactions || []).filter((row) => row.reference === `session:${SESSION_ID}`);
check(
  "the old deduction keeps its old amount after the price change",
  sessionTx.length === 1 && Math.abs(Number(sessionTx[0].amount)) === chargedAmount && chargedAmount === 150,
  JSON.stringify(sessionTx).slice(0, 160)
);

r = await call("/api/wallet", teacher, "POST", {
  action: "pricing",
  teacher_rates: [{ teacher_id: 1, hour_rate: 1 }],
});
r = await call("/api/wallet?action=pricing", admin);
const teacherRate = (r.body?.pricing?.teacher_rates || []).find((row) => Number(row.teacher_id) === 1);
check("teacher rate stayed at the admin value", Number(teacherRate?.hour_rate) === 180, JSON.stringify(teacherRate));

/* ---------- 5. Package and session prices: admin only, with history ---------- */

r = await call("/api/packages", admin, "POST", {
  name: "__price_test_pkg__",
  package_type: "group",
  price: 300,
  sessions_per_month: 8,
  duration_minutes: 45,
});
const packageId = r.body?.id;
check("admin adds a package price", r.status === 201 && Boolean(packageId), `${r.status} ${JSON.stringify(r.body).slice(0, 120)}`);

r = await call("/api/wallet?action=pricing", admin);
let pkgHistory = (r.body?.pricing?.history || []).find((row) => row.price_key === `package:${packageId}` && Number(row.new_value) === 300);
check("adding a package price is logged", Boolean(pkgHistory), JSON.stringify(r.body?.pricing?.history?.slice(0, 3)));

r = await call("/api/wallet", admin, "POST", { action: "pricing", packages: [{ id: packageId, price: 350 }] });
let pkg = (r.body?.pricing?.packages || []).find((row) => Number(row.id) === Number(packageId));
pkgHistory = (r.body?.pricing?.history || []).find((row) => row.price_key === `package:${packageId}` && Number(row.old_value) === 300 && Number(row.new_value) === 350);
check("admin edits package price from the wallet screen", r.status === 200 && Number(pkg?.price) === 350 && Boolean(pkgHistory), `${r.status} ${JSON.stringify(pkg)}`);

r = await call("/api/wallet", admin, "POST", { action: "pricing", packages: [{ id: packageId, price: "" }] });
pkg = (r.body?.pricing?.packages || []).find((row) => Number(row.id) === Number(packageId));
check("admin can unset a package price", r.status === 200 && pkg?.price === null, JSON.stringify(pkg));

r = await call("/api/admissions", null, "POST", {
  full_name: "طالبة اختبار سعر غير محدد",
  phone: "01055550001",
  guardian_full_name: "ولي أمر الاختبار",
  guardian_phone: "01055550002",
  track_type: "group",
  requested_package_id: packageId,
});
check(
  "admission with a package without a price stops with a clear message",
  r.status === 400 && r.body?.error === "PRICE_NOT_SET" && r.body?.message === NOT_SET,
  `${r.status} ${JSON.stringify(r.body).slice(0, 160)}`
);

r = await call("/api/packages", teacher, "PUT", {
  id: packageId,
  name: "__price_test_pkg__",
  price: 1,
  package_type: "group",
  sessions_per_month: 8,
  duration_minutes: 45,
});
check("teacher cannot change a package price", r.status === 403, r.status);

r = await call("/api/packages", admin, "PATCH", { id: packageId, status: "inactive" });
check("admin can stop a package", r.status === 200 && r.body?.success === true, `${r.status} ${JSON.stringify(r.body)}`);

r = await call("/api/wallet", admin, "POST", { action: "pricing", packages: [{ id: packageId, price: 350 }] });
pkg = (r.body?.pricing?.packages || []).find((row) => Number(row.id) === Number(packageId));
check("package is still listed as stopped and keeps its price", Number(pkg?.price) === 350 && pkg?.status === "inactive", JSON.stringify(pkg));

r = await call("/api/individual-session-offerings", admin, "POST", {
  name: "__price_test_offering__",
  price: 80,
  duration_minutes: 30,
});
const offeringId = r.body?.data?.id;
check("admin adds an individual session price", r.status === 201 && Boolean(offeringId), `${r.status} ${JSON.stringify(r.body).slice(0, 120)}`);

r = await call("/api/wallet", admin, "POST", { action: "pricing", offerings: [{ id: offeringId, price: 90 }] });
let offering = (r.body?.pricing?.offerings || []).find((row) => Number(row.id) === Number(offeringId));
let offeringHistory = (r.body?.pricing?.history || []).find((row) => row.price_key === `offering:${offeringId}` && Number(row.old_value) === 80 && Number(row.new_value) === 90);
check("session price edit is logged", Number(offering?.price) === 90 && Boolean(offeringHistory), `${JSON.stringify(offering)} ${JSON.stringify(offeringHistory)}`);

r = await call("/api/individual-session-offerings", teacher, "PATCH", { id: offeringId, status: "inactive" });
check("teacher cannot stop a session offering", r.status === 403, r.status);

r = await call("/api/individual-session-offerings", admin, "PATCH", { id: offeringId, status: "inactive" });
check("admin can stop a session offering", r.status === 200 && r.body?.success === true, `${r.status} ${JSON.stringify(r.body)}`);

/* ---------- 6. Referral amounts: admin only, with history ---------- */

r = await call("/api/referrals", admin, "POST", {
  action: "pricing",
  new_discount_amount: 50,
  owner_reward_amount: 75,
});
check("admin saves referral amounts", r.status === 200, r.status);

r = await call("/api/wallet?action=pricing", admin);
history = r.body?.pricing?.history || [];
check(
  "referral amount changes are logged",
  history.some((row) => row.price_key === "referral.new_discount_amount" && Number(row.new_value) === 50) &&
    history.some((row) => row.price_key === "referral.owner_reward_amount" && Number(row.new_value) === 75),
  JSON.stringify(history.slice(0, 3))
);

/* ---------- 7. The owner (full admin) can change prices ---------- */

r = await call("/api/wallet", owner, "POST", { action: "pricing", low_balance_threshold: 250 });
check("owner can change a price", r.status === 200 && Number(r.body?.pricing?.low_balance_threshold) === 250, r.status);

r = await call("/api/wallet?action=pricing", owner);
history = r.body?.pricing?.history || [];
check(
  "owner change is logged with her name",
  history.some((row) => row.price_key === "fee.low_balance_threshold" && Number(row.new_value) === 250 && row.changed_by_name),
  JSON.stringify(history.slice(0, 2))
);

console.log(`\nRESULT ${pass} passed, ${fail} failed`);
if (fail) {
  console.log(failures.join("\n"));
  process.exit(1);
}

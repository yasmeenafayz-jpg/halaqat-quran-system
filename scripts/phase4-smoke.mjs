// Phase 4 smoke test: finance centre (wallet deposits with proof,
// prepaid period/curriculum plans + alerts, individual session charging
// with discounts and PRICE_NOT_SET, invoices/receipts, manual + sibling
// discounts, referrals, sponsorship renewal + sponsor impact report,
// finance reports/CSV/needs-action, and role/scope 403 checks).
// Run against local wrangler on 8790 with local D1.
// Creates temporary __P4_ fixtures and restores pricing settings.

import { execFileSync } from "node:child_process";

const BASE = process.env.BASE || "http://127.0.0.1:8790";
const PREFIX = "__P4_";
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
    const raw = sql(statement);
    const parsed = JSON.parse(raw);
    const list = Array.isArray(parsed) ? parsed : [parsed];
    return list[0]?.results || [];
  } catch (error) {
    console.log("SQL_WARN", statement.slice(0, 110), String(error?.stderr || error?.message || "").slice(0, 300));
    return [];
  }
}

function sqlOne(statement) {
  return sqlRows(statement)[0] || null;
}

function cairoToday() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

function addDays(dateText, days) {
  const base = new Date(`${dateText}T00:00:00Z`);
  base.setUTCDate(base.getUTCDate() + Number(days || 0));
  return base.toISOString().slice(0, 10);
}

const TODAY = cairoToday();
const plus = (days) => addDays(TODAY, days);
const escapeSql = (value) => String(value ?? "").replace(/'/g, "''");

const SETTING_KEYS = [
  "fee.low_balance_threshold",
  "discount.sibling_percentage",
  "fee.prepaid_renewal_days",
  "fee.individual_hour",
  "fee.subscription_amount",
  "referral.new_discount_amount",
  "referral.owner_reward_amount",
];

let settingSnapshot = [];
let rateSnapshot = [];

function snapshotSettings() {
  try {
    settingSnapshot = sqlRows(`SELECT key, value FROM settings WHERE key IN (${SETTING_KEYS.map((k) => `'${k}'`).join(",")})`);
    rateSnapshot = sqlRows(`SELECT teacher_id, hour_rate, share_percent, updated_by FROM teacher_rates WHERE teacher_id = 1`);
  } catch (error) {
    console.log("SNAPSHOT_WARN", String(error?.stderr || error?.message || "").slice(0, 200));
  }
}

function cleanup() {
  const p4Students = `SELECT id FROM students WHERE full_name LIKE '${PREFIX}%'`;
  const p4Sps = `SELECT id FROM sponsorships WHERE title LIKE '${PREFIX}%'`;
  const stmts = [
    `DELETE FROM invoices WHERE student_id IN (${p4Students}) OR description LIKE '${PREFIX}%' OR sponsorship_id IN (${p4Sps})`,
    `DELETE FROM payments WHERE student_id IN (${p4Students})`,
    `DELETE FROM sponsorship_payments WHERE sponsorship_id IN (${p4Sps})`,
    `DELETE FROM sponsorship_renewals WHERE sponsorship_id IN (${p4Sps})`,
    `DELETE FROM sponsorships WHERE title LIKE '${PREFIX}%'`,
    `DELETE FROM referrals WHERE referral_code = 'P4REF01' OR applied_student_id IN (${p4Students}) OR new_student_id IN (${p4Students})`,
    `DELETE FROM referral_codes WHERE code = 'P4REF01'`,
    `DELETE FROM discounts WHERE student_id IN (${p4Students}) OR (source = 'sibling' AND guardian_user_id = 3 AND created_at >= '${START_SQL}')`,
    `DELETE FROM prepaid_subscriptions WHERE student_id IN (${p4Students})`,
    `DELETE FROM wallet_transactions WHERE student_id IN (${p4Students})`,
    `DELETE FROM student_wallets WHERE student_id IN (${p4Students})`,
    `DELETE FROM notifications WHERE dedupe_key LIKE 'referral%' OR dedupe_key LIKE 'wallet%'`,
    `DELETE FROM student_guardians WHERE student_id IN (${p4Students})`,
    `DELETE FROM sessions WHERE notes LIKE '${PREFIX}%' OR circle_id IN (SELECT id FROM circles WHERE name LIKE '${PREFIX}%')`,
    `DELETE FROM circles WHERE name LIKE '${PREFIX}%'`,
    `DELETE FROM curricula WHERE title LIKE '${PREFIX}%'`,
    `DELETE FROM students WHERE full_name LIKE '${PREFIX}%' OR student_code LIKE '${PREFIX}%'`,
    `DELETE FROM audit_logs WHERE created_at >= '${START_SQL}' AND (action LIKE 'finance.%' OR action LIKE 'referral.%' OR action LIKE 'sponsorship.%' OR action LIKE 'wallet.%')`,
  ];
  try {
    sql(stmts.join(";\n"));
  } catch (error) {
    console.log("CLEANUP_WARN", String(error?.stderr || error?.message || "").slice(0, 300));
  }
}

function restoreSettings() {
  const stmts = [`DELETE FROM settings WHERE key IN (${SETTING_KEYS.map((k) => `'${k}'`).join(",")})`];
  for (const row of settingSnapshot) {
    stmts.push(`INSERT INTO settings (key, value, updated_at) VALUES ('${escapeSql(row.key)}', '${escapeSql(row.value)}', CURRENT_TIMESTAMP)`);
  }
  stmts.push(`DELETE FROM teacher_rates WHERE teacher_id = 1`);
  for (const row of rateSnapshot) {
    stmts.push(`INSERT INTO teacher_rates (teacher_id, hour_rate, share_percent, updated_by) VALUES (${Number(row.teacher_id)}, ${row.hour_rate === null ? "NULL" : Number(row.hour_rate)}, ${row.share_percent === null ? "NULL" : Number(row.share_percent)}, ${row.updated_by === null ? "NULL" : Number(row.updated_by)})`);
  }
  try {
    sql(stmts.join(";\n"));
  } catch (error) {
    console.log("RESTORE_WARN", String(error?.stderr || error?.message || "").slice(0, 300));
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

let admin, owner, student, guardian, sponsor, teacher;
let p4A = 0, p4B = 0, curriculumId = 0, individualCircleId = 0, individualSessionId = 0, sponsorshipId = 0;

try {
  snapshotSettings();
  cleanup();

  /* ---------- Fixtures ---------- */
  const fixture = sqlRows(`
    INSERT INTO students (student_code, full_name, status) VALUES ('${PREFIX}A__', '${PREFIX}طالبة أ__', 'active');
    INSERT INTO students (student_code, full_name, status) VALUES ('${PREFIX}B__', '${PREFIX}طالبة ب__', 'active');
    INSERT INTO curricula (title, description, status, created_by) VALUES ('${PREFIX}منهج__', '${PREFIX}وصف__', 'active', 1);
  `);
  void fixture;
  p4A = Number(sqlOne(`SELECT id FROM students WHERE student_code = '${PREFIX}A__'`)?.id || 0);
  p4B = Number(sqlOne(`SELECT id FROM students WHERE student_code = '${PREFIX}B__'`)?.id || 0);
  curriculumId = Number(sqlOne(`SELECT id FROM curricula WHERE title = '${PREFIX}منهج__'`)?.id || 0);
  check("fixtures: students and curriculum created", p4A > 0 && p4B > 0 && curriculumId > 0, `${p4A}/${p4B}/${curriculumId}`);

  sql(`
    INSERT INTO student_guardians (student_id, guardian_id, is_primary)
      SELECT ${p4A}, id, 0 FROM guardians WHERE user_id = 3 LIMIT 1;
    INSERT INTO student_guardians (student_id, guardian_id, is_primary)
      SELECT ${p4B}, id, 0 FROM guardians WHERE user_id = 3 LIMIT 1;
    INSERT INTO circles (name, circle_type, teacher_id, capacity, status) VALUES ('${PREFIX}فردي__', 'individual', 1, 1, 'active');
    INSERT INTO sessions (circle_id, teacher_id, student_id, session_date, start_time, end_time, session_type, status, notes)
      SELECT id, 1, ${p4A}, '${TODAY}', '16:00', '17:00', 'individual', 'completed', '${PREFIX}session__'
      FROM circles WHERE name = '${PREFIX}فردي__' LIMIT 1;
    INSERT INTO referral_codes (code, owner_type, owner_student_id, owner_user_id)
      VALUES ('P4REF01', 'student', 1, 2);
    INSERT INTO sponsorships (sponsor_user_id, sponsor_name, title, scope_type, target_student_id, total_amount, remaining_amount, currency, start_date, end_date, status, billing_type, created_by)
      SELECT u.id, u.full_name, '${PREFIX}كفالة__', 'student', ${p4A}, 100, 100, 'EGP', '${TODAY}', '${plus(30)}', 'active', 'monthly', 1
      FROM users u WHERE u.phone = '01033330001' LIMIT 1;
    INSERT INTO settings (key, value, updated_at) VALUES ('referral.new_discount_amount', '40', CURRENT_TIMESTAMP)
      ON CONFLICT(key) DO UPDATE SET value = '40', updated_at = CURRENT_TIMESTAMP;
    INSERT INTO settings (key, value, updated_at) VALUES ('referral.owner_reward_amount', '25', CURRENT_TIMESTAMP)
      ON CONFLICT(key) DO UPDATE SET value = '25', updated_at = CURRENT_TIMESTAMP;
  `);
  individualCircleId = Number(sqlOne(`SELECT id FROM circles WHERE name = '${PREFIX}فردي__'`)?.id || 0);
  individualSessionId = Number(sqlOne(`SELECT id FROM sessions WHERE notes = '${PREFIX}session__'`)?.id || 0);
  sponsorshipId = Number(sqlOne(`SELECT id FROM sponsorships WHERE title = '${PREFIX}كفالة__'`)?.id || 0);
  check("fixtures: circle/session/sponsorship", individualSessionId > 0 && sponsorshipId > 0, `${individualSessionId}/${sponsorshipId}`);

  admin = await login("01000000000", "Admin12345");
  owner = await login("01022220000", "Owner12345");
  student = await login("01099998888", "NewPass123");
  guardian = await login("01077776666", "mPNB3eZ9hy");
  sponsor = await login("01033330001", "Sponsor12345");
  teacher = { cookie: "alawabin_session=t1token" };
  check("admin login", Boolean(admin.cookie), admin.status);
  check("owner login", Boolean(owner.cookie), owner.status);
  check("student login", Boolean(student.cookie), student.status);
  check("guardian login", Boolean(guardian.cookie), guardian.status);
  check("sponsor login", Boolean(sponsor.cookie), sponsor.status);

  /* ---------- 1. Pricing settings + role guards ---------- */
  let r = await call("/api/wallet", admin, "POST", {
    action: "pricing",
    low_balance_threshold: 100,
    sibling_discount_percentage: 10,
    prepaid_renewal_days: 30,
    teacher_rates: [{ teacher_id: 1, hour_rate: 120, share_percent: 50 }],
  });
  check("admin saves pricing settings (threshold/sibling/renewal/rate)", r.status === 200, `${r.status} ${r.text.slice(0, 200)}`);

  r = await call("/api/wallet?action=pricing", admin);
  check("pricing payload exposes sibling % and renewal days",
    r.status === 200 && Number(r.body?.pricing?.sibling_discount_percentage) === 10 && Number(r.body?.pricing?.prepaid_renewal_days) === 30,
    JSON.stringify(r.body?.pricing || {}).slice(0, 240));

  r = await call("/api/wallet?action=pricing", student);
  check("student cannot read pricing history", r.status === 403, r.status);
  r = await call("/api/wallet?action=pricing", sponsor);
  check("sponsor cannot read wallet/pricing", r.status === 403, r.status);
  r = await call("/api/wallet?action=pricing", teacher.cookie);
  check("teacher cannot read wallet/pricing", r.status === 403, r.status);
  r = await call("/api/wallet", teacher.cookie, "POST", { action: "pricing", sibling_discount_percentage: 99 });
  check("teacher cannot change prices", r.status === 403, r.status);

  /* ---------- 2. Deposit with proof + audit fields ---------- */
  r = await call("/api/wallet", admin, "POST", { action: "deposit", student_id: p4A, amount: 200, method: "bank_transfer", reason: `${PREFIX}إيداع بلا إثبات` });
  check("bank transfer deposit without proof is rejected", r.status === 400 && r.body?.error === "PROOF_REQUIRED", `${r.status} ${r.text.slice(0, 160)}`);

  r = await call("/api/wallet", admin, "POST", {
    action: "deposit", student_id: p4A, amount: 200, method: "bank_transfer",
    proof_reference: "TRX-P4-001", reason: `${PREFIX}إيداع بنكي`,
  });
  check("bank transfer deposit with proof reference succeeds", r.status === 201 || r.status === 200, `${r.status} ${r.text.slice(0, 200)}`);
  const depTx = r.body?.transaction || {};
  check("deposit movement stores before/after/method/proof",
    Number(depTx.balance_before) === 0 && Number(depTx.balance_after) === 200 && depTx.payment_method === "bank_transfer" && depTx.proof_reference === "TRX-P4-001",
    JSON.stringify(depTx).slice(0, 300));

  r = await call(`/api/wallet?student_id=${p4A}`, admin);
  const txAfterDep = (r.body?.transactions || [])[0] || {};
  check("wallet ledger shows actor and balance before/after",
    r.status === 200 && txAfterDep.balance_before !== undefined && txAfterDep.balance_after !== undefined && Boolean(txAfterDep.created_by_name),
    JSON.stringify(txAfterDep).slice(0, 260));

  await call(`/api/wallet?student_id=${p4B}`, admin);
  r = await call("/api/finance-center?action=alerts", admin);
  check("low balance alert lists zero-balance student",
    r.status === 200 && (r.body?.alerts?.low_balance || []).some((x) => Number(x.student_id) === p4B),
    JSON.stringify(r.body?.alerts || {}).slice(0, 200));

  /* ---------- 3. Individual session charging: PRICE_NOT_SET, rate, discount ---------- */
  r = await call("/api/finance-center", admin, "POST", {
    action: "discount", student_id: p4A, discount_type: "percentage", value: 50,
    reason: `${PREFIX}خصم حصص`, applies_to: "session",
  });
  check("admin creates session discount", r.status === 201, `${r.status} ${r.text.slice(0, 200)}`);
  r = await call("/api/finance-center", admin, "POST", {
    action: "discount", student_id: p4A, discount_type: "amount", value: 30,
    reason: `${PREFIX}خصم رسوم`, applies_to: "fee",
  });
  check("admin creates fee discount", r.status === 201, `${r.status} ${r.text.slice(0, 200)}`);
  r = await call("/api/finance-center", admin, "POST", {
    action: "discount", student_id: p4A, discount_type: "amount", value: 20,
    reason: `${PREFIX}خصم اشتراك`, applies_to: "subscription",
  });
  check("admin creates subscription discount", r.status === 201, `${r.status} ${r.text.slice(0, 200)}`);

  r = await call("/api/wallet", admin, "POST", { action: "pricing", teacher_rates: [{ teacher_id: 1, hour_rate: null, share_percent: 50 }] });
  check("admin clears teacher hour rate", r.status === 200, `${r.status} ${r.text.slice(0, 160)}`);
  r = await call("/api/wallet", admin, "POST", { action: "charge-session", session_id: individualSessionId });
  check("session charge without rate returns PRICE_NOT_SET message",
    r.status === 400 && r.body?.error === "PRICE_NOT_SET" && r.body?.message === "السعر غير محدد، تحدده الإدارة",
    `${r.status} ${r.text.slice(0, 220)}`);

  r = await call("/api/wallet", admin, "POST", { action: "pricing", teacher_rates: [{ teacher_id: 1, hour_rate: 120, share_percent: 50 }] });
  check("admin sets teacher hour rate", r.status === 200, `${r.status} ${r.text.slice(0, 160)}`);
  r = await call("/api/wallet", admin, "POST", { action: "charge-session", session_id: individualSessionId });
  check("completed individual session auto-charges duration x rate with discount",
    r.status === 200 && r.body?.charged === true && Number(r.body?.minutes) === 60 && Number(r.body?.gross_amount) === 120 && Number(r.body?.discount_amount) === 60 && Number(r.body?.amount) === 60 && Number(r.body?.balance) === 140,
    `${r.status} ${r.text.slice(0, 320)}`);
  check("session charge creates paid invoice with serial",
    /^AW-INV-\d{6}$/.test(String(r.body?.invoice?.invoice_number || "")) && r.body?.invoice?.status === "paid" && r.body?.invoice?.kind === "session_charge",
    JSON.stringify(r.body?.invoice || {}).slice(0, 240));

  r = await call("/api/wallet", admin, "POST", { action: "charge-session", session_id: individualSessionId });
  check("same session is never charged twice", r.status === 200 && r.body?.charged === false && r.body?.reason === "ALREADY_CHARGED", `${r.status} ${r.text.slice(0, 200)}`);

  /* ---------- 4. Invoice with discount, payment, overdue, scope ---------- */
  r = await call("/api/finance-center", admin, "POST", {
    action: "invoice", student_id: p4A, kind: "fee", amount: 100, description: `${PREFIX}فاتورة رسوم`, due_at: plus(-2),
  });
  const inv = r.body?.invoice || {};
  check("invoice applies fee discount and serial",
    r.status === 201 && /^AW-INV-\d{6}$/.test(inv.invoice_number || "") && Number(inv.amount) === 100 && Number(inv.discount_amount) === 30 && Number(inv.net_amount) === 70,
    `${r.status} ${r.text.slice(0, 260)}`);

  r = await call(`/api/finance-center?action=invoice&id=${inv.id}`, admin);
  check("invoice detail carries serial/date/academy data",
    r.status === 200 && r.body?.invoice?.invoice_number === inv.invoice_number && Boolean(r.body?.invoice?.created_at) && r.body?.invoice?.student_name === `${PREFIX}طالبة أ__`,
    JSON.stringify(r.body?.invoice || {}).slice(0, 220));

  r = await call(`/api/finance-center?action=invoice&id=${inv.id}`, student.cookie);
  check("student cannot read another student's invoice", r.status === 403, r.status);

  r = await call("/api/finance-center", student.cookie);
  check("student reads own finance overview only", r.status === 200 && r.body?.can_manage === false && !(r.body?.invoices || []).some((i) => Number(i.student_id) === p4A), `${r.status} ${r.text.slice(0, 160)}`);
  r = await call("/api/finance-center", guardian.cookie);
  check("guardian reads own finance overview", r.status === 200 && r.body?.can_manage === false, r.status);
  r = await call("/api/finance-center?student_id=2", guardian.cookie);
  check("guardian cannot open unrelated student finance", r.status === 403, r.status);
  r = await call("/api/finance-center", student.cookie, "POST", { action: "invoice", student_id: 1, amount: 10 });
  check("student cannot create invoices", r.status === 403, r.status);
  r = await call("/api/finance-center", sponsor.cookie);
  check("sponsor gets 403 on finance centre", r.status === 403, r.status);
  r = await call("/api/finance-center", teacher.cookie);
  check("teacher gets 403 on finance centre", r.status === 403, r.status);
  r = await call("/api/finance-center", teacher.cookie, "POST", { action: "invoice", student_id: p4A, amount: 10 });
  check("teacher cannot create finance records", r.status === 403, r.status);

  r = await call("/api/finance-center?action=invoices", admin);
  const overdueRow = (r.body?.invoices || []).find((i) => Number(i.id) === Number(inv.id));
  check("past-due invoice is marked overdue", r.status === 200 && overdueRow?.status === "overdue", JSON.stringify(overdueRow || {}).slice(0, 200));

  r = await call("/api/finance-center", admin, "POST", { action: "pay-invoice", id: inv.id, method: "cash" });
  check("pay invoice creates receipt/payment and marks paid",
    r.status === 200 && r.body?.invoice?.status === "paid" && Number(r.body?.invoice?.paid_amount) === 70 && Boolean(r.body?.invoice?.payment_id),
    `${r.status} ${r.text.slice(0, 260)}`);

  r = await call("/api/finance-center", owner.cookie, "POST", { action: "invoice", student_id: p4A, amount: 10, description: `${PREFIX}فاتورة مالكة` });
  check("owner can create invoice", r.status === 201, `${r.status} ${r.text.slice(0, 160)}`);

  /* ---------- 5. Prepaid plans (period + curriculum), alerts, renewal ---------- */
  r = await call("/api/finance-center", admin, "POST", {
    action: "prepaid", student_id: p4A, amount: 120, coverage_type: "period",
    starts_on: TODAY, ends_on: plus(10), method: "bank_transfer", proof_reference: "PRE-P4-1",
  });
  const plan = r.body?.prepaid || {};
  check("prepaid period plan deducts discount and credits wallet",
    r.status === 201 && plan.coverage_type === "period" && plan.status === "active" && Number(plan.remaining_amount) === 100 && Number(r.body?.wallet?.balance) === 240,
    `${r.status} ${r.text.slice(0, 320)}`);
  check("prepaid receipt invoice has gross/discount/net",
    Number(r.body?.invoice?.amount) === 120 && Number(r.body?.invoice?.discount_amount) === 20 && Number(r.body?.invoice?.net_amount) === 100 && r.body?.invoice?.document_type === "receipt",
    JSON.stringify(r.body?.invoice || {}).slice(0, 240));

  r = await call("/api/finance-center", admin, "POST", {
    action: "prepaid", student_id: p4A, amount: 50, coverage_type: "period", method: "bank_transfer",
  });
  check("prepaid bank transfer requires proof", r.status === 400 && r.body?.error === "PROOF_REQUIRED", `${r.status} ${r.text.slice(0, 160)}`);

  r = await call("/api/finance-center?action=alerts", admin);
  check("prepaid low-balance and renewal alerts fire",
    (r.body?.alerts?.prepaid_low || []).some((x) => Number(x.student_id) === p4A) && (r.body?.alerts?.prepaid_renewal || []).some((x) => Number(x.student_id) === p4A),
    JSON.stringify(r.body?.alerts || {}).slice(0, 300));

  r = await call("/api/finance-center", admin, "POST", {
    action: "renew-prepaid", plan_id: plan.id, amount: 60, ends_on: plus(40), method: "cash",
  });
  check("renew prepaid extends remaining and end date",
    r.status === 201 && Number(r.body?.prepaid?.remaining_amount) === 140 && r.body?.prepaid?.ends_on === plus(40) && r.body?.prepaid?.status === "active",
    `${r.status} ${r.text.slice(0, 300)}`);

  r = await call("/api/finance-center", admin, "POST", {
    action: "prepaid", student_id: p4A, amount: 80, coverage_type: "curriculum", curriculum_id: curriculumId, method: "cash",
  });
  check("prepaid curriculum plan is linked to curriculum",
    r.status === 201 && r.body?.prepaid?.coverage_type === "curriculum" && Number(r.body?.prepaid?.curriculum_id) === curriculumId && Number(r.body?.prepaid?.remaining_amount) === 60,
    `${r.status} ${r.text.slice(0, 260)}`);

  /* ---------- 6. Sibling discounts ---------- */
  r = await call("/api/finance-center", admin, "POST", { action: "sibling-discounts", student_id: p4A });
  const sibCreated = r.body?.created || [];
  check("sibling discount applies percentage from settings to siblings",
    r.status === 201 && Number(r.body?.percentage) === 10 && sibCreated.some((d) => Number(d.student_id) === p4A) && sibCreated.some((d) => Number(d.student_id) === p4B),
    `${r.status} ${r.text.slice(0, 300)}`);
  check("sibling discount shows approver and reason",
    sibCreated.every((d) => d.reason === "خصم الإخوة" && Boolean(d.approved_by) && d.source === "sibling"), JSON.stringify(sibCreated[0] || {}).slice(0, 200));
  r = await call("/api/finance-center", admin, "POST", { action: "sibling-discounts", student_id: p4A });
  check("sibling discounts are not duplicated", r.status === 201 && (r.body?.created || []).length === 0 && (r.body?.skipped || []).length >= 2, JSON.stringify(r.body || {}).slice(0, 200));

  /* ---------- 7. Referrals ---------- */
  r = await call("/api/wallet?student_id=1", admin);
  const ownerBalanceBefore = Number(r.body?.wallet?.balance || 0);
  r = await call("/api/finance-center", admin, "POST", { action: "apply-referral", referral_code: "p4ref01", new_student_id: p4B });
  check("referral apply creates accepted referral and discount",
    r.status === 201 && r.body?.referral?.status === "accepted" && Number(r.body?.referral?.new_discount) === 40 && Number(r.body?.referral?.owner_reward) === 25 && Number(r.body?.discount?.value) === 40 && r.body?.discount?.source === "referral",
    `${r.status} ${r.text.slice(0, 340)}`);
  check("referral new discount and owner reward marked applied",
    Number(r.body?.referral?.new_discount_applied) === 1 && Number(r.body?.referral?.owner_reward_credited) === 1 && Number(r.body?.owner_credit?.amount) === 25,
    JSON.stringify(r.body?.referral || {}).slice(0, 240));
  r = await call("/api/wallet?student_id=1", admin);
  check("owner wallet rewarded", Number(r.body?.wallet?.balance || 0) === ownerBalanceBefore + 25, `${ownerBalanceBefore} -> ${r.body?.wallet?.balance}`);

  r = await call("/api/finance-center", admin, "POST", { action: "apply-referral", referral_code: "P4REF01", new_student_id: p4B });
  check("same referral person cannot repeat", r.status === 409 && r.body?.error === "REFERRAL_ALREADY_USED", `${r.status} ${r.text.slice(0, 160)}`);
  r = await call("/api/finance-center", admin, "POST", { action: "apply-referral", referral_code: "P4REF01", new_student_id: 1 });
  check("self-referral is blocked", r.status === 400 && r.body?.error === "SELF_REFERRAL", `${r.status} ${r.text.slice(0, 160)}`);

  r = await call("/api/finance-center?action=referrals", admin);
  check("referral report shows who referred whom and totals",
    r.status === 200 && (r.body?.referrals || []).some((x) => x.referral_code === "P4REF01" && Number(x.applied_student_id) === p4B) && Number(r.body?.totals?.owner_rewards) >= 25,
    JSON.stringify(r.body?.totals || {}).slice(0, 200));
  r = await call("/api/finance-center?action=referrals", student.cookie);
  check("student cannot read referral report", r.status === 403, r.status);

  /* ---------- 8. Sponsorship renewal + sponsor impact report ---------- */
  r = await call(`/api/finance-center?action=sponsor-report&sponsorship_id=${sponsorshipId}`, sponsor.cookie);
  check("sponsor reads own impact report",
    r.status === 200 && r.body?.scope === "sponsor" && (r.body?.beneficiaries || []).some((b) => Number(b.student?.id) === p4A && b.progress?.attendance_total >= 0),
    `${r.status} ${r.text.slice(0, 300)}`);
  const progressKeys = Object.keys((r.body?.beneficiaries || [])[0]?.progress || {});
  check("sponsor report exposes progress only, no finance fields",
    progressKeys.length > 0 && !progressKeys.some((k) => /balance|wallet|amount|discount|invoice|note/i.test(k)) && !JSON.stringify(r.body || {}).includes("balance"),
    JSON.stringify(progressKeys));
  r = await call("/api/finance-center?action=sponsor-report&sponsorship_id=1", sponsor.cookie);
  check("sponsor cannot read another sponsorship report", r.status === 403 || r.status === 404, r.status);
  r = await call("/api/finance-center?action=reports", sponsor.cookie);
  check("sponsor gets 403 on finance reports", r.status === 403, r.status);
  r = await call("/api/wallet", sponsor.cookie);
  check("sponsor gets 403 on wallet", r.status === 403, r.status);

  r = await call("/api/finance-center", admin, "POST", {
    action: "renew-sponsorship", sponsorship_id: sponsorshipId, extension_months: 2, added_amount: 100,
    method: "bank_transfer", proof_reference: "SP-P4-1",
  });
  check("sponsorship renewal extends end date and totals",
    r.status === 201 && r.body?.renewal?.extension_months === 2 && Number(r.body?.sponsorship?.total_amount) === 200 && Number(r.body?.sponsorship?.remaining_amount) === 200 && Boolean(r.body?.sponsorship?.end_date),
    `${r.status} ${r.text.slice(0, 320)}`);
  check("sponsorship renewal creates receipt invoice",
    r.body?.invoice?.kind === "sponsorship_renewal" && Number(r.body?.invoice?.net_amount) === 100 && /^AW-INV-\d{6}$/.test(r.body?.invoice?.invoice_number || ""),
    JSON.stringify(r.body?.invoice || {}).slice(0, 240));

  /* ---------- 9. Finance reports, CSV, needs action ---------- */
  r = await call("/api/finance-center?action=reports&period=month", admin);
  const report = r.body?.report || {};
  check("finance report returns revenue/expenses/net/receivables/teacher dues",
    r.status === 200 && report.revenue && report.expenses && report.net !== undefined && report.receivables && Array.isArray(report.teacher_dues) && report.teacher_dues.some((t) => Number(t.teacher_id) === 1 && Number(t.dues_total) > 0),
    `${r.status} ${r.text.slice(0, 300)}`);
  check("needs action includes overdue invoices and prepaid alerts",
    Array.isArray(report.needs_action?.overdue_invoices) && Array.isArray(report.needs_action?.prepaid_renewal) && Array.isArray(report.needs_action?.sponsorships_due),
    JSON.stringify(report.needs_action || {}).slice(0, 220));
  r = await call("/api/finance-center?action=reports&period=month&format=csv", admin);
  check("finance report CSV downloads",
    r.status === 200 && String(r.headers.get("content-type") || "").includes("text/csv") && r.text.includes("إجمالي الإيراد") && r.text.includes("مستحقات المعلمات"),
    `${r.status} ${String(r.headers.get("content-type") || "")}`);
  r = await call("/api/finance-center?action=reports&period=month", student.cookie);
  check("student cannot read finance reports", r.status === 403, r.status);
  r = await call("/api/finance-center?action=reports&period=month", owner.cookie);
  check("owner reads finance reports", r.status === 200 && Boolean(r.body?.report?.revenue), r.status);

  console.log(`\nPHASE4_RESULT ${pass}/${pass + fail} passed`);
  if (fail > 0) console.log("FAILURES:\n" + failures.join("\n"));
} catch (error) {
  fail += 1;
  console.log("PHASE4_FATAL", error?.stack || error);
} finally {
  try { cleanup(); } catch {}
  try { restoreSettings(); } catch {}
}
process.exit(fail === 0 ? 0 : 1);

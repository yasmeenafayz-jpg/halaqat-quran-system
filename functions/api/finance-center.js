// =========================================================
// الأوَّابين — Finance centre (Phase 4)
// Wallet invoices/receipts, prepaid plans, discounts,
// sibling discounts, referrals, sponsorship renewal report,
// financial reports and "needs action".
//
// Roles: admin/owner all, student/guardian own only,
// sponsor: own sponsorship impact report only (everything
// else 403), teacher: 403 for all finance.
// =========================================================

import { json, requireAuth, writeAudit } from "./_auth.js";
import { resolveUserScope, hasGlobalScope } from "./_scope.js";
import {
  moveWallet,
  ensureWallet,
  settingNumber,
  isPriceAdmin,
  PRICE_NOT_SET_MESSAGE,
} from "./_billing.js";
import {
  money,
  todayCairo,
  addDays,
  resolvePeriod,
  csvResponse,
  createInvoice,
  applyStudentDiscount,
  activeDiscounts,
  walletAlerts,
  studentProgressForSponsor,
  teacherDues,
} from "./_finance.js";

function errorResponse(code, status = 400, extra = {}) {
  return json({ success: false, error: code, ...extra }, status);
}

function roleOf(user) {
  return user?.active_role || user?.role || "";
}

function clean(value, max = 500) {
  return String(value ?? "").trim().slice(0, max);
}

function validId(value) {
  const n = Number(value);
  return Number.isInteger(n) && n > 0;
}

function validDate(value) {
  return /^\d{4}-\d{2}-\d{2}$/.test(clean(value));
}

function addMonths(dateText, months) {
  const [y, m, d] = String(dateText).slice(0, 10).split("-").map(Number);
  const base = new Date(Date.UTC(y, m - 1, 1));
  base.setUTCMonth(base.getUTCMonth() + Number(months || 0));
  const last = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth() + 1, 0)).getUTCDate();
  base.setUTCDate(Math.min(d || 1, last));
  return base.toISOString().slice(0, 10);
}

async function getStudent(db, id) {
  if (!validId(id)) return null;
  return db.prepare(`SELECT id, full_name, status, user_id FROM students WHERE id = ?1 LIMIT 1`).bind(Number(id)).first().catch(async () => {
    return db.prepare(`SELECT id, full_name, status FROM students WHERE id = ?1 LIMIT 1`).bind(Number(id)).first();
  });
}

async function studentAccess(db, user, requestedId) {
  if (hasGlobalScope(user)) return { staff: true, ids: null };
  const role = roleOf(user);
  if (!["student", "guardian"].includes(role)) return { forbidden: true };
  const scope = await resolveUserScope(db, user);
  const ids = scope.studentIds || [];
  if (requestedId) {
    if (!ids.includes(Number(requestedId))) return { forbidden: true };
    return { staff: false, ids: [Number(requestedId)], studentId: Number(requestedId) };
  }
  return { staff: false, ids, studentId: ids[0] || null };
}

async function validatePaymentInput(db, body, requireProof = false) {
  const method = clean(body.method || body.payment_method || "cash", 40).toLowerCase() || "cash";
  const allowed = ["cash", "bank_transfer", "mobile_wallet", "card", "online", "other"];
  if (!allowed.includes(method)) return { error: "INVALID_PAYMENT_METHOD" };
  const proofFileId = Number(body.proof_file_id) > 0 ? Number(body.proof_file_id) : null;
  const proofReference = clean(body.proof_reference, 200) || null;
  if (requireProof && ["bank_transfer", "mobile_wallet"].includes(method) && !proofFileId && !proofReference) {
    return { error: "PROOF_REQUIRED" };
  }
  if (proofFileId) {
    const doc = await db.prepare(`SELECT id FROM documents WHERE id = ?1 LIMIT 1`).bind(proofFileId).first();
    if (!doc) return { error: "PROOF_FILE_NOT_FOUND" };
  }
  return { method, proofFileId, proofReference };
}

async function markOverdueInvoices(db) {
  await db
    .prepare(`
      UPDATE invoices
      SET status = 'overdue', updated_at = CURRENT_TIMESTAMP
      WHERE status = 'due' AND due_at IS NOT NULL AND date(due_at) < ?1
    `)
    .bind(todayCairo())
    .run()
    .catch(() => null);
}

async function listInvoices(db, studentIds = null, filters = {}) {
  const where = ["1 = 1"];
  const params = [];
  if (studentIds) {
    if (!studentIds.length) return [];
    where.push(`student_id IN (${studentIds.map(() => "?").join(",")})`);
    params.push(...studentIds.map(Number));
  }
  if (filters.studentId) {
    where.push(`student_id = ?`);
    params.push(Number(filters.studentId));
  }
  if (filters.status) {
    where.push(`status = ?`);
    params.push(filters.status);
  }
  if (filters.kind) {
    where.push(`kind = ?`);
    params.push(filters.kind);
  }
  const rows = await db
    .prepare(`
      SELECT i.*, s.full_name AS student_name
      FROM invoices i LEFT JOIN students s ON s.id = i.student_id
      WHERE ${where.join(" AND ")}
      ORDER BY i.created_at DESC, i.id DESC
      LIMIT ${filters.limit ? Number(filters.limit) : 300}
    `)
    .bind(...params)
    .all();
  return rows?.results || [];
}

async function listPrepaid(db, studentIds = null, studentId = null) {
  const where = ["1 = 1"];
  const params = [];
  if (studentIds) {
    if (!studentIds.length) return [];
    where.push(`ps.student_id IN (${studentIds.map(() => "?").join(",")})`);
    params.push(...studentIds.map(Number));
  }
  if (studentId) {
    where.push(`ps.student_id = ?`);
    params.push(Number(studentId));
  }
  const rows = await db
    .prepare(`
      SELECT ps.*, s.full_name AS student_name, p.name AS package_name,
             cu.title AS curriculum_name
      FROM prepaid_subscriptions ps
      INNER JOIN students s ON s.id = ps.student_id
      LEFT JOIN packages p ON p.id = ps.package_id
      LEFT JOIN curricula cu ON cu.id = ps.curriculum_id
      WHERE ${where.join(" AND ")}
      ORDER BY ps.created_at DESC, ps.id DESC LIMIT 200
    `)
    .bind(...params)
    .all();
  return rows?.results || [];
}

async function listDiscounts(db, studentIds = null, studentId = null) {
  const where = ["1 = 1"];
  const params = [];
  if (studentIds) {
    if (!studentIds.length) return [];
    where.push(`d.student_id IN (${studentIds.map(() => "?").join(",")})`);
    params.push(...studentIds.map(Number));
  }
  if (studentId) {
    where.push(`d.student_id = ?`);
    params.push(Number(studentId));
  }
  const rows = await db
    .prepare(`
      SELECT d.*, s.full_name AS student_name, u.full_name AS approved_by_name
      FROM discounts d
      LEFT JOIN students s ON s.id = d.student_id
      LEFT JOIN users u ON u.id = d.approved_by
      WHERE ${where.join(" AND ")}
      ORDER BY d.created_at DESC, d.id DESC LIMIT 300
    `)
    .bind(...params)
    .all();
  return rows?.results || [];
}

async function referralReport(db) {
  const maxUses = await settingNumber(db, "referral.max_uses_per_code", 0);
  const validDays = await settingNumber(db, "referral.valid_days", 0);
  const codes = await db
    .prepare(`
      SELECT rc.*, s.full_name AS owner_student_name, u.full_name AS owner_user_name,
             (SELECT COUNT(*) FROM referrals r WHERE r.referral_code = rc.code) AS total_referrals,
             (SELECT COUNT(*) FROM referrals r WHERE r.referral_code = rc.code AND r.status = 'accepted') AS accepted_referrals,
             (SELECT COALESCE(SUM(r.new_discount), 0) FROM referrals r WHERE r.referral_code = rc.code) AS total_new_discounts,
             (SELECT COALESCE(SUM(r.owner_reward), 0) FROM referrals r WHERE r.referral_code = rc.code AND r.owner_reward_credited = 1) AS total_owner_rewards
      FROM referral_codes rc
      LEFT JOIN students s ON s.id = rc.owner_student_id
      LEFT JOIN users u ON u.id = rc.owner_user_id
      ORDER BY total_referrals DESC, rc.id DESC LIMIT 500
    `)
    .all()
    .catch(() => ({ results: [] }));

  const referrals = await db
    .prepare(`
      SELECT r.*, s.full_name AS new_student_name,
             os.full_name AS owner_student_name, ou.full_name AS owner_user_name
      FROM referrals r
      LEFT JOIN students s ON s.id = COALESCE(r.applied_student_id, r.new_student_id)
      LEFT JOIN referral_codes rc ON rc.code = r.referral_code
      LEFT JOIN students os ON os.id = rc.owner_student_id
      LEFT JOIN users ou ON ou.id = rc.owner_user_id
      ORDER BY r.created_at DESC, r.id DESC LIMIT 300
    `)
    .all()
    .catch(() => ({ results: [] }));

  const rows = referrals?.results || [];
  const codeRows = (codes?.results || []).map((row) => ({
    ...row,
    max_uses: maxUses,
    valid_days: validDays,
    remaining_uses: maxUses > 0
      ? Math.max(0, maxUses - Number(row.total_referrals || 0))
      : null,
  }));
  return {
    codes: codeRows,
    referrals: rows,
    settings: {
      max_uses_per_code: maxUses,
      valid_days: validDays,
    },
    totals: {
      referrals: rows.length,
      accepted: rows.filter((r) => r.status === "accepted").length,
      new_discounts: rows.reduce((sum, r) => sum + Number(r.new_discount || 0), 0),
      owner_rewards: rows.reduce((sum, r) => sum + Number(r.owner_reward || 0), 0),
      unique_people: new Set(rows.map((r) => r.applied_student_id || r.new_student_id || r.new_user_id).filter(Boolean)).size,
    },
  };
}

async function buildReport(db, range) {
  const payments = await db
    .prepare(`
      SELECT COALESCE(SUM(amount), 0) AS total, COUNT(*) AS count
      FROM payments WHERE status = 'completed'
        AND date(paid_at) >= ?1 AND date(paid_at) <= ?2
    `)
    .bind(range.start, range.end)
    .first();

  const deposits = await db
    .prepare(`
      SELECT COALESCE(SUM(amount), 0) AS total, COUNT(*) AS count
      FROM wallet_transactions WHERE tx_type = 'deposit'
        AND date(created_at) >= ?1 AND date(created_at) <= ?2
    `)
    .bind(range.start, range.end)
    .first();

  const sponsorshipPayments = await db
    .prepare(`
      SELECT COALESCE(SUM(amount), 0) AS total, COUNT(*) AS count
      FROM sponsorship_payments
      WHERE status = 'completed' AND payment_id IS NULL
        AND date(COALESCE(paid_at, created_at)) >= ?1
        AND date(COALESCE(paid_at, created_at)) <= ?2
    `)
    .bind(range.start, range.end)
    .first()
    .catch(() => ({ total: 0, count: 0 }));

  const expenses = await db
    .prepare(`
      SELECT COALESCE(SUM(amount), 0) AS total, COUNT(*) AS count
      FROM expenses WHERE date(expense_date) >= ?1 AND date(expense_date) <= ?2
    `)
    .bind(range.start, range.end)
    .first();

  const expenseRows = await db
    .prepare(`
      SELECT id, title, category, amount, expense_date, payment_method, notes
      FROM expenses WHERE date(expense_date) >= ?1 AND date(expense_date) <= ?2
      ORDER BY expense_date DESC LIMIT 200
    `)
    .bind(range.start, range.end)
    .all();

  const paymentRows = await db
    .prepare(`
      SELECT p.id, p.amount, p.paid_at, p.payment_method, p.notes, s.full_name AS student_name
      FROM payments p LEFT JOIN students s ON s.id = p.student_id
      WHERE p.status = 'completed' AND date(p.paid_at) >= ?1 AND date(p.paid_at) <= ?2
      ORDER BY p.paid_at DESC LIMIT 200
    `)
    .bind(range.start, range.end)
    .all();

  const invoices = await listInvoices(db, null, { limit: 500 });
  const today = todayCairo();
  const dueInvoices = invoices.filter((inv) => ["due", "overdue"].includes(inv.status));
  const overdueInvoices = dueInvoices.filter((inv) => inv.status === "overdue" || (inv.due_at && inv.due_at < today));
  const duesTotal = dueInvoices.reduce((sum, inv) => sum + Number(inv.net_amount || 0), 0);
  const overdueTotal = overdueInvoices.reduce((sum, inv) => sum + Number(inv.net_amount || 0), 0);

  const dues = await teacherDues(db, range.start, range.end);
  const alerts = await walletAlerts(db, null);

  const sponsorshipsDue = await db
    .prepare(`
      SELECT id, title, sponsor_name, end_date, status FROM sponsorships
      WHERE status IN ('active', 'pending', 'expired')
        AND end_date IS NOT NULL
        AND end_date <= ?1
      ORDER BY end_date ASC LIMIT 50
    `)
    .bind(addDays(today, 14))
    .all()
    .catch(() => ({ results: [] }));

  const revenue = {
    payments: money(payments?.total || 0),
    wallet_deposits: money(deposits?.total || 0),
    sponsorship_payments: money(sponsorshipPayments?.total || 0),
    total: money(Number(payments?.total || 0) + Number(deposits?.total || 0) + Number(sponsorshipPayments?.total || 0)),
  };
  const expenseTotal = money(expenses?.total || 0);

  return {
    range,
    revenue,
    expenses: { total: expenseTotal, count: Number(expenses?.count || 0), rows: expenseRows?.results || [] },
    net: money(revenue.total - expenseTotal),
    receivables: {
      due_count: dueInvoices.length,
      due_total: money(duesTotal),
      overdue_count: overdueInvoices.length,
      overdue_total: money(overdueTotal),
      overdue: overdueInvoices.slice(0, 50),
    },
    teacher_dues: dues,
    teacher_dues_total: money(dues.reduce((sum, row) => sum + Number(row.dues_total || 0), 0)),
    needs_action: {
      low_balance: alerts.low_balance,
      prepaid_low: alerts.prepaid_low,
      prepaid_renewal: alerts.prepaid_renewal,
      overdue_invoices: overdueInvoices.slice(0, 50),
      sponsorships_due: sponsorshipsDue?.results || [],
    },
    payments: paymentRows?.results || [],
  };
}

function reportCsv(report) {
  const rows = [
    ["القسم", "التاريخ/الوصف", "المبلغ", "العملة"],
    ["إيراد مدفوعات", report.range.label, report.revenue.payments, "EGP"],
    ["إيراد إيداعات محفظة", report.range.label, report.revenue.wallet_deposits, "EGP"],
    ["إيراد كفالات", report.range.label, report.revenue.sponsorship_payments, "EGP"],
    ["إجمالي الإيراد", report.range.label, report.revenue.total, "EGP"],
    ["إجمالي المصروف", report.range.label, report.expenses.total, "EGP"],
    ["الصافي", report.range.label, report.net, "EGP"],
    ["مستحقات (فواتير)", report.range.label, report.receivables.due_total, "EGP"],
    ["متأخرات", report.range.label, report.receivables.overdue_total, "EGP"],
    ["مستحقات المعلمات", report.range.label, report.teacher_dues_total, "EGP"],
  ];
  for (const row of report.expenses.rows) {
    rows.push(["مصروف: " + (row.category || ""), `${row.expense_date} ${row.title || ""}`, row.amount, "EGP"]);
  }
  for (const row of report.payments) {
    rows.push(["دفعة: " + (row.student_name || ""), row.paid_at, row.amount, "EGP"]);
  }
  for (const row of report.receivables.overdue) {
    rows.push(["فاتورة متأخرة", `${row.invoice_number} ${row.student_name || ""} ${row.due_at || ""}`, row.net_amount, row.currency || "EGP"]);
  }
  for (const row of report.teacher_dues) {
    rows.push(["مستحق معلمة: " + (row.teacher_name || ""), report.range.label, row.dues_total, "EGP"]);
  }
  return csvResponse(rows, `finance-${report.range.label || "report"}.csv`);
}

async function overview(db, scope) {
  await markOverdueInvoices(db);
  const alerts = await walletAlerts(db, scope.studentId || null);
  const invoices = await listInvoices(db, scope.staff ? null : scope.ids, { limit: 80 });
  const prepaid = await listPrepaid(db, scope.staff ? null : scope.ids, scope.studentId || null);
  const discounts = await listDiscounts(db, scope.staff ? null : scope.ids, scope.studentId || null);
  return {
    alerts,
    invoices,
    prepaid,
    discounts,
    can_manage: scope.staff,
    today: todayCairo(),
  };
}

/* ========================= GET ========================= */

export async function onRequestGet({ request, env }) {
  const auth = await requireAuth(request, env);
  if (!auth.ok) return auth.response;
  const db = env.DB;
  const user = auth.user;
  const role = roleOf(user);
  const url = new URL(request.url);
  const action = clean(url.searchParams.get("action"), 60);

  if (["teacher", "supervisor"].includes(role)) return errorResponse("FORBIDDEN", 403);

  if (role === "sponsor") {
    if (action !== "sponsor-report") return errorResponse("FORBIDDEN", 403);
    if (!hasGlobalScope(user)) {
      const sponsorshipId = Number(url.searchParams.get("sponsorship_id"));
      if (!validId(sponsorshipId)) return errorResponse("FORBIDDEN", 403);
      const sponsorship = await db
        .prepare(`SELECT * FROM sponsorships WHERE id = ?1 AND sponsor_user_id = ?2 LIMIT 1`)
        .bind(sponsorshipId, user.id)
        .first();
      if (!sponsorship) return errorResponse("FORBIDDEN", 403);
      const beneficiaries = await db
        .prepare(`
          SELECT student_id FROM sponsorship_beneficiaries
          WHERE sponsorship_id = ?1 AND status != 'cancelled'
          UNION SELECT target_student_id FROM sponsorships WHERE id = ?1 AND target_student_id IS NOT NULL
        `)
        .bind(sponsorshipId)
        .all();
      const progress = [];
      for (const row of beneficiaries?.results || []) {
        const item = await studentProgressForSponsor(db, row.student_id);
        if (item) progress.push(item);
      }
      return json({
        success: true,
        scope: "sponsor",
        sponsorship: {
          id: sponsorship.id,
          title: sponsorship.title,
          status: sponsorship.status,
          start_date: sponsorship.start_date,
          end_date: sponsorship.end_date,
        },
        beneficiaries: progress,
      });
    }
    return errorResponse("FORBIDDEN", 403);
  }

  if (hasGlobalScope(user)) {
    await markOverdueInvoices(db);
    if (action === "sponsor-report") {
      const sponsorshipId = Number(url.searchParams.get("sponsorship_id"));
      if (!validId(sponsorshipId)) return errorResponse("SPONSORSHIP_ID_REQUIRED");
      const sponsorship = await db.prepare(`SELECT * FROM sponsorships WHERE id = ?1 LIMIT 1`).bind(sponsorshipId).first();
      if (!sponsorship) return errorResponse("SPONSORSHIP_NOT_FOUND", 404);
      const beneficiaries = await db
        .prepare(`
          SELECT student_id FROM sponsorship_beneficiaries WHERE sponsorship_id = ?1 AND status != 'cancelled'
          UNION SELECT target_student_id FROM sponsorships WHERE id = ?1 AND target_student_id IS NOT NULL
        `)
        .bind(sponsorshipId)
        .all();
      const progress = [];
      for (const row of beneficiaries?.results || []) {
        const item = await studentProgressForSponsor(db, row.student_id);
        if (item) progress.push(item);
      }
      return json({
        success: true,
        scope: "all",
        sponsorship: {
          id: sponsorship.id,
          title: sponsorship.title,
          status: sponsorship.status,
          start_date: sponsorship.start_date,
          end_date: sponsorship.end_date,
        },
        beneficiaries: progress,
      });
    }
    if (action === "invoice") {
      const id = Number(url.searchParams.get("id"));
      const invoice = await db
        .prepare(`SELECT i.*, s.full_name AS student_name FROM invoices i LEFT JOIN students s ON s.id = i.student_id WHERE i.id = ?1 LIMIT 1`)
        .bind(id)
        .first();
      if (!invoice) return errorResponse("INVOICE_NOT_FOUND", 404);
      return json({ success: true, invoice });
    }
    if (action === "invoices") {
      return json({ success: true, invoices: await listInvoices(db, null, {
        studentId: Number(url.searchParams.get("student_id")) || null,
        status: clean(url.searchParams.get("status"), 30) || null,
        kind: clean(url.searchParams.get("kind"), 40) || null,
      }) });
    }
    if (action === "prepaid") {
      return json({ success: true, prepaid: await listPrepaid(db, null, Number(url.searchParams.get("student_id")) || null) });
    }
    if (action === "discounts") {
      return json({ success: true, discounts: await listDiscounts(db, null, Number(url.searchParams.get("student_id")) || null) });
    }
    if (action === "referrals") {
      return json({ success: true, ...(await referralReport(db)) });
    }
    if (action === "alerts") {
      return json({ success: true, alerts: await walletAlerts(db, null) });
    }
    if (action === "reports") {
      const range = resolvePeriod(
        url.searchParams.get("period"),
        url.searchParams.get("date"),
        url.searchParams.get("start"),
        url.searchParams.get("end")
      );
      const report = await buildReport(db, range);
      if (url.searchParams.get("format") === "csv") return reportCsv(report);
      return json({ success: true, report });
    }
    return json({ success: true, ...(await overview(db, { staff: true })) });
  }

  const scope = await studentAccess(db, user, Number(url.searchParams.get("student_id")) || null);
  if (scope.forbidden) return errorResponse("FORBIDDEN", 403);
  await markOverdueInvoices(db);

  if (action === "invoice") {
    const id = Number(url.searchParams.get("id"));
    const invoice = await db
      .prepare(`SELECT i.*, s.full_name AS student_name FROM invoices i LEFT JOIN students s ON s.id = i.student_id WHERE i.id = ?1 LIMIT 1`)
      .bind(id)
      .first();
    if (!invoice) return errorResponse("INVOICE_NOT_FOUND", 404);
    if (!scope.ids.includes(Number(invoice.student_id))) return errorResponse("FORBIDDEN", 403);
    return json({ success: true, invoice });
  }
  if (action === "invoices") {
    return json({ success: true, invoices: await listInvoices(db, scope.ids, {
      status: clean(url.searchParams.get("status"), 30) || null,
    }) });
  }
  if (action === "prepaid") {
    return json({ success: true, prepaid: await listPrepaid(db, scope.ids, scope.studentId) });
  }
  if (action === "discounts") {
    return json({ success: true, discounts: await listDiscounts(db, scope.ids, scope.studentId) });
  }
  if (action === "alerts") {
    return json({ success: true, alerts: await walletAlerts(db, scope.studentId) });
  }
  if (action === "reports" || action === "referrals" || action === "sponsor-report") {
    return errorResponse("FORBIDDEN", 403);
  }
  return json({ success: true, ...(await overview(db, scope)) });
}

/* ========================= POST ========================= */

export async function onRequestPost({ request, env }) {
  const auth = await requireAuth(request, env);
  if (!auth.ok) return auth.response;
  const user = auth.user;
  const role = roleOf(user);
  if (!hasGlobalScope(user) || !isPriceAdmin(user)) return errorResponse("FORBIDDEN", 403);
  void role;

  const db = env.DB;
  const body = await request.json().catch(() => ({}));
  const action = clean(body.action, 60);
  const audit = (name, entityType, entityId, details = {}) =>
    writeAudit(env, { userId: user.id, action: name, entityType, entityId: entityId ?? null, details, request });

  if (action === "invoice") {
    const studentId = Number(body.student_id);
    const student = await getStudent(db, studentId);
    if (!student) return errorResponse("STUDENT_NOT_FOUND", 404);
    const amount = money(body.amount);
    if (!(amount > 0)) return errorResponse("AMOUNT_REQUIRED");
    const kind = ["fee", "subscription", "prepaid", "payment"].includes(body.kind) ? body.kind : "fee";
    const appliesTo = kind === "subscription" ? "subscription" : "fee";
    const discount = await applyStudentDiscount(db, studentId, amount, appliesTo);
    const dueAt = validDate(body.due_at) ? clean(body.due_at) : todayCairo();
    const payNow = body.paid_now === true || body.status === "paid";
    let methodInfo = { method: null, proofFileId: null, proofReference: null };
    if (payNow) {
      const v = await validatePaymentInput(db, body, false);
      if (v.error) return errorResponse(v.error);
      methodInfo = v;
    }
    const items = Array.isArray(body.items) ? body.items : null;
    let invoice = await createInvoice(db, {
      document_type: "invoice",
      kind,
      student_id: studentId,
      student_name: student.full_name,
      amount,
      discount_amount: discount.discount_amount,
      net_amount: discount.net_amount,
      status: payNow ? "paid" : "due",
      paid_at: payNow ? new Date().toISOString() : null,
      due_at: dueAt,
      description: clean(body.description, 300) || (kind === "subscription" ? "اشتراك" : "رسوم دراسية"),
      items: items || discount.discounts.map((d) => ({ discount_id: d.id, reason: d.reason, type: d.discount_type, value: d.value, source: d.source })),
      payment_method: methodInfo.method,
      proof_file_id: methodInfo.proofFileId,
      proof_reference: methodInfo.proofReference,
      subscription_id: Number(body.subscription_id) || null,
      created_by: user.id,
    });
    if (payNow && ["fee", "subscription"].includes(kind) && discount.net_amount > 0) {
      const payment = await db
        .prepare(`
          INSERT INTO payments (student_id, subscription_id, amount, currency, payment_method, transaction_reference, paid_at, status, notes, created_at)
          VALUES (?1, ?2, ?3, 'EGP', ?4, ?5, ?6, 'completed', ?7, CURRENT_TIMESTAMP)
          RETURNING id
        `)
        .bind(studentId, Number(body.subscription_id) || null, discount.net_amount, methodInfo.method || "cash", invoice.invoice_number, new Date().toISOString(), `فاتورة ${invoice.invoice_number}`)
        .first();
      invoice = await db.prepare(`UPDATE invoices SET payment_id = ?2 WHERE id = ?1 RETURNING *`).bind(invoice.id, payment.id).first();
    }
    await audit("finance.invoice_created", "invoice", invoice.id, { student_id: studentId, amount, discount: discount.discount_amount, net: discount.net_amount, status: invoice.status });
    return json({ success: true, invoice, discounts: discount.discounts }, 201);
  }

  if (action === "pay-invoice") {
    const id = Number(body.id || body.invoice_id);
    const invoice = await db.prepare(`SELECT * FROM invoices WHERE id = ?1 LIMIT 1`).bind(id).first();
    if (!invoice) return errorResponse("INVOICE_NOT_FOUND", 404);
    if (invoice.status === "cancelled") return errorResponse("INVOICE_CANCELLED", 409);
    if (invoice.status === "paid") return errorResponse("INVOICE_ALREADY_PAID", 409);
    const v = await validatePaymentInput(db, body, false);
    if (v.error) return errorResponse(v.error);
    const paidAt = body.paid_at && !Number.isNaN(Date.parse(body.paid_at)) ? new Date(body.paid_at).toISOString() : new Date().toISOString();
    let paymentId = invoice.payment_id;
    if (["fee", "subscription"].includes(invoice.kind) && Number(invoice.net_amount) > 0) {
      const payment = await db
        .prepare(`
          INSERT INTO payments (student_id, subscription_id, amount, currency, payment_method, transaction_reference, paid_at, status, notes, created_at)
          VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'completed', ?8, CURRENT_TIMESTAMP)
          RETURNING id
        `)
        .bind(invoice.student_id, invoice.subscription_id || null, Number(invoice.net_amount), invoice.currency || "EGP", v.method, invoice.invoice_number, paidAt, `دفع فاتورة ${invoice.invoice_number}`)
        .first();
      paymentId = payment?.id || null;
    }
    const updated = await db
      .prepare(`
        UPDATE invoices SET status = 'paid', paid_amount = net_amount, paid_at = ?2,
          payment_method = ?3, proof_file_id = ?4, proof_reference = ?5,
          payment_id = COALESCE(?6, payment_id), updated_at = CURRENT_TIMESTAMP
        WHERE id = ?1 RETURNING *
      `)
      .bind(id, paidAt, v.method, v.proofFileId, v.proofReference, paymentId || null)
      .first();
    await audit("finance.invoice_paid", "invoice", id, { amount: updated.net_amount, method: v.method, payment_id: paymentId });
    return json({ success: true, invoice: updated });
  }

  if (action === "discount") {
    const studentId = Number(body.student_id);
    const student = await getStudent(db, studentId);
    if (!student) return errorResponse("STUDENT_NOT_FOUND", 404);
    const type = body.discount_type === "percentage" ? "percentage" : "amount";
    const value = Number(body.value);
    if (!(value > 0)) return errorResponse("DISCOUNT_VALUE_REQUIRED");
    if (type === "percentage" && value > 100) return errorResponse("INVALID_PERCENTAGE");
    const reason = clean(body.reason, 300);
    if (!reason) return errorResponse("DISCOUNT_REASON_REQUIRED");
    const startsOn = validDate(body.starts_on) ? clean(body.starts_on) : todayCairo();
    const endsOn = clean(body.ends_on) || null;
    if (endsOn && !validDate(endsOn)) return errorResponse("INVALID_END_DATE");
    if (endsOn && endsOn < startsOn) return errorResponse("INVALID_DATE_RANGE");
    const appliesTo = ["all", "subscription", "session", "fee"].includes(body.applies_to) ? body.applies_to : "all";
    const created = await db
      .prepare(`
        INSERT INTO discounts (student_id, discount_type, value, reason, source, applies_to, starts_on, ends_on, approved_by, status)
        VALUES (?1, ?2, ?3, ?4, 'manual', ?5, ?6, ?7, ?8, 'active') RETURNING *
      `)
      .bind(studentId, type, value, reason, appliesTo, startsOn, endsOn, user.id)
      .first();
    await audit("finance.discount_created", "discount", created.id, { student_id: studentId, type, value, reason });
    return json({ success: true, discount: created }, 201);
  }

  if (action === "cancel-discount") {
    const id = Number(body.id);
    const row = await db.prepare(`SELECT * FROM discounts WHERE id = ?1 LIMIT 1`).bind(id).first();
    if (!row) return errorResponse("DISCOUNT_NOT_FOUND", 404);
    const updated = await db.prepare(`UPDATE discounts SET status = 'cancelled', updated_at = CURRENT_TIMESTAMP WHERE id = ?1 RETURNING *`).bind(id).first();
    await audit("finance.discount_cancelled", "discount", id, {});
    return json({ success: true, discount: updated });
  }

  if (action === "sibling-discounts") {
    let guardianUserId = Number(body.guardian_user_id) > 0 ? Number(body.guardian_user_id) : null;
    if (!guardianUserId && Number(body.student_id) > 0) {
      const g = await db
        .prepare(`SELECT g.user_id FROM student_guardians sg INNER JOIN guardians g ON g.id = sg.guardian_id WHERE sg.student_id = ?1 AND g.user_id IS NOT NULL LIMIT 1`)
        .bind(Number(body.student_id))
        .first();
      guardianUserId = g?.user_id ? Number(g.user_id) : null;
    }
    if (!guardianUserId) return errorResponse("GUARDIAN_REQUIRED");
    const siblings = await db
      .prepare(`
        SELECT DISTINCT s.id, s.full_name FROM student_guardians sg
        INNER JOIN guardians g ON g.id = sg.guardian_id
        INNER JOIN students s ON s.id = sg.student_id
        WHERE g.user_id = ?1 AND s.status = 'active' ORDER BY s.id
      `)
      .bind(guardianUserId)
      .all();
    const list = siblings?.results || [];
    if (list.length < 2) return errorResponse("NO_SIBLINGS", 400);
    let value = Number(body.value);
    if (!(value > 0)) value = await settingNumber(db, "discount.sibling_percentage", 0);
    if (!(value > 0)) return errorResponse("SIBLING_PERCENT_NOT_SET", 400);
    if (value > 100) return errorResponse("INVALID_PERCENTAGE");
    const created = [];
    const skipped = [];
    for (const s of list) {
      const exists = await db
        .prepare(`SELECT id FROM discounts WHERE student_id = ?1 AND source = 'sibling' AND guardian_user_id = ?2 AND status = 'active' LIMIT 1`)
        .bind(s.id, guardianUserId)
        .first();
      if (exists) { skipped.push({ student_id: s.id, discount_id: exists.id }); continue; }
      const row = await db
        .prepare(`
          INSERT INTO discounts (student_id, guardian_user_id, discount_type, value, reason, source, applies_to, starts_on, approved_by, status)
          VALUES (?1, ?2, 'percentage', ?3, 'خصم الإخوة', 'sibling', 'all', ?4, ?5, 'active') RETURNING *
        `)
        .bind(s.id, guardianUserId, value, todayCairo(), user.id)
        .first();
      created.push({ ...row, student_name: s.full_name });
    }
    await audit("finance.sibling_discounts", "discount", null, { guardian_user_id: guardianUserId, value, created: created.length, skipped: skipped.length });
    return json({ success: true, guardian_user_id: guardianUserId, percentage: value, students: list.length, created, skipped }, 201);
  }

  if (action === "apply-referral") {
    const codeText = clean(body.referral_code, 40).toUpperCase();
    const studentId = Number(body.new_student_id || body.student_id);
    const student = await getStudent(db, studentId);
    if (!codeText) return errorResponse("REFERRAL_CODE_REQUIRED");
    if (!student) return errorResponse("STUDENT_NOT_FOUND", 404);
    const code = await db.prepare(`SELECT * FROM referral_codes WHERE code = ?1 LIMIT 1`).bind(codeText).first();
    if (!code) return errorResponse("REFERRAL_CODE_NOT_FOUND", 404);
    if (Number(code.owner_student_id) === studentId || (student.user_id && Number(code.owner_user_id) === Number(student.user_id))) {
      return errorResponse("SELF_REFERRAL", 400);
    }

    const maxUses = await settingNumber(db, "referral.max_uses_per_code", 0);
    const validDays = await settingNumber(db, "referral.valid_days", 0);
    if (validDays > 0) {
      const createdMs = new Date(`${code.created_at || ""}Z`).getTime();
      if (Number.isFinite(createdMs) && Date.now() - createdMs > validDays * 86400 * 1000) {
        return errorResponse("REFERRAL_CODE_EXPIRED", 409, { message: "انتهت صلاحية كود الإحالة." });
      }
    }
    if (maxUses > 0) {
      const used = await db
        .prepare(`SELECT COUNT(*) AS count FROM referrals WHERE referral_code = ?1 AND status != 'cancelled'`)
        .bind(codeText)
        .first();
      if (Number(used?.count || 0) >= maxUses) {
        return errorResponse("REFERRAL_CODE_LIMIT_REACHED", 409, { message: "تم استخدام كود الإحالة بالحد الأقصى المسموح." });
      }
    }

    // Abuse guard: block self-referral of the same student or account.
    if (Number(code.owner_student_id || 0) > 0 && Number(code.owner_student_id) === Number(studentId)) {
      return errorResponse("SELF_REFERRAL", 400);
    }
    if (Boolean(code.owner_user_id) && Boolean(student.user_id) && Number(code.owner_user_id) === Number(student.user_id)) {
      return errorResponse("SELF_REFERRAL", 400);
    }
    const duplicate = await db
      .prepare(`
        SELECT id FROM referrals
        WHERE status != 'cancelled' AND (
          applied_student_id = ?1 OR new_student_id = ?1
          OR (new_user_id IS NOT NULL AND new_user_id IS NOT NULL AND ?2 IS NOT NULL AND new_user_id = ?2)
        ) LIMIT 1
      `)
      .bind(studentId, student.user_id || null)
      .first();
    if (duplicate) return errorResponse("REFERRAL_ALREADY_USED", 409);
    const existingDiscount = await db
      .prepare(`SELECT id FROM discounts WHERE student_id = ?1 AND source = 'referral' AND status = 'active' LIMIT 1`)
      .bind(studentId)
      .first();
    if (existingDiscount) return errorResponse("REFERRAL_ALREADY_USED", 409);

    const newDiscount = await settingNumber(db, "referral.new_discount_amount", 0);
    const ownerReward = await settingNumber(db, "referral.owner_reward_amount", 0);
    const referral = await db
      .prepare(`
        INSERT INTO referrals (referral_code, new_user_id, new_student_id, application_id,
          new_discount, owner_reward, owner_reward_type, status, settled_at,
          new_discount_applied, owner_reward_credited, applied_student_id)
        VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'credit', 'accepted', CURRENT_TIMESTAMP, 0, 0, ?3)
        RETURNING *
      `)
      .bind(codeText, student.user_id || null, studentId, Number(body.application_id) || null, newDiscount, ownerReward)
      .first();

    let discount = null;
    if (newDiscount > 0) {
      discount = await db
        .prepare(`
          INSERT INTO discounts (student_id, discount_type, value, reason, source, applies_to, starts_on, approved_by, status)
          VALUES (?1, 'amount', ?2, ?3, 'referral', 'all', ?4, ?5, 'active') RETURNING *
        `)
        .bind(studentId, newDiscount, `خصم إحالة ${codeText}`, todayCairo(), user.id)
        .first();
      await db.prepare(`UPDATE referrals SET new_discount_applied = 1 WHERE id = ?1`).bind(referral.id).run();
    }

    let ownerStudentId = Number(code.owner_student_id) > 0 ? Number(code.owner_student_id) : null;
    if (!ownerStudentId && code.owner_user_id) {
      const linked = await db
        .prepare(`
          SELECT sg.student_id FROM student_guardians sg
          INNER JOIN guardians g ON g.id = sg.guardian_id
          WHERE g.user_id = ?1 ORDER BY sg.student_id LIMIT 1
        `)
        .bind(code.owner_user_id)
        .first();
      ownerStudentId = linked?.student_id ? Number(linked.student_id) : null;
    }
    let ownerCredit = null;
    if (ownerStudentId && ownerReward > 0) {
      try {
        const credit = await moveWallet(db, {
          studentId: ownerStudentId,
          type: "credit",
          amount: ownerReward,
          reason: `مكافأة إحالة ${codeText}`,
          reference: `referral:${referral.id}`,
          createdBy: user.id,
        });
        ownerCredit = { student_id: ownerStudentId, amount: ownerReward, wallet: credit.wallet, transaction: credit.transaction };
        await db.prepare(`UPDATE referrals SET owner_reward_credited = 1 WHERE id = ?1`).bind(referral.id).run();
      } catch (e) {
        ownerCredit = { error: String(e?.message || e) };
      }
    }
    const fresh = await db.prepare(`SELECT * FROM referrals WHERE id = ?1`).bind(referral.id).first();
    await audit("referral.applied", "referral", referral.id, { code: codeText, new_student_id: studentId, new_discount: newDiscount, owner_reward: ownerReward, owner_credit: Boolean(ownerCredit?.transaction) });
    return json({ success: true, referral: fresh, discount, owner_credit: ownerCredit }, 201);
  }

  if (action === "prepaid") {
    const studentId = Number(body.student_id);
    const student = await getStudent(db, studentId);
    if (!student) return errorResponse("STUDENT_NOT_FOUND", 404);
    let amount = money(body.amount);
    const packageId = Number(body.package_id) || null;
    if (!(amount > 0) && packageId) {
      const pkg = await db.prepare(`SELECT price FROM packages WHERE id = ?1 LIMIT 1`).bind(packageId).first();
      if (pkg && Number(pkg.price) > 0) amount = money(pkg.price);
    }
    if (!(amount > 0)) return errorResponse("AMOUNT_REQUIRED");
    const coverageType = body.coverage_type === "curriculum" ? "curriculum" : "period";
    const curriculumId = Number(body.curriculum_id) || null;
    if (coverageType === "curriculum") {
      if (!validId(curriculumId)) return errorResponse("CURRICULUM_REQUIRED");
      const cur = await db.prepare(`SELECT id FROM curricula WHERE id = ?1 LIMIT 1`).bind(curriculumId).first();
      if (!cur) return errorResponse("CURRICULUM_NOT_FOUND", 404);
    }
    const startsOn = validDate(body.starts_on) ? clean(body.starts_on) : todayCairo();
    const endsOn = validDate(body.ends_on) ? clean(body.ends_on) : null;
    if (endsOn && endsOn < startsOn) return errorResponse("INVALID_DATE_RANGE");
    const pv = await validatePaymentInput(db, body, true);
    if (pv.error) return errorResponse(pv.error);
    const discount = await applyStudentDiscount(db, studentId, amount, "subscription");
    let plan;
    try {
      plan = await db
        .prepare(`
          INSERT INTO prepaid_subscriptions
            (student_id, package_id, amount, remaining_amount, starts_on, ends_on, status,
             coverage_type, curriculum_id, payment_method, proof_file_id, created_by, updated_at)
          VALUES (?1, ?2, ?3, ?3, ?4, ?5, 'active', ?6, ?7, ?8, ?9, ?10, CURRENT_TIMESTAMP)
          RETURNING *
        `)
        .bind(studentId, packageId, discount.net_amount, startsOn, endsOn, coverageType, curriculumId, pv.method, pv.proofFileId, user.id)
        .first();
      const credit = await moveWallet(db, {
        studentId,
        type: "deposit",
        amount: discount.net_amount,
        reason: `اشتراك مقدم #${plan.id}`,
        reference: `prepaid:${plan.id}`,
        createdBy: user.id,
        paymentMethod: pv.method,
        proofFileId: pv.proofFileId,
        proofReference: pv.proofReference,
      });
      const invoice = await createInvoice(db, {
        document_type: "receipt",
        kind: "prepaid",
        student_id: studentId,
        student_name: student.full_name,
        amount,
        discount_amount: discount.discount_amount,
        net_amount: discount.net_amount,
        status: "paid",
        paid_at: new Date().toISOString(),
        description: coverageType === "curriculum" ? `اشتراك مقدم — مقرر #${curriculumId}` : `اشتراك مقدم — فترة ${startsOn}${endsOn ? ` إلى ${endsOn}` : ""}`,
        items: discount.discounts.map((d) => ({ discount_id: d.id, reason: d.reason, type: d.discount_type, value: d.value, source: d.source })),
        payment_method: pv.method,
        proof_file_id: pv.proofFileId,
        proof_reference: pv.proofReference,
        wallet_transaction_id: credit.transaction?.id || null,
        prepaid_id: plan.id,
        created_by: user.id,
      });
      await db.prepare(`UPDATE prepaid_subscriptions SET invoice_id = ?2 WHERE id = ?1`).bind(plan.id, invoice.id).run();
      await db.prepare(`UPDATE wallet_transactions SET invoice_id = ?2 WHERE id = ?1`).bind(credit.transaction.id, invoice.id).run();
      plan = await db.prepare(`SELECT * FROM prepaid_subscriptions WHERE id = ?1`).bind(plan.id).first();
      await audit("finance.prepaid_created", "prepaid_subscription", plan.id, { student_id: studentId, amount, discount: discount.discount_amount, net: discount.net_amount, coverage: coverageType });
      return json({ success: true, prepaid: plan, wallet: credit.wallet, transaction: credit.transaction, invoice, discounts: discount.discounts }, 201);
    } catch (error) {
      const msg = String(error?.message || error);
      if (msg === "INSUFFICIENT_BALANCE") return errorResponse(msg, 409);
      return errorResponse(msg || "PREPAID_FAILED", 400);
    }
  }

  if (action === "renew-prepaid") {
    const planId = Number(body.plan_id || body.id);
    const plan = await db.prepare(`SELECT * FROM prepaid_subscriptions WHERE id = ?1 LIMIT 1`).bind(planId).first();
    if (!plan) return errorResponse("PREPAID_NOT_FOUND", 404);
    if (plan.status === "cancelled") return errorResponse("PREPAID_CANCELLED", 409);
    const student = await getStudent(db, plan.student_id);
    const amount = money(body.amount || 0);
    if (amount < 0) return errorResponse("INVALID_AMOUNT");
    const newEnds = validDate(body.ends_on) ? clean(body.ends_on) : plan.ends_on;
    if (!newEnds && !(amount > 0)) return errorResponse("RENEWAL_REQUIRED");
    const pv = await validatePaymentInput(db, body, amount > 0);
    if (pv.error) return errorResponse(pv.error);
    const discount = amount > 0 ? await applyStudentDiscount(db, plan.student_id, amount, "subscription") : { gross_amount: 0, discount_amount: 0, net_amount: 0, discounts: [] };
    let credit = null;
    if (discount.net_amount > 0) {
      credit = await moveWallet(db, {
        studentId: plan.student_id,
        type: "deposit",
        amount: discount.net_amount,
        reason: `تجديد اشتراك مقدم #${plan.id}`,
        reference: `prepaid-renew:${plan.id}:${Date.now()}`,
        createdBy: user.id,
        paymentMethod: pv.method,
        proofFileId: pv.proofFileId,
        proofReference: pv.proofReference,
      });
    }
    const invoice = amount > 0 ? await createInvoice(db, {
      document_type: "receipt",
      kind: "prepaid_renewal",
      student_id: plan.student_id,
      student_name: student?.full_name || null,
      amount,
      discount_amount: discount.discount_amount,
      net_amount: discount.net_amount,
      status: "paid",
      paid_at: new Date().toISOString(),
      description: `تجديد اشتراك مقدم #${plan.id}`,
      payment_method: pv.method,
      proof_file_id: pv.proofFileId,
      proof_reference: pv.proofReference,
      wallet_transaction_id: credit?.transaction?.id || null,
      prepaid_id: plan.id,
      created_by: user.id,
    }) : null;
    if (credit?.transaction?.id && invoice) {
      await db.prepare(`UPDATE wallet_transactions SET invoice_id = ?2 WHERE id = ?1`).bind(credit.transaction.id, invoice.id).run();
    }
    const updated = await db
      .prepare(`
        UPDATE prepaid_subscriptions SET
          amount = amount + ?2, remaining_amount = COALESCE(remaining_amount, 0) + ?3,
          ends_on = ?4, status = 'active', low_balance_alerted_at = NULL,
          renewal_alerted_at = NULL, invoice_id = COALESCE(?5, invoice_id),
          updated_at = CURRENT_TIMESTAMP
        WHERE id = ?1 RETURNING *
      `)
      .bind(plan.id, discount.net_amount, discount.net_amount, newEnds, invoice?.id || null)
      .first();
    await audit("finance.prepaid_renewed", "prepaid_subscription", plan.id, { added: discount.net_amount, ends_on: newEnds, invoice_id: invoice?.id || null });
    return json({ success: true, prepaid: updated, invoice, wallet: credit?.wallet || null }, 201);
  }

  if (action === "renew-sponsorship") {
    const sponsorshipId = Number(body.sponsorship_id || body.id);
    const sp = await db.prepare(`SELECT * FROM sponsorships WHERE id = ?1 LIMIT 1`).bind(sponsorshipId).first();
    if (!sp) return errorResponse("SPONSORSHIP_NOT_FOUND", 404);
    if (["cancelled"].includes(sp.status)) return errorResponse("SPONSORSHIP_CANCELLED", 409);
    const months = Number(body.extension_months || 0);
    const addedAmount = money(body.added_amount || 0);
    if (!(months > 0) && !(addedAmount > 0)) return errorResponse("RENEWAL_REQUIRED");
    if (months < 0 || addedAmount < 0) return errorResponse("INVALID_RENEWAL");
    const today = todayCairo();
    const baseEnd = sp.end_date && sp.end_date >= today ? sp.end_date : today;
    const newEnd = validDate(body.end_date) ? clean(body.end_date) : (months > 0 ? addMonths(baseEnd, months) : sp.end_date);
    if (newEnd && baseEnd && newEnd < baseEnd) return errorResponse("INVALID_DATE_RANGE");
    const pv = await validatePaymentInput(db, body, addedAmount > 0);
    if (pv.error) return errorResponse(pv.error);
    const beneficiary = await db
      .prepare(`SELECT student_id FROM sponsorship_beneficiaries WHERE sponsorship_id = ?1 AND status != 'cancelled' ORDER BY id LIMIT 1`)
      .bind(sponsorshipId)
      .first();
    const studentId = sp.target_student_id || beneficiary?.student_id || null;
    const student = studentId ? await getStudent(db, studentId) : null;
    let invoice = null;
    if (addedAmount > 0) {
      await db
        .prepare(`
          INSERT INTO sponsorship_payments (sponsorship_id, amount, currency, status, paid_at, notes, created_by, created_at, updated_at)
          VALUES (?1, ?2, ?3, 'completed', ?4, ?5, ?6, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
        `)
        .bind(sponsorshipId, addedAmount, sp.currency || "EGP", new Date().toISOString(), `تجديد كفالة${months > 0 ? ` +${months} شهر` : ""}`, user.id)
        .run();
      invoice = await createInvoice(db, {
        document_type: "receipt",
        kind: "sponsorship_renewal",
        student_id: studentId,
        student_name: student?.full_name || null,
        amount: addedAmount,
        discount_amount: 0,
        net_amount: addedAmount,
        status: "paid",
        paid_at: new Date().toISOString(),
        description: `تجديد كفالة #${sponsorshipId}${months > 0 ? ` لمدة ${months} شهر` : ""}`,
        payment_method: pv.method,
        proof_file_id: pv.proofFileId,
        proof_reference: pv.proofReference,
        sponsorship_id: sponsorshipId,
        created_by: user.id,
      });
    }
    const renewal = await db
      .prepare(`
        INSERT INTO sponsorship_renewals
          (sponsorship_id, previous_end_date, new_end_date, extension_months, added_amount,
           payment_method, proof_file_id, invoice_id, notes, renewed_by)
        VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10) RETURNING *
      `)
      .bind(sponsorshipId, sp.end_date || null, newEnd || null, months || null, addedAmount, pv.method, pv.proofFileId, invoice?.id || null, clean(body.notes, 300) || null, user.id)
      .first();
    await db
      .prepare(`
        UPDATE sponsorships SET
          total_amount = total_amount + ?2, remaining_amount = remaining_amount + ?2,
          end_date = COALESCE(?3, end_date),
          allocated_months = CASE WHEN ?4 > 0 THEN COALESCE(allocated_months, 0) + ?4 ELSE allocated_months END,
          status = CASE WHEN status IN ('pending','expired','completed') THEN 'active' ELSE status END,
          last_renewed_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
        WHERE id = ?1
      `)
      .bind(sponsorshipId, addedAmount, newEnd || null, months || 0)
      .run();
    const sponsorship = await db.prepare(`SELECT * FROM sponsorships WHERE id = ?1`).bind(sponsorshipId).first();
    await audit("sponsorship.renewed", "sponsorship", sponsorshipId, { months, added_amount: addedAmount, new_end_date: newEnd, invoice_id: invoice?.id || null });
    return json({ success: true, renewal, sponsorship, invoice }, 201);
  }

  return errorResponse("INVALID_ACTION");
}

export async function onRequest(context) {
  switch (context.request.method.toUpperCase()) {
    case "GET":
      return onRequestGet(context);
    case "POST":
      return onRequestPost(context);
    default:
      return errorResponse("METHOD_NOT_ALLOWED", 405);
  }
}

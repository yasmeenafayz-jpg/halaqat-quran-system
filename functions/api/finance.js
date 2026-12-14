// =========================================================
// الأوَّابين — Revenue and expenses
// functions/api/finance.js
//
// Staff only. The API reads the existing `payments` and
// `expenses` tables. It adds no new table and no new column.
//
// GET   summary + latest payments + expenses
// POST  add one expense
// =========================================================

import {
  json,
  requireAuth,
  writeAudit,
  hasPermission,
} from "./_auth.js";

import { hasGlobalScope } from "./_scope.js";

function errorResponse(code, status = 400) {
  return json({ success: false, error: code }, status);
}

function clean(value) {
  return typeof value === "string" ? value.trim() : "";
}

function toAmount(value) {
  const amount = Number(value);
  return Number.isFinite(amount) && amount > 0 ? amount : 0;
}

function isValidDate(value) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value);
}

export async function onRequestGet(context) {
  const { request, env } = context;

  const db = env?.DB;
  if (!db) return errorResponse("DATABASE_NOT_CONFIGURED", 503);

  const auth = await requireAuth(request, env);
  if (!auth.ok) return auth.response;

  if (!hasGlobalScope(auth.user)) {
    return errorResponse("FORBIDDEN", 403);
  }

  const paymentsMonth = await db
    .prepare(`
      SELECT COALESCE(SUM(amount), 0) AS total
      FROM payments
      WHERE status = 'completed'
        AND paid_at >= date('now', 'start of month')
        AND paid_at < date('now', '+1 day')
    `)
    .first();

  const paymentsTotal = await db
    .prepare(`
      SELECT COALESCE(SUM(amount), 0) AS total
      FROM payments
      WHERE status = 'completed'
    `)
    .first();

  const expensesMonth = await db
    .prepare(`
      SELECT COALESCE(SUM(amount), 0) AS total
      FROM expenses
      WHERE expense_date >= date('now', 'start of month')
    `)
    .first();

  const expensesTotal = await db
    .prepare(`
      SELECT COALESCE(SUM(amount), 0) AS total
      FROM expenses
    `)
    .first();

  const recentPayments = await db
    .prepare(`
      SELECT p.id, p.amount, p.currency, p.status, p.paid_at,
             s.full_name AS student_name
      FROM payments p
      LEFT JOIN students s ON s.id = p.student_id
      ORDER BY p.paid_at DESC
      LIMIT 10
    `)
    .all();

  const expenses = await db
    .prepare(`
      SELECT e.id, e.title, e.category, e.amount, e.currency,
             e.expense_date, e.payment_method, e.notes,
             u.full_name AS created_by_name
      FROM expenses e
      LEFT JOIN users u ON u.id = e.created_by
      ORDER BY e.expense_date DESC, e.id DESC
      LIMIT 100
    `)
    .all();

  const thisMonth = Number(paymentsMonth?.total || 0);
  const monthExpenses = Number(expensesMonth?.total || 0);

  return json({
    success: true,
    summary: {
      payments_this_month: thisMonth,
      payments_total: Number(paymentsTotal?.total || 0),
      expenses_this_month: monthExpenses,
      expenses_total: Number(expensesTotal?.total || 0),
      net_this_month: thisMonth - monthExpenses,
    },
    recent_payments: recentPayments?.results || [],
    expenses: expenses?.results || [],
  });
}

export async function onRequestPost(context) {
  const { request, env } = context;

  const db = env?.DB;
  if (!db) return errorResponse("DATABASE_NOT_CONFIGURED", 503);

  const auth = await requireAuth(request, env);
  if (!auth.ok) return auth.response;

  const allowed =
    hasGlobalScope(auth.user) ||
    (await hasPermission(db, auth.user, "payments.write"));

  if (!allowed) return errorResponse("FORBIDDEN", 403);

  let body;
  try {
    body = await request.json();
  } catch {
    return errorResponse("INVALID_JSON");
  }

  if (!body || typeof body !== "object") {
    return errorResponse("INVALID_REQUEST_BODY");
  }

  const title = clean(body.title);
  const amount = toAmount(body.amount);
  const expenseDate = clean(body.expense_date) || new Date().toISOString().slice(0, 10);

  if (title.length < 3) return errorResponse("TITLE_REQUIRED");
  if (!amount) return errorResponse("AMOUNT_REQUIRED");
  if (!isValidDate(expenseDate)) return errorResponse("INVALID_DATE");

  const created = await db
    .prepare(`
      INSERT INTO expenses (
        title,
        category,
        amount,
        currency,
        expense_date,
        payment_method,
        reference,
        notes,
        created_by
      )
      VALUES (?1, ?2, ?3, 'EGP', ?4, ?5, ?6, ?7, ?8)
      RETURNING id, title, amount, expense_date
    `)
    .bind(
      title,
      clean(body.category) || null,
      amount,
      expenseDate,
      clean(body.payment_method) || null,
      clean(body.reference) || null,
      clean(body.notes) || null,
      auth.user.id
    )
    .first();

  await writeAudit(env, {
    userId: auth.user.id,
    action: "expense_created",
    entityType: "expense",
    entityId: created?.id ?? null,
    details: { amount, title },
    request,
  });

  return json(
    {
      success: true,
      message: "تم تسجيل المصروف.",
      data: created,
    },
    201
  );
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

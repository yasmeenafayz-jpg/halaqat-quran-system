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

function csvCell(value) {
  const text = value === null || value === undefined ? "" : String(value);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function csvResponse(rows, filename) {
  const header = [
    "النوع",
    "التاريخ",
    "الطالبة",
    "الوصف",
    "المبلغ",
    "العملة",
  ];

  const body = [header, ...rows]
    .map((row) => row.map(csvCell).join(","))
    .join("\r\n");

  return new Response(`\uFEFF${body}`, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
}

/**
 * Resolves a reporting period. The date is optional and defaults
 * to today in Cairo.
 *   day   -> one day
 *   month -> first to last day of the month
 *   year  -> first to last day of the year
 */
function resolvePeriod(period, dateValue) {
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Cairo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());

  const safePeriod = ["day", "month", "year"].includes(period) ? period : "month";
  const clean = (dateValue || "").trim();

  let base = today;

  if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) {
    base = clean;
  } else if (/^\d{4}-\d{2}$/.test(clean)) {
    base = `${clean}-01`;
  } else if (/^\d{4}$/.test(clean)) {
    base = `${clean}-01-01`;
  }

  const year = Number(base.slice(0, 4));
  const month = Number(base.slice(5, 7));

  if (safePeriod === "day") {
    return { period: safePeriod, start: base, end: base, label: base };
  }

  if (safePeriod === "year") {
    return {
      period: safePeriod,
      start: `${year}-01-01`,
      end: `${year}-12-31`,
      label: String(year),
    };
  }

  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const monthText = String(month).padStart(2, "0");

  return {
    period: safePeriod,
    start: `${year}-${monthText}-01`,
    end: `${year}-${monthText}-${String(lastDay).padStart(2, "0")}`,
    label: `${year}-${monthText}`,
  };
}

async function reportPayload(db, period, dateValue) {
  const range = resolvePeriod(period, dateValue);

  const income = await db
    .prepare(`
      SELECT COALESCE(SUM(amount), 0) AS total, COUNT(*) AS count
      FROM payments
      WHERE status = 'completed'
        AND date(paid_at) >= ?1
        AND date(paid_at) <= ?2
    `)
    .bind(range.start, range.end)
    .first();

  const spending = await db
    .prepare(`
      SELECT COALESCE(SUM(amount), 0) AS total, COUNT(*) AS count
      FROM expenses
      WHERE date(expense_date) >= ?1
        AND date(expense_date) <= ?2
    `)
    .bind(range.start, range.end)
    .first();

  const byDayIncome = await db
    .prepare(`
      SELECT date(paid_at) AS day, COALESCE(SUM(amount), 0) AS income
      FROM payments
      WHERE status = 'completed'
        AND date(paid_at) >= ?1
        AND date(paid_at) <= ?2
      GROUP BY date(paid_at)
    `)
    .bind(range.start, range.end)
    .all();

  const byDayExpense = await db
    .prepare(`
      SELECT date(expense_date) AS day, COALESCE(SUM(amount), 0) AS expense
      FROM expenses
      WHERE date(expense_date) >= ?1
        AND date(expense_date) <= ?2
      GROUP BY date(expense_date)
    `)
    .bind(range.start, range.end)
    .all();

  const dayMap = new Map();

  for (const row of byDayIncome?.results || []) {
    dayMap.set(row.day, {
      day: row.day,
      income: Number(row.income || 0),
      expense: 0,
    });
  }

  for (const row of byDayExpense?.results || []) {
    const current = dayMap.get(row.day) || { day: row.day, income: 0, expense: 0 };
    current.expense = Number(row.expense || 0);
    dayMap.set(row.day, current);
  }

  const perStudent = await db
    .prepare(`
      SELECT p.student_id,
             COALESCE(s.full_name, 'غير مرتبطة بطالبة') AS student_name,
             COUNT(*) AS payments_count,
             COALESCE(SUM(p.amount), 0) AS total
      FROM payments p
      LEFT JOIN students s ON s.id = p.student_id
      WHERE p.status = 'completed'
        AND date(p.paid_at) >= ?1
        AND date(p.paid_at) <= ?2
      GROUP BY p.student_id
      ORDER BY total DESC
    `)
    .bind(range.start, range.end)
    .all();

  const paymentRows = await db
    .prepare(`
      SELECT p.id, p.amount, p.currency, p.paid_at, p.payment_method,
             p.notes, s.full_name AS student_name
      FROM payments p
      LEFT JOIN students s ON s.id = p.student_id
      WHERE p.status = 'completed'
        AND date(p.paid_at) >= ?1
        AND date(p.paid_at) <= ?2
      ORDER BY p.paid_at DESC, p.id DESC
    `)
    .bind(range.start, range.end)
    .all();

  const expenseRows = await db
    .prepare(`
      SELECT e.id, e.title, e.category, e.amount, e.currency,
             e.expense_date, e.payment_method
      FROM expenses e
      WHERE date(e.expense_date) >= ?1
        AND date(e.expense_date) <= ?2
      ORDER BY e.expense_date DESC, e.id DESC
    `)
    .bind(range.start, range.end)
    .all();

  const totalIncome = Number(income?.total || 0);
  const totalExpenses = Number(spending?.total || 0);

  return {
    range,
    totals: {
      income: totalIncome,
      expenses: totalExpenses,
      net: totalIncome - totalExpenses,
      payments_count: Number(income?.count || 0),
      expenses_count: Number(spending?.count || 0),
    },
    by_day: [...dayMap.values()].sort((a, b) => (a.day < b.day ? 1 : -1)),
    by_student: perStudent?.results || [],
    payments: paymentRows?.results || [],
    expenses: expenseRows?.results || [],
  };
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

  const url = new URL(request.url);
  const period = url.searchParams.get("period");

  if (period) {
    const report = await reportPayload(
      db,
      period,
      url.searchParams.get("date")
    );

    if (url.searchParams.get("format") === "csv") {
      const rows = [];

      for (const payment of report.payments) {
        rows.push([
          "إيراد",
          payment.paid_at,
          payment.student_name || "",
          payment.notes || payment.payment_method || "دفعة",
          payment.amount,
          payment.currency || "EGP",
        ]);
      }

      for (const expense of report.expenses) {
        rows.push([
          "مصروف",
          expense.expense_date,
          "",
          expense.title,
          expense.amount,
          expense.currency || "EGP",
        ]);
      }

      return csvResponse(
        rows,
        `finance-${report.range.period}-${report.range.label}.csv`
      );
    }

    return json({ success: true, report });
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

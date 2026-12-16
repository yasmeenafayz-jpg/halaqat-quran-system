// =========================================================
// الأوَّابين — Wallet and session charging helpers
// Shared by wallet.js, circle-room.js and sessions.js.
// Prices come from settings and teacher_rates only.
// =========================================================

import { applyStudentDiscount, createInvoice } from "./_finance.js";

export const PRICE_NOT_SET_MESSAGE = "السعر غير محدد، تحدده الإدارة";

export function isPriceAdmin(user) {
  const roles =
    typeof user?.active_role === "string" && user.active_role.trim() !== ""
      ? [user.active_role.trim()]
      : Array.isArray(user?.roles)
        ? user.roles
        : user?.role
          ? [user.role]
          : [];

  return roles.includes("admin") || roles.includes("owner");
}

export async function settingValue(db, key, fallback = "0") {
  const row = await db
    .prepare(`SELECT value FROM settings WHERE key = ?1 LIMIT 1`)
    .bind(key)
    .first();

  return row?.value ?? fallback;
}

export async function settingNumber(db, key, fallback = 0) {
  const value = Number(await settingValue(db, key, String(fallback)));
  return Number.isFinite(value) ? value : fallback;
}

/**
 * Returns a positive price from settings, or null when the admin
 * has not set it. A missing key, an empty value or zero all mean
 * "not set". Callers must stop the operation, not use zero.
 */
export async function settingPrice(db, key) {
  const row = await db
    .prepare(`SELECT value FROM settings WHERE key = ?1 LIMIT 1`)
    .bind(key)
    .first();

  const raw = String(row?.value ?? "").trim();

  if (raw === "") return null;

  const value = Number(raw);

  return Number.isFinite(value) && value > 0 ? value : null;
}

/**
 * Saves one price change in price_history. Skips when the value
 * did not change. Keeps the old value, the new value, who changed
 * it and when.
 */
export async function recordPriceChange(
  db,
  { key, itemType = "setting", itemId = null, label = null, oldValue = null, newValue = null, userId = null }
) {
  const normalize = (value) => {
    if (value === null || value === undefined || value === "") return null;
    const number = Number(value);
    return Number.isFinite(number) ? number : null;
  };

  const oldNumber = normalize(oldValue);
  const newNumber = normalize(newValue);

  if (oldNumber === newNumber) return false;

  await db
    .prepare(`
      INSERT INTO price_history
        (price_key, item_type, item_id, label, old_value, new_value, changed_by)
      VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
    `)
    .bind(
      String(key),
      itemType,
      itemId === null || itemId === undefined ? null : String(itemId),
      label,
      oldNumber,
      newNumber,
      userId ?? null
    )
    .run();

  return true;
}

/**
 * Returns the teacher hour rate, or the academy hour price.
 * Returns null when neither is set. Zero is never a price.
 */
export async function teacherHourRate(db, teacherId) {
  if (teacherId) {
    const row = await db
      .prepare(`SELECT hour_rate FROM teacher_rates WHERE teacher_id = ?1 LIMIT 1`)
      .bind(teacherId)
      .first();

    const own = Number(row?.hour_rate);

    if (row?.hour_rate !== null && row?.hour_rate !== undefined && Number.isFinite(own) && own > 0) {
      return own;
    }
  }

  return settingPrice(db, "fee.individual_hour");
}

export async function ensureWallet(db, studentId) {
  const existing = await db
    .prepare(`SELECT * FROM student_wallets WHERE student_id = ?1`)
    .bind(studentId)
    .first();

  if (existing) return existing;

  return db
    .prepare(`
      INSERT INTO student_wallets (student_id, balance, currency)
      VALUES (?1, 0, 'EGP')
      RETURNING *
    `)
    .bind(studentId)
    .first();
}

/**
 * Adds one wallet movement and returns the new balance.
 * type: deposit | charge | credit | refund | adjustment
 * A negative amount is allowed only for charge/adjustment.
 */
export async function moveWallet(
  db,
  {
    studentId,
    type,
    amount,
    reason = null,
    reference = null,
    createdBy = null,
    paymentMethod = null,
    proofFileId = null,
    proofReference = null,
    invoiceId = null,
  }
) {
  const wallet = await ensureWallet(db, studentId);
  const delta = Number(amount);

  if (!Number.isFinite(delta) || delta === 0) {
    throw new Error("INVALID_AMOUNT");
  }

  let signed = delta;

  if (type === "charge") {
    signed = -Math.abs(delta);
  } else if (type === "deposit" || type === "credit" || type === "refund") {
    signed = Math.abs(delta);
  }

  const balanceBefore = Number(wallet.balance || 0);
  const balanceAfter = balanceBefore + signed;

  if (balanceAfter < 0) {
    throw new Error("INSUFFICIENT_BALANCE");
  }

  await db
    .prepare(`
      UPDATE student_wallets
      SET balance = ?2, updated_at = CURRENT_TIMESTAMP
      WHERE student_id = ?1
    `)
    .bind(studentId, balanceAfter)
    .run();

  const transaction = await db
    .prepare(`
      INSERT INTO wallet_transactions
        (student_id, tx_type, amount, balance_after, balance_before, reason, reference,
         created_by, payment_method, proof_file_id, proof_reference, invoice_id)
      VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
      RETURNING *
    `)
    .bind(
      studentId,
      type,
      signed,
      balanceAfter,
      balanceBefore,
      reason,
      reference,
      createdBy,
      paymentMethod,
      proofFileId,
      proofReference,
      invoiceId
    )
    .first();

  if (signed < 0) {
    const plans = await db
      .prepare(`
        SELECT id, remaining_amount FROM prepaid_subscriptions
        WHERE student_id = ?1 AND status = 'active' AND remaining_amount > 0
        ORDER BY ends_on IS NULL, ends_on ASC, id ASC
      `)
      .bind(studentId)
      .all()
      .catch(() => ({ results: [] }));
    let left = Math.abs(signed);
    for (const plan of plans?.results || []) {
      if (left <= 0) break;
      const take = Math.min(Number(plan.remaining_amount || 0), left);
      if (take <= 0) continue;
      await db
        .prepare(`UPDATE prepaid_subscriptions SET remaining_amount = MAX(0, remaining_amount - ?2), updated_at = CURRENT_TIMESTAMP WHERE id = ?1`)
        .bind(plan.id, take)
        .run();
      left -= take;
    }
  }

  const threshold = await settingNumber(db, "fee.low_balance_threshold", 0);

  return {
    wallet: {
      student_id: studentId,
      balance: balanceAfter,
      currency: wallet.currency || "EGP",
      low_balance: threshold > 0 && balanceAfter < threshold,
      low_balance_threshold: threshold,
    },
    transaction,
  };
}

/**
 * Charges one completed individual session by the minute.
 * The rate is the teacher hour rate, or the academy hour price.
 * It charges once per session (reference `session:<id>`).
 */
export async function chargeIndividualSession(db, sessionId, userId = null) {
  const session = await db
    .prepare(`
      SELECT s.id, s.student_id, s.teacher_id, s.start_time, s.end_time,
             s.status, s.session_date, c.circle_type, c.name AS circle_name
      FROM sessions s
      LEFT JOIN circles c ON c.id = s.circle_id
      WHERE s.id = ?1
      LIMIT 1
    `)
    .bind(sessionId)
    .first();

  if (!session) {
    return { charged: false, reason: "SESSION_NOT_FOUND" };
  }

  if (session.circle_type !== "individual" || !session.student_id) {
    return { charged: false, reason: "NOT_AN_INDIVIDUAL_SESSION" };
  }

  if (session.status !== "completed") {
    return { charged: false, reason: "SESSION_NOT_COMPLETED" };
  }

  const reference = `session:${sessionId}`;

  const already = await db
    .prepare(`
      SELECT id FROM wallet_transactions
      WHERE student_id = ?1 AND reference = ?2
      LIMIT 1
    `)
    .bind(session.student_id, reference)
    .first();

  if (already) {
    return { charged: false, reason: "ALREADY_CHARGED" };
  }

  const rate = await teacherHourRate(db, session.teacher_id);

  if (!(rate > 0)) {
    return {
      charged: false,
      reason: "PRICE_NOT_SET",
      error: "PRICE_NOT_SET",
      message: PRICE_NOT_SET_MESSAGE,
    };
  }

  const minutes = sessionMinutes(session.start_time, session.end_time);

  if (!(minutes > 0)) {
    return { charged: false, reason: "NO_DURATION" };
  }

  const gross = Math.round(((rate * minutes) / 60) * 100) / 100;
  const discount = await applyStudentDiscount(db, session.student_id, gross, "session");
  const amount = discount.net_amount;

  if (!(amount > 0)) {
    const invoice = await createInvoice(db, {
      document_type: "invoice",
      kind: "session_charge",
      student_id: session.student_id,
      amount: gross,
      discount_amount: discount.discount_amount,
      net_amount: 0,
      status: "paid",
      paid_at: new Date().toISOString(),
      description: `حصة فردية ${session.session_date} (${minutes} دقيقة)`,
      created_by: userId,
    });
    return { charged: false, reason: "FULLY_DISCOUNTED", amount: 0, gross_amount: gross, discount_amount: discount.discount_amount, minutes, rate, invoice };
  }

  try {
    const result = await moveWallet(db, {
      studentId: session.student_id,
      type: "charge",
      amount,
      reason: `حصة فردية ${session.session_date} (${minutes} دقيقة)`,
      reference,
      createdBy: userId,
    });

    const invoice = await createInvoice(db, {
      document_type: "invoice",
      kind: "session_charge",
      student_id: session.student_id,
      amount: gross,
      discount_amount: discount.discount_amount,
      net_amount: amount,
      status: "paid",
      paid_at: new Date().toISOString(),
      description: `حصة فردية ${session.session_date} (${minutes} دقيقة)`,
      wallet_transaction_id: result.transaction.id,
      created_by: userId,
    });

    return {
      charged: true,
      amount,
      gross_amount: gross,
      discount_amount: discount.discount_amount,
      minutes,
      rate,
      balance: result.wallet.balance,
      invoice,
    };
  } catch (error) {
    return {
      charged: false,
      reason: error?.message || "CHARGE_FAILED",
      amount,
      minutes,
      rate,
    };
  }
}

export function sessionMinutes(startTime, endTime) {
  const toMinutes = (value) => {
    const match = /^(\d{1,2}):(\d{2})/.exec(String(value || ""));
    if (!match) return null;
    return Number(match[1]) * 60 + Number(match[2]);
  };

  const start = toMinutes(startTime);
  const end = toMinutes(endTime);

  if (start === null || end === null) return 0;
  return end > start ? end - start : 0;
}

export function hijriDate(date = new Date()) {
  try {
    return new Intl.DateTimeFormat("ar-SA-u-ca-islamic-umalqura", {
      year: "numeric",
      month: "long",
      day: "numeric",
    }).format(date);
  } catch {
    return null;
  }
}

// =========================================================
// الأوَّابين — Student credit wallet and prepaid fees
// functions/api/wallet.js
//
// GET  ?student_id=       balance, full movement history,
//                         prepaid plans, prices.
// GET  ?action=pricing    academy prices and teacher rates
//                         (admin only).
// POST action=deposit     admin adds credit (one prepaid payment).
// POST action=charge      admin deducts for a reason.
// POST action=charge-session  charge one completed individual
//                         session by the minute.
// POST action=pricing     admin sets the prices.
// =========================================================

import {
  json,
  requireAuth,
  writeAudit,
} from "./_auth.js";

import {
  resolveUserScope,
  hasGlobalScope,
} from "./_scope.js";

import {
  moveWallet,
  ensureWallet,
  chargeIndividualSession,
  settingNumber,
  teacherHourRate,
} from "./_billing.js";

function errorResponse(code, status = 400) {
  return json({ success: false, error: code }, status);
}

function money(value) {
  const amount = Number(value);
  return Number.isFinite(amount) ? Math.round(amount * 100) / 100 : 0;
}

async function pricingPayload(db) {
  const subscription = await settingNumber(db, "fee.subscription_amount", 0);
  const hour = await settingNumber(db, "fee.individual_hour", 0);
  const threshold = await settingNumber(db, "fee.low_balance_threshold", 0);

  const rates = await db
    .prepare(`
      SELECT tr.teacher_id, tr.hour_rate, tr.share_percent,
             t.full_name AS teacher_name
      FROM teacher_rates tr
      INNER JOIN teachers t ON t.id = tr.teacher_id
      ORDER BY t.full_name
    `)
    .all();

  const teachers = await db
    .prepare(`
      SELECT id, full_name FROM teachers
      WHERE status = 'active'
      ORDER BY full_name
    `)
    .all();

  return {
    subscription_amount: subscription,
    individual_hour: hour,
    low_balance_threshold: threshold,
    teacher_rates: rates?.results || [],
    teachers: teachers?.results || [],
  };
}

async function walletPayload(db, studentId) {
  const student = await db
    .prepare(`
      SELECT id, full_name, student_code FROM students
      WHERE id = ?1 AND status != 'deleted'
      LIMIT 1
    `)
    .bind(studentId)
    .first();

  if (!student) return null;

  const wallet = await ensureWallet(db, studentId);
  const threshold = await settingNumber(db, "fee.low_balance_threshold", 0);

  const transactions = await db
    .prepare(`
      SELECT tx.id, tx.tx_type, tx.amount, tx.balance_after, tx.reason,
             tx.reference, tx.created_at, u.full_name AS created_by_name
      FROM wallet_transactions tx
      LEFT JOIN users u ON u.id = tx.created_by
      WHERE tx.student_id = ?1
      ORDER BY tx.created_at DESC, tx.id DESC
      LIMIT 200
    `)
    .bind(studentId)
    .all();

  const prepaid = await db
    .prepare(`
      SELECT ps.id, ps.amount, ps.starts_on, ps.ends_on, ps.status,
             p.name AS package_name
      FROM prepaid_subscriptions ps
      LEFT JOIN packages p ON p.id = ps.package_id
      WHERE ps.student_id = ?1
      ORDER BY ps.created_at DESC
      LIMIT 20
    `)
    .bind(studentId)
    .all();

  const circle = await db
    .prepare(`
      SELECT c.id, c.name, c.circle_type, c.teacher_id,
             t.full_name AS teacher_name
      FROM circle_enrollments ce
      INNER JOIN circles c ON c.id = ce.circle_id
      LEFT JOIN teachers t ON t.id = c.teacher_id
      WHERE ce.student_id = ?1
        AND ce.status IN ('active', 'paused')
      ORDER BY ce.id DESC
      LIMIT 1
    `)
    .bind(studentId)
    .first();

  const rate = circle?.teacher_id
    ? await teacherHourRate(db, circle.teacher_id)
    : await settingNumber(db, "fee.individual_hour", 0);

  return {
    student,
    wallet: {
      balance: money(wallet.balance),
      currency: wallet.currency || "EGP",
      low_balance: threshold > 0 && money(wallet.balance) < threshold,
      low_balance_threshold: threshold,
    },
    circle: circle || null,
    hour_rate: money(rate),
    subscription_amount: await settingNumber(db, "fee.subscription_amount", 0),
    transactions: transactions?.results || [],
    prepaid: prepaid?.results || [],
  };
}

export async function onRequestGet({ request, env }) {
  const auth = await requireAuth(request, env);

  if (!auth.ok) return auth.response;

  const db = env.DB;
  const url = new URL(request.url);

  if (url.searchParams.get("action") === "pricing") {
    if (!hasGlobalScope(auth.user)) return errorResponse("FORBIDDEN", 403);

    return json({
      success: true,
      pricing: await pricingPayload(db),
    });
  }

  const scope = await resolveUserScope(db, auth.user);
  const requested = Number(url.searchParams.get("student_id"));

  let studentId = null;

  if (Number.isInteger(requested) && requested > 0) {
    if (!scope.all && !scope.studentIds.includes(requested)) {
      return errorResponse("FORBIDDEN", 403);
    }
    studentId = requested;
  } else if (scope.all) {
    const rows = await db
      .prepare(`
        SELECT id, full_name, student_code FROM students
        WHERE status = 'active'
        ORDER BY full_name
        LIMIT 300
      `)
      .all();

    const students = rows?.results || [];

    const wallets = await db
      .prepare(`
        SELECT sw.student_id, sw.balance, sw.currency
        FROM student_wallets sw
        ORDER BY sw.balance ASC
      `)
      .all();

    return json({
      success: true,
      students,
      wallets: wallets?.results || [],
      pricing: await pricingPayload(db),
      low_balance_threshold: await settingNumber(db, "fee.low_balance_threshold", 0),
    });
  } else if (scope.studentIds.length === 1) {
    studentId = scope.studentIds[0];
  } else {
    return json({
      success: true,
      students: scope.studentIds,
      wallet: null,
    });
  }

  const payload = await walletPayload(db, studentId);

  if (!payload) return errorResponse("STUDENT_NOT_FOUND", 404);

  return json({ success: true, ...payload });
}

export async function onRequestPost({ request, env }) {
  const auth = await requireAuth(request, env);

  if (!auth.ok) return auth.response;

  const db = env.DB;
  const body = await request.json().catch(() => ({}));
  const action = String(body.action || "").trim();

  if (action === "pricing") {
    if (!hasGlobalScope(auth.user)) return errorResponse("FORBIDDEN", 403);

    const rows = [
      ["fee.subscription_amount", body.subscription_amount],
      ["fee.individual_hour", body.individual_hour],
      ["fee.low_balance_threshold", body.low_balance_threshold],
    ];

    for (const [key, value] of rows) {
      if (value === undefined || value === null || value === "") continue;

      const number = Number(value);
      if (!Number.isFinite(number) || number < 0) {
        return errorResponse("INVALID_PRICE");
      }

      await db
        .prepare(`
          INSERT INTO settings (key, value, updated_at)
          VALUES (?1, ?2, CURRENT_TIMESTAMP)
          ON CONFLICT(key) DO UPDATE SET
            value = excluded.value,
            updated_at = CURRENT_TIMESTAMP
        `)
        .bind(key, String(number))
        .run();
    }

    const rates = Array.isArray(body.teacher_rates) ? body.teacher_rates : [];

    for (const rate of rates) {
      const teacherId = Number(rate.teacher_id);
      if (!Number.isInteger(teacherId) || teacherId <= 0) continue;

      const hourRate = rate.hour_rate === null || rate.hour_rate === "" ? null : Number(rate.hour_rate);
      const share = rate.share_percent === undefined ? 50 : Number(rate.share_percent);

      await db
        .prepare(`
          INSERT INTO teacher_rates (teacher_id, hour_rate, share_percent, updated_by)
          VALUES (?1, ?2, ?3, ?4)
          ON CONFLICT(teacher_id) DO UPDATE SET
            hour_rate = excluded.hour_rate,
            share_percent = excluded.share_percent,
            updated_by = excluded.updated_by,
            updated_at = CURRENT_TIMESTAMP
        `)
        .bind(
          teacherId,
          Number.isFinite(hourRate) ? hourRate : null,
          Number.isFinite(share) ? Math.min(Math.max(share, 0), 100) : 50,
          auth.user.id
        )
        .run();
    }

    await writeAudit(env, {
      userId: auth.user.id,
      action: "wallet.pricing_updated",
      entityType: "settings",
      entityId: null,
      details: { keys: rows.map(([key]) => key), rates: rates.length },
      request,
    });

    return json({ success: true, pricing: await pricingPayload(db) });
  }

  if (!hasGlobalScope(auth.user) && action !== "charge-session") {
    return errorResponse("FORBIDDEN", 403);
  }

  if (action === "deposit" || action === "charge" || action === "adjustment") {
    const studentId = Number(body.student_id);
    const amount = money(body.amount);

    if (!Number.isInteger(studentId) || studentId <= 0) {
      return errorResponse("STUDENT_ID_REQUIRED");
    }

    if (!(amount > 0)) return errorResponse("AMOUNT_REQUIRED");

    const reason =
      String(body.reason || "").slice(0, 300) ||
      (action === "deposit" ? "إيداع رصيد" : "خصم يدوي");

    try {
      const result = await moveWallet(db, {
        studentId,
        type: action === "adjustment" ? "adjustment" : action,
        amount,
        reason,
        reference: body.reference ? String(body.reference).slice(0, 120) : null,
        createdBy: auth.user.id,
      });

      if (action === "deposit" && body.package_id) {
        await db
          .prepare(`
            INSERT INTO prepaid_subscriptions
              (student_id, package_id, amount, starts_on, ends_on, status, created_by)
            VALUES (?1, ?2, ?3, ?4, ?5, 'active', ?6)
          `)
          .bind(
            studentId,
            Number(body.package_id),
            amount,
            String(body.starts_on || new Date().toISOString().slice(0, 10)),
            body.ends_on ? String(body.ends_on) : null,
            auth.user.id
          )
          .run();
      }

      await writeAudit(env, {
        userId: auth.user.id,
        action: `wallet.${action}`,
        entityType: "student_wallet",
        entityId: studentId,
        details: { amount, reason },
        request,
      });

      return json({ success: true, ...result }, 201);
    } catch (error) {
      if (error?.message === "INSUFFICIENT_BALANCE") {
        return json(
          { success: false, error: "INSUFFICIENT_BALANCE", message: "الرصيد لا يكفي لهذا الخصم." },
          409
        );
      }

      return errorResponse(error?.message || "WALLET_FAILED");
    }
  }

  if (action === "charge-session") {
    const sessionId = Number(body.session_id);

    if (!Number.isInteger(sessionId) || sessionId <= 0) {
      return errorResponse("SESSION_ID_REQUIRED");
    }

    if (!hasGlobalScope(auth.user)) {
      const scope = await resolveUserScope(db, auth.user);
      const session = await db
        .prepare(`SELECT teacher_id FROM sessions WHERE id = ?1 LIMIT 1`)
        .bind(sessionId)
        .first();

      if (!session || !scope.teacherIds.includes(Number(session.teacher_id))) {
        return errorResponse("FORBIDDEN", 403);
      }
    }

    const result = await chargeIndividualSession(db, sessionId, auth.user.id);

    return json({ success: true, ...result });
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

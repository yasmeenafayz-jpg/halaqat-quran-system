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
  settingPrice,
  settingValue,
  teacherHourRate,
  recordPriceChange,
  isPriceAdmin,
  PRICE_NOT_SET_MESSAGE,
} from "./_billing.js";

import {
  createInvoice,
  applyStudentDiscount,
  activeDiscounts,
  walletAlerts,
  money as roundMoney,
  todayCairo,
  addDays,
} from "./_finance.js";

function financeRole(user) {
  return user?.active_role || user?.role || "";
}

function errorResponse(code, status = 400) {
  return json({ success: false, error: code }, status);
}

function money(value) {
  const amount = Number(value);
  return Number.isFinite(amount) ? Math.round(amount * 100) / 100 : 0;
}

async function pricingPayload(db) {
  const subscription = await settingPrice(db, "fee.subscription_amount");
  const hour = await settingPrice(db, "fee.individual_hour");
  const threshold = await settingNumber(db, "fee.low_balance_threshold", 0);
  const siblingDiscount = await settingNumber(db, "discount.sibling_percentage", 0);
  const renewalDays = await settingNumber(db, "fee.prepaid_renewal_days", 7);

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

  const packages = await db
    .prepare(`
      SELECT id, name, package_type, price, currency, status
      FROM packages
      ORDER BY id DESC
    `)
    .all();

  const offerings = await db
    .prepare(`
      SELECT id, name, price, currency, duration_minutes, status
      FROM individual_session_offerings
      ORDER BY id
    `)
    .all()
    .catch(() => ({ results: [] }));

  const history = await db
    .prepare(`
      SELECT ph.id, ph.price_key, ph.item_type, ph.item_id, ph.label,
             ph.old_value, ph.new_value, ph.changed_at, ph.changed_by,
             u.full_name AS changed_by_name
      FROM price_history ph
      LEFT JOIN users u ON u.id = ph.changed_by
      ORDER BY ph.changed_at DESC, ph.id DESC
      LIMIT 100
    `)
    .all()
    .catch(() => ({ results: [] }));

  return {
    subscription_amount: subscription,
    individual_hour: hour,
    low_balance_threshold: threshold,
    sibling_discount_percentage: siblingDiscount,
    prepaid_renewal_days: renewalDays,
    teacher_rates: (rates?.results || []).map((row) => ({
      ...row,
      hour_rate: Number(row.hour_rate) > 0 ? Number(row.hour_rate) : null,
    })),
    teachers: teachers?.results || [],
    packages: (packages?.results || []).map((row) => ({
      ...row,
      price: Number(row.price) > 0 ? Number(row.price) : null,
    })),
    offerings: (offerings?.results || []).map((row) => ({
      ...row,
      price: Number(row.price) > 0 ? Number(row.price) : null,
    })),
    history: history?.results || [],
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
      SELECT tx.id, tx.tx_type, tx.amount, tx.balance_after, tx.balance_before,
             tx.payment_method, tx.proof_file_id, tx.proof_reference, tx.invoice_id,
             tx.reason, tx.reference, tx.created_at, u.full_name AS created_by_name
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
             ps.coverage_type, ps.curriculum_id, ps.remaining_amount,
             ps.payment_method, ps.proof_file_id, ps.invoice_id, ps.updated_at,
             p.name AS package_name, cu.title AS curriculum_name
      FROM prepaid_subscriptions ps
      LEFT JOIN packages p ON p.id = ps.package_id
      LEFT JOIN curricula cu ON cu.id = ps.curriculum_id
      WHERE ps.student_id = ?1
      ORDER BY ps.created_at DESC
      LIMIT 20
    `)
    .bind(studentId)
    .all()
    .catch(() => ({ results: [] }));

  const invoices = await db
    .prepare(`
      SELECT id, invoice_number, document_type, kind, amount, discount_amount,
             net_amount, currency, status, description, due_at, paid_at, created_at
      FROM invoices WHERE student_id = ?1
      ORDER BY created_at DESC, id DESC LIMIT 30
    `)
    .bind(studentId)
    .all()
    .catch(() => ({ results: [] }));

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
    : await settingPrice(db, "fee.individual_hour");

  return {
    student,
    wallet: {
      balance: money(wallet.balance),
      currency: wallet.currency || "EGP",
      low_balance: threshold > 0 && money(wallet.balance) < threshold,
      low_balance_threshold: threshold,
    },
    circle: circle || null,
    hour_rate: rate === null ? null : money(rate),
    subscription_amount: await settingPrice(db, "fee.subscription_amount"),
    transactions: (transactions?.results || []).map((tx) => ({
      ...tx,
      balance_before:
        tx.balance_before === null || tx.balance_before === undefined
          ? money(Number(tx.balance_after || 0) - Number(tx.amount || 0))
          : money(tx.balance_before),
    })),
    prepaid: prepaid?.results || [],
    discounts: await activeDiscounts(db, studentId),
    alerts: await walletAlerts(db, studentId),
    invoices: invoices?.results || [],
  };
}

export async function onRequestGet({ request, env }) {
  const auth = await requireAuth(request, env);

  if (!auth.ok) return auth.response;

  const db = env.DB;
  if (["teacher", "sponsor", "supervisor"].includes(financeRole(auth.user))) {
    return errorResponse("FORBIDDEN", 403);
  }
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
  } else if (scope.studentIds.length >= 1) {
    studentId = scope.studentIds[0];
  } else {
    return errorResponse("FORBIDDEN", 403);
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

  if (["teacher", "sponsor", "supervisor"].includes(financeRole(auth.user))) {
    return errorResponse("FORBIDDEN", 403);
  }

  if (action === "pricing") {
    if (!isPriceAdmin(auth.user)) return errorResponse("FORBIDDEN", 403);

    const changes = [];

    const saveSetting = async (key, label, rawValue, allowZero) => {
      if (rawValue === undefined) return;

      let value = null;

      if (rawValue !== null && String(rawValue).trim() !== "") {
        const number = Number(rawValue);
        if (!Number.isFinite(number) || number < 0) throw new Error("INVALID_PRICE");
        value = allowZero ? number : number > 0 ? number : null;
      }

      const oldNumber = Number(await settingValue(db, key, allowZero ? "0" : ""));
      const oldValue = Number.isFinite(oldNumber)
        ? allowZero
          ? oldNumber
          : oldNumber > 0
            ? oldNumber
            : null
        : allowZero
          ? 0
          : null;

      await db
        .prepare(`
          INSERT INTO settings (key, value, updated_at)
          VALUES (?1, ?2, CURRENT_TIMESTAMP)
          ON CONFLICT(key) DO UPDATE SET
            value = excluded.value,
            updated_at = CURRENT_TIMESTAMP
        `)
        .bind(key, value === null ? "" : String(value))
        .run();

      if (
        await recordPriceChange(db, {
          key,
          itemType: "setting",
          label,
          oldValue,
          newValue: value,
          userId: auth.user.id,
        })
      ) {
        changes.push({ key, old: oldValue, new: value });
      }
    };

    const parsePrice = (rawValue) => {
      if (rawValue === null || rawValue === undefined || String(rawValue).trim() === "") return null;
      const number = Number(rawValue);
      if (!Number.isFinite(number) || number < 0) throw new Error("INVALID_PRICE");
      return number > 0 ? number : null;
    };

    try {
      await saveSetting("fee.subscription_amount", "سعر الاشتراك المقدم", body.subscription_amount, false);
      await saveSetting("fee.individual_hour", "سعر ساعة الحلقة الفردية", body.individual_hour, false);
      await saveSetting("fee.low_balance_threshold", "حد تنبيه الرصيد المنخفض", body.low_balance_threshold, true);
      await saveSetting("discount.sibling_percentage", "نسبة خصم الإخوة", body.sibling_discount_percentage, true);
      await saveSetting("fee.prepaid_renewal_days", "أيام التنبيه قبل تجديد الاشتراك المقدم", body.prepaid_renewal_days, true);

      const rates = Array.isArray(body.teacher_rates) ? body.teacher_rates : [];

      for (const rate of rates) {
        const teacherId = Number(rate.teacher_id);
        if (!Number.isInteger(teacherId) || teacherId <= 0) continue;

        const hourRate = parsePrice(rate.hour_rate);
        const teacher = await db
          .prepare(`SELECT full_name FROM teachers WHERE id = ?1 LIMIT 1`)
          .bind(teacherId)
          .first();

        if (!teacher) continue;

        const share = rate.share_percent === undefined ? 50 : Number(rate.share_percent);
        const oldRow = await db
          .prepare(`SELECT hour_rate FROM teacher_rates WHERE teacher_id = ?1 LIMIT 1`)
          .bind(teacherId)
          .first();
        const oldRateRaw = oldRow ? Number(oldRow.hour_rate) : null;
        const oldRate = Number.isFinite(oldRateRaw) && oldRateRaw > 0 ? oldRateRaw : null;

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
            hourRate,
            Number.isFinite(share) ? Math.min(Math.max(share, 0), 100) : 50,
            auth.user.id
          )
          .run();

        if (
          await recordPriceChange(db, {
            key: `teacher_rate:${teacherId}`,
            itemType: "teacher_rate",
            itemId: teacherId,
            label: `سعر ساعة المعلمة — ${teacher.full_name}`,
            oldValue: oldRate,
            newValue: hourRate,
            userId: auth.user.id,
          })
        ) {
          changes.push({ key: `teacher_rate:${teacherId}`, old: oldRate, new: hourRate });
        }
      }

      const packages = Array.isArray(body.packages) ? body.packages : [];

      for (const item of packages) {
        const id = Number(item.id);
        if (!Number.isInteger(id) || id <= 0) continue;

        const current = await db
          .prepare(`SELECT id, name, price FROM packages WHERE id = ?1 LIMIT 1`)
          .bind(id)
          .first();

        if (!current) continue;

        const price = parsePrice(item.price);
        const oldPrice = Number(current.price) > 0 ? Number(current.price) : null;

        await db
          .prepare(`UPDATE packages SET price = ?2, updated_at = CURRENT_TIMESTAMP WHERE id = ?1`)
          .bind(id, price ?? 0)
          .run();

        if (
          await recordPriceChange(db, {
            key: `package:${id}`,
            itemType: "package",
            itemId: id,
            label: `سعر الباقة — ${current.name}`,
            oldValue: oldPrice,
            newValue: price,
            userId: auth.user.id,
          })
        ) {
          changes.push({ key: `package:${id}`, old: oldPrice, new: price });
        }
      }

      const offerings = Array.isArray(body.offerings) ? body.offerings : [];

      for (const item of offerings) {
        const id = Number(item.id);
        if (!Number.isInteger(id) || id <= 0) continue;

        const current = await db
          .prepare(`SELECT id, name, price FROM individual_session_offerings WHERE id = ?1 LIMIT 1`)
          .bind(id)
          .first();

        if (!current) continue;

        const price = parsePrice(item.price);
        const oldPrice = Number(current.price) > 0 ? Number(current.price) : null;

        await db
          .prepare(`UPDATE individual_session_offerings SET price = ?2, updated_at = ?3 WHERE id = ?1`)
          .bind(id, price ?? 0, new Date().toISOString())
          .run();

        if (
          await recordPriceChange(db, {
            key: `offering:${id}`,
            itemType: "offering",
            itemId: id,
            label: `سعر الجلسة — ${current.name}`,
            oldValue: oldPrice,
            newValue: price,
            userId: auth.user.id,
          })
        ) {
          changes.push({ key: `offering:${id}`, old: oldPrice, new: price });
        }
      }
    } catch (error) {
      if (error?.message === "INVALID_PRICE") return errorResponse("INVALID_PRICE", 400);
      throw error;
    }

    await writeAudit(env, {
      userId: auth.user.id,
      action: "wallet.pricing_updated",
      entityType: "settings",
      entityId: null,
      details: { changes },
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

    const method = String(body.method || body.payment_method || "cash").trim().toLowerCase();
    const allowedMethods = ["cash", "bank_transfer", "mobile_wallet", "card", "online", "other"];
    if (!allowedMethods.includes(method)) return errorResponse("INVALID_PAYMENT_METHOD");
    const proofFileId = Number(body.proof_file_id) > 0 ? Number(body.proof_file_id) : null;
    const proofReference = body.proof_reference ? String(body.proof_reference).slice(0, 200) : null;

    if (action === "deposit") {
      if (["bank_transfer", "mobile_wallet"].includes(method) && !proofFileId && !proofReference) {
        return errorResponse("PROOF_REQUIRED");
      }
      if (proofFileId) {
        const doc = await db
          .prepare(`SELECT id FROM documents WHERE id = ?1 LIMIT 1`)
          .bind(proofFileId)
          .first();
        if (!doc) return errorResponse("PROOF_FILE_NOT_FOUND");
      }
    }

    try {
      const result = await moveWallet(db, {
        studentId,
        type: action === "adjustment" ? "adjustment" : action,
        amount,
        reason,
        reference: body.reference ? String(body.reference).slice(0, 120) : null,
        createdBy: auth.user.id,
        paymentMethod: action === "deposit" ? method : null,
        proofFileId,
        proofReference,
      });

      let invoice = null;
      let prepaidId = null;

      if (action === "deposit") {
        const student = await db
          .prepare(`SELECT full_name FROM students WHERE id = ?1 LIMIT 1`)
          .bind(studentId)
          .first();

        if (body.package_id) {
          const prepaid = await db
            .prepare(`
              INSERT INTO prepaid_subscriptions
                (student_id, package_id, amount, remaining_amount, starts_on, ends_on, status,
                 coverage_type, payment_method, proof_file_id, created_by, updated_at)
              VALUES (?1, ?2, ?3, ?3, ?4, ?5, 'active', 'period', ?6, ?7, ?8, CURRENT_TIMESTAMP)
              RETURNING id
            `)
            .bind(
              studentId,
              Number(body.package_id),
              amount,
              String(body.starts_on || todayCairo()),
              body.ends_on ? String(body.ends_on) : null,
              method,
              proofFileId,
              auth.user.id
            )
            .first();
          prepaidId = prepaid?.id || null;
        }

        invoice = await createInvoice(db, {
          document_type: "receipt",
          kind: "wallet_deposit",
          student_id: studentId,
          student_name: student?.full_name || null,
          amount,
          discount_amount: 0,
          net_amount: amount,
          status: "paid",
          paid_at: new Date().toISOString(),
          description: reason,
          payment_method: method,
          proof_file_id: proofFileId,
          proof_reference: proofReference,
          wallet_transaction_id: result.transaction?.id || null,
          prepaid_id: prepaidId,
          created_by: auth.user.id,
        });

        await db
          .prepare(`UPDATE wallet_transactions SET invoice_id = ?2 WHERE id = ?1`)
          .bind(result.transaction.id, invoice.id)
          .run();
        if (prepaidId) {
          await db
            .prepare(`UPDATE prepaid_subscriptions SET invoice_id = ?2 WHERE id = ?1`)
            .bind(prepaidId, invoice.id)
            .run();
        }
      }

      await writeAudit(env, {
        userId: auth.user.id,
        action: `wallet.${action}`,
        entityType: "student_wallet",
        entityId: studentId,
        details: { amount, reason },
        request,
      });

      return json({ success: true, ...result, invoice, prepaid_id: prepaidId }, 201);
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

    if (!result.charged && result.reason === "PRICE_NOT_SET") {
      return json(
        {
          success: false,
          error: "PRICE_NOT_SET",
          message: PRICE_NOT_SET_MESSAGE,
          ...result,
        },
        400
      );
    }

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

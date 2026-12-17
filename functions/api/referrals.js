// =========================================================
// الأوَّابين — Referral codes
// functions/api/referrals.js
//
// GET                 admin: every code, who came from it and
//                     the total discounts. Student/guardian:
//                     her own code (created on first use).
// POST action=settle  admin: mark one referral accepted.
// =========================================================

import {
  json,
  requireAuth,
  writeAudit,
} from "./_auth.js";

import {
  hasGlobalScope,
  resolveUserScope,
} from "./_scope.js";

import {
  settingNumber,
  moveWallet,
  recordPriceChange,
  isPriceAdmin,
} from "./_billing.js";

function errorResponse(code, status = 400) {
  return json({ success: false, error: code }, status);
}

function randomCode(length = 6) {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return Array.from(bytes).map((byte) => alphabet[byte % alphabet.length]).join("");
}

async function myReferralCode(db, user) {
  const scope = await resolveUserScope(db, user);

  if (!scope.studentIds.length && !user?.id) return null;

  const existing = await db
    .prepare(`
      SELECT * FROM referral_codes
      WHERE (owner_student_id IS NOT NULL AND owner_student_id = ?1)
         OR (owner_user_id IS NOT NULL AND owner_user_id = ?2)
      LIMIT 1
    `)
    .bind(scope.studentIds[0] || 0, user.id)
    .first();

  if (existing) return existing;

  const isStudent = scope.studentIds.length > 0;
  let code = `AW${randomCode(5)}`;

  for (let attempt = 0; attempt < 5; attempt += 1) {
    const clash = await db
      .prepare(`SELECT id FROM referral_codes WHERE code = ?1 LIMIT 1`)
      .bind(code)
      .first();

    if (!clash) break;
    code = `AW${randomCode(6)}`;
  }

  return db
    .prepare(`
      INSERT INTO referral_codes
        (code, owner_type, owner_student_id, owner_user_id)
      VALUES (?1, ?2, ?3, ?4)
      RETURNING *
    `)
    .bind(
      code,
      isStudent ? "student" : "guardian",
      isStudent ? scope.studentIds[0] : null,
      isStudent ? user.id : user.id
    )
    .first();
}

async function listPayload(db) {
  const codes = await db
    .prepare(`
      SELECT rc.id, rc.code, rc.owner_type, rc.owner_student_id, rc.owner_user_id,
             s.full_name AS owner_student_name,
             u.full_name AS owner_user_name,
             (SELECT COUNT(*) FROM referrals r WHERE r.referral_code = rc.code) AS total_referrals,
             (SELECT COUNT(*) FROM referrals r WHERE r.referral_code = rc.code AND r.status = 'accepted') AS accepted_referrals,
             (SELECT COALESCE(SUM(r.new_discount), 0) FROM referrals r WHERE r.referral_code = rc.code) AS total_new_discounts,
             (SELECT COALESCE(SUM(r.owner_reward), 0) FROM referrals r WHERE r.referral_code = rc.code) AS total_owner_rewards
      FROM referral_codes rc
      LEFT JOIN students s ON s.id = rc.owner_student_id
      LEFT JOIN users u ON u.id = rc.owner_user_id
      ORDER BY total_referrals DESC, rc.id DESC
      LIMIT 500
    `)
    .all();

  const referrals = await db
    .prepare(`
      SELECT r.id, r.application_id, r.referral_code, r.status, r.new_discount,
             r.owner_reward, r.created_at, r.settled_at,
             s.full_name AS new_student_name,
             a.full_name AS applicant_name,
             rc.owner_student_id, rc.owner_user_id,
             os.full_name AS owner_student_name,
             ou.full_name AS owner_user_name
      FROM referrals r
      LEFT JOIN students s ON s.id = r.new_student_id
      LEFT JOIN admission_applications a ON a.id = r.application_id
      LEFT JOIN referral_codes rc ON rc.code = r.referral_code
      LEFT JOIN students os ON os.id = rc.owner_student_id
      LEFT JOIN users ou ON ou.id = rc.owner_user_id
      ORDER BY r.created_at DESC
      LIMIT 300
    `)
    .all();

  return {
    codes: codes?.results || [],
    referrals: referrals?.results || [],
    totals: {
      referrals: (referrals?.results || []).length,
      accepted: (referrals?.results || []).filter((row) => row.status === "accepted").length,
      new_discounts: (referrals?.results || []).reduce((sum, row) => sum + Number(row.new_discount || 0), 0),
      owner_rewards: (referrals?.results || []).reduce((sum, row) => sum + Number(row.owner_reward || 0), 0),
    },
  };
}

export async function onRequestGet({ request, env }) {
  const auth = await requireAuth(request, env);

  if (!auth.ok) return auth.response;

  const db = env.DB;
  const activeRole = auth.user?.active_role || auth.user?.role || "";
  if (["teacher", "sponsor", "supervisor"].includes(activeRole)) return errorResponse("FORBIDDEN", 403);

  if (hasGlobalScope(auth.user)) {
    return json({
      success: true,
      scope: "all",
      ...(await listPayload(db)),
      new_discount_amount: await settingNumber(db, "referral.new_discount_amount", 0),
      owner_reward_amount: await settingNumber(db, "referral.owner_reward_amount", 0),
      max_uses_per_code: await settingNumber(db, "referral.max_uses_per_code", 0),
      valid_days: await settingNumber(db, "referral.valid_days", 0),
    });
  }

  const code = await myReferralCode(db, auth.user);

  const referrals = code
    ? await db
        .prepare(`
          SELECT r.id, r.application_id, r.status, r.new_discount, r.owner_reward, r.created_at,
                 s.full_name AS new_student_name
          FROM referrals r
          LEFT JOIN students s ON s.id = r.new_student_id
          WHERE r.referral_code = ?1
          ORDER BY r.created_at DESC
        `)
        .bind(code.code)
        .all()
    : { results: [] };

  return json({
    success: true,
    scope: "own",
    code: code
      ? {
          code: code.code,
          owner_type: code.owner_type,
          owner_student_id: code.owner_student_id,
        }
      : null,
    referrals: referrals?.results || [],
    new_discount_amount: await settingNumber(db, "referral.new_discount_amount", 0),
    owner_reward_amount: await settingNumber(db, "referral.owner_reward_amount", 0),
    max_uses_per_code: await settingNumber(db, "referral.max_uses_per_code", 0),
    valid_days: await settingNumber(db, "referral.valid_days", 0),
  });
}

export async function onRequestPost({ request, env }) {
  const auth = await requireAuth(request, env);

  if (!auth.ok) return auth.response;

  const activeRole = auth.user?.active_role || auth.user?.role || "";
  if (["teacher", "sponsor", "supervisor"].includes(activeRole)) return errorResponse("FORBIDDEN", 403);
  if (!hasGlobalScope(auth.user)) return errorResponse("FORBIDDEN", 403);

  const db = env.DB;
  const body = await request.json().catch(() => ({}));
  const action = String(body.action || "").trim();

  if (action === "pricing") {
    if (!isPriceAdmin(auth.user)) return errorResponse("FORBIDDEN", 403);

    const changes = [];

    const numericFields = [...new Set([
      body.new_discount_amount,
      body.owner_reward_amount,
      body.max_uses_per_code,
      body.valid_days,
    ].filter((v) => v !== undefined && v !== null && v !== "").map(Number))];
    if (numericFields.some((n) => !Number.isFinite(n) || n < 0)) {
      return errorResponse("INVALID_AMOUNT");
    }

    for (const [key, label, value] of [
      ["referral.new_discount_amount", "خصم الطالبة الجديدة من الإحالة", body.new_discount_amount],
      ["referral.owner_reward_amount", "مكافأة صاحبة كود الإحالة", body.owner_reward_amount],
      ["referral.max_uses_per_code", "الحد الأقصى لاستخدام كود الإحالة (0 = بلا حد)", body.max_uses_per_code],
      ["referral.valid_days", "صلاحية كود الإحالة بالأيام (0 = بلا انتهاء)", body.valid_days],
    ]) {
      if (value === undefined || value === null || value === "") continue;

      const number = Number(value);
      if (!Number.isFinite(number) || number < 0) return errorResponse("INVALID_AMOUNT");

      const oldValue = await settingNumber(db, key, 0);

      await db
        .prepare(`
          INSERT INTO settings (key, value) VALUES (?1, ?2)
          ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP
        `)
        .bind(key, String(number))
        .run();

      if (
        await recordPriceChange(db, {
          key,
          itemType: "referral",
          label,
          oldValue,
          newValue: number,
          userId: auth.user.id,
        })
      ) {
        changes.push({ key, old: oldValue, new: number });
      }
    }

    await writeAudit(env, {
      userId: auth.user.id,
      action: "referral.pricing_updated",
      entityType: "settings",
      entityId: null,
      details: { changes },
      request,
    });

    return json({ success: true, message: "تم حفظ إعدادات الإحالة." });
  }

  if (action === "settle") {
    const id = Number(body.id);

    if (!Number.isInteger(id) || id <= 0) return errorResponse("REFERRAL_ID_REQUIRED");

    const referral = await db
      .prepare(`SELECT * FROM referrals WHERE id = ?1 LIMIT 1`)
      .bind(id)
      .first();

    if (!referral) return errorResponse("REFERRAL_NOT_FOUND", 404);

    await db
      .prepare(`
        UPDATE referrals
        SET status = 'accepted', settled_at = CURRENT_TIMESTAMP
        WHERE id = ?1
      `)
      .bind(id)
      .run();

    await writeAudit(env, {
      userId: auth.user.id,
      action: "referral.settled",
      entityType: "referral",
      entityId: id,
      details: { code: referral.referral_code },
      request,
    });

    return json({ success: true, message: "تم اعتماد الإحالة." });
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

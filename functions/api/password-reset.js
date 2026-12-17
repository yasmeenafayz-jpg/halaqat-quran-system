// =========================================================
// الأوَّابين — Password reset
// functions/api/password-reset.js
//
// No email provider is configured yet, so a reset works with a
// short code:
//   - the user requests a reset: the admins get an in-app notice
//   - an admin opens the code and gives it to the user
//   - the user enters the code and a new password
// =========================================================

import {
  json,
  getCurrentUser,
  writeAudit,
  hasPermission,
} from "./_auth.js";
import { hashPassword } from "./_password.js";
import { hasGlobalScope } from "./_scope.js";
import { checkRateLimit, clientIp } from "./_security.js";

const CODE_MINUTES = 30;
const MAX_ATTEMPTS = 8;

function errorResponse(code, status = 400) {
  return json({ success: false, error: code }, status);
}

function clean(value) {
  return typeof value === "string" ? value.trim() : "";
}

function normalizeIdentifier(value) {
  return clean(value);
}

async function sha256(value) {
  const data = new TextEncoder().encode(value);
  const hash = await crypto.subtle.digest("SHA-256", data);

  return Array.from(new Uint8Array(hash))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

function codeHash(code, userId) {
  return sha256(`alawabin-reset:${userId}:${code}`);
}

function randomDigits(length = 6) {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);

  return Array.from(bytes)
    .map((byte) => String(byte % 10))
    .join("");
}

async function findUser(db, identifier) {
  const phone = identifier.replace(/[^\d+]/g, "");

  const byPhone = await db
    .prepare(`
      SELECT id, full_name, phone, email, status
      FROM users
      WHERE phone = ?1
      LIMIT 1
    `)
    .bind(phone)
    .first();

  if (byPhone) return byPhone;

  return await db
    .prepare(`
      SELECT id, full_name, phone, email, status
      FROM users
      WHERE LOWER(COALESCE(email, '')) = LOWER(?1)
      LIMIT 1
    `)
    .bind(identifier)
    .first();
}

async function createCode(db, user, identifier, request, issuedBy = null) {
  const code = randomDigits(6);
  const hash = await codeHash(code, user.id);

  const expiresAt = new Date(
    Date.now() + CODE_MINUTES * 60 * 1000
  ).toISOString();

  await db
    .prepare(`
      UPDATE password_reset_codes
      SET revoked_at = CURRENT_TIMESTAMP
      WHERE user_id = ?1
        AND used_at IS NULL
        AND revoked_at IS NULL
    `)
    .bind(user.id)
    .run();

  await db
    .prepare(`
      INSERT INTO password_reset_codes (
        user_id,
        code_hash,
        requested_identifier,
        requested_ip,
        expires_at,
        issued_by
      )
      VALUES (?1, ?2, ?3, ?4, ?5, ?6)
    `)
    .bind(
      user.id,
      hash,
      identifier,
      request?.headers.get("CF-Connecting-IP") || null,
      expiresAt,
      issuedBy
    )
    .run();

  return { code, expiresAt };
}

function genericReply() {
  return json({
    success: true,
    message:
      "تم تسجيل الطلب. سيتواصل معك فريق الأكاديمية لتسليم رمز إعادة التعيين.",
  });
}

/* ---------------------------------------------------------
   POST
--------------------------------------------------------- */

export async function onRequestPost(context) {
  const { request, env } = context;

  const db = env?.DB;

  if (!db) {
    return errorResponse("DATABASE_NOT_CONFIGURED", 503);
  }

  let body;

  try {
    body = await request.json();
  } catch {
    return errorResponse("INVALID_JSON");
  }

  const action = clean(body?.action) || "request";
  const identifier = normalizeIdentifier(body?.identifier);

  /* ---------- Request a reset ---------- */
  if (action === "request") {
    if (!identifier) {
      return errorResponse("IDENTIFIER_REQUIRED");
    }

    const limit = await checkRateLimit(
      db,
      "password-reset",
      `${clientIp(request)}:${identifier.toLowerCase()}`,
      { limit: 10, windowSeconds: 600 }
    );

    if (!limit.allowed) {
      return json(
        {
          success: false,
          error: "TOO_MANY_ATTEMPTS",
          message: "طلبات كثيرة. حاولي مرة أخرى بعد قليل.",
          retry_after: limit.retryAfter,
        },
        429,
        { "Retry-After": String(limit.retryAfter) }
      );
    }

    try {
      const user = await findUser(db, identifier);

      if (user && user.status === "active") {
        await createCode(db, user, identifier, request);

        const admins = await db
          .prepare(`
            SELECT DISTINCT u.id
            FROM users u
            LEFT JOIN user_roles r ON r.user_id = u.id
            WHERE u.role = 'admin'
               OR (r.role IN ('admin','supervisor') AND r.enabled = 1)
          `)
          .all();

        for (const admin of admins?.results || []) {
          await db
            .prepare(`
              INSERT INTO notifications (
                user_id,
                type,
                title,
                message,
                channel,
                status
              )
              VALUES (?1, 'password_reset_request', ?, ?, 'in_app', 'pending')
            `)
            .bind(
              admin.id,
              "طلب استعادة كلمة المرور",
              `طلب ${user.full_name} (${identifier}) إعادة تعيين كلمة المرور. افتح قسم مستخدمي الإعدادات لإصدار الرمز.`
            )
            .run()
            .catch(() => {});
        }

        await writeAudit(env, {
          userId: user.id,
          action: "password_reset_requested",
          entityType: "user",
          entityId: user.id,
          request,
        });
      }
    } catch (error) {
      console.error("PASSWORD_RESET_REQUEST_ERROR", error);
    }

    // Same answer when the account does not exist.
    return genericReply();
  }

  /* ---------- Confirm a reset ---------- */
  if (action === "confirm") {
    const code = clean(body?.code);
    const newPassword = clean(body?.new_password);

    if (!identifier || !code) {
      return errorResponse("CODE_REQUIRED");
    }

    if (newPassword.length < 8) {
      return errorResponse("PASSWORD_TOO_SHORT");
    }

    const user = await findUser(db, identifier);

    if (!user) {
      return errorResponse("INVALID_CODE", 401);
    }

    const hash = await codeHash(code, user.id);

    const row = await db
      .prepare(`
        SELECT *
        FROM password_reset_codes
        WHERE user_id = ?1
          AND code_hash = ?2
          AND used_at IS NULL
          AND revoked_at IS NULL
        ORDER BY created_at DESC
        LIMIT 1
      `)
      .bind(user.id, hash)
      .first();

    if (!row) {
      return errorResponse("INVALID_CODE", 401);
    }

    if (new Date(row.expires_at).getTime() <= Date.now()) {
      return errorResponse("CODE_EXPIRED", 410);
    }

    const passwordHash = await hashPassword(newPassword);

    await db
      .prepare(`
        UPDATE users
        SET password_hash = ?2,
            updated_at = CURRENT_TIMESTAMP
        WHERE id = ?1
      `)
      .bind(user.id, passwordHash)
      .run();

    await db
      .prepare(`
        UPDATE password_reset_codes
        SET used_at = CURRENT_TIMESTAMP
        WHERE id = ?1
      `)
      .bind(row.id)
      .run();

    await db
      .prepare(`
        UPDATE auth_sessions
        SET revoked_at = CURRENT_TIMESTAMP
        WHERE user_id = ?1
          AND revoked_at IS NULL
      `)
      .bind(user.id)
      .run();

    await writeAudit(env, {
      userId: user.id,
      action: "password_reset_completed",
      entityType: "user",
      entityId: user.id,
      request,
    });

    return json({
      success: true,
      message: "تم تعيين كلمة المرور الجديدة. يمكنك تسجيل الدخول الآن.",
    });
  }

  /* ---------- Admin issues a code ---------- */
  if (action === "issue") {
    const actor = await getCurrentUser(request, env);

    if (!actor) {
      return errorResponse("UNAUTHORIZED", 401);
    }

    const allowed =
      hasGlobalScope(actor) ||
      (await hasPermission(db, actor, "settings.write"));

    if (!allowed) {
      return errorResponse("FORBIDDEN", 403);
    }

    const target = identifier || clean(body?.user_id);

    if (!target) {
      return errorResponse("IDENTIFIER_REQUIRED");
    }

    const user = await findUser(db, target);

    if (!user) {
      return errorResponse("USER_NOT_FOUND", 404);
    }

    const { code, expiresAt } = await createCode(
      db,
      user,
      target,
      request,
      actor.id
    );

    await writeAudit(env, {
      userId: actor.id,
      action: "password_reset_issued",
      entityType: "user",
      entityId: user.id,
      request,
    });

    return json({
      success: true,
      message: "تم إصدار رمز إعادة التعيين.",
      data: {
        user_id: user.id,
        code,
        expires_at: expiresAt,
      },
    });
  }

  return errorResponse("UNKNOWN_ACTION");
}

export async function onRequest(context) {
  if (context.request.method !== "POST") {
    return errorResponse("METHOD_NOT_ALLOWED", 405);
  }

  return onRequestPost(context);
}

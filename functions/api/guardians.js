// =========================================================
// الأوَّابين — Guardians API
// functions/api/guardians.js
//
// One guardian account for several children.
// GET   /api/guardians              staff: all files; guardian: own file + children
// GET   /api/guardians?id=..        one guardian file with children
// POST  ?action=link-child          admin/owner link an existing/new guardian to a student
// POST  ?action=create              admin/owner create guardian account (+ optional student link)
// PATCH                             admin/owner edit; guardian edits own contact only
// =========================================================

import { getCurrentUser, writeAudit } from "./_auth.js";
import { hasGlobalScope, resolveUserScope } from "./_scope.js";
import { hashPassword } from "./_password.js";

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

function fail(code, status = 400, extra = {}) {
  return json({ success: false, error: code, ...extra }, status);
}

function clean(value) {
  return String(value ?? "").trim();
}

function nullable(value) {
  const text = clean(value);
  return text || null;
}

function validId(value) {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : null;
}

function normalizePhone(value) {
  return clean(value).replace(/[^\d+]/g, "");
}

function randomPassword(length = 10) {
  const alphabet = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return Array.from(bytes).map((byte) => alphabet[byte % alphabet.length]).join("");
}

async function childrenOf(db, guardianId) {
  const rows = await db
    .prepare(`
      SELECT st.id, st.full_name, st.student_code, st.status,
             sg.is_primary, sg.created_at AS linked_at
      FROM student_guardians sg
      INNER JOIN students st ON st.id = sg.student_id
      WHERE sg.guardian_id = ?1
        AND st.status != 'deleted'
      ORDER BY st.full_name
    `)
    .bind(guardianId)
    .all();

  const children = [];

  for (const child of rows.results || []) {
    const circles = await db
      .prepare(`
        SELECT c.id, c.name, c.circle_type
        FROM circle_enrollments ce
        INNER JOIN circles c ON c.id = ce.circle_id
        WHERE ce.student_id = ?1
          AND ce.status IN ('active', 'paused', 'pending')
        ORDER BY c.name
      `)
      .bind(child.id)
      .all();

    children.push({
      ...child,
      circles: circles.results || [],
    });
  }

  return children;
}

async function guardianProfile(db, guardian) {
  if (!guardian) return null;

  const children = await childrenOf(db, guardian.id);
  return { ...guardian, children, children_count: children.length };
}

async function findGuardianUser(db, phone, email) {
  const normalized = normalizePhone(phone);
  if (normalized) {
    const row = await db
      .prepare(`SELECT id, full_name, phone, email, role FROM users WHERE phone = ?1 LIMIT 1`)
      .bind(normalized)
      .first();
    if (row) return row;
  }

  if (email) {
    return db
      .prepare(`SELECT id, full_name, phone, email, role FROM users WHERE LOWER(COALESCE(email,'')) = LOWER(?1) LIMIT 1`)
      .bind(email)
      .first();
  }

  return null;
}

async function ensureGuardianRole(db, userId) {
  await db
    .prepare(`INSERT OR IGNORE INTO user_roles (user_id, role, enabled) VALUES (?1, 'guardian', 1)`)
    .bind(userId)
    .run();
}

async function ensureGuardianRecord(db, { userId, fullName, phone, email, relationship }) {
  let guardian = await db
    .prepare(`SELECT * FROM guardians WHERE user_id = ?1 LIMIT 1`)
    .bind(userId)
    .first();

  if (guardian) return guardian;

  const now = new Date().toISOString();
  const created = await db
    .prepare(`
      INSERT INTO guardians (user_id, full_name, phone, email, relationship, status, created_at, updated_at)
      VALUES (?1, ?2, ?3, ?4, ?5, 'active', ?6, ?6)
      RETURNING id
    `)
    .bind(userId, fullName, phone || null, email || null, relationship || null, now)
    .first();

  return db.prepare(`SELECT * FROM guardians WHERE id = ?1`).bind(created.id).first();
}

async function linkGuardianToStudent(db, guardian, studentId, isPrimary = 0) {
  const student = await db
    .prepare(`SELECT id, full_name, guardian_name, guardian_phone, guardian_email FROM students WHERE id = ?1 AND status != 'deleted' LIMIT 1`)
    .bind(studentId)
    .first();

  if (!student) return { error: "STUDENT_NOT_FOUND" };

  const existing = await db
    .prepare(`SELECT student_id FROM student_guardians WHERE student_id = ?1 AND guardian_id = ?2 LIMIT 1`)
    .bind(studentId, guardian.id)
    .first();

  if (!existing) {
    await db
      .prepare(`INSERT INTO student_guardians (student_id, guardian_id, is_primary, created_at) VALUES (?1, ?2, ?3, ?4)`)
      .bind(studentId, guardian.id, isPrimary ? 1 : 0, new Date().toISOString())
      .run();
  } else if (isPrimary) {
    await db
      .prepare(`UPDATE student_guardians SET is_primary = 1 WHERE student_id = ?1 AND guardian_id = ?2`)
      .bind(studentId, guardian.id)
      .run()
      .catch(() => null);
  }

  if (isPrimary || !student.guardian_name) {
    await db
      .prepare(`
        UPDATE students
        SET guardian_name = COALESCE(guardian_name, ?2),
            guardian_phone = COALESCE(guardian_phone, ?3),
            guardian_email = COALESCE(guardian_email, ?4),
            updated_at = CURRENT_TIMESTAMP
        WHERE id = ?1
      `)
      .bind(studentId, guardian.full_name, guardian.phone || null, guardian.email || null)
      .run();
  }

  return { ok: true, student_id: studentId, guardian_id: guardian.id };
}

export async function onRequestGet(context) {
  const { request, env } = context;
  const db = env?.DB;
  if (!db) return fail("DATABASE_NOT_CONFIGURED", 503);

  const user = await getCurrentUser(request, env);
  if (!user) return fail("UNAUTHORIZED", 401);

  const activeRole = user.active_role || user.role;
  if (activeRole === "sponsor") return fail("FORBIDDEN", 403);

  const staff = hasGlobalScope(user);
  const url = new URL(request.url);
  const id = validId(url.searchParams.get("id"));

  try {
    if (activeRole === "guardian") {
      const own = await db
        .prepare(`SELECT * FROM guardians WHERE user_id = ?1 LIMIT 1`)
        .bind(Number(user.id))
        .first();

      if (!own) {
        return json({ success: true, data: id ? null : [own], count: 0 });
      }

      const profile = await guardianProfile(db, own);
      return json({ success: true, data: id ? (Number(id) === Number(own.id) ? profile : null) : [profile], count: 1 });
    }

    if (!staff) return fail("FORBIDDEN", 403);

    if (id) {
      const guardian = await db.prepare(`SELECT * FROM guardians WHERE id = ?1 LIMIT 1`).bind(id).first();
      if (!guardian) return fail("GUARDIAN_NOT_FOUND", 404);
      return json({ success: true, data: await guardianProfile(db, guardian) });
    }

    const search = clean(url.searchParams.get("search"));
    let sql = `SELECT * FROM guardians WHERE status != 'deleted'`;
    const params = [];

    if (search) {
      params.push(`%${search}%`, `%${search}%`, `%${search}%`);
      sql += ` AND (full_name LIKE ?1 OR phone LIKE ?2 OR email LIKE ?3)`;
    }

    sql += ` ORDER BY id DESC LIMIT 200`;
    const rows = await db.prepare(sql).bind(...params).all();
    const data = [];

    for (const guardian of rows.results || []) {
      data.push(await guardianProfile(db, guardian));
    }

    return json({ success: true, data, count: data.length });
  } catch (error) {
    console.error("GUARDIANS_GET_FAILED", error);
    return fail("GUARDIANS_FETCH_FAILED", 500);
  }
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const db = env?.DB;
  if (!db) return fail("DATABASE_NOT_CONFIGURED", 503);

  const user = await getCurrentUser(request, env);
  if (!user) return fail("UNAUTHORIZED", 401);

  if (!hasGlobalScope(user)) return fail("FORBIDDEN", 403);

  const url = new URL(request.url);
  const action = clean(url.searchParams.get("action"));

  let body;
  try {
    body = await request.json();
  } catch {
    return fail("INVALID_JSON");
  }

  if (!body || typeof body !== "object") return fail("INVALID_REQUEST_BODY");

  try {
    if (action === "link-child") {
      const studentId = validId(body.student_id);
      if (!studentId) return fail("STUDENT_ID_REQUIRED");

      let guardian = null;
      const guardianId = validId(body.guardian_id);

      if (guardianId) {
        guardian = await db.prepare(`SELECT * FROM guardians WHERE id = ?1 LIMIT 1`).bind(guardianId).first();
      } else if (validId(body.guardian_user_id)) {
        guardian = await db.prepare(`SELECT * FROM guardians WHERE user_id = ?1 LIMIT 1`).bind(Number(body.guardian_user_id)).first();
      } else {
        const fullName = clean(body.guardian_name || body.full_name);
        const phone = normalizePhone(body.guardian_phone || body.phone);
        const email = clean(body.guardian_email || body.email).toLowerCase() || null;

        if (!fullName || !phone) return fail("GUARDIAN_NAME_AND_PHONE_REQUIRED");

        let guardianUser = await findGuardianUser(db, phone, email);
        if (!guardianUser) {
          const password = randomPassword();
          const hash = await hashPassword(password);
          guardianUser = await db
            .prepare(`
              INSERT INTO users (role, full_name, phone, email, password_hash, status, created_at, updated_at)
              VALUES ('guardian', ?1, ?2, ?3, ?4, 'active', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
              RETURNING id, role, full_name, phone, email
            `)
            .bind(fullName, phone, email, hash)
            .first();
        }

        await ensureGuardianRole(db, guardianUser.id);
        guardian = await ensureGuardianRecord(db, {
          userId: guardianUser.id,
          fullName: clean(body.guardian_name || guardianUser.full_name || fullName),
          phone: normalizePhone(body.guardian_phone || guardianUser.phone || phone),
          email,
          relationship: nullable(body.guardian_relationship || body.relationship),
        });
      }

      if (!guardian) return fail("GUARDIAN_NOT_FOUND", 404);

      const linked = await linkGuardianToStudent(
        db,
        guardian,
        studentId,
        body.is_primary === true || body.is_primary === 1 || body.is_primary === "1" ? 1 : 0
      );

      if (linked.error) return fail(linked.error, 404);

      await writeAudit(env, {
        userId: user.id,
        action: "guardian.child_linked",
        entityType: "guardian",
        entityId: guardian.id,
        details: { student_id: studentId },
        request,
      });

      return json({ success: true, data: await guardianProfile(db, guardian) }, 201);
    }

    if (action === "create") {
      const fullName = clean(body.full_name || body.guardian_name);
      const phone = normalizePhone(body.phone || body.guardian_phone);
      const email = clean(body.email || body.guardian_email).toLowerCase() || null;

      if (!fullName || !phone) return fail("GUARDIAN_NAME_AND_PHONE_REQUIRED");

      let guardianUser = await findGuardianUser(db, phone, email);
      let temporaryPassword = null;

      if (!guardianUser) {
        temporaryPassword = randomPassword();
        const hash = await hashPassword(temporaryPassword);
        guardianUser = await db
          .prepare(`
            INSERT INTO users (role, full_name, phone, email, password_hash, status, created_at, updated_at)
            VALUES ('guardian', ?1, ?2, ?3, ?4, 'active', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
            RETURNING id, role, full_name, phone, email
          `)
          .bind(fullName, phone, email, hash)
          .first();
      }

      await ensureGuardianRole(db, guardianUser.id);

      const guardian = await ensureGuardianRecord(db, {
        userId: guardianUser.id,
        fullName,
        phone,
        email,
        relationship: nullable(body.relationship || body.guardian_relationship),
      });

      const studentId = validId(body.student_id);
      if (studentId) {
        const linked = await linkGuardianToStudent(db, guardian, studentId, 1);
        if (linked.error) return fail(linked.error, 404);
      }

      await writeAudit(env, {
        userId: user.id,
        action: "guardian.created",
        entityType: "guardian",
        entityId: guardian.id,
        details: { student_id: studentId || null, linked_user_id: guardianUser.id },
        request,
      });

      return json(
        {
          success: true,
          data: {
            ...(await guardianProfile(db, guardian)),
            guardian_user_id: guardianUser.id,
            temporary_password: temporaryPassword,
          },
        },
        201
      );
    }

    return fail("INVALID_ACTION");
  } catch (error) {
    console.error("GUARDIANS_POST_FAILED", error);
    return fail("GUARDIAN_SAVE_FAILED", 500);
  }
}

export async function onRequestPatch(context) {
  const { request, env } = context;
  const db = env?.DB;
  if (!db) return fail("DATABASE_NOT_CONFIGURED", 503);

  const user = await getCurrentUser(request, env);
  if (!user) return fail("UNAUTHORIZED", 401);

  const activeRole = user.active_role || user.role;
  if (activeRole === "sponsor") return fail("FORBIDDEN", 403);

  let body;
  try {
    body = await request.json();
  } catch {
    return fail("INVALID_JSON");
  }

  if (!body || typeof body !== "object") return fail("INVALID_REQUEST_BODY");

  const guardianId = validId(body.id || body.guardian_id);
  const staff = hasGlobalScope(user);

  let current = null;
  if (guardianId) {
    current = await db.prepare(`SELECT * FROM guardians WHERE id = ?1 LIMIT 1`).bind(guardianId).first();
  } else {
    current = await db.prepare(`SELECT * FROM guardians WHERE user_id = ?1 LIMIT 1`).bind(Number(user.id)).first();
  }

  if (!current) {
    if (guardianId && staff) return fail("GUARDIAN_NOT_FOUND", 404);
    return fail("FORBIDDEN", 403);
  }

  if (!staff) {
    if (activeRole !== "guardian" || Number(current.user_id) !== Number(user.id)) {
      return fail("FORBIDDEN", 403);
    }
  }

  const fullName = body.full_name !== undefined ? clean(body.full_name) : current.full_name;
  if (!fullName) return fail("GUARDIAN_NAME_REQUIRED");

  const phone = body.phone !== undefined ? normalizePhone(body.phone) || null : current.phone;
  const email = body.email !== undefined ? nullable(String(body.email).toLowerCase()) : current.email;
  const relationship = body.relationship !== undefined ? nullable(body.relationship) : current.relationship;
  const notes = staff && body.notes !== undefined ? nullable(body.notes) : current.notes;
  const status = staff && body.status !== undefined ? clean(body.status) : current.status;

  if (staff && !["active", "inactive", "deleted"].includes(status)) {
    return fail("INVALID_GUARDIAN_STATUS");
  }

  await db
    .prepare(`
      UPDATE guardians
      SET full_name = ?2, phone = ?3, email = ?4, relationship = ?5,
          notes = ?6, status = ?7, updated_at = CURRENT_TIMESTAMP
      WHERE id = ?1
    `)
    .bind(current.id, fullName, phone, email, relationship, notes, status)
    .run();

  await writeAudit(env, {
    userId: user.id,
    action: "guardian.updated",
    entityType: "guardian",
    entityId: current.id,
    details: { full_name: fullName },
    request,
  });

  const updated = await db.prepare(`SELECT * FROM guardians WHERE id = ?1`).bind(current.id).first();
  return json({ success: true, data: await guardianProfile(db, updated) });
}

export async function onRequest(context) {
  const method = context.request.method.toUpperCase();
  if (method === "GET") return onRequestGet(context);
  if (method === "POST") return onRequestPost(context);
  if (method === "PATCH") return onRequestPatch(context);
  return fail("METHOD_NOT_ALLOWED", 405);
}

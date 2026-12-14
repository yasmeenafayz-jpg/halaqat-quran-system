// =========================================================
// الأوَّابين — Certificates and public verification
// functions/api/certificates.js
//
// The academy already had a `certificates` table
// (certificate_number, verification_token, status). This file
// uses that table and adds no duplicate one.
//
// GET  ?reference=AW-CERT-XXXX   public verification (no login)
// GET                            scoped certificate list
// POST                           issue a certificate
// =========================================================

import {
  json,
  requireAuth,
  getCurrentUser,
  writeAudit,
} from "./_auth.js";

import {
  resolveUserScope,
  scopeAllowsStudent,
} from "./_scope.js";

function errorResponse(code, status = 400) {
  return json({ success: false, error: code }, status);
}

const TYPES = ["juz", "surah", "level", "course"];

function randomCode(length = 8) {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return Array.from(bytes).map((byte) => alphabet[byte % alphabet.length]).join("");
}

function hijri(value) {
  const date = value ? new Date(value) : new Date();
  if (Number.isNaN(date.getTime())) return null;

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

function parseMetadata(value) {
  if (!value) return {};
  try {
    return JSON.parse(value);
  } catch {
    return {};
  }
}

function decorate(row) {
  if (!row) return null;
  const metadata = parseMetadata(row.metadata_json);

  return {
    ...row,
    reference: row.certificate_number,
    cert_type: row.certificate_type,
    issued_on: String(row.issued_at || "").slice(0, 10),
    hijri_date: hijri(row.issued_at),
    juz_number: metadata.juz_number ?? null,
    surah_number: metadata.surah_number ?? null,
    level_name: metadata.level_name ?? null,
    notes: metadata.notes ?? null,
  };
}

async function academyIdentity(db) {
  const rows = await db
    .prepare(`
      SELECT key, value FROM settings
      WHERE key IN (
        'academy.name', 'academy.logo_url', 'academy.stamp_url',
        'academy.signature_name', 'academy.verify_note'
      )
    `)
    .all();

  const map = Object.fromEntries((rows?.results || []).map((row) => [row.key, row.value]));

  return {
    name: map["academy.name"] || "أكاديمية الأوَّابين",
    logo_url: map["academy.logo_url"] || "",
    stamp_url: map["academy.stamp_url"] || "",
    signature_name: map["academy.signature_name"] || "",
    verify_note: map["academy.verify_note"] || "",
  };
}

async function certificatePayload(db, reference) {
  const normalized = String(reference || "").trim().toUpperCase();

  const row = await db
    .prepare(`
      SELECT c.*, s.full_name AS student_name, s.student_code
      FROM certificates c
      INNER JOIN students s ON s.id = c.student_id
      WHERE UPPER(c.certificate_number) = ?1 OR UPPER(c.verification_token) = ?1
      LIMIT 1
    `)
    .bind(normalized)
    .first();

  if (!row) return null;

  return {
    certificate: decorate(row),
    academy: await academyIdentity(db),
  };
}

export async function onRequestGet({ request, env }) {
  const url = new URL(request.url);
  const reference = String(url.searchParams.get("reference") || "").trim();
  const db = env.DB;

  if (reference) {
    const payload = await certificatePayload(db, reference);

    if (!payload) {
      return json({ success: true, valid: false, message: "لا توجد شهادة بهذا الرقم." });
    }

    return json({
      success: true,
      valid: payload.certificate.status === "valid",
      ...payload,
    });
  }

  const user = await getCurrentUser(request, env);

  if (!user) {
    return errorResponse("UNAUTHORIZED", 401);
  }

  const scope = await resolveUserScope(db, user);

  let rows;

  if (scope.all) {
    rows = await db
      .prepare(`
        SELECT c.*, s.full_name AS student_name
        FROM certificates c
        INNER JOIN students s ON s.id = c.student_id
        ORDER BY c.issued_at DESC, c.id DESC
        LIMIT 300
      `)
      .all();
  } else if (scope.studentIds.length) {
    const ids = scope.studentIds.map(() => "?").join(", ");
    rows = await db
      .prepare(`
        SELECT c.*, s.full_name AS student_name
        FROM certificates c
        INNER JOIN students s ON s.id = c.student_id
        WHERE c.student_id IN (${ids})
        ORDER BY c.issued_at DESC, c.id DESC
        LIMIT 200
      `)
      .bind(...scope.studentIds)
      .all();
  } else {
    rows = { results: [] };
  }

  return json({
    success: true,
    certificates: (rows?.results || []).map(decorate),
    academy: await academyIdentity(db),
  });
}

export async function onRequestPost({ request, env }) {
  const auth = await requireAuth(request, env);

  if (!auth.ok) return auth.response;

  const roles = Array.isArray(auth.user.roles) ? auth.user.roles : [auth.user.role];

  if (!roles.some((role) => ["admin", "owner", "supervisor", "teacher"].includes(role))) {
    return errorResponse("FORBIDDEN", 403);
  }

  const db = env.DB;
  const body = await request.json().catch(() => ({}));
  const studentId = Number(body.student_id);
  const type = String(body.cert_type || body.certificate_type || "").trim();

  if (!Number.isInteger(studentId) || studentId <= 0) {
    return errorResponse("STUDENT_ID_REQUIRED");
  }

  if (!TYPES.includes(type)) return errorResponse("INVALID_CERT_TYPE");

  if (!(await scopeAllowsStudent(db, auth.user, studentId))) {
    return errorResponse("FORBIDDEN", 403);
  }

  const student = await db
    .prepare(`SELECT id, full_name FROM students WHERE id = ?1 LIMIT 1`)
    .bind(studentId)
    .first();

  if (!student) return errorResponse("STUDENT_NOT_FOUND", 404);

  let reference = `AW-CERT-${randomCode(6)}`;

  for (let attempt = 0; attempt < 5; attempt += 1) {
    const clash = await db
      .prepare(`SELECT id FROM certificates WHERE certificate_number = ?1 LIMIT 1`)
      .bind(reference)
      .first();

    if (!clash) break;
    reference = `AW-CERT-${randomCode(8)}`;
  }

  const title =
    String(body.title || "").slice(0, 200) || `شهادة إتمام — ${student.full_name}`;

  const metadata = {
    juz_number: body.juz_number ? Number(body.juz_number) : null,
    surah_number: body.surah_number ? Number(body.surah_number) : null,
    level_name: body.level_name ? String(body.level_name).slice(0, 100) : null,
    notes: body.notes ? String(body.notes).slice(0, 500) : null,
    issued_on: String(body.issued_on || new Date().toISOString().slice(0, 10)),
  };

  const created = await db
    .prepare(`
      INSERT INTO certificates
        (certificate_number, student_id, certificate_type, title,
         issued_at, verification_token, status, issued_by, metadata_json)
      VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'valid', ?7, ?8)
      RETURNING *
    `)
    .bind(
      reference,
      studentId,
      type,
      title,
      `${metadata.issued_on}T12:00:00Z`,
      `${reference}-${randomCode(4)}`,
      auth.user.id,
      JSON.stringify(metadata)
    )
    .first();

  await writeAudit(env, {
    userId: auth.user.id,
    action: "certificate.issued",
    entityType: "certificate",
    entityId: created?.id ?? null,
    details: { student_id: studentId, reference, type },
    request,
  });

  return json(
    {
      success: true,
      message: "تم إصدار الشهادة.",
      certificate: decorate(created),
      academy: await academyIdentity(db),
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

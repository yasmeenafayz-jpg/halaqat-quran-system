// =========================================================
// الأوَّابين — Uploads API (shared storage layer)
// functions/api/uploads.js
//
// GET  ?action=info                 storage provider and limits
// GET  ?action=list                 accessible documents
// GET  ?action=file&id=..           download / preview a stored file
// POST multipart (file + fields) or JSON {filename, mime_type, content_base64,...}
//
// Storage is local (D1 upload_files) by default; set
// settings.storage.provider = "r2" and bind UPLOADS to switch to R2.
// Limits: 20 MB, PDF or PNG/JPG/WEBP.
// Sponsor role is rejected (403).
// =========================================================

import { getCurrentUser, hasPermission, writeAudit } from "./_auth.js";
import { hasGlobalScope, resolveUserScope } from "./_scope.js";
import {
  ALLOWED_MIME_TYPES,
  MAX_UPLOAD_BYTES,
  cleanUploadValue,
  generateStorageKey,
  getStorageProvider,
  getStoredFile,
  isValidBase64,
  mimeFromName,
  putStoredFile,
  validateUpload,
  base64ToBytes,
} from "./_storage.js";

const DOCUMENT_TYPES = [
  "student_document",
  "guardian_photo",
  "acceptance_proof",
  "payment_proof",
  "teacher_document",
  "certificate",
  "library_material",
  "other",
];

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

function validId(value) {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : null;
}

function clean(value) {
  return String(value ?? "").trim();
}

function nullable(value) {
  const text = clean(value);
  return text || null;
}

async function canAccessDocument(db, user, doc) {
  if (!doc) return false;
  const staff = hasGlobalScope(user);
  if (staff) return true;

  // Library files are readable by all signed-in non-sponsor users
  // (sponsor is rejected earlier in handleGet).
  if (doc.document_type === "library_material") return true;

  const scope = await resolveUserScope(db, user);

  if (doc.owner_user_id && Number(doc.owner_user_id) === Number(user.id)) {
    return true;
  }

  if (doc.student_id && scope.studentIds.includes(Number(doc.student_id))) {
    return true;
  }

  if (doc.teacher_id && scope.teacherIds.includes(Number(doc.teacher_id))) {
    return true;
  }

  return false;
}

async function handleGet(context) {
  const { request, env } = context;
  const db = env?.DB;
  if (!db) return fail("DATABASE_NOT_CONFIGURED", 503);

  const user = await getCurrentUser(request, env);
  if (!user) return fail("UNAUTHORIZED", 401);

  const activeRole = user.active_role || user.role;
  if (activeRole === "sponsor") {
    return fail("FORBIDDEN", 403);
  }

  const url = new URL(request.url);
  const action = clean(url.searchParams.get("action") || "info");

  if (action === "info") {
    const provider = await getStorageProvider(env);
    return json({
      success: true,
      data: {
        provider: provider.type,
        r2_ready: Boolean(env?.UPLOADS || env?.UPLOADS_BUCKET),
        max_bytes: MAX_UPLOAD_BYTES,
        allowed_types: Object.keys(ALLOWED_MIME_TYPES),
      },
    });
  }

  if (action === "list") {
    const scope = await resolveUserScope(db, user);
    const staff = hasGlobalScope(user);
    const studentId = validId(url.searchParams.get("student_id"));

    let sql = `
      SELECT id, owner_user_id, student_id, teacher_id, document_type, file_name,
             mime_type, file_size, storage_type, title, description, visibility,
             status, uploaded_by, created_at
      FROM documents
      WHERE 1 = 1
    `;
    const params = [];

    if (!staff) {
      const parts = [];
      if (scope.studentIds.length) {
        const marks = scope.studentIds.map((id) => {
          params.push(id);
          return `?${params.length}`;
        });
        parts.push(`student_id IN (${marks.join(", ")})`);
      }
      if (scope.teacherIds.length) {
        const marks = scope.teacherIds.map((id) => {
          params.push(id);
          return `?${params.length}`;
        });
        parts.push(`teacher_id IN (${marks.join(", ")})`);
      }
      params.push(Number(user.id));
      parts.push(`owner_user_id = ?${params.length}`);
      sql += ` AND (${parts.join(" OR ")})`;
    }

    if (studentId) {
      params.push(studentId);
      sql += ` AND student_id = ?${params.length}`;
    }

    sql += ` ORDER BY created_at DESC, id DESC LIMIT 200`;

    const rows = await db.prepare(sql).bind(...params).all();
    const documents = (rows.results || []).map((row) => ({
      ...row,
      url: `/api/uploads?action=file&id=${row.id}`,
    }));

    return json({ success: true, data: documents, count: documents.length });
  }

  if (action === "file") {
    const id = validId(url.searchParams.get("id"));
    if (!id) return fail("DOCUMENT_ID_REQUIRED");

    const doc = await db
      .prepare(`SELECT * FROM documents WHERE id = ?1 LIMIT 1`)
      .bind(id)
      .first();

    if (!doc) return fail("DOCUMENT_NOT_FOUND", 404);
    if (!(await canAccessDocument(db, user, doc))) {
      return fail("FORBIDDEN", 403);
    }

    if (!doc.storage_key) {
      return fail("FILE_NOT_STORED", 404);
    }

    const stored = await getStoredFile(env, doc.storage_key, doc.storage_type);
    if (!stored) return fail("FILE_NOT_FOUND", 404);

    return new Response(stored.bytes, {
      status: 200,
      headers: {
        "Content-Type": doc.mime_type || stored.mime_type || "application/octet-stream",
        "Content-Length": String(stored.bytes.length),
        "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(
          doc.file_name || "file"
        )}`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }

  return fail("INVALID_ACTION", 400);
}

async function handlePost(context) {
  const { request, env } = context;
  const db = env?.DB;
  if (!db) return fail("DATABASE_NOT_CONFIGURED", 503);

  const user = await getCurrentUser(request, env);
  if (!user) return fail("UNAUTHORIZED", 401);

  const activeRole = user.active_role || user.role;
  if (activeRole === "sponsor") {
    return fail("FORBIDDEN", 403);
  }

  const staff = hasGlobalScope(user);
  const scope = await resolveUserScope(db, user);

  let payload = {};
  let bytes = null;
  let fileName = "";
  let mimeType = "";

  const contentType = clean(request.headers.get("content-type")).toLowerCase();

  try {
    if (contentType.startsWith("multipart/form-data")) {
      const form = await request.formData();
      const file = form.get("file");

      if (!file || typeof file === "string" || typeof file.arrayBuffer !== "function") {
        return fail("FILE_REQUIRED");
      }

      for (const [key, value] of form.entries()) {
        if (key !== "file") payload[key] = value;
      }

      bytes = new Uint8Array(await file.arrayBuffer());
      fileName = clean(payload.file_name || file.name || "file");
      mimeType = clean(payload.mime_type || file.type).toLowerCase() || mimeFromName(fileName);
    } else {
      payload = await request.json().catch(() => null);
      if (!payload || typeof payload !== "object") {
        return fail("INVALID_REQUEST_BODY");
      }

      fileName = clean(payload.file_name || payload.filename || "file");
      mimeType =
        clean(payload.mime_type || payload.mimeType || payload.content_type).toLowerCase() ||
        mimeFromName(fileName);

      if (!isValidBase64(payload.content_base64 || payload.content || "")) {
        return fail("INVALID_FILE_CONTENT");
      }

      bytes = base64ToBytes(clean(payload.content_base64 || payload.content));
    }
  } catch {
    return fail("INVALID_REQUEST_BODY");
  }

  const validation = validateUpload(mimeType, bytes?.length || 0);
  if (!validation.ok) {
    return fail(validation.error, validation.error === "FILE_TOO_LARGE" ? 413 : 400, {
      message: validation.message,
      max_bytes: validation.max_bytes,
    });
  }

  const rawDocType = clean(payload.document_type || payload.documentType);
  const allowedTypes = staff || activeRole === "teacher"
    ? DOCUMENT_TYPES
    : ["student_document", "guardian_photo", "acceptance_proof", "other"];

  const documentType = rawDocType || (activeRole === "teacher" ? "teacher_document" : "student_document");
  if (!allowedTypes.includes(documentType)) {
    return fail("INVALID_DOCUMENT_TYPE", 400, { allowed: allowedTypes });
  }

  let studentId = validId(payload.student_id);
  let teacherId = validId(payload.teacher_id);

  if (staff) {
    // staff may attach to any student/teacher
  } else if (activeRole === "student") {
    const own = scope.studentIds[0] || null;
    if (payload.student_id && (!own || studentId !== own)) {
      return fail("FORBIDDEN", 403);
    }
    if (teacherId) return fail("FORBIDDEN", 403);
    studentId = own;
    if (!studentId) return fail("STUDENT_PROFILE_REQUIRED", 404);
  } else if (activeRole === "guardian") {
    if (teacherId) return fail("FORBIDDEN", 403);
    if (!studentId || !scope.studentIds.includes(studentId)) {
      return fail("FORBIDDEN", 403);
    }
  } else if (activeRole === "teacher") {
    if (studentId && !scope.studentIds.includes(studentId)) {
      return fail("FORBIDDEN", 403);
    }
    if (teacherId && !scope.teacherIds.includes(teacherId)) {
      return fail("FORBIDDEN", 403);
    }
    if (!studentId && !teacherId) {
      teacherId = scope.teacherIds[0] || null;
    }
    if (!studentId && !teacherId) return fail("FORBIDDEN", 403);
  } else {
    return fail("FORBIDDEN", 403);
  }

  const key = generateStorageKey(user.id, fileName);
  const stored = await putStoredFile(env, {
    key,
    bytes,
    mimeType,
    fileName,
  });

  const now = new Date().toISOString();
  const inserted = await db
    .prepare(`
      INSERT INTO documents (
        owner_user_id, student_id, teacher_id, document_type, file_name,
        storage_key, mime_type, file_size, visibility, metadata_json,
        uploaded_by, created_at, title, description, storage_type, status, updated_at
      )
      VALUES (
        ?1, ?2, ?3, ?4, ?5,
        ?6, ?7, ?8, 'private', ?9,
        ?10, ?11, ?12, ?13, ?14, 'active', ?11
      )
      RETURNING id
    `)
    .bind(
      Number(user.id),
      studentId,
      teacherId,
      documentType,
      fileName,
      stored.storage_key,
      stored.mime_type,
      stored.file_size,
      JSON.stringify({ uploaded_via: "uploads_api" }),
      Number(user.id),
      now,
      clean(payload.title) || fileName,
      nullable(payload.description),
      stored.storage_type
    )
    .first();

  await writeAudit(env, {
    userId: user.id,
    action: "file.uploaded",
    entityType: "document",
    entityId: inserted.id,
    details: {
      document_type: documentType,
      file_name: fileName,
      file_size: stored.file_size,
      storage_provider: stored.storage_type,
      student_id: studentId,
      teacher_id: teacherId,
    },
    request,
  });

  return json(
    {
      success: true,
      data: {
        id: inserted.id,
        file_name: fileName,
        mime_type: stored.mime_type,
        file_size: stored.file_size,
        document_type: documentType,
        storage_type: stored.storage_type,
        student_id: studentId,
        teacher_id: teacherId,
        url: `/api/uploads?action=file&id=${inserted.id}`,
      },
    },
    201
  );
}

export async function onRequest(context) {
  const method = context.request.method.toUpperCase();
  if (method === "GET") return handleGet(context);
  if (method === "POST") return handlePost(context);
  return fail("METHOD_NOT_ALLOWED", 405);
}

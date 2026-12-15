// =========================================================
// الأوَّابين — Shared upload storage layer
// functions/api/_storage.js
//
// One storage interface for the whole system:
// - default: "local" storage inside D1 (upload_files table)
// - optional: Cloudflare R2 bucket binding (env.UPLOADS)
//   enabled by setting storage.provider = "r2".
//
// Limits: 20 MB per file, PDF and image types only.
// =========================================================

export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;

export const ALLOWED_MIME_TYPES = {
  "application/pdf": "pdf",
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
};

export function cleanUploadValue(value) {
  return String(value ?? "").trim();
}

export function mimeFromName(name) {
  const lower = cleanUploadValue(name).toLowerCase();
  if (lower.endsWith(".pdf")) return "application/pdf";
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".webp")) return "image/webp";
  return "";
}

export function safeFileExtension(mimeType, fileName) {
  const fromName = cleanUploadValue(fileName).split(".").pop().toLowerCase();
  if (["pdf", "png", "jpg", "jpeg", "webp"].includes(fromName)) {
    return fromName === "jpeg" ? "jpg" : fromName;
  }
  return ALLOWED_MIME_TYPES[mimeType] || "bin";
}

export function validateUpload(mimeType, size) {
  const mime = cleanUploadValue(mimeType).toLowerCase();

  if (!ALLOWED_MIME_TYPES[mime]) {
    return {
      ok: false,
      error: "UNSUPPORTED_FILE_TYPE",
      message: "الملف يجب أن يكون PDF أو صورة PNG/JPG/WEBP.",
    };
  }

  const length = Number(size);

  if (!Number.isFinite(length) || length <= 0) {
    return {
      ok: false,
      error: "EMPTY_FILE",
      message: "الملف فارغ.",
    };
  }

  if (length > MAX_UPLOAD_BYTES) {
    return {
      ok: false,
      error: "FILE_TOO_LARGE",
      message: "حجم الملف يتجاوز الحد الأقصى 20 ميجابايت.",
      max_bytes: MAX_UPLOAD_BYTES,
    };
  }

  return { ok: true };
}

export function bytesToBase64(bytes) {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let binary = "";
  const chunk = 0x8000;

  for (let index = 0; index < view.length; index += chunk) {
    binary += String.fromCharCode(...view.subarray(index, index + chunk));
  }

  return btoa(binary);
}

export function base64ToBytes(value) {
  const binary = atob(String(value || ""));
  const bytes = new Uint8Array(binary.length);

  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }

  return bytes;
}

export function isValidBase64(value) {
  if (typeof value !== "string" || !value.trim()) return false;

  try {
    atob(value.trim());
    return true;
  } catch {
    return false;
  }
}

async function readProviderSetting(env) {
  const db = env?.DB;
  if (!db) return "local";

  try {
    const row = await db
      .prepare(`SELECT value FROM settings WHERE key = 'storage.provider' LIMIT 1`)
      .first();
    return cleanUploadValue(row?.value).toLowerCase() || "local";
  } catch {
    return "local";
  }
}

/**
 * Returns { type: "r2" | "local", bucket }.
 * R2 is used only when storage.provider = "r2" AND the UPLOADS binding exists.
 */
export async function getStorageProvider(env) {
  const setting = await readProviderSetting(env);
  const bucket = env?.UPLOADS || env?.UPLOADS_BUCKET || null;

  if (setting === "r2" && bucket && typeof bucket.put === "function") {
    return { type: "r2", bucket };
  }

  return { type: "local", bucket: null };
}

export function generateStorageKey(userId, fileName) {
  const ext = safeFileExtension(mimeFromName(fileName), fileName);
  const random = crypto.randomUUID
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  return `uploads/${Number(userId) || 0}/${random}.${ext}`;
}

export async function putStoredFile(env, { key, bytes, mimeType, fileName }) {
  const provider = await getStorageProvider(env);
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);

  if (provider.type === "r2") {
    await provider.bucket.put(key, data, {
      httpMetadata: { contentType: mimeType },
      customMetadata: { originalName: cleanUploadValue(fileName) },
    });

    return {
      storage_type: "r2",
      storage_key: key,
      file_size: data.length,
      mime_type: mimeType,
    };
  }

  const db = env.DB;
  const now = new Date().toISOString();

  await db
    .prepare(`
      INSERT INTO upload_files (storage_key, content_base64, mime_type, file_size, created_at)
      VALUES (?1, ?2, ?3, ?4, ?5)
    `)
    .bind(key, bytesToBase64(data), mimeType, data.length, now)
    .run();

  return {
    storage_type: "local",
    storage_key: key,
    file_size: data.length,
    mime_type: mimeType,
  };
}

export async function getStoredFile(env, key, storageType = null) {
  const provider = await getStorageProvider(env);

  if (storageType === "r2" || (provider.type === "r2" && storageType !== "local")) {
    if (!provider.bucket) {
      return null;
    }

    const object = await provider.bucket.get(key);
    if (!object) return null;

    const buffer = await object.arrayBuffer();
    return {
      bytes: new Uint8Array(buffer),
      mime_type: object.httpMetadata?.contentType || "application/octet-stream",
    };
  }

  const row = await env.DB
    .prepare(`SELECT content_base64, mime_type FROM upload_files WHERE storage_key = ?1 LIMIT 1`)
    .bind(key)
    .first();

  if (!row) return null;

  return {
    bytes: base64ToBytes(row.content_base64),
    mime_type: row.mime_type || "application/octet-stream",
  };
}

export async function deleteStoredFile(env, key, storageType = null) {
  const provider = await getStorageProvider(env);

  if (storageType === "r2" && provider.bucket) {
    await provider.bucket.delete(key);
    return;
  }

  await env.DB
    .prepare(`DELETE FROM upload_files WHERE storage_key = ?1`)
    .bind(key)
    .run()
    .catch(() => null);
}

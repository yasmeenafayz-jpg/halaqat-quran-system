// =========================================================
// الأوَّابين — API rate limiting helpers
// functions/api/_security.js
// Uses D1 table api_rate_limits (migration 066) so limits
// hold across isolates. Keys are hashed; no raw phone/email
// is stored in the bucket key.
// =========================================================

export function clientIp(request) {
  const ip =
    request?.headers?.get("CF-Connecting-IP") ||
    request?.headers?.get("X-Forwarded-For")?.split(",")[0]?.trim() ||
    "local";
  return ip || "local";
}

async function sha256Hex(value) {
  const data = new TextEncoder().encode(String(value ?? ""));
  const hash = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(hash))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

export async function checkRateLimit(
  db,
  scope,
  identity,
  { limit = 30, windowSeconds = 300 } = {}
) {
  if (!db) return { allowed: true, remaining: limit, retryAfter: 0 };

  try {
    const now = Math.floor(Date.now() / 1000);
    const bucketKey = `${scope}:${await sha256Hex(identity)}`;

    const row = await db
      .prepare(`SELECT window_start, hits FROM api_rate_limits WHERE bucket_key = ?1 LIMIT 1`)
      .bind(bucketKey)
      .first();

    if (!row || now - Number(row.window_start || 0) >= Number(windowSeconds)) {
      await db
        .prepare(`
          INSERT INTO api_rate_limits (bucket_key, window_start, hits, updated_at)
          VALUES (?1, ?2, 1, CURRENT_TIMESTAMP)
          ON CONFLICT(bucket_key) DO UPDATE SET
            window_start = excluded.window_start,
            hits = 1,
            updated_at = CURRENT_TIMESTAMP
        `)
        .bind(bucketKey, now)
        .run();

      // Best-effort cleanup of old buckets.
      await db
        .prepare(`DELETE FROM api_rate_limits WHERE window_start < ?1`)
        .bind(now - 86400)
        .run()
        .catch(() => null);

      return { allowed: true, remaining: Math.max(0, limit - 1), retryAfter: 0 };
    }

    const hits = Number(row.hits || 0);
    if (hits >= Number(limit)) {
      const retryAfter = Math.max(1, Number(windowSeconds) - (now - Number(row.window_start || now)));
      return { allowed: false, remaining: 0, retryAfter };
    }

    await db
      .prepare(`UPDATE api_rate_limits SET hits = hits + 1, updated_at = CURRENT_TIMESTAMP WHERE bucket_key = ?1`)
      .bind(bucketKey)
      .run();

    return { allowed: true, remaining: Math.max(0, Number(limit) - hits - 1), retryAfter: 0 };
  } catch (error) {
    // Never block login/application if the limiter table is unavailable.
    console.error("RATE_LIMIT_ERROR", error?.message || error);
    return { allowed: true, remaining: limit, retryAfter: 0 };
  }
}

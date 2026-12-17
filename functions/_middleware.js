// =========================================================
// الأوَّابين — Pages Functions middleware
// Adds explicit security headers to every response.
// CSP allows the app's own scripts/styles, Jitsi classroom
// frames and the configured media/connect origins.
// =========================================================

const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:",
  "media-src 'self' blob: https:",
  "connect-src 'self' https: wss:",
  "frame-src 'self' https://meet.jit.si https://*.livekit.cloud",
  "worker-src 'self' blob:",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'self'",
  "upgrade-insecure-requests",
].join("; ");

const SECURITY_HEADERS = {
  "Content-Security-Policy": CSP,
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "SAMEORIGIN",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy":
    'camera=(self "https://meet.jit.si"), microphone=(self "https://meet.jit.si"), geolocation=(), payment=()',
  "Cross-Origin-Opener-Policy": "same-origin-allow-popups",
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
  "X-XSS-Protection": "0",
};

export async function onRequest(context) {
  const response = await context.next();

  // Local HTTP preview must not upgrade requests inside CSP.
  const isHttps = new URL(context.request.url).protocol === "https:";
  let copied;

  try {
    copied = new Response(response.body, response);
  } catch {
    return response;
  }

  for (const [key, value] of Object.entries(SECURITY_HEADERS)) {
    if (key === "Content-Security-Policy" && !isHttps) {
      copied.headers.set(
        key,
        value.replace("; upgrade-insecure-requests", "")
      );
    } else {
      copied.headers.set(key, value);
    }
  }

  return copied;
}

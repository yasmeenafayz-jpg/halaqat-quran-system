// =========================================================
// الأوَّابين — Notification reminder job endpoint
// functions/api/notifications-cron.js
//
// POST (cron with X-Alawabin-Cron secret, or admin/owner):
// runs session reminders + subscription alerts + overdue
// invoice notices. Deduplicated in-app only.
// =========================================================

import {
  getCurrentUser,
  writeAudit,
} from "./_auth.js";
import { hasGlobalScope } from "./_scope.js";
import { runNotificationJobs } from "./_reminder-jobs.js";

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

function cleanSecret(value) {
  return String(value ?? "").trim();
}

function validCronSecret(request, env) {
  const configured = cleanSecret(env.SCHEDULE_CRON_SECRET);
  const supplied = request.headers.get("X-Alawabin-Cron") || "";
  if (!configured || !supplied || supplied.length !== configured.length) return false;
  let mismatch = 0;
  for (let i = 0; i < configured.length; i += 1) {
    mismatch |= supplied.charCodeAt(i) ^ configured.charCodeAt(i);
  }
  return mismatch === 0;
}

export async function onRequestPost({ request, env }) {
  if (!env?.DB) return json({ success: false, error: "DB_NOT_CONFIGURED" }, 500);

  let actor = null;
  if (validCronSecret(request, env)) {
    actor = "cron";
  } else {
    const user = await getCurrentUser(request, env);
    const role = user?.active_role || user?.role || "";
    if (!user || !hasGlobalScope(user) || !["admin", "owner"].includes(role)) {
      return json({ success: false, error: "UNAUTHORIZED" }, 401);
    }
    actor = user;
  }

  try {
    const result = await runNotificationJobs(env.DB);

    await writeAudit(env, {
      userId: actor && actor !== "cron" ? actor.id : null,
      action: "notifications.jobs_run",
      entityType: "notification",
      entityId: null,
      details: {
        actor: actor === "cron" ? "cron" : "admin",
        counts: result.counts,
      },
      request,
    });

    return json({ success: true, ...result });
  } catch (error) {
    console.error("NOTIFICATIONS_CRON_ERROR", error);
    return json(
      { success: false, error: "NOTIFICATION_JOBS_FAILED", message: error?.message || "" },
      500
    );
  }
}

export async function onRequest(context) {
  if (context.request.method.toUpperCase() === "POST") return onRequestPost(context);
  return json({ success: false, error: "METHOD_NOT_ALLOWED" }, 405);
}

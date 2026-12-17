// =========================================================
// الأوَّابين — Scheduled in-app notification jobs
// functions/api/_reminder-jobs.js
// Creates deduplicated in-app notifications for:
//  - upcoming sessions (within 24 hours, Africa/Cairo)
//  - low balance / prepaid renewal / overdue invoices
// External sending (email/WhatsApp/SMS) needs an owner-approved
// provider and is intentionally not performed here.
// =========================================================

import { createNotification } from "./_notifications.js";
import { walletAlerts } from "./_finance.js";

function cairoParts(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Cairo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const values = Object.fromEntries(
    parts.filter((part) => part.type !== "literal").map((part) => [part.type, part.value])
  );
  return {
    date: `${values.year}-${values.month}-${values.day}`,
    time: `${values.hour}:${values.minute}`,
    month: `${values.year}-${values.month}`,
    stamp: `${values.year}-${values.month}-${values.day}T${values.hour}:${values.minute}`,
  };
}

async function notifyStudent(db, student, payload, counts) {
  if (!student || !student.id) return;
  try {
    let userId = student.user_id || null;
    if (!userId) {
      const row = await db
        .prepare(`SELECT user_id FROM students WHERE id = ?1 LIMIT 1`)
        .bind(student.id)
        .first()
        .catch(() => null);
      userId = row?.user_id ? Number(row.user_id) : null;
    }
    const result = await createNotification(db, {
      userId,
      studentId: student.id,
      ...payload,
    });
    if (result.created) counts.created += 1;
    else counts.skipped += 1;
  } catch (error) {
    counts.errors += 1;
    console.error("REMINDER_CREATE_ERROR", error?.message || error);
  }
}

export async function runNotificationJobs(db) {
  const nowParts = cairoParts(new Date());
  const laterParts = cairoParts(new Date(Date.now() + 24 * 60 * 60 * 1000));
  const counts = {
    session_reminders: { created: 0, skipped: 0, errors: 0 },
    subscription_alerts: { created: 0, skipped: 0, errors: 0 },
    overdue_invoices: { created: 0, skipped: 0, errors: 0 },
  };

  /* ---------- 1) Upcoming session reminders ---------- */
  const sessions = await db
    .prepare(`
      SELECT s.id, s.session_date, s.start_time, s.end_time, s.meeting_url,
             c.id AS circle_id, c.name AS circle_name,
             t.full_name AS teacher_name, t.user_id AS teacher_user_id
      FROM sessions s
      INNER JOIN circles c ON c.id = s.circle_id
      LEFT JOIN teachers t ON t.id = c.teacher_id
      WHERE s.status = 'scheduled'
        AND s.session_date >= ?1
        AND s.session_date <= ?2
      ORDER BY s.session_date, s.start_time
      LIMIT 100
    `)
    .bind(nowParts.date, laterParts.date)
    .all()
    .catch(() => ({ results: [] }));

  for (const session of sessions?.results || []) {
    const startTime = String(session.start_time || "").slice(0, 5);
    if (!startTime) continue;
    const localStamp = `${session.session_date}T${startTime}`;
    if (localStamp < nowParts.stamp || localStamp > laterParts.stamp) continue;

    const students = await db
      .prepare(`
        SELECT DISTINCT st.id, st.full_name, st.user_id
        FROM circle_enrollments ce
        INNER JOIN students st ON st.id = ce.student_id
        WHERE ce.circle_id = ?1 AND ce.status = 'active' AND st.status = 'active'
        LIMIT 200
      `)
      .bind(session.circle_id)
      .all()
      .catch(() => ({ results: [] }));

    for (const student of students?.results || []) {
      const link = session.meeting_url ? ` رابط الجلسة: ${session.meeting_url}` : "";
      await notifyStudent(
        db,
        student,
        {
          type: "session_reminder",
          title: `تذكير بجلسة ${session.circle_name || "الحلقة"}`,
          message: `لديك جلسة ${session.circle_name || ""} يوم ${session.session_date} الساعة ${startTime}${session.end_time ? ` حتى ${String(session.end_time).slice(0, 5)}` : ""}.${link}`,
          priority: "normal",
          sourceType: "session",
          sourceId: session.id,
          dedupeKey: `session-reminder:${session.id}:${student.id}:${session.session_date}`,
        },
        counts.session_reminders
      );
    }

    if (session.teacher_user_id) {
      try {
        const result = await createNotification(db, {
          userId: session.teacher_user_id,
          type: "session_reminder",
          title: `تذكير بجلستك: ${session.circle_name || "الحلقة"}`,
          message: `جلسة ${session.circle_name || ""} يوم ${session.session_date} الساعة ${startTime}.${session.meeting_url ? ` رابط الجلسة: ${session.meeting_url}` : ""}`,
          priority: "normal",
          sourceType: "session",
          sourceId: session.id,
          dedupeKey: `session-reminder:${session.id}:teacher:${session.teacher_user_id}`,
        });
        if (result.created) counts.session_reminders.created += 1;
        else counts.session_reminders.skipped += 1;
      } catch (error) {
        counts.session_reminders.errors += 1;
        console.error("TEACHER_REMINDER_ERROR", error?.message || error);
      }
    }
  }

  /* ---------- 2) Subscription & low balance alerts ---------- */
  const alerts = await walletAlerts(db, null).catch(() => ({
    low_balance: [],
    prepaid_low: [],
    prepaid_renewal: [],
  }));

  for (const row of alerts.low_balance || []) {
    await notifyStudent(
      db,
      { id: row.student_id || row.id, user_id: row.user_id || null },
      {
        type: "subscription_low_balance",
        title: "رصيد المحفظة منخفض",
        message: `رصيد محفظة ${row.student_name || row.full_name || "الطالبة"} منخفض (${Number(row.balance || 0).toFixed(2)} ج.م). يرجى شحن الاشتراك لمتابعة الحصص.`,
        priority: "high",
        sourceType: "wallet",
        sourceId: row.student_id || row.id,
        dedupeKey: `subscription:low-balance:${row.student_id || row.id}:${nowParts.month}`,
      },
      counts.subscription_alerts
    );
  }

  for (const row of alerts.prepaid_low || []) {
    const studentId = row.student_id || row.id;
    if (!studentId) continue;
    await notifyStudent(
      db,
      { id: studentId, user_id: row.student_user_id || row.user_id || null },
      {
        type: "prepaid_low",
        title: "الاشتراك المقدم على وشك الانتهاء",
        message: `متبقي في الاشتراك المقدم للطالبة ${row.student_name || row.full_name || ""}: ${Number(row.remaining_amount ?? row.remaining_sessions ?? 0).toFixed(2)}.`,
        priority: "high",
        sourceType: "prepaid",
        sourceId: row.prepaid_id || row.id || studentId,
        dedupeKey: `subscription:prepaid-low:${studentId}:${row.prepaid_id || row.id || "row"}:${nowParts.month}`,
      },
      counts.subscription_alerts
    );
  }

  for (const row of alerts.prepaid_renewal || []) {
    const studentId = row.student_id || row.id;
    if (!studentId) continue;
    await notifyStudent(
      db,
      { id: studentId, user_id: row.student_user_id || row.user_id || null },
      {
        type: "prepaid_renewal",
        title: "موعد تجديد الاشتراك المقدم",
        message: `اشتراك ${row.student_name || row.full_name || "الطالبة"} المقدم ينتهي في ${row.end_date || row.ends_on || "موعد قريب"}. يرجى التجديد.`,
        priority: "normal",
        sourceType: "prepaid",
        sourceId: row.prepaid_id || row.id || studentId,
        dedupeKey: `subscription:prepaid-renewal:${studentId}:${row.prepaid_id || row.id || "row"}:${nowParts.month}`,
      },
      counts.subscription_alerts
    );
  }

  /* ---------- 3) Overdue invoices ---------- */
  const overdue = await db
    .prepare(`
      SELECT i.id, i.invoice_number, i.student_id, i.net_amount, i.currency, i.due_at,
             s.full_name AS student_name, s.user_id AS student_user_id
      FROM invoices i
      LEFT JOIN students s ON s.id = i.student_id
      WHERE i.status IN ('due', 'overdue')
        AND i.due_at IS NOT NULL
        AND date(i.due_at) < ?1
      ORDER BY i.due_at ASC
      LIMIT 200
    `)
    .bind(nowParts.date)
    .all()
    .catch(() => ({ results: [] }));

  for (const row of overdue?.results || []) {
    await notifyStudent(
      db,
      { id: row.student_id, user_id: row.student_user_id || null },
      {
        type: "invoice_overdue",
        title: "فاتورة متأخرة",
        message: `الفاتورة ${row.invoice_number || row.id} بمبلغ ${Number(row.net_amount || 0).toFixed(2)} ${row.currency || "EGP"} مستحقة منذ ${row.due_at}.`,
        priority: "urgent",
        sourceType: "invoice",
        sourceId: row.id,
        dedupeKey: `invoice:overdue:${row.id}:${nowParts.month}`,
      },
      counts.overdue_invoices
    );
  }

  return {
    ran_at: new Date().toISOString(),
    timezone: "Africa/Cairo",
    counts,
  };
}

// Attendance absence warnings: more than 3 unexcused absences in a
// Cairo calendar month. Approved excuses are never counted.

import { createNotification } from "./_notifications.js";
import { cairoDateString, monthRange } from "./_cairo.js";

export async function recomputeAttendanceWarnings(env, { studentId, circleId = null, date = null }) {
  const db = env?.DB;
  const sid = Number(studentId);
  if (!db || !Number.isInteger(sid) || sid <= 0) return [];

  const monthKey = String(date || cairoDateString()).slice(0, 7);
  const { start, end } = monthRange(monthKey);

  let circleIds = [];
  if (Number.isInteger(Number(circleId)) && Number(circleId) > 0) {
    circleIds = [Number(circleId)];
  } else {
    const rows = await db
      .prepare(`
        SELECT DISTINCT s.circle_id
        FROM attendance a
        INNER JOIN sessions s ON s.id = a.session_id
        WHERE a.student_id = ?1
          AND s.circle_id IS NOT NULL
          AND s.session_date BETWEEN ?2 AND ?3
      `)
      .bind(sid, start, end)
      .all()
      .catch(() => ({ results: [] }));
    circleIds = (rows.results || []).map((row) => Number(row.circle_id)).filter(Boolean);
  }

  const touched = [];

  for (const cid of circleIds) {
    const countRow = await db
      .prepare(`
        SELECT COUNT(*) AS total
        FROM attendance a
        INNER JOIN sessions s ON s.id = a.session_id
        WHERE a.student_id = ?1
          AND s.circle_id = ?2
          AND s.session_date BETWEEN ?3 AND ?4
          AND a.status = 'absent'
          AND NOT EXISTS (
            SELECT 1 FROM attendance_excuses ae
            WHERE ae.attendance_id = a.id AND ae.status = 'approved'
          )
      `)
      .bind(sid, cid, start, end)
      .first();

    const count = Number(countRow?.total || 0);
    const existing = await db
      .prepare(`
        SELECT * FROM attendance_warnings
        WHERE student_id = ?1 AND circle_id = ?2 AND month_key = ?3 AND warning_level = 1
        LIMIT 1
      `)
      .bind(sid, cid, monthKey)
      .first();

    if (count < 3) {
      if (existing && existing.status !== "resolved") {
        await db
          .prepare(`
            UPDATE attendance_warnings
            SET absence_count = ?2,
                status = 'resolved',
                message = ?3,
                updated_at = CURRENT_TIMESTAMP
            WHERE id = ?1
          `)
          .bind(
            existing.id,
            count,
            `انخفض عدد الغيابات غير المعذورة في شهر ${monthKey} إلى ${count}.`
          )
          .run();
      } else if (existing) {
        await db
          .prepare(`
            UPDATE attendance_warnings
            SET absence_count = ?2, updated_at = CURRENT_TIMESTAMP
            WHERE id = ?1
          `)
          .bind(existing.id, count)
          .run();
      }
      continue;
    }

    const message =
      `الطالبة تجاوزت 3 غيابات غير معذورة في شهر ${monthKey} ` +
      `(العدد: ${count} غياب). الإجراء المقترح: تنبيه ولي الأمر ثم الفصل عند الاستمرار.`;

    let warning;
    if (existing) {
      warning = await db
        .prepare(`
          UPDATE attendance_warnings
          SET absence_count = ?2,
              message = ?3,
              status = CASE WHEN status = 'resolved' THEN 'open' ELSE status END,
              updated_at = CURRENT_TIMESTAMP
          WHERE id = ?1
          RETURNING *
        `)
        .bind(existing.id, count, message)
        .first();
    } else {
      warning = await db
        .prepare(`
          INSERT INTO attendance_warnings
            (student_id, circle_id, month_key, absence_count, warning_level, status, message)
          VALUES (?1, ?2, ?3, ?4, 1, 'open', ?5)
          ON CONFLICT(student_id, circle_id, month_key, warning_level)
          DO UPDATE SET
            absence_count = excluded.absence_count,
            message = excluded.message,
            status = CASE WHEN attendance_warnings.status = 'resolved' THEN 'open' ELSE attendance_warnings.status END,
            updated_at = CURRENT_TIMESTAMP
          RETURNING *
        `)
        .bind(sid, cid, monthKey, count, message)
        .first();
    }

    touched.push(warning);

    if (warning) {
      // Notify the circle teacher and all admins/owners in-app.
      const recipients = new Set();
      const teacher = await db
        .prepare(`
          SELECT t.user_id
          FROM circles c
          INNER JOIN teachers t ON t.id = c.teacher_id
          WHERE c.id = ?1
          LIMIT 1
        `)
        .bind(cid)
        .first()
        .catch(() => null);
      if (teacher?.user_id) recipients.add(Number(teacher.user_id));

      const admins = await db
        .prepare(`
          SELECT DISTINCT user_id
          FROM user_roles
          WHERE role IN ('admin', 'owner')
        `)
        .all()
        .catch(() => ({ results: [] }));
      for (const admin of admins.results || []) {
        if (admin.user_id) recipients.add(Number(admin.user_id));
      }

      for (const userId of recipients) {
        try {
          await createNotification(db, {
            userId,
            studentId: sid,
            type: "attendance_warning",
            title: "تنبيه غيابات متكررة",
            message,
            priority: "high",
            sourceType: "attendance_warning",
            sourceId: warning.id,
            dedupeKey: `attendance_warning:${warning.id}:${monthKey}:${count}`,
          });
        } catch (error) {
          console.error("ATTENDANCE_WARNING_NOTIFY_ERROR", error?.message || error);
        }
      }
    }
  }

  return touched;
}

export async function attendanceWarningsForStudent(db, studentId, { includeResolved = false } = {}) {
  try {
    const rows = await db
      .prepare(`
        SELECT w.*, c.name AS circle_name, s.full_name AS student_name
        FROM attendance_warnings w
        LEFT JOIN circles c ON c.id = w.circle_id
        LEFT JOIN students s ON s.id = w.student_id
        WHERE w.student_id = ?1
          ${includeResolved ? "" : "AND w.status IN ('open', 'acknowledged')"}
        ORDER BY w.month_key DESC, w.id DESC
        LIMIT 20
      `)
      .bind(studentId)
      .all();
    return rows.results || [];
  } catch {
    return [];
  }
}

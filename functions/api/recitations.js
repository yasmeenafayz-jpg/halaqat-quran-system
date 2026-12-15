// =========================================================
// الأوَّابين — Full recitation log and 6-period reports
// functions/api/recitations.js
//
// GET  ?student_id=&type=&from=&to=   recitation log (scoped)
// GET  ?action=report&student_id=&period=all
//      periods: daily, weekly, monthly, quarter, half, yearly
// POST teacher/admin records a recitation (no student audio upload)
// PATCH / DELETE teacher/admin for the same student
// =========================================================

import { requireAuth, writeAudit, json } from "./_auth.js";
import { resolveUserScope, hasGlobalScope } from "./_scope.js";
import {
  cairoDateString,
  addDays,
  isValidDateString,
  monthRange,
} from "./_cairo.js";

const TYPES = {
  daily_wird: "ورد يومي",
  weekly_sanad: "سرد أسبوعي",
  completed_surah: "سورة مكتملة",
  review: "مراجعة",
};

const TYPE_ALIASES = {
  daily: "daily_wird",
  "ورد يومي": "daily_wird",
  weekly: "weekly_sanad",
  sanad: "weekly_sanad",
  "سرد أسبوعي": "weekly_sanad",
  surah: "completed_surah",
  "سورة مكتملة": "completed_surah",
  "مراجعة": "review",
};

const PERIOD_LABELS = {
  daily: "يومي",
  weekly: "أسبوعي",
  monthly: "شهري",
  quarter: "ربع سنوي",
  half: "نصف سنوي",
  yearly: "سنوي",
};

function ok(data, status = 200) {
  return json({ success: true, ...data }, status);
}

function fail(error, message, status = 400) {
  return json({ success: false, error, message }, status);
}

function validId(value) {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function text(value, max = 1000) {
  if (value === undefined || value === null) return null;
  const v = String(value).trim();
  return v ? v.slice(0, max) : null;
}

function activeRole(user) {
  return user?.active_role || user?.role || null;
}

function normalizeType(value) {
  const raw = text(value, 40);
  if (!raw) return null;
  if (TYPES[raw]) return raw;
  if (TYPE_ALIASES[raw]) return TYPE_ALIASES[raw];
  return null;
}

function normalizeScore(value, field) {
  if (value === undefined || value === null || value === "") return { value: null };
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0 || n > 100) {
    return { error: `${field} يجب أن يكون بين 0 و100.` };
  }
  return { value: n };
}

function normalizeAmount(value, field, { max = 100000 } = {}) {
  if (value === undefined || value === null || value === "") return { value: null };
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > max) {
    return { error: `${field} غير صحيح.` };
  }
  return { value: n };
}

function periodRanges(today) {
  const [year, month] = today.split("-").map(Number);
  const mondayOffset = (new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7;
  const weekStart = addDays(today, -mondayOffset);
  const monthEnd = monthRange(today.slice(0, 7)).end;

  const qStartMonth = Math.floor((month - 1) / 3) * 3 + 1;
  const qEndMonth = qStartMonth + 2;
  const qEnd = monthRange(
    `${qStartMonth > 12 ? year + 1 : year}-${String(((qEndMonth - 1) % 12) + 1).padStart(2, "0")}`
  ).end;

  const hStartMonth = month <= 6 ? 1 : 7;
  const hEndMonth = hStartMonth === 1 ? 6 : 12;

  return [
    { key: "daily", start: today, end: today },
    { key: "weekly", start: weekStart, end: addDays(weekStart, 6) },
    { key: "monthly", start: `${today.slice(0, 7)}-01`, end: monthEnd },
    {
      key: "quarter",
      start: `${year}-${String(qStartMonth).padStart(2, "0")}-01`,
      end: qEnd,
    },
    {
      key: "half",
      start: `${year}-${String(hStartMonth).padStart(2, "0")}-01`,
      end: monthRange(`${year}-${String(hEndMonth).padStart(2, "0")}`).end,
    },
    { key: "yearly", start: `${year}-01-01`, end: `${year}-12-31` },
  ].map((range) => ({ ...range, label: PERIOD_LABELS[range.key] }));
}

function aggregate(rows) {
  const out = {
    count: 0,
    pages_total: 0,
    amount_total: 0,
    suras_completed: 0,
    errors_total: 0,
    avg_grade: null,
    avg_memorization: null,
    avg_review: null,
    avg_tamkeen: null,
    by_type: {},
  };
  let gradeSum = 0;
  let gradeN = 0;
  let memSum = 0;
  let memN = 0;
  let revSum = 0;
  let revN = 0;
  let tamSum = 0;
  let tamN = 0;

  for (const row of rows) {
    out.count += 1;
    if (row.from_page && row.to_page && row.to_page >= row.from_page) {
      out.pages_total += row.to_page - row.from_page + 1;
    }
    if (row.amount_from && row.amount_to && row.amount_to >= row.amount_from) {
      out.amount_total += row.amount_to - row.amount_from + 1;
    }
    if (row.recitation_type === "completed_surah") out.suras_completed += 1;
    out.errors_total += Number(row.error_count || 0);
    out.by_type[row.recitation_type] = (out.by_type[row.recitation_type] || 0) + 1;
    if (row.grade !== null && row.grade !== undefined) {
      gradeSum += Number(row.grade);
      gradeN += 1;
    }
    if (row.memorization_score !== null && row.memorization_score !== undefined) {
      memSum += Number(row.memorization_score);
      memN += 1;
    }
    if (row.review_score !== null && row.review_score !== undefined) {
      revSum += Number(row.review_score);
      revN += 1;
    }
    if (row.tamkeen_score !== null && row.tamkeen_score !== undefined) {
      tamSum += Number(row.tamkeen_score);
      tamN += 1;
    }
  }

  const avg = (sum, n) => (n ? Math.round((sum / n) * 100) / 100 : null);
  out.avg_grade = avg(gradeSum, gradeN);
  out.avg_memorization = avg(memSum, memN);
  out.avg_review = avg(revSum, revN);
  out.avg_tamkeen = avg(tamSum, tamN);
  return out;
}

export async function onRequestGet({ request, env }) {
  const auth = await requireAuth(request, env);
  if (!auth.ok) return auth.response;

  const user = auth.user;
  if (activeRole(user) === "sponsor") {
    return fail("FORBIDDEN", "الكافلة لا تملك صلاحية قراءة سجل التسميع.", 403);
  }

  const db = env.DB;
  const url = new URL(request.url);
  const scope = await resolveUserScope(db, user);
  const action = text(url.searchParams.get("action")) || "list";

  const rawStudent = url.searchParams.get("student_id");
  let requestedStudentId = null;
  if (rawStudent !== null && rawStudent !== "") {
    requestedStudentId = validId(rawStudent);
    if (!requestedStudentId) return fail("INVALID_STUDENT_ID", "معرّف الطالبة غير صحيح.");
    if (!scope.all && !scope.studentIds.includes(requestedStudentId)) {
      return fail("FORBIDDEN", "لا يمكنك الوصول إلى سجل هذه الطالبة.", 403);
    }
  }

  const ownOnly =
    !scope.all && scope.studentIds.length > 0 && !requestedStudentId
      ? scope.studentIds
      : null;

  const targetStudentId =
    requestedStudentId ||
    (!scope.all && scope.studentIds.length === 1 ? scope.studentIds[0] : null);

  if (action === "report") {
    let studentId = targetStudentId;
    if (!studentId && scope.all) {
      studentId = validId(url.searchParams.get("student_id"));
      if (!studentId) return fail("STUDENT_ID_REQUIRED", "حددي الطالبة لعرض التقرير.");
    }
    if (!studentId) return fail("STUDENT_ID_REQUIRED", "حددي الطالبة لعرض التقرير.");

    const rows = await db
      .prepare(
        `SELECT * FROM recitation_records
         WHERE student_id = ?1
         ORDER BY recitation_date DESC, id DESC
         LIMIT 2000`
      )
      .bind(studentId)
      .all();

    const allRows = rows.results || [];
    const today = cairoDateString();
    const ranges = periodRanges(today);
    const requestedPeriod = text(url.searchParams.get("period")) || "all";

    if (requestedPeriod !== "all" && !PERIOD_LABELS[requestedPeriod]) {
      return fail("INVALID_PERIOD", "الفترة يجب أن تكون daily/weekly/monthly/quarter/half/yearly.");
    }

    const periods = ranges
      .filter((range) => requestedPeriod === "all" || range.key === requestedPeriod)
      .map((range) => {
        const scoped = allRows.filter(
          (row) => row.recitation_date >= range.start && row.recitation_date <= range.end
        );
        return {
          period: range.key,
          label: range.label,
          label_ar: range.label,
          start_date: range.start,
          end_date: range.end,
          ...aggregate(scoped),
        };
      });

    return ok({
      student_id: studentId,
      today,
      timezone: "Africa/Cairo",
      periods,
      report: periods[0] || null,
    });
  }

  const filters = [];
  const bindings = [];

  if (targetStudentId) {
    filters.push(`r.student_id = ?${bindings.length + 1}`);
    bindings.push(targetStudentId);
  } else if (ownOnly && ownOnly.length) {
    const marks = ownOnly.map(() => `?${bindings.length + 1}`);
    ownOnly.forEach((id) => bindings.push(id));
    filters.push(`r.student_id IN (${marks.join(", ")})`);
  } else if (!scope.all) {
    return ok({ data: [], records: [], count: 0 });
  }

  const type = text(url.searchParams.get("type") || url.searchParams.get("recitation_type"));
  if (type) {
    const normalized = normalizeType(type);
    if (!normalized) return fail("INVALID_RECITATION_TYPE", "نوع التسميع غير صحيح.");
    filters.push(`r.recitation_type = ?${bindings.length + 1}`);
    bindings.push(normalized);
  }

  const from = text(url.searchParams.get("from"));
  const to = text(url.searchParams.get("to"));
  if (from) {
    if (!isValidDateString(from)) return fail("INVALID_FROM_DATE", "تاريخ البداية غير صحيح.");
    filters.push(`r.recitation_date >= ?${bindings.length + 1}`);
    bindings.push(from);
  }
  if (to) {
    if (!isValidDateString(to)) return fail("INVALID_TO_DATE", "تاريخ النهاية غير صحيح.");
    filters.push(`r.recitation_date <= ?${bindings.length + 1}`);
    bindings.push(to);
  }

  const limitRaw = Number(url.searchParams.get("limit") || 100);
  const limit = Math.max(1, Math.min(300, Number.isFinite(limitRaw) ? limitRaw : 100));

  const rows = await db
    .prepare(
      `SELECT r.*, s.full_name AS student_name, c.name AS circle_name,
              t.full_name AS teacher_name, u.full_name AS created_by_name
       FROM recitation_records r
       LEFT JOIN students s ON s.id = r.student_id
       LEFT JOIN circles c ON c.id = r.circle_id
       LEFT JOIN teachers t ON t.id = r.teacher_id
       LEFT JOIN users u ON u.id = r.created_by
       ${filters.length ? `WHERE ${filters.join(" AND ")}` : ""}
       ORDER BY r.recitation_date DESC, r.id DESC
       LIMIT ${limit}`
    )
    .bind(...bindings)
    .all();

  return ok({
    data: rows.results || [],
    records: rows.results || [],
    count: (rows.results || []).length,
    types: Object.entries(TYPES).map(([value, label]) => ({ value, label })),
  });
}

async function teacherIdFor(db, user) {
  if (validId(user?.teacher_id)) return Number(user.teacher_id);
  const row = await db
    .prepare(`SELECT id FROM teachers WHERE user_id = ? LIMIT 1`)
    .bind(Number(user?.id))
    .first()
    .catch(() => null);
  return validId(row?.id);
}

async function resolveCircleId(db, studentId, bodyCircleId) {
  if (validId(bodyCircleId)) return Number(bodyCircleId);
  const row = await db
    .prepare(
      `SELECT circle_id FROM circle_enrollments
       WHERE student_id = ?1 AND status IN ('active', 'paused')
       ORDER BY id DESC LIMIT 1`
    )
    .bind(studentId)
    .first()
    .catch(() => null);
  return validId(row?.circle_id);
}

function parseRecordBody(body) {
  const type = normalizeType(body.recitation_type ?? body.type);
  if (!type) return { error: ["INVALID_RECITATION_TYPE", "نوع التسميع غير صحيح."] };

  const amountFrom = normalizeAmount(body.amount_from ?? body.from_ayah, "بداية المقدار");
  if (amountFrom.error) return { error: ["INVALID_AMOUNT", amountFrom.error] };
  const amountTo = normalizeAmount(body.amount_to ?? body.to_ayah, "نهاية المقدار");
  if (amountTo.error) return { error: ["INVALID_AMOUNT", amountTo.error] };
  if (amountFrom.value && amountTo.value && amountTo.value < amountFrom.value) {
    return { error: ["INVALID_AMOUNT", "نهاية المقدار يجب أن تكون أكبر من بدايته."] };
  }

  const fromPage = normalizeAmount(body.from_page, "بداية الصفحة", { max: 604 });
  if (fromPage.error) return { error: ["INVALID_PAGE", fromPage.error] };
  const toPage = normalizeAmount(body.to_page, "نهاية الصفحة", { max: 604 });
  if (toPage.error) return { error: ["INVALID_PAGE", toPage.error] };
  if (fromPage.value && toPage.value && toPage.value < fromPage.value) {
    return { error: ["INVALID_PAGE", "نهاية الصفحة يجب أن تكون أكبر من بدايتها."] };
  }

  const mem = normalizeScore(body.memorization_score, "درجة الحفظ");
  if (mem.error) return { error: ["INVALID_SCORE", mem.error] };
  const rev = normalizeScore(body.review_score, "درجة المراجعة");
  if (rev.error) return { error: ["INVALID_SCORE", rev.error] };
  const tam = normalizeScore(body.tamkeen_score, "درجة التمكين");
  if (tam.error) return { error: ["INVALID_SCORE", tam.error] };

  let grade = normalizeScore(body.grade, "الدرجة");
  if (grade.error) return { error: ["INVALID_GRADE", grade.error] };
  if (grade.value === null && mem.value !== null && rev.value !== null && tam.value !== null) {
    grade.value = Math.round(((mem.value + rev.value + tam.value) / 3) * 100) / 100;
  }

  let surahNumber = null;
  if (body.surah_number !== undefined && body.surah_number !== null && body.surah_number !== "") {
    const n = Number(body.surah_number);
    if (!Number.isInteger(n) || n < 1 || n > 114) {
      return { error: ["INVALID_SURAH", "رقم السورة يجب أن يكون بين 1 و114."] };
    }
    surahNumber = n;
  }

  const errorCountRaw =
    body.error_count === undefined || body.error_count === null || body.error_count === ""
      ? 0
      : Number(body.error_count);
  if (!Number.isInteger(errorCountRaw) || errorCountRaw < 0 || errorCountRaw > 5000) {
    return { error: ["INVALID_ERROR_COUNT", "عدد الأخطاء غير صحيح."] };
  }

  const dateRaw = text(body.recitation_date ?? body.date);
  const date = dateRaw || cairoDateString();
  if (!isValidDateString(date)) {
    return { error: ["INVALID_DATE", "تاريخ التسميع غير صحيح."] };
  }

  return {
    value: {
      recitation_type: type,
      amount_from: amountFrom.value,
      amount_to: amountTo.value,
      from_page: fromPage.value,
      to_page: toPage.value,
      surah_number: surahNumber,
      surah_name: text(body.surah_name, 120),
      memorization_score: mem.value,
      review_score: rev.value,
      tamkeen_score: tam.value,
      error_type: text(body.error_type, 80),
      error_count: errorCountRaw,
      error_position: text(body.error_position, 300),
      grade: grade.value,
      teacher_note: text(body.teacher_note ?? body.note, 1500),
      recitation_date: date,
    },
  };
}

export async function onRequestPost({ request, env }) {
  const auth = await requireAuth(request, env);
  if (!auth.ok) return auth.response;

  const user = auth.user;
  const role = activeRole(user);
  const admin = hasGlobalScope(user);
  if (role === "sponsor" || (!admin && role !== "teacher")) {
    return fail("FORBIDDEN", "تسجيل التسميع متاح للمعلمة والإدارة فقط.", 403);
  }

  const db = env.DB;
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object") return fail("INVALID_BODY", "بيانات الطلب غير صالحة.");

  const studentId = validId(body.student_id);
  if (!studentId) return fail("STUDENT_ID_REQUIRED", "معرّف الطالبة مطلوب.");

  const student = await db
    .prepare(`SELECT id FROM students WHERE id = ? AND status != 'deleted' LIMIT 1`)
    .bind(studentId)
    .first();
  if (!student) return fail("STUDENT_NOT_FOUND", "الطالبة غير موجودة.", 404);

  const scope = await resolveUserScope(db, user);
  if (!scope.all && !scope.studentIds.includes(studentId)) {
    return fail("FORBIDDEN", "لا يمكنك تسجيل تسميع لطالبة خارج نطاقك.", 403);
  }

  const parsed = parseRecordBody(body);
  if (parsed.error) return fail(parsed.error[0], parsed.error[1]);
  const record = parsed.value;

  let sessionId = null;
  if (body.session_id !== undefined && body.session_id !== null && body.session_id !== "") {
    sessionId = validId(body.session_id);
    if (!sessionId) return fail("INVALID_SESSION_ID", "معرّف الجلسة غير صحيح.");
    const session = await db
      .prepare(`SELECT id FROM sessions WHERE id = ? LIMIT 1`)
      .bind(sessionId)
      .first();
    if (!session) return fail("SESSION_NOT_FOUND", "الجلسة غير موجودة.", 404);
  }

  const circleId = await resolveCircleId(db, studentId, body.circle_id);
  if (!scope.all && circleId) {
    const circle = await db
      .prepare(`SELECT teacher_id FROM circles WHERE id = ? LIMIT 1`)
      .bind(circleId)
      .first();
    const teacherId = await teacherIdFor(db, user);
    if (circle && teacherId && Number(circle.teacher_id) !== Number(teacherId)) {
      // Still allow when the student is explicitly in the teacher's scope.
      if (!scope.studentIds.includes(studentId)) {
        return fail("FORBIDDEN", "لا يمكنك تسجيل تسميع في حلقة ليست لك.", 403);
      }
    }
  }

  let teacherId = validId(body.teacher_id);
  if (!admin) {
    teacherId = await teacherIdFor(db, user);
    if (!teacherId) return fail("TEACHER_NOT_FOUND", "تعذر تحديد حساب المعلمة.", 403);
  } else if (!teacherId && circleId) {
    const circle = await db
      .prepare(`SELECT teacher_id FROM circles WHERE id = ? LIMIT 1`)
      .bind(circleId)
      .first()
      .catch(() => null);
    teacherId = validId(circle?.teacher_id);
  }

  const inserted = await db
    .prepare(
      `INSERT INTO recitation_records
        (student_id, circle_id, teacher_id, session_id, recitation_type,
         amount_from, amount_to, from_page, to_page, surah_number, surah_name,
         memorization_score, review_score, tamkeen_score, error_type, error_count,
         error_position, grade, teacher_note, recitation_date, created_by)
       VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18,?19,?20,?21)
       RETURNING *`
    )
    .bind(
      studentId,
      circleId,
      teacherId,
      sessionId,
      record.recitation_type,
      record.amount_from,
      record.amount_to,
      record.from_page,
      record.to_page,
      record.surah_number,
      record.surah_name,
      record.memorization_score,
      record.review_score,
      record.tamkeen_score,
      record.error_type,
      record.error_count,
      record.error_position,
      record.grade,
      record.teacher_note,
      record.recitation_date,
      Number(user.id)
    )
    .first();

  // The streak detects recitation from daily_activity_logs.
  await db
    .prepare(
      `INSERT INTO daily_activity_logs
        (student_id, activity_date, activity_type, source, points, note)
       VALUES (?1, ?2, 'recitation', 'teacher', 15, ?3)
       ON CONFLICT(student_id, activity_date, activity_type) DO NOTHING`
    )
    .bind(studentId, record.recitation_date, `تسميع: ${TYPES[record.recitation_type]}`)
    .run()
    .catch(() => null);

  await writeAudit(env, {
    userId: user.id,
    action: "recitation.create",
    entityType: "recitation_record",
    entityId: inserted?.id ?? null,
    details: {
      student_id: studentId,
      recitation_type: record.recitation_type,
      grade: record.grade,
      date: record.recitation_date,
    },
    request,
  });

  return ok({ message: "تم تسجيل التسميع بنجاح.", data: inserted }, 201);
}

export async function onRequestPatch({ request, env }) {
  const auth = await requireAuth(request, env);
  if (!auth.ok) return auth.response;
  const user = auth.user;
  const role = activeRole(user);
  const admin = hasGlobalScope(user);
  if (role === "sponsor" || (!admin && role !== "teacher")) {
    return fail("FORBIDDEN", "تعديل التسميع متاح للمعلمة والإدارة فقط.", 403);
  }

  const db = env.DB;
  const body = await request.json().catch(() => null);
  const id = validId(body?.id ?? new URL(request.url).searchParams.get("id"));
  if (!id) return fail("INVALID_RECORD_ID", "معرّف السجل غير صحيح.");

  const existing = await db.prepare(`SELECT * FROM recitation_records WHERE id = ? LIMIT 1`).bind(id).first();
  if (!existing) return fail("RECORD_NOT_FOUND", "سجل التسميع غير موجود.", 404);

  const scope = await resolveUserScope(db, user);
  if (!scope.all && !scope.studentIds.includes(Number(existing.student_id))) {
    return fail("FORBIDDEN", "لا يمكنك تعديل سجل هذه الطالبة.", 403);
  }

  const merged = {
    ...existing,
    ...body,
    recitation_type: body.recitation_type ?? body.type ?? existing.recitation_type,
    recitation_date: body.recitation_date ?? body.date ?? existing.recitation_date,
  };
  const parsed = parseRecordBody(merged);
  if (parsed.error) return fail(parsed.error[0], parsed.error[1]);
  const r = parsed.value;

  const updated = await db
    .prepare(
      `UPDATE recitation_records SET
         recitation_type = ?2, amount_from = ?3, amount_to = ?4,
         from_page = ?5, to_page = ?6, surah_number = ?7, surah_name = ?8,
         memorization_score = ?9, review_score = ?10, tamkeen_score = ?11,
         error_type = ?12, error_count = ?13, error_position = ?14,
         grade = ?15, teacher_note = ?16, recitation_date = ?17,
         updated_at = CURRENT_TIMESTAMP
       WHERE id = ?1 RETURNING *`
    )
    .bind(
      id,
      r.recitation_type,
      r.amount_from,
      r.amount_to,
      r.from_page,
      r.to_page,
      r.surah_number,
      r.surah_name,
      r.memorization_score,
      r.review_score,
      r.tamkeen_score,
      r.error_type,
      r.error_count,
      r.error_position,
      r.grade,
      r.teacher_note,
      r.recitation_date
    )
    .first();

  await writeAudit(env, {
    userId: user.id,
    action: "recitation.update",
    entityType: "recitation_record",
    entityId: id,
    details: { student_id: existing.student_id },
    request,
  });

  return ok({ message: "تم تحديث سجل التسميع.", data: updated });
}

export async function onRequestDelete({ request, env }) {
  const auth = await requireAuth(request, env);
  if (!auth.ok) return auth.response;
  const user = auth.user;
  const role = activeRole(user);
  const admin = hasGlobalScope(user);
  if (role === "sponsor" || (!admin && role !== "teacher")) {
    return fail("FORBIDDEN", "حذف التسميع متاح للمعلمة والإدارة فقط.", 403);
  }

  const db = env.DB;
  const id = validId(new URL(request.url).searchParams.get("id"));
  if (!id) return fail("INVALID_RECORD_ID", "معرّف السجل غير صحيح.");
  const existing = await db.prepare(`SELECT * FROM recitation_records WHERE id = ? LIMIT 1`).bind(id).first();
  if (!existing) return fail("RECORD_NOT_FOUND", "سجل التسميع غير موجود.", 404);

  const scope = await resolveUserScope(db, user);
  if (!scope.all && !scope.studentIds.includes(Number(existing.student_id))) {
    return fail("FORBIDDEN", "لا يمكنك حذف سجل هذه الطالبة.", 403);
  }

  await db.prepare(`DELETE FROM recitation_records WHERE id = ?`).bind(id).run();
  await writeAudit(env, {
    userId: user.id,
    action: "recitation.delete",
    entityType: "recitation_record",
    entityId: id,
    details: { student_id: existing.student_id },
    request,
  });
  return ok({ message: "تم حذف سجل التسميع.", deleted_id: id });
}

export async function onRequest(context) {
  const method = context.request.method.toUpperCase();
  if (method === "GET") return onRequestGet(context);
  if (method === "POST") return onRequestPost(context);
  if (method === "PATCH") return onRequestPatch(context);
  if (method === "DELETE") return onRequestDelete(context);
  return fail("METHOD_NOT_ALLOWED", "العملية غير مدعومة.", 405);
}

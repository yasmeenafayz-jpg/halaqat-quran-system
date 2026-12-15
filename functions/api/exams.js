// =========================================================
// الأوَّابين — Exams & grades API (phase 3)
// functions/api/exams.js
//
// Uses the existing tests table (extended by migration 062)
// and test_questions for bank/free question snapshots.
//
// GET    ?id=&student_id=&circle_id=&status=
// POST   create an exam for a circle or one student:
//        type, curriculum/part, max score, duration, passing %,
//        questions from question_bank (question_ids) or free questions.
// PATCH  record a score -> percentage, pass/fail, history.
// DELETE admin/owner only.
//
// Scope: admin/owner all; teacher her circles/tests;
//        student her own; guardian her children; sponsor 403.
// =========================================================

import { requireAuth, writeAudit, json } from "./_auth.js";
import { resolveUserScope, hasGlobalScope } from "./_scope.js";

const TEST_TYPES = [
  "quran",
  "memorization",
  "review",
  "tajweed",
  "tafsir",
  "fiqh",
  "hadith",
  "sirah",
  "noorani_qaida",
  "curriculum",
  "other",
];

const QUESTION_TYPES = [
  "multiple_choice",
  "true_false",
  "short_answer",
  "essay",
  "oral",
  "memorization",
];

function ok(data, status = 200) {
  return json({ success: true, ...data }, status);
}

function fail(error, message, status = 400, extra = {}) {
  return json({ success: false, error, message, ...extra }, status);
}

function validId(value) {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function text(value, max = 500) {
  if (value === undefined || value === null) return null;
  const v = String(value).trim();
  return v ? v.slice(0, max) : null;
}

function activeRole(user) {
  return user?.active_role || user?.role || null;
}

function canWrite(user) {
  const role = activeRole(user);
  return hasGlobalScope(user) || role === "teacher";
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

function round2(n) {
  return Math.round(n * 100) / 100;
}

async function canManageTest(db, user, test) {
  if (hasGlobalScope(user)) return true;
  if (activeRole(user) !== "teacher") return false;
  const teacherId = await teacherIdFor(db, user);
  if (!teacherId) return false;
  if (Number(test.teacher_id) === Number(teacherId)) return true;
  if (test.circle_id) {
    const circle = await db
      .prepare(`SELECT teacher_id FROM circles WHERE id = ? LIMIT 1`)
      .bind(Number(test.circle_id))
      .first()
      .catch(() => null);
    if (Number(circle?.teacher_id) === Number(teacherId)) return true;
  }
  return false;
}

async function loadQuestions(db, testIds) {
  if (!testIds.length) return new Map();
  const marks = testIds.map(() => "?").join(",");
  const rows = await db
    .prepare(
      `SELECT * FROM test_questions
       WHERE test_id IN (${marks})
       ORDER BY test_id, sort_order, id`
    )
    .bind(...testIds)
    .all();
  const map = new Map();
  for (const row of rows.results || []) {
    const list = map.get(Number(row.test_id)) || [];
    list.push({
      ...row,
      options: row.options_json ? safeJson(row.options_json) : null,
    });
    map.set(Number(row.test_id), list);
  }
  return map;
}

function safeJson(value) {
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

async function scopeFilter(db, user) {
  const scope = await resolveUserScope(db, user);
  if (scope.all) return { all: true, sql: "", bindings: [] };

  const role = activeRole(user);
  if (role === "teacher") {
    const teacherId = await teacherIdFor(db, user);
    if (!teacherId) return { all: false, sql: "1 = 0", bindings: [] };
    return {
      all: false,
      sql: "(t.teacher_id = ?1 OR t.circle_id IN (SELECT id FROM circles WHERE teacher_id = ?1))",
      bindings: [teacherId],
    };
  }

  if (!scope.studentIds.length) return { all: false, sql: "1 = 0", bindings: [] };
  const marks = scope.studentIds.map((_, index) => `?${index + 1}`).join(", ");
  return {
    all: false,
    sql: `t.student_id IN (${marks})`,
    bindings: scope.studentIds,
  };
}

export async function onRequestGet({ request, env }) {
  const auth = await requireAuth(request, env);
  if (!auth.ok) return auth.response;
  const user = auth.user;
  const role = activeRole(user);
  if (role === "sponsor") {
    return fail("FORBIDDEN", "الكافلة لا تملك صلاحية قراءة الاختبارات.", 403);
  }

  const db = env.DB;
  const url = new URL(request.url);
  const filter = await scopeFilter(db, user);

  const id = validId(url.searchParams.get("id"));
  if (id) {
    const row = await db
      .prepare(
        `SELECT t.*, s.full_name AS student_name, te.full_name AS teacher_name,
                c.name AS circle_name, cur.title AS curriculum_title
         FROM tests t
         LEFT JOIN students s ON s.id = t.student_id
         LEFT JOIN teachers te ON te.id = t.teacher_id
         LEFT JOIN circles c ON c.id = t.circle_id
         LEFT JOIN curricula cur ON cur.id = t.curriculum_id
         WHERE t.id = ?1 LIMIT 1`
      )
      .bind(id)
      .first();
    if (!row) return fail("EXAM_NOT_FOUND", "الاختبار غير موجود.", 404);

    const allowed = filter.all
      ? true
      : role === "teacher"
        ? await canManageTest(db, user, row) || (await resolveUserScope(db, user)).studentIds.includes(Number(row.student_id))
        : (await resolveUserScope(db, user)).studentIds.includes(Number(row.student_id));
    if (!allowed) return fail("FORBIDDEN", "لا يمكنك الوصول إلى هذا الاختبار.", 403);

    const questions = (await loadQuestions(db, [row.id])).get(Number(row.id)) || [];
    return ok({ data: { ...row, questions }, exam: { ...row, questions } });
  }

  const where = [];
  const bindings = [];
  if (!filter.all) {
    where.push(filter.sql);
    bindings.push(...filter.bindings);
  }

  const studentId = validId(url.searchParams.get("student_id"));
  if (studentId) {
    bindings.push(studentId);
    where.push(`t.student_id = ?${bindings.length}`);
  }
  const circleId = validId(url.searchParams.get("circle_id"));
  if (circleId) {
    bindings.push(circleId);
    where.push(`t.circle_id = ?${bindings.length}`);
  }
  const status = text(url.searchParams.get("status"));
  if (status) {
    bindings.push(status);
    where.push(`t.status = ?${bindings.length}`);
  }
  const testType = text(url.searchParams.get("test_type"));
  if (testType) {
    bindings.push(testType);
    where.push(`t.test_type = ?${bindings.length}`);
  }

  const rows = await db
    .prepare(
      `SELECT t.*, s.full_name AS student_name, te.full_name AS teacher_name,
              c.name AS circle_name, cur.title AS curriculum_title,
              (SELECT COUNT(*) FROM test_questions q WHERE q.test_id = t.id) AS questions_count
       FROM tests t
       LEFT JOIN students s ON s.id = t.student_id
       LEFT JOIN teachers te ON te.id = t.teacher_id
       LEFT JOIN circles c ON c.id = t.circle_id
       LEFT JOIN curricula cur ON cur.id = t.curriculum_id
       ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
       ORDER BY t.tested_at DESC, t.id DESC
       LIMIT 200`
    )
    .bind(...bindings)
    .all();

  const data = rows.results || [];
  return ok({
    data,
    exams: data,
    count: data.length,
    test_types: TEST_TYPES,
  });
}

function parseQuestions(body, bankRows) {
  const out = [];
  const free = Array.isArray(body.questions) ? body.questions : [];
  for (const item of free) {
    if (!item || typeof item !== "object") continue;
    const questionText = text(item.question_text ?? item.question ?? item.text, 3000);
    if (!questionText) return { error: ["INVALID_QUESTION", "نص كل سؤال حر مطلوب."] };
    const questionType = text(item.question_type, 40) || "short_answer";
    if (!QUESTION_TYPES.includes(questionType)) {
      return { error: ["INVALID_QUESTION_TYPE", "نوع السؤال غير صحيح."] };
    }
    const pointsRaw = item.points === undefined || item.points === null || item.points === "" ? 1 : Number(item.points);
    if (!Number.isFinite(pointsRaw) || pointsRaw < 0) {
      return { error: ["INVALID_POINTS", "درجة السؤال غير صحيحة."] };
    }
    const options = Array.isArray(item.options)
      ? item.options.map((o) => String(o)).filter((o) => o.trim())
      : null;
    out.push({
      question_id: null,
      question_text: questionText,
      question_type: questionType,
      options_json: options?.length ? JSON.stringify(options) : text(item.options_json, 2000),
      correct_answer: text(item.correct_answer, 2000),
      points: pointsRaw,
    });
  }

  for (const q of bankRows) {
    out.push({
      question_id: Number(q.id),
      question_text: q.question_text,
      question_type: q.question_type || "short_answer",
      options_json: q.options_json || null,
      correct_answer: q.correct_answer || null,
      points: 1,
    });
  }

  return { value: out };
}

export async function onRequestPost({ request, env }) {
  const auth = await requireAuth(request, env);
  if (!auth.ok) return auth.response;
  const user = auth.user;
  const role = activeRole(user);
  if (role === "sponsor" || !canWrite(user)) {
    return fail("FORBIDDEN", "إنشاء الاختبارات متاح للمعلمة والإدارة فقط.", 403);
  }

  const db = env.DB;
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object") return fail("INVALID_BODY", "بيانات الطلب غير صالحة.");

  const title = text(body.title, 200);
  if (!title) return fail("TITLE_REQUIRED", "عنوان الاختبار مطلوب.");

  const testType = text(body.test_type, 40) || "quran";
  if (!TEST_TYPES.includes(testType)) {
    return fail("INVALID_TEST_TYPE", "نوع الاختبار غير صحيح.", 400, { allowed: TEST_TYPES });
  }

  const maxScoreRaw = body.max_score === undefined || body.max_score === null || body.max_score === "" ? 100 : Number(body.max_score);
  if (!Number.isFinite(maxScoreRaw) || maxScoreRaw <= 0 || maxScoreRaw > 10000) {
    return fail("INVALID_MAX_SCORE", "الدرجة العظمى يجب أن تكون أكبر من صفر.");
  }

  const passingRaw = body.passing_percentage === undefined || body.passing_percentage === null || body.passing_percentage === "" ? 60 : Number(body.passing_percentage);
  if (!Number.isFinite(passingRaw) || passingRaw < 0 || passingRaw > 100) {
    return fail("INVALID_PASSING_PERCENTAGE", "نسبة النجاح يجب أن تكون بين 0 و100.");
  }

  let duration = null;
  if (body.duration_minutes !== undefined && body.duration_minutes !== null && body.duration_minutes !== "") {
    const n = Number(body.duration_minutes);
    if (!Number.isInteger(n) || n <= 0 || n > 1000) {
      return fail("INVALID_DURATION", "المدة يجب أن تكون عدد دقائق صحيحًا.");
    }
    duration = n;
  }

  const circleId = validId(body.circle_id);
  const studentIdInput = validId(body.student_id);
  if (!circleId && !studentIdInput) {
    return fail("TARGET_REQUIRED", "حددي الحلقة أو الطالبة.");
  }

  const scope = await resolveUserScope(db, user);
  let teacherId = validId(body.teacher_id);
  if (!hasGlobalScope(user)) {
    teacherId = await teacherIdFor(db, user);
    if (!teacherId) return fail("TEACHER_NOT_FOUND", "تعذر تحديد حساب المعلمة.", 403);
  }

  let studentIds = [];

  if (circleId) {
    const circle = await db
      .prepare(`SELECT id, teacher_id, name FROM circles WHERE id = ? LIMIT 1`)
      .bind(circleId)
      .first();
    if (!circle) return fail("CIRCLE_NOT_FOUND", "الحلقة غير موجودة.", 404);
    if (!hasGlobalScope(user) && Number(circle.teacher_id) !== Number(teacherId)) {
      return fail("FORBIDDEN", "لا يمكنك إنشاء اختبار لحلقة ليست لك.", 403);
    }
    if (!teacherId) teacherId = validId(circle.teacher_id);
    const enrolled = await db
      .prepare(
        `SELECT ce.student_id
         FROM circle_enrollments ce
         INNER JOIN students s ON s.id = ce.student_id
         WHERE ce.circle_id = ?1 AND ce.status = 'active' AND s.status != 'deleted'
         ORDER BY ce.student_id`
      )
      .bind(circleId)
      .all();
    studentIds = (enrolled.results || []).map((row) => Number(row.student_id));
    if (!studentIds.length) {
      return fail("NO_STUDENTS_IN_CIRCLE", "لا توجد طالبات نشطات في هذه الحلقة.", 400);
    }
  } else {
    if (!scope.all && !scope.studentIds.includes(studentIdInput)) {
      return fail("FORBIDDEN", "لا يمكنك إنشاء اختبار لطالبة خارج نطاقك.", 403);
    }
    const student = await db
      .prepare(`SELECT id FROM students WHERE id = ? AND status != 'deleted' LIMIT 1`)
      .bind(studentIdInput)
      .first();
    if (!student) return fail("STUDENT_NOT_FOUND", "الطالبة غير موجودة.", 404);
    studentIds = [studentIdInput];
  }

  const curriculumId = validId(body.curriculum_id);
  if (curriculumId) {
    const curriculum = await db
      .prepare(`SELECT id FROM curricula WHERE id = ? LIMIT 1`)
      .bind(curriculumId)
      .first();
    if (!curriculum) return fail("CURRICULUM_NOT_FOUND", "المنهج غير موجود.", 404);
  }

  // Question bank snapshots plus free questions.
  const bankIds = Array.isArray(body.question_ids)
    ? [...new Set(body.question_ids.map((v) => validId(v)).filter(Boolean))]
    : [];
  let bankRows = [];
  if (bankIds.length) {
    const marks = bankIds.map(() => "?").join(",");
    const bank = await db
      .prepare(`SELECT * FROM question_bank WHERE id IN (${marks}) AND is_active = 1`)
      .bind(...bankIds)
      .all();
    const byId = new Map((bank.results || []).map((row) => [Number(row.id), row]));
    bankRows = bankIds.map((id) => byId.get(id)).filter(Boolean);
    if (bankRows.length !== bankIds.length) {
      return fail("QUESTION_NOT_FOUND", "بعض الأسئلة المختارة من بنك الأسئلة غير موجودة.", 400);
    }
  }

  const parsedQuestions = parseQuestions(body, bankRows);
  if (parsedQuestions.error) return fail(parsedQuestions.error[0], parsedQuestions.error[1]);
  const questions = parsedQuestions.value;
  if (!questions.length) {
    return fail("QUESTIONS_REQUIRED", "أضيفي سؤالًا واحدًا على الأقل من بنك الأسئلة أو سؤالًا حرًا.");
  }

  const partLabel = text(body.part_label ?? body.curriculum_part ?? body.part, 300);
  const notes = text(body.notes, 1500);
  const testedAt = text(body.tested_at, 40);

  let score = null;
  if (body.score !== undefined && body.score !== null && body.score !== "") {
    score = Number(body.score);
    if (!Number.isFinite(score) || score < 0 || score > maxScoreRaw) {
      return fail("INVALID_SCORE", "الدرجة يجب أن تكون بين 0 والدرجة العظمى.");
    }
  }

  const created = [];
  for (const sid of studentIds) {
    const percentage = score === null ? 0 : round2((score / maxScoreRaw) * 100);
    const result = score === null ? null : percentage >= passingRaw ? "pass" : "fail";
    const status = score === null ? "scheduled" : "graded";
    const nowIso = new Date().toISOString();

    const test = await db
      .prepare(
        `INSERT INTO tests
          (student_id, teacher_id, session_id, title, test_type, score, max_score,
           percentage, result, notes, tested_at, circle_id, curriculum_id,
           part_label, duration_minutes, passing_percentage, status, graded_by,
           graded_at, updated_at)
         VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,COALESCE(?11, CURRENT_TIMESTAMP),
                 ?12,?13,?14,?15,?16,?17,?18,?19,?20)
         RETURNING *`
      )
      .bind(
        sid,
        teacherId,
        validId(body.session_id),
        title,
        testType,
        score ?? 0,
        maxScoreRaw,
        percentage,
        result,
        notes,
        testedAt,
        circleId,
        curriculumId,
        partLabel,
        duration,
        passingRaw,
        status,
        score === null ? null : Number(user.id),
        score === null ? null : nowIso,
        nowIso
      )
      .first();

    for (let index = 0; index < questions.length; index += 1) {
      const q = questions[index];
      await db
        .prepare(
          `INSERT INTO test_questions
            (test_id, question_id, question_text, question_type, options_json,
             correct_answer, points, sort_order)
           VALUES (?1,?2,?3,?4,?5,?6,?7,?8)`
        )
        .bind(
          test.id,
          q.question_id,
          q.question_text,
          q.question_type,
          q.options_json,
          q.correct_answer,
          q.points,
          index + 1
        )
        .run();
    }

    created.push({ ...test, questions_count: questions.length });
  }

  await writeAudit(env, {
    userId: user.id,
    action: "exam.create",
    entityType: "test",
    entityId: created[0]?.id ?? null,
    details: {
      circle_id: circleId,
      student_ids: studentIds,
      created: created.length,
      test_type: testType,
      questions: questions.length,
    },
    request,
  });

  return ok(
    {
      message: "تم إنشاء الاختبار بنجاح.",
      data: created,
      exams: created,
      count: created.length,
    },
    201
  );
}

export async function onRequestPatch({ request, env }) {
  const auth = await requireAuth(request, env);
  if (!auth.ok) return auth.response;
  const user = auth.user;
  const role = activeRole(user);
  if (role === "sponsor" || !canWrite(user)) {
    return fail("FORBIDDEN", "رصد الدرجات متاح للمعلمة والإدارة فقط.", 403);
  }

  const db = env.DB;
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object") return fail("INVALID_BODY", "بيانات الطلب غير صالحة.");

  const id = validId(body.id ?? new URL(request.url).searchParams.get("id"));
  if (!id) return fail("INVALID_EXAM_ID", "معرّف الاختبار غير صحيح.");

  const existing = await db.prepare(`SELECT * FROM tests WHERE id = ? LIMIT 1`).bind(id).first();
  if (!existing) return fail("EXAM_NOT_FOUND", "الاختبار غير موجود.", 404);

  if (!(await canManageTest(db, user, existing))) {
    return fail("FORBIDDEN", "لا يمكنك رصد درجة لهذا الاختبار.", 403);
  }

  const maxScore =
    body.max_score === undefined ? Number(existing.max_score) : Number(body.max_score);
  if (!Number.isFinite(maxScore) || maxScore <= 0) {
    return fail("INVALID_MAX_SCORE", "الدرجة العظمى غير صحيحة.");
  }
  const passing =
    body.passing_percentage === undefined
      ? Number(existing.passing_percentage ?? 60)
      : Number(body.passing_percentage);
  if (!Number.isFinite(passing) || passing < 0 || passing > 100) {
    return fail("INVALID_PASSING_PERCENTAGE", "نسبة النجاح غير صحيحة.");
  }

  const hasScore = body.score !== undefined && body.score !== null && body.score !== "";
  const score = hasScore ? Number(body.score) : Number(existing.score || 0);
  if (!Number.isFinite(score) || score < 0 || score > maxScore) {
    return fail("INVALID_SCORE", "الدرجة يجب أن تكون بين 0 والدرجة العظمى.");
  }

  const nowIso = new Date().toISOString();
  const grading = hasScore || existing.status !== "graded";
  const percentage = grading ? round2((score / maxScore) * 100) : Number(existing.percentage || 0);
  const result = grading ? (percentage >= passing ? "pass" : "fail") : existing.result;
  const status = grading ? "graded" : existing.status;

  const updated = await db
    .prepare(
      `UPDATE tests SET
         title = ?2, part_label = ?3, max_score = ?4, passing_percentage = ?5,
         score = ?6, percentage = ?7, result = ?8, status = ?9, notes = ?10,
         duration_minutes = ?11, curriculum_id = ?12,
         graded_by = CASE WHEN ?9 = 'graded' THEN ?13 ELSE graded_by END,
         graded_at = CASE WHEN ?9 = 'graded' THEN ?14 ELSE graded_at END,
         updated_at = ?14
       WHERE id = ?1 RETURNING *`
    )
    .bind(
      id,
      body.title !== undefined ? text(body.title, 200) || existing.title : existing.title,
      body.part_label !== undefined ? text(body.part_label, 300) : existing.part_label,
      maxScore,
      passing,
      score,
      percentage,
      result,
      status,
      body.notes !== undefined ? text(body.notes, 1500) : existing.notes,
      body.duration_minutes !== undefined && body.duration_minutes !== "" && body.duration_minutes !== null
        ? Number(body.duration_minutes)
        : existing.duration_minutes,
      body.curriculum_id !== undefined ? validId(body.curriculum_id) : existing.curriculum_id,
      Number(user.id),
      nowIso
    )
    .first();

  await writeAudit(env, {
    userId: user.id,
    action: "exam.graded",
    entityType: "test",
    entityId: id,
    details: {
      student_id: existing.student_id,
      score,
      max_score: maxScore,
      percentage,
      result,
    },
    request,
  });

  return ok({
    message: result === "pass" ? "تم رصد الدرجة: ناجحة." : result === "fail" ? "تم رصد الدرجة: راسبة." : "تم تحديث الاختبار.",
    data: { ...updated, passed: result === "pass" },
    exam: { ...updated, passed: result === "pass" },
  });
}

export async function onRequestDelete({ request, env }) {
  const auth = await requireAuth(request, env);
  if (!auth.ok) return auth.response;
  const user = auth.user;
  if (activeRole(user) === "sponsor" || !hasGlobalScope(user)) {
    return fail("FORBIDDEN", "حذف الاختبارات متاح للإدارة فقط.", 403);
  }

  const db = env.DB;
  const id = validId(new URL(request.url).searchParams.get("id"));
  if (!id) return fail("INVALID_EXAM_ID", "معرّف الاختبار غير صحيح.");
  const existing = await db.prepare(`SELECT * FROM tests WHERE id = ? LIMIT 1`).bind(id).first();
  if (!existing) return fail("EXAM_NOT_FOUND", "الاختبار غير موجود.", 404);

  await db.prepare(`DELETE FROM tests WHERE id = ?`).bind(id).run();
  await writeAudit(env, {
    userId: user.id,
    action: "exam.delete",
    entityType: "test",
    entityId: id,
    details: { student_id: existing.student_id },
    request,
  });
  return ok({ message: "تم حذف الاختبار.", deleted_id: id });
}

export async function onRequest(context) {
  const method = context.request.method.toUpperCase();
  if (method === "GET") return onRequestGet(context);
  if (method === "POST") return onRequestPost(context);
  if (method === "PATCH") return onRequestPatch(context);
  if (method === "DELETE") return onRequestDelete(context);
  return fail("METHOD_NOT_ALLOWED", "العملية غير مدعومة.", 405);
}

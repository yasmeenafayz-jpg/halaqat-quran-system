import { requirePermission, getCurrentUser } from "./_auth.js";
import { hasGlobalScope, resolveUserScope } from "./_scope.js";
import { attendanceWarningsForStudent } from "./_attendance-warnings.js";

/**
 * الأوَّابين — Students API
 *
 * GET    /api/students
 * GET    /api/students?id=1
 * POST   /api/students
 * PATCH  /api/students
 *
 * مسؤول عن:
 * - عرض الطلاب.
 * - عرض طالب محدد.
 * - البحث في الطلاب.
 * - إضافة طالب.
 * - تعديل بيانات الطالب.
 * - تغيير حالة الطالب.
 * - تسجيل العمليات في audit_logs.
 */

const STUDENT_STATUSES = [
  "active",
  "inactive",
  "suspended",
  "graduated",
  "deleted",
];

const JSON_HEADERS = {
  "Content-Type":
    "application/json; charset=utf-8",
};

/* =========================================================
   Helpers
========================================================= */

function json(data, status = 200) {
  return new Response(
    JSON.stringify(data),
    {
      status,
      headers: JSON_HEADERS,
    }
  );
}

function error(
  message,
  status = 400,
  extra = {}
) {
  return json(
    {
      ok: false,
      error: message,
      ...extra,
    },
    status
  );
}

function clean(value) {
  if (
    value === undefined ||
    value === null
  ) {
    return "";
  }

  return String(value).trim();
}

function nullable(value) {
  const valueClean =
    clean(value);

  return valueClean
    ? valueClean
    : null;
}

function validStatus(status) {
  return STUDENT_STATUSES.includes(
    status
  );
}

function validId(value) {
  const number =
    Number(value);

  return (
    Number.isInteger(number) &&
    number > 0
  );
}

function numberOrNull(value) {
  if (value === undefined || value === null || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : null;
}

function generateStudentCode() {
  const timestamp =
    Date.now()
      .toString(36)
      .toUpperCase();

  const random =
    Math.random()
      .toString(36)
      .slice(2, 6)
      .toUpperCase();

  return `ST-${timestamp}-${random}`;
}

/* =========================================================
   Student Query
========================================================= */

async function getStudentById(
  db,
  studentId
) {
  return db
    .prepare(`
      SELECT
        id,
        user_id,
        student_code,
        full_name,
        gender,
        birth_date,
        phone,
        email,
        guardian_name,
        guardian_phone,
        guardian_email,
        address,
        country,
        educational_level,
        notes,
        guardian_relationship,
        memorized_juz,
        memorized_surahs_count,
        reviewed_juz,
        quran_level,
        tajweed_level,
        status,
        created_at,
        updated_at
      FROM students
      WHERE id = ?1
      LIMIT 1
    `)
    .bind(studentId)
    .first();
}

function parseWeekdayList(series) {
  let days = null;
  if (series.weekdays_json) {
    try {
      const parsed = JSON.parse(series.weekdays_json);
      if (Array.isArray(parsed)) days = parsed.map(Number).filter((d) => d >= 0 && d <= 6);
    } catch {
      days = null;
    }
  }
  if (!days || !days.length) {
    if (series.recurrence_type === "daily") days = [0, 1, 2, 3, 4, 5, 6];
    else if (series.start_date) days = [new Date(`${series.start_date}T00:00:00Z`).getUTCDay()];
    else days = [];
  }
  return [...new Set(days)];
}

async function getStudentProfile(db, studentId) {
  const student = await getStudentById(db, studentId);
  if (!student) return null;

  const guardiansRows = await db
    .prepare(`
      SELECT g.id, g.user_id, g.full_name, g.phone, g.email, g.relationship, g.status, sg.is_primary
      FROM student_guardians sg
      INNER JOIN guardians g ON g.id = sg.guardian_id
      WHERE sg.student_id = ?1
      ORDER BY sg.is_primary DESC, g.id
    `)
    .bind(studentId)
    .all();

  const enrollRows = await db
    .prepare(`
      SELECT ce.id AS enrollment_id, ce.circle_id, ce.status AS enrollment_status,
             ce.start_date, ce.end_date, ce.joined_via, ce.notes,
             c.name AS circle_name, c.circle_type, c.status AS circle_status,
             c.level_name, c.path_name, c.capacity,
             t.full_name AS teacher_name, p.name AS package_name
      FROM circle_enrollments ce
      INNER JOIN circles c ON c.id = ce.circle_id
      LEFT JOIN teachers t ON t.id = c.teacher_id
      LEFT JOIN packages p ON p.id = c.package_id
      WHERE ce.student_id = ?1
      ORDER BY CASE ce.status WHEN 'active' THEN 1 WHEN 'paused' THEN 2 WHEN 'pending' THEN 3 ELSE 4 END, ce.id DESC
    `)
    .bind(studentId)
    .all();

  const circles = [];
  for (const enrollment of enrollRows.results || []) {
    const slots = [];
    const seriesRows = await db
      .prepare(`
        SELECT id, title, weekdays_json, recurrence_type, start_date, start_time, end_time
        FROM schedule_series
        WHERE circle_id = ?1 AND status IN ('active', 'paused')
      `)
      .bind(enrollment.circle_id)
      .all();
    for (const row of seriesRows.results || []) {
      for (const weekday of parseWeekdayList(row)) {
        slots.push({ weekday, start_time: row.start_time, end_time: row.end_time, title: row.title, source: "schedule_series" });
      }
    }
    const recurringRows = await db
      .prepare(`SELECT weekday, start_time, end_time, notes FROM recurring_schedules WHERE circle_id = ?1 AND active = 1`)
      .bind(enrollment.circle_id)
      .all()
      .catch(() => ({ results: [] }));
    for (const row of recurringRows.results || []) {
      const duplicate = slots.some((s) => Number(s.weekday) === Number(row.weekday) && s.start_time === row.start_time && s.end_time === row.end_time);
      if (!duplicate) slots.push({ weekday: Number(row.weekday), start_time: row.start_time, end_time: row.end_time, title: row.notes, source: "recurring_schedules" });
    }
    circles.push({
      ...enrollment,
      id: enrollment.circle_id,
      name: enrollment.circle_name,
      status: enrollment.circle_status,
      schedule: slots,
      slots,
    });
  }

  const sponsorshipRows = await db
    .prepare(`
      SELECT sp.id, sp.title, sp.sponsor_name, sp.total_amount, sp.remaining_amount, sp.currency,
             sp.start_date, sp.end_date, sp.status, sb.status AS beneficiary_status, sb.allocated_amount
      FROM sponsorship_beneficiaries sb
      INNER JOIN sponsorships sp ON sp.id = sb.sponsorship_id
      WHERE sb.student_id = ?1 AND sb.status != 'cancelled'
      ORDER BY sp.id DESC
    `)
    .bind(studentId)
    .all()
    .catch(() => ({ results: [] }));

  let subscription = null;
  try {
    subscription = await db
      .prepare(`SELECT * FROM subscriptions WHERE student_id = ?1 ORDER BY id DESC LIMIT 1`)
      .bind(studentId)
      .first();
  } catch {
    subscription = null;
  }

  const transfersRows = await db
    .prepare(`
      SELECT t.*, cf.name AS from_circle_name, ct.name AS to_circle_name
      FROM student_circle_transfers t
      LEFT JOIN circles cf ON cf.id = t.from_circle_id
      LEFT JOIN circles ct ON ct.id = t.to_circle_id
      WHERE t.student_id = ?1
      ORDER BY t.created_at DESC, t.id DESC
    `)
    .bind(studentId)
    .all()
    .catch(() => ({ results: [] }));

  const documentsRows = await db
    .prepare(`
      SELECT id, document_type, file_name, mime_type, file_size, storage_type, status, created_at
      FROM documents
      WHERE student_id = ?1
      ORDER BY id DESC
    `)
    .bind(studentId)
    .all()
    .catch(() => ({ results: [] }));

  const attendanceWarnings = await attendanceWarningsForStudent(db, studentId, {
    includeResolved: true,
  });

  const recitationsRows = await db
    .prepare(
      `SELECT id, recitation_type, recitation_date, from_page, to_page, grade,
              memorization_score, review_score, tamkeen_score, error_count,
              error_type, teacher_note, created_at
       FROM recitation_records
       WHERE student_id = ?1
       ORDER BY recitation_date DESC, id DESC LIMIT 10`
    )
    .bind(studentId)
    .all()
    .catch(() => ({ results: [] }));

  const examsRows = await db
    .prepare(
      `      SELECT id, title, test_type, part_label, score, max_score, percentage,
              passing_percentage, result, status, tested_at
       FROM tests
       WHERE student_id = ?1
       ORDER BY tested_at DESC, id DESC LIMIT 10`
    )
    .bind(studentId)
    .all()
    .catch(() => ({ results: [] }));

  const curriculaRows = await db
    .prepare(
      `SELECT cur.id, cur.title, cur.level_name,
              (SELECT COUNT(*) FROM curriculum_items i WHERE i.curriculum_id = cur.id) AS total_count,
              (SELECT COUNT(*) FROM curriculum_progress p
               WHERE p.curriculum_id = cur.id AND p.student_id = ?1 AND p.status = 'completed') AS completed_count,
              (SELECT c.title FROM curriculum_certificates cc
               JOIN certificates c ON c.id = cc.certificate_id
               WHERE cc.curriculum_id = cur.id AND cc.student_id = ?1 LIMIT 1) AS certificate_title
       FROM curricula cur
       WHERE cur.status = 'active'
       ORDER BY cur.id DESC LIMIT 20`
    )
    .bind(studentId)
    .all()
    .catch(() => ({ results: [] }));

  const curriculaProgress = (curriculaRows.results || []).map((row) => ({
    ...row,
    percentage: Number(row.total_count)
      ? Math.round((Number(row.completed_count) / Number(row.total_count)) * 10000) / 100
      : 0,
  }));

  return {
    ...student,
    guardians: guardiansRows.results || [],
    circles,
    sponsorship: sponsorshipRows.results || [],
    subscription,
    transfers: transfersRows.results || [],
    documents: (documentsRows.results || []).map((doc) => ({
      ...doc,
      url: `/api/uploads?action=file&id=${doc.id}`,
    })),
    attendance_warnings: attendanceWarnings,
    recitations: recitationsRows.results || [],
    exams: examsRows.results || [],
    curricula: curriculaProgress,
  };
}

/* =========================================================
   Audit
========================================================= */

async function writeAudit(
  db,
  action,
  entityId,
  details = {}
) {
  try {
    await db
      .prepare(`
        INSERT INTO audit_logs (
          user_id,
          action,
          entity_type,
          entity_id,
          details,
          created_at
        )
        VALUES (
          NULL,
          ?1,
          'student',
          ?2,
          ?3,
          ?4
        )
      `)
      .bind(
        action,
        entityId || null,
        JSON.stringify(details),
        new Date().toISOString()
      )
      .run();
  } catch (auditError) {
    /*
     * فشل سجل العمليات لا يمنع
     * عملية الطالب الأساسية.
     */
    console.error(
      "STUDENT_AUDIT_FAILED",
      auditError
    );
  }
}

/* =========================================================
   GET
========================================================= */

export async function onRequestGet(
  context
) {
  const db =
    context.env?.DB;

  if (!db) {
    return error(
      "DATABASE_NOT_CONFIGURED",
      503
    );
  }

  const authUser = await getCurrentUser(context.request, context.env);

  if (!authUser) {
    return error("UNAUTHORIZED", 401);
  }

  const activeRole = authUser.active_role || authUser.role;

  if (activeRole === "sponsor") {
    return error("FORBIDDEN", 403);
  }

  const globalScope = hasGlobalScope(authUser);

  if (!globalScope && !["teacher", "student", "guardian", "supervisor"].includes(activeRole)) {
    return error("FORBIDDEN", 403);
  }

  const requestScope = await resolveUserScope(db, authUser);

  const url =
    new URL(
      context.request.url
    );

  const studentId =
    url.searchParams.get(
      "id"
    );

  const status =
    clean(
      url.searchParams.get(
        "status"
      )
    );

  const search =
    clean(
      url.searchParams.get(
        "search"
      )
    );

  const isTeacher = activeRole === "teacher";
  const isStudent = activeRole === "student";
  const isGuardian = activeRole === "guardian";
  const isSupervisor = activeRole === "supervisor";

  try {
    /* =====================================================
       نطاق المعلم:
       الطالب يجب أن يكون في حلقة نشطة
       والحلقة معينة لهذا المعلم.
    ===================================================== */

    const teacherScopeSql = isTeacher
      ? `
        AND EXISTS (
          SELECT 1
          FROM circle_enrollments ce
          INNER JOIN circles c
            ON c.id = ce.circle_id
          WHERE ce.student_id = students.id
            AND ce.status = 'active'
            AND c.status = 'active'
            AND c.teacher_id = ?
        )
      `
      : "";

    /* =====================================================
       طالب واحد
    ===================================================== */

    if (studentId) {
      if (
        !validId(studentId)
      ) {
        return error(
          "INVALID_STUDENT_ID",
          400
        );
      }

      if (isTeacher) {
        const result =
          await db
            .prepare(`
              SELECT
                students.id,
                students.student_code,
                students.full_name,
                students.status
              FROM students
              WHERE students.id = ?
                ${teacherScopeSql}
              LIMIT 1
            `)
            .bind(
              Number(studentId),
              authUser.teacher_id
            )
            .first();

        if (!result) {
          return error(
            "STUDENT_NOT_FOUND",
            404
          );
        }

        return json({
          ok: true,
          data: result,
        });
      }

      if (
        (isStudent || isGuardian || isSupervisor) &&
        !requestScope.studentIds.includes(Number(studentId))
      ) {
        return error("FORBIDDEN", 403);
      }

      const student =
        await getStudentProfile(
          db,
          Number(studentId)
        );

      if (!student) {
        return error(
          "STUDENT_NOT_FOUND",
          404
        );
      }

      return json({
        ok: true,
        data: student,
      });
    }

    /* =====================================================
       قائمة الطلاب
    ===================================================== */

    let sql;

    if (isTeacher) {
      /*
       * المعلم يرى فقط البيانات التشغيلية الآمنة.
       * لا يتم إرجاع بيانات الاتصال أو بيانات ولي الأمر
       * أو العنوان أو الملاحظات أو البيانات الحساسة.
       */
      sql = `
        SELECT
          students.id,
          students.student_code,
          students.full_name,
          students.status
        FROM students
        WHERE 1 = 1
          ${teacherScopeSql}
      `;
    } else {
      sql = `
        SELECT
          id,
          user_id,
          student_code,
          full_name,
          gender,
          birth_date,
          phone,
          email,
          guardian_name,
          guardian_phone,
          guardian_email,
          address,
          country,
          educational_level,
          notes,
          guardian_relationship,
          memorized_juz,
          memorized_surahs_count,
          reviewed_juz,
          quran_level,
          tajweed_level,
          status,
          created_at,
          updated_at
        FROM students
        WHERE 1 = 1
      `;
    }

    const params = [];

    /* -----------------------------------------------------
       نطاق المعلم
    ----------------------------------------------------- */

    if (isTeacher) {
      params.push(
        authUser.teacher_id
      );
    }

    /* -----------------------------------------------------
       نطاق الطالبة / ولي الأمر: السجل الخاص فقط
    ----------------------------------------------------- */

    if (isStudent || isGuardian || isSupervisor) {
      if (!requestScope.studentIds.length) {
        return json({ ok: true, data: [], count: 0 });
      }

      const marks = requestScope.studentIds.map((id) => {
        params.push(id);
        return `?${params.length}`;
      });

      sql += ` AND students.id IN (${marks.join(", ")})`;
    }

    /* -----------------------------------------------------
       فلترة الحالة
    ----------------------------------------------------- */

    if (status) {
      if (
        !validStatus(status)
      ) {
        return error(
          "INVALID_STUDENT_STATUS",
          400,
          {
            allowed:
              STUDENT_STATUSES,
          }
        );
      }

      params.push(status);

      sql += `
        AND students.status = ?${params.length}
      `;
    }

    /* -----------------------------------------------------
       البحث
       
       المعلم:
       الاسم + كود الطالب فقط.

       الإدارة:
       البحث الداخلي الحالي بدون تغيير.
    ----------------------------------------------------- */

    if (search) {
      const searchValue =
        `%${search}%`;

      if (isTeacher) {
        params.push(
          searchValue,
          searchValue
        );

        const searchStart =
          params.length - 1;

        sql += `
          AND (
            students.full_name LIKE ?${searchStart}
            OR students.student_code LIKE ?${searchStart + 1}
          )
        `;
      } else {
        params.push(
          searchValue,
          searchValue,
          searchValue,
          searchValue,
          searchValue,
          searchValue
        );

        const searchStart =
          params.length - 5;

        sql += `
          AND (
            full_name LIKE ?${searchStart}
            OR student_code LIKE ?${searchStart + 1}
            OR phone LIKE ?${searchStart + 2}
            OR guardian_name LIKE ?${searchStart + 3}
            OR guardian_phone LIKE ?${searchStart + 4}
            OR email LIKE ?${searchStart + 5}
          )
        `;
      }
    }

    sql += `
      ORDER BY
        students.created_at DESC,
        students.id DESC
    `;

    const result =
      await db
        .prepare(sql)
        .bind(...params)
        .all();

    const rows = result.results || [];

    if (url.searchParams.get("format") === "csv") {
      const csvCell = (value) => {
        const text = String(value ?? "");
        return /[",\r\n]/.test(text)
          ? `"${text.replace(/"/g, '""')}"`
          : text;
      };
      const header = isTeacher
        ? ["الاسم", "الكود", "الحالة"]
        : [
            "الاسم", "الكود", "الهاتف", "البريد", "ولي الأمر", "هاتف ولي الأمر",
            "المستوى التعليمي", "الحالة", "المحفوظ (أجزاء)", "السور المحفوظة",
            "المراجعة (أجزاء)", "تاريخ الالتزام",
          ];
      const csvRows = [header];
      for (const row of rows) {
        csvRows.push(
          isTeacher
            ? [row.full_name, row.student_code, row.status]
            : [
                row.full_name, row.student_code, row.phone, row.email,
                row.guardian_name, row.guardian_phone, row.educational_level,
                row.status, row.memorized_juz, row.memorized_surahs_count,
                row.reviewed_juz, row.created_at,
              ]
        );
      }
      const body =
        "\uFEFF" +
        csvRows.map((line) => line.map(csvCell).join(",")).join("\r\n");
      return new Response(body, {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="students-${new Date().toISOString().slice(0, 10)}.csv"`,
          "Cache-Control": "no-store",
        },
      });
    }

    return json({
      ok: true,
      data: rows,
      count: rows.length,
    });
  } catch (errorObject) {
    console.error(
      "STUDENTS_GET_FAILED",
      errorObject
    );

    return error(
      errorObject instanceof Error
        ? errorObject.message
        : "STUDENTS_FETCH_FAILED",
      500
    );
  }
}

/* =========================================================
   POST
========================================================= */

export async function onRequestPost(
  context
) {
  const permission = await requirePermission(
    context.request,
    context.env,
    "students.write"
  );

  if (!permission.ok) {
    return permission.response;
  }

    const db =
    context.env?.DB;

  if (!db) {
    return error(
      "DATABASE_NOT_CONFIGURED",
      503
    );
  }

  let body;

  try {
    body =
      await context.request.json();
  } catch {
    return error(
      "INVALID_JSON",
      400
    );
  }

  if (
    !body ||
    typeof body !== "object"
  ) {
    return error(
      "INVALID_REQUEST_BODY",
      400
    );
  }

  const fullName =
    clean(
      body.full_name ??
      body.fullName
    );

  if (!fullName) {
    return error(
      "FULL_NAME_REQUIRED",
      400
    );
  }

  const suppliedCode =
    clean(
      body.student_code ??
      body.studentCode
    );

  const studentCode =
    suppliedCode ||
    generateStudentCode();

  const status =
    clean(
      body.status
    ) || "active";

  if (
    !validStatus(status)
  ) {
    return error(
      "INVALID_STUDENT_STATUS",
      400,
      {
        allowed:
          STUDENT_STATUSES,
      }
    );
  }

  const userId =
    body.user_id ??
    body.userId ??
    null;

  const gender =
    nullable(
      body.gender
    );

  const birthDate =
    nullable(
      body.birth_date ??
      body.birthDate
    );

  const phone =
    nullable(
      body.phone
    );

  const email =
    nullable(
      body.email
    );

  const guardianName =
    nullable(
      body.guardian_name ??
      body.guardianName
    );

  const guardianPhone =
    nullable(
      body.guardian_phone ??
      body.guardianPhone
    );

  const guardianEmail =
    nullable(
      body.guardian_email ??
      body.guardianEmail
    );

  const address =
    nullable(
      body.address
    );

  const country =
    clean(
      body.country
    ) || "Egypt";

  const educationalLevel =
    nullable(
      body.educational_level ??
      body.educationalLevel
    );

  const notes =
    nullable(
      body.notes
    );

  const guardianRelationship = nullable(body.guardian_relationship);
  const memorizedJuz = numberOrNull(body.memorized_juz);
  const memorizedSurahsCount = numberOrNull(body.memorized_surahs_count);
  const reviewedJuz = numberOrNull(body.reviewed_juz);
  const quranLevel = nullable(body.quran_level);
  const tajweedLevel = nullable(body.tajweed_level);

  try {
    /* -----------------------------------------------------
       منع تكرار كود الطالب
    ----------------------------------------------------- */

    const existingCode =
      await db
        .prepare(`
          SELECT id
          FROM students
          WHERE student_code = ?1
          LIMIT 1
        `)
        .bind(studentCode)
        .first();

    if (existingCode) {
      return error(
        "STUDENT_CODE_ALREADY_EXISTS",
        409
      );
    }

    const createdAt =
      new Date().toISOString();

    const result =
      await db
        .prepare(`
          INSERT INTO students (
            user_id,
            student_code,
            full_name,
            gender,
            birth_date,
            phone,
            email,
            guardian_name,
            guardian_phone,
            guardian_email,
            address,
            country,
            educational_level,
            notes,
            guardian_relationship,
            memorized_juz,
            memorized_surahs_count,
            reviewed_juz,
            quran_level,
            tajweed_level,
            status,
            created_at,
            updated_at
          )
          VALUES (
            ?1,
            ?2,
            ?3,
            ?4,
            ?5,
            ?6,
            ?7,
            ?8,
            ?9,
            ?10,
            ?11,
            ?12,
            ?13,
            ?14,
            ?15,
            ?16,
            ?17,
            ?18,
            ?19,
            ?20,
            ?21,
            ?22,
            ?22
          )
        `)
        .bind(
          userId,
          studentCode,
          fullName,
          gender,
          birthDate,
          phone,
          email,
          guardianName,
          guardianPhone,
          guardianEmail,
          address,
          country,
          educationalLevel,
          notes,
          guardianRelationship,
          memorizedJuz,
          memorizedSurahsCount,
          reviewedJuz,
          quranLevel,
          tajweedLevel,
          status,
          createdAt
        )
        .run();

    const studentId =
      result.meta?.last_row_id ||
      null;

    await writeAudit(
      db,
      "student_created",
      studentId,
      {
        student_code:
          studentCode,
        full_name:
          fullName,
        status,
      }
    );

    const createdStudent =
      studentId
        ? await getStudentById(
            db,
            Number(studentId)
          )
        : null;

    return json(
      {
        ok: true,
        id: studentId,
        student_code:
          studentCode,
        data:
          createdStudent,
      },
      201
    );
  } catch (errorObject) {
    console.error(
      "STUDENT_CREATE_FAILED",
      errorObject
    );

    const message =
      errorObject instanceof Error
        ? errorObject.message
        : "";

    if (
      message
        .toLowerCase()
        .includes("unique")
    ) {
      return error(
        "STUDENT_CODE_ALREADY_EXISTS",
        409
      );
    }

    return error(
      message ||
        "STUDENT_CREATE_FAILED",
      500
    );
  }
}

/* =========================================================
   PATCH
========================================================= */

export async function onRequestPatch(
  context
) {
  const permission = await requirePermission(
    context.request,
    context.env,
    "students.write"
  );

  if (!permission.ok) {
    return permission.response;
  }

    const db =
    context.env?.DB;

  if (!db) {
    return error(
      "DATABASE_NOT_CONFIGURED",
      503
    );
  }

  let body;

  try {
    body =
      await context.request.json();
  } catch {
    return error(
      "INVALID_JSON",
      400
    );
  }

  if (
    !body ||
    typeof body !== "object"
  ) {
    return error(
      "INVALID_REQUEST_BODY",
      400
    );
  }

  const studentId =
    body.id ??
    body.student_id ??
    body.studentId;

  if (
    !validId(studentId)
  ) {
    return error(
      "STUDENT_ID_REQUIRED",
      400
    );
  }

  try {
    const current =
      await getStudentById(
        db,
        Number(studentId)
      );

    if (!current) {
      return error(
        "STUDENT_NOT_FOUND",
        404
      );
    }

    const fullName =
      body.full_name !==
        undefined ||
      body.fullName !==
        undefined
        ? clean(
            body.full_name ??
            body.fullName
          )
        : current.full_name;

    if (!fullName) {
      return error(
        "FULL_NAME_REQUIRED",
        400
      );
    }

    const studentCode =
      body.student_code !==
        undefined ||
      body.studentCode !==
        undefined
        ? clean(
            body.student_code ??
            body.studentCode
          )
        : current.student_code;

    if (!studentCode) {
      return error(
        "STUDENT_CODE_REQUIRED",
        400
      );
    }

    const status =
      body.status !==
        undefined
        ? clean(
            body.status
          )
        : current.status;

    if (
      !validStatus(status)
    ) {
      return error(
        "INVALID_STUDENT_STATUS",
        400,
        {
          allowed:
            STUDENT_STATUSES,
        }
      );
    }

    /* -----------------------------------------------------
       منع تكرار كود الطالب
    ----------------------------------------------------- */

    if (
      studentCode !==
      current.student_code
    ) {
      const duplicate =
        await db
          .prepare(`
            SELECT id
            FROM students
            WHERE student_code = ?1
              AND id != ?2
            LIMIT 1
          `)
          .bind(
            studentCode,
            Number(studentId)
          )
          .first();

      if (duplicate) {
        return error(
          "STUDENT_CODE_ALREADY_EXISTS",
          409
        );
      }
    }

    const userId =
      body.user_id !==
        undefined ||
      body.userId !==
        undefined
        ? (
            body.user_id ??
            body.userId ??
            null
          )
        : current.user_id;

    const gender =
      body.gender !==
        undefined
        ? nullable(
            body.gender
          )
        : current.gender;

    const birthDate =
      body.birth_date !==
        undefined ||
      body.birthDate !==
        undefined
        ? nullable(
            body.birth_date ??
            body.birthDate
          )
        : current.birth_date;

    const phone =
      body.phone !==
        undefined
        ? nullable(
            body.phone
          )
        : current.phone;

    const email =
      body.email !==
        undefined
        ? nullable(
            body.email
          )
        : current.email;

    const guardianName =
      body.guardian_name !==
        undefined ||
      body.guardianName !==
        undefined
        ? nullable(
            body.guardian_name ??
            body.guardianName
          )
        : current.guardian_name;

    const guardianPhone =
      body.guardian_phone !==
        undefined ||
      body.guardianPhone !==
        undefined
        ? nullable(
            body.guardian_phone ??
            body.guardianPhone
          )
        : current.guardian_phone;

    const guardianEmail =
      body.guardian_email !==
        undefined ||
      body.guardianEmail !==
        undefined
        ? nullable(
            body.guardian_email ??
            body.guardianEmail
          )
        : current.guardian_email;

    const address =
      body.address !==
        undefined
        ? nullable(
            body.address
          )
        : current.address;

    const country =
      body.country !==
        undefined
        ? (
            clean(
              body.country
            ) || "Egypt"
          )
        : current.country;

    const educationalLevel =
      body.educational_level !==
        undefined ||
      body.educationalLevel !==
        undefined
        ? nullable(
            body.educational_level ??
            body.educationalLevel
          )
        : current.educational_level;

    const notes =
      body.notes !==
        undefined
        ? nullable(
            body.notes
          )
        : current.notes;

    const guardianRelationship = body.guardian_relationship !== undefined
      ? nullable(body.guardian_relationship)
      : current.guardian_relationship;
    const memorizedJuz = body.memorized_juz !== undefined ? numberOrNull(body.memorized_juz) : current.memorized_juz;
    const memorizedSurahsCount = body.memorized_surahs_count !== undefined ? numberOrNull(body.memorized_surahs_count) : current.memorized_surahs_count;
    const reviewedJuz = body.reviewed_juz !== undefined ? numberOrNull(body.reviewed_juz) : current.reviewed_juz;
    const quranLevel = body.quran_level !== undefined ? nullable(body.quran_level) : current.quran_level;
    const tajweedLevel = body.tajweed_level !== undefined ? nullable(body.tajweed_level) : current.tajweed_level;

    const updatedAt =
      new Date().toISOString();

    const updated =
      await db
        .prepare(`
          UPDATE students
          SET
            user_id = ?2,
            student_code = ?3,
            full_name = ?4,
            gender = ?5,
            birth_date = ?6,
            phone = ?7,
            email = ?8,
            guardian_name = ?9,
            guardian_phone = ?10,
            guardian_email = ?11,
            address = ?12,
            country = ?13,
            educational_level = ?14,
            notes = ?15,
            guardian_relationship = ?16,
            memorized_juz = ?17,
            memorized_surahs_count = ?18,
            reviewed_juz = ?19,
            quran_level = ?20,
            tajweed_level = ?21,
            status = ?22,
            updated_at = ?23
          WHERE id = ?1
          RETURNING
            id,
            user_id,
            student_code,
            full_name,
            gender,
            birth_date,
            phone,
            email,
            guardian_name,
            guardian_phone,
            guardian_email,
            address,
            country,
            educational_level,
            notes,
            guardian_relationship,
            memorized_juz,
            memorized_surahs_count,
            reviewed_juz,
            quran_level,
            tajweed_level,
            status,
            created_at,
            updated_at
        `)
        .bind(
          Number(studentId),
          userId,
          studentCode,
          fullName,
          gender,
          birthDate,
          phone,
          email,
          guardianName,
          guardianPhone,
          guardianEmail,
          address,
          country,
          educationalLevel,
          notes,
          guardianRelationship,
          memorizedJuz,
          memorizedSurahsCount,
          reviewedJuz,
          quranLevel,
          tajweedLevel,
          status,
          updatedAt
        )
        .first();

    await writeAudit(
      db,
      "student_updated",
      Number(studentId),
      {
        before: {
          student_code:
            current.student_code,
          full_name:
            current.full_name,
          status:
            current.status,
        },
        after: {
          student_code:
            studentCode,
          full_name:
            fullName,
          status,
        },
      }
    );

    return json({
      ok: true,
      data: updated,
    });
  } catch (errorObject) {
    console.error(
      "STUDENT_UPDATE_FAILED",
      errorObject
    );

    const message =
      errorObject instanceof Error
        ? errorObject.message
        : "";

    if (
      message
        .toLowerCase()
        .includes("unique")
    ) {
      return error(
        "STUDENT_CODE_ALREADY_EXISTS",
        409
      );
    }

    return error(
      message ||
        "STUDENT_UPDATE_FAILED",
      500
    );
  }
}

/* =========================================================
   Router
========================================================= */

export async function onRequest(
  context
) {
  const method =
    context.request.method.toUpperCase();

  switch (method) {
    case "GET":
      return onRequestGet(
        context
      );

    case "POST":
      return onRequestPost(
        context
      );

    case "PATCH":
      return onRequestPatch(
        context
      );

    default:
      return error(
        "METHOD_NOT_ALLOWED",
        405
      );
  }
}

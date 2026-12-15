// =========================================================
// الأوَّابين — Curricula, progress, level certificates, library
// functions/api/curriculum.js
//
// GET  ?action=library                 library links/files
// GET  ?action=progress&curriculum_id=&student_id=
// GET  ?id=                            curriculum with ordered items
// POST create curriculum (title, circle_id/level_name, items[])
// POST action=item                     add an ordered item
// POST action=progress                 mark/unmark item; issues a
//                                      level-transfer certificate at 100%
// POST action=library                  add link or uploaded file material
//
// Scope: admin/owner manage; teacher manages her students/circles;
//        student/guardian read scoped data; sponsor 403.
// =========================================================

import { requireAuth, writeAudit, json } from "./_auth.js";
import { resolveUserScope, hasGlobalScope, scopeAllowsStudent } from "./_scope.js";

const ITEM_TYPES = ["surah", "juz", "pages", "tajweed_skill"];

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

function canManage(user) {
  const role = activeRole(user);
  return hasGlobalScope(user) || role === "teacher";
}

function round2(n) {
  return Math.round(n * 100) / 100;
}

function mapItem(row) {
  return {
    ...row,
    surah_number: row.surah_number ?? null,
    juz_number: row.juz_number ?? null,
    from_page: row.from_page ?? null,
    to_page: row.to_page ?? null,
    skill_name: row.skill_name || null,
  };
}

function validateItem(item, index) {
  if (!item || typeof item !== "object") return { error: "بند المنهج غير صالح." };
  const itemType = text(item.item_type, 40);
  if (!ITEM_TYPES.includes(itemType)) {
    return { error: `نوع البند في السطر ${index + 1} يجب أن يكون surah/juz/pages/tajweed_skill.` };
  }
  let title = text(item.title, 300);
  if (!title) {
    if (itemType === "surah" && item.surah_name) title = text(item.surah_name, 300);
    else if (itemType === "juz" && item.juz_number) title = `الجزء ${item.juz_number}`;
    else if (itemType === "pages" && item.from_page && item.to_page) title = `صفحات ${item.from_page}-${item.to_page}`;
    else if (itemType === "tajweed_skill" && item.skill_name) title = text(item.skill_name, 300);
  }
  if (!title) return { error: `عنوان البند في السطر ${index + 1} مطلوب.` };

  let surahNumber = null;
  if (item.surah_number !== undefined && item.surah_number !== null && item.surah_number !== "") {
    const n = Number(item.surah_number);
    if (!Number.isInteger(n) || n < 1 || n > 114) return { error: "رقم السورة غير صحيح." };
    surahNumber = n;
  }
  let juzNumber = null;
  if (item.juz_number !== undefined && item.juz_number !== null && item.juz_number !== "") {
    const n = Number(item.juz_number);
    if (!Number.isFinite(n) || n < 1 || n > 30) return { error: "رقم الجزء غير صحيح." };
    juzNumber = n;
  }
  let fromPage = null;
  let toPage = null;
  if (item.from_page !== undefined && item.from_page !== null && item.from_page !== "") {
    const n = Number(item.from_page);
    if (!Number.isInteger(n) || n < 1 || n > 604) return { error: "بداية الصفحة غير صحيحة." };
    fromPage = n;
  }
  if (item.to_page !== undefined && item.to_page !== null && item.to_page !== "") {
    const n = Number(item.to_page);
    if (!Number.isInteger(n) || n < 1 || n > 604) return { error: "نهاية الصفحة غير صحيحة." };
    toPage = n;
  }
  if (fromPage && toPage && toPage < fromPage) return { error: "نهاية الصفحة قبل بدايتها." };

  let sortOrder = Number(item.sort_order);
  if (!Number.isInteger(sortOrder) || sortOrder < 0) sortOrder = index + 1;

  return {
    value: {
      item_type: itemType,
      title,
      surah_number: surahNumber,
      juz_number: juzNumber,
      from_page: fromPage,
      to_page: toPage,
      skill_name: text(item.skill_name, 300),
      sort_order: sortOrder,
    },
  };
}

async function getCurriculum(db, id) {
  return db.prepare(`SELECT * FROM curricula WHERE id = ? LIMIT 1`).bind(id).first();
}

async function itemsFor(db, curriculumId) {
  const rows = await db
    .prepare(
      `SELECT * FROM curriculum_items
       WHERE curriculum_id = ? ORDER BY sort_order, id`
    )
    .bind(curriculumId)
    .all();
  return (rows.results || []).map(mapItem);
}

async function progressFor(db, curriculumId, studentId) {
  const items = await itemsFor(db, curriculumId);
  const rows = await db
    .prepare(
      `SELECT * FROM curriculum_progress
       WHERE curriculum_id = ?1 AND student_id = ?2`
    )
    .bind(curriculumId, studentId)
    .all();
  const byItem = new Map((rows.results || []).map((row) => [Number(row.item_id), row]));
  const decorated = items.map((item) => {
    const row = byItem.get(Number(item.id));
    return {
      ...item,
      completed: row?.status === "completed",
      completed_at: row?.completed_at || null,
      progress_notes: row?.notes || null,
    };
  });
  const completedCount = decorated.filter((i) => i.completed).length;
  const total = decorated.length;
  const percentage = total ? round2((completedCount / total) * 100) : 0;

  const certRow = await db
    .prepare(
      `SELECT cc.certificate_id, c.*
       FROM curriculum_certificates cc
       INNER JOIN certificates c ON c.id = cc.certificate_id
       WHERE cc.curriculum_id = ?1 AND cc.student_id = ?2
       LIMIT 1`
    )
    .bind(curriculumId, studentId)
    .first()
    .catch(() => null);

  return {
    curriculum_id: curriculumId,
    student_id: studentId,
    items: decorated,
    completed_count: completedCount,
    total_count: total,
    percentage,
    completed: total > 0 && completedCount === total,
    certificate: certRow || null,
  };
}

async function resolveStudentForRead(env, user, url, required = false) {
  const scope = await resolveUserScope(env.DB, user);
  const raw = url.searchParams.get("student_id");
  if (raw !== null && raw !== "") {
    const id = validId(raw);
    if (!id) return { error: fail("INVALID_STUDENT_ID", "معرّف الطالبة غير صحيح.") };
    if (!(await scopeAllowsStudent(env.DB, user, id))) {
      return { error: fail("FORBIDDEN", "لا يمكنك الوصول إلى بيانات هذه الطالبة.", 403) };
    }
    return { studentId: id, scope };
  }
  if (!scope.all && scope.studentIds.length === 1) return { studentId: scope.studentIds[0], scope };
  if (required) return { error: fail("STUDENT_ID_REQUIRED", "حددي الطالبة.") };
  return { studentId: null, scope };
}

export async function onRequestGet({ request, env }) {
  const auth = await requireAuth(request, env);
  if (!auth.ok) return auth.response;
  const user = auth.user;
  if (activeRole(user) === "sponsor") {
    return fail("FORBIDDEN", "الكافلة لا تملك صلاحية قراءة المناهج والمكتبة.", 403);
  }

  const db = env.DB;
  const url = new URL(request.url);
  const action = text(url.searchParams.get("action")) || "list";
  const manager = canManage(user);

  if (action === "library") {
    const curriculumId = validId(url.searchParams.get("curriculum_id"));
    const where = [];
    const bindings = [];
    if (!manager) where.push("m.status = 'active'");
    if (curriculumId) {
      bindings.push(curriculumId);
      where.push(`m.curriculum_id = ?${bindings.length}`);
    }
    const rows = await db
      .prepare(
        `SELECT m.*, c.title AS curriculum_title, t.full_name AS teacher_name,
                d.file_name, d.mime_type, d.file_size, d.document_type
         FROM library_materials m
         LEFT JOIN curricula c ON c.id = m.curriculum_id
         LEFT JOIN teachers t ON t.id = m.teacher_id
         LEFT JOIN documents d ON d.id = m.document_id
         ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
         ORDER BY m.id DESC LIMIT 300`
      )
      .bind(...bindings)
      .all();
    const data = (rows.results || []).map((row) => ({
      ...row,
      file_url:
        row.material_type === "file" && row.document_id
          ? `/api/uploads?action=file&id=${row.document_id}`
          : null,
    }));
    return ok({ data, materials: data, count: data.length });
  }

  if (action === "progress") {
    const student = await resolveStudentForRead(env, user, url, true);
    if (student.error) return student.error;
    const curriculumId = validId(url.searchParams.get("curriculum_id"));
    if (curriculumId) {
      const curriculum = await getCurriculum(db, curriculumId);
      if (!curriculum) return fail("CURRICULUM_NOT_FOUND", "المنهج غير موجود.", 404);
      const progress = await progressFor(db, curriculumId, student.studentId);
      return ok({ data: { curriculum, ...progress }, progress });
    }
    const curricula = await db
      .prepare(`SELECT * FROM curricula WHERE status = 'active' ORDER BY id DESC`)
      .all();
    const data = [];
    for (const curriculum of curricula.results || []) {
      data.push({ curriculum, ...(await progressFor(db, curriculum.id, student.studentId)) });
    }
    return ok({ data, student_id: student.studentId });
  }

  const id = validId(url.searchParams.get("id"));
  if (id) {
    const curriculum = await getCurriculum(db, id);
    if (!curriculum) return fail("CURRICULUM_NOT_FOUND", "المنهج غير موجود.", 404);
    if (!manager && curriculum.status !== "active") {
      return fail("CURRICULUM_NOT_FOUND", "المنهج غير موجود.", 404);
    }
    const items = await itemsFor(db, id);
    const student = await resolveStudentForRead(env, user, url, false);
    let progress = null;
    if (student.studentId) progress = await progressFor(db, id, student.studentId);
    const result = { curriculum: { ...curriculum, items }, items, progress };
    return ok({ data: result, ...result });
  }

  const rows = await db
    .prepare(
      `SELECT c.*, ci.name AS circle_name,
              (SELECT COUNT(*) FROM curriculum_items i WHERE i.curriculum_id = c.id) AS items_count,
              (SELECT COUNT(*) FROM library_materials m WHERE m.curriculum_id = c.id AND m.status = 'active') AS library_count
       FROM curricula c
       LEFT JOIN circles ci ON ci.id = c.circle_id
       ${manager ? "" : "WHERE c.status = 'active'"}
       ORDER BY c.id DESC LIMIT 200`
    )
    .all();

  return ok({ data: rows.results || [], curricula: rows.results || [], count: (rows.results || []).length });
}

export async function onRequestPost({ request, env }) {
  const auth = await requireAuth(request, env);
  if (!auth.ok) return auth.response;
  const user = auth.user;
  if (activeRole(user) === "sponsor" || !canManage(user)) {
    return fail("FORBIDDEN", "إدارة المناهج والمكتبة متاحة للمعلمة والإدارة فقط.", 403);
  }

  const db = env.DB;
  const url = new URL(request.url);
  const action = text(url.searchParams.get("action")) || text((await request.clone().json().catch(() => ({}))).action) || "";
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object") return fail("INVALID_BODY", "بيانات الطلب غير صالحة.");

  if (action === "item") {
    const curriculumId = validId(body.curriculum_id);
    if (!curriculumId) return fail("CURRICULUM_ID_REQUIRED", "معرّف المنهج مطلوب.");
    const curriculum = await getCurriculum(db, curriculumId);
    if (!curriculum) return fail("CURRICULUM_NOT_FOUND", "المنهج غير موجود.", 404);
    const validated = validateItem(body, 0);
    if (validated.error) return fail("INVALID_ITEM", validated.error);
    const item = validated.value;
    const maxRow = await db
      .prepare(`SELECT COALESCE(MAX(sort_order), 0) AS max_sort FROM curriculum_items WHERE curriculum_id = ?`)
      .bind(curriculumId)
      .first();
    const sortOrder = body.sort_order !== undefined && body.sort_order !== null && body.sort_order !== ""
      ? item.sort_order
      : Number(maxRow?.max_sort || 0) + 1;
    const inserted = await db
      .prepare(
        `INSERT INTO curriculum_items
          (curriculum_id, item_type, title, surah_number, juz_number, from_page, to_page, skill_name, sort_order)
         VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9) RETURNING *`
      )
      .bind(
        curriculumId,
        item.item_type,
        item.title,
        item.surah_number,
        item.juz_number,
        item.from_page,
        item.to_page,
        item.skill_name,
        sortOrder
      )
      .first();
    await writeAudit(env, {
      userId: user.id,
      action: "curriculum.item.create",
      entityType: "curriculum_item",
      entityId: inserted.id,
      details: { curriculum_id: curriculumId, item_type: item.item_type },
      request,
    });
    return ok({ message: "تمت إضافة بند المنهج.", data: mapItem(inserted) }, 201);
  }

  if (action === "library") {
    const title = text(body.title, 250);
    if (!title) return fail("TITLE_REQUIRED", "عنوان المادة مطلوب.");
    const materialType = text(body.material_type, 20) || "link";
    if (!["link", "file"].includes(materialType)) {
      return fail("INVALID_MATERIAL_TYPE", "نوع المادة يجب أن يكون link أو file.");
    }
    let url = text(body.url, 1500);
    let documentId = null;
    if (materialType === "link") {
      if (!url || !/^https?:\/\//i.test(url)) {
        return fail("INVALID_URL", "رابط المادة يجب أن يبدأ بـhttp:// أو https://.");
      }
    } else {
      documentId = validId(body.document_id);
      if (!documentId) return fail("DOCUMENT_ID_REQUIRED", "معرّف الملف المرفوع مطلوب.");
      const doc = await db
        .prepare(`SELECT id, document_type FROM documents WHERE id = ? LIMIT 1`)
        .bind(documentId)
        .first();
      if (!doc) return fail("DOCUMENT_NOT_FOUND", "الملف المرفوع غير موجود.", 404);
      url = null;
    }
    const curriculumId = validId(body.curriculum_id);
    if (curriculumId) {
      const c = await getCurriculum(db, curriculumId);
      if (!c) return fail("CURRICULUM_NOT_FOUND", "المنهج غير موجود.", 404);
    }
    const teacherId = validId(body.teacher_id);
    const inserted = await db
      .prepare(
        `INSERT INTO library_materials
          (title, description, material_type, url, document_id, level_name, curriculum_id, teacher_id, created_by)
         VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9) RETURNING *`
      )
      .bind(
        title,
        text(body.description, 2000),
        materialType,
        url,
        documentId,
        text(body.level_name, 120),
        curriculumId,
        teacherId,
        Number(user.id)
      )
      .first();
    await writeAudit(env, {
      userId: user.id,
      action: "library.material.create",
      entityType: "library_material",
      entityId: inserted.id,
      details: { material_type: materialType, document_id: documentId },
      request,
    });
    return ok(
      {
        message: "تمت إضافة مادة المكتبة.",
        data: {
          ...inserted,
          file_url: documentId ? `/api/uploads?action=file&id=${documentId}` : null,
        },
      },
      201
    );
  }

  if (action === "progress") {
    const curriculumId = validId(body.curriculum_id);
    const itemId = validId(body.item_id);
    const studentId = validId(body.student_id);
    if (!curriculumId || !itemId || !studentId) {
      return fail("INVALID_PROGRESS_REFERENCE", "المنهج والبند والطالبة مطلوبة.");
    }
    if (!(await scopeAllowsStudent(db, user, studentId))) {
      return fail("FORBIDDEN", "لا يمكنك تحديث تقدم طالبة خارج نطاقك.", 403);
    }
    const curriculum = await getCurriculum(db, curriculumId);
    if (!curriculum) return fail("CURRICULUM_NOT_FOUND", "المنهج غير موجود.", 404);
    const item = await db
      .prepare(`SELECT * FROM curriculum_items WHERE id = ? AND curriculum_id = ? LIMIT 1`)
      .bind(itemId, curriculumId)
      .first();
    if (!item) return fail("ITEM_NOT_FOUND", "بند المنهج غير موجود في هذا المنهج.", 404);
    const student = await db
      .prepare(`SELECT id FROM students WHERE id = ? AND status != 'deleted' LIMIT 1`)
      .bind(studentId)
      .first();
    if (!student) return fail("STUDENT_NOT_FOUND", "الطالبة غير موجودة.", 404);

    const completed = body.completed === undefined ? true : Boolean(body.completed);
    if (completed) {
      await db
        .prepare(
          `INSERT INTO curriculum_progress
            (curriculum_id, student_id, item_id, status, completed_at, recorded_by, notes)
           VALUES (?1, ?2, ?3, 'completed', CURRENT_TIMESTAMP, ?4, ?5)
           ON CONFLICT(student_id, item_id)
           DO UPDATE SET status = 'completed', completed_at = CURRENT_TIMESTAMP,
                         recorded_by = ?4, notes = COALESCE(?5, curriculum_progress.notes),
                         updated_at = CURRENT_TIMESTAMP`
        )
        .bind(curriculumId, studentId, itemId, Number(user.id), text(body.notes, 500))
        .run();
    } else {
      await db
        .prepare(`DELETE FROM curriculum_progress WHERE student_id = ? AND item_id = ?`)
        .bind(studentId, itemId)
        .run();
    }

    let progress = await progressFor(db, curriculumId, studentId);

    if (progress.completed && !progress.certificate) {
      const existingMapping = await db
        .prepare(
          `SELECT certificate_id FROM curriculum_certificates
           WHERE curriculum_id = ? AND student_id = ? LIMIT 1`
        )
        .bind(curriculumId, studentId)
        .first();
      if (!existingMapping) {
        const certificateNumber = `CUR-${curriculumId}-${studentId}-${Date.now()}`;
        const token =
          (typeof crypto !== "undefined" && crypto.randomUUID && crypto.randomUUID()) ||
          `verify-${curriculumId}-${studentId}-${Date.now()}`;
        const certTitle = `شهادة انتقال مستوى — ${curriculum.title}`;
        const metadata = JSON.stringify({
          source: "curriculum",
          curriculum_id: curriculumId,
          level_name: curriculum.level_name || null,
          percentage: 100,
        });
        const cert = await db
          .prepare(
            `INSERT INTO certificates
              (certificate_number, student_id, certificate_type, title, issued_at,
               verification_token, status, issued_by, metadata_json)
             VALUES (?1, ?2, 'level', ?3, CURRENT_TIMESTAMP, ?4, 'valid', ?5, ?6)
             RETURNING *`
          )
          .bind(
            certificateNumber,
            studentId,
            certTitle,
            token,
            Number(user.id),
            metadata
          )
          .first();
        await db
          .prepare(
            `INSERT OR IGNORE INTO curriculum_certificates
              (curriculum_id, student_id, certificate_id)
             VALUES (?1, ?2, ?3)`
          )
          .bind(curriculumId, studentId, cert.id)
          .run();
        await writeAudit(env, {
          userId: user.id,
          action: "certificate.level_issued",
          entityType: "certificate",
          entityId: cert.id,
          details: { curriculum_id: curriculumId, student_id: studentId, title: certTitle },
          request,
        });
      }
      progress = await progressFor(db, curriculumId, studentId);
    }

    await writeAudit(env, {
      userId: user.id,
      action: "curriculum.progress.update",
      entityType: "curriculum_progress",
      entityId: itemId,
      details: { curriculum_id: curriculumId, student_id: studentId, item_id: itemId, completed },
      request,
    });

    return ok({
      message: progress.completed
        ? "تم إتمام المنهج وإصدار شهادة انتقال المستوى."
        : "تم تحديث تقدم المنهج.",
      data: progress,
      progress,
    });
  }

  // Default: create curriculum with optional ordered items.
  const title = text(body.title, 250);
  if (!title) return fail("TITLE_REQUIRED", "عنوان المنهج مطلوب.");
  const circleId = validId(body.circle_id);
  if (circleId) {
    const circle = await db.prepare(`SELECT id FROM circles WHERE id = ? LIMIT 1`).bind(circleId).first();
    if (!circle) return fail("CIRCLE_NOT_FOUND", "الحلقة غير موجودة.", 404);
    if (!hasGlobalScope(user)) {
      const scope = await resolveUserScope(db, user);
      const circleTeacher = await db
        .prepare(`SELECT teacher_id FROM circles WHERE id = ? LIMIT 1`)
        .bind(circleId)
        .first();
      if (!scope.teacherIds.includes(Number(circleTeacher?.teacher_id))) {
        return fail("FORBIDDEN", "لا يمكنك إنشاء منهج لحلقة ليست لك.", 403);
      }
    }
  }
  const levelName = text(body.level_name, 120);
  const rawItems = Array.isArray(body.items) ? body.items : [];
  const items = [];
  for (let i = 0; i < rawItems.length; i += 1) {
    const validated = validateItem(rawItems[i], i);
    if (validated.error) return fail("INVALID_ITEM", validated.error);
    items.push({ ...validated.value, sort_order: rawItems[i].sort_order ?? i + 1 });
  }

  const curriculum = await db
    .prepare(
      `INSERT INTO curricula (title, description, circle_id, level_name, created_by)
       VALUES (?1, ?2, ?3, ?4, ?5) RETURNING *`
    )
    .bind(title, text(body.description, 2000), circleId, levelName, Number(user.id))
    .first();

  for (const item of items) {
    await db
      .prepare(
        `INSERT INTO curriculum_items
          (curriculum_id, item_type, title, surah_number, juz_number, from_page, to_page, skill_name, sort_order)
         VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9)`
      )
      .bind(
        curriculum.id,
        item.item_type,
        item.title,
        item.surah_number,
        item.juz_number,
        item.from_page,
        item.to_page,
        item.skill_name,
        item.sort_order
      )
      .run();
  }

  const savedItems = await itemsFor(db, curriculum.id);
  await writeAudit(env, {
    userId: user.id,
    action: "curriculum.create",
    entityType: "curriculum",
    entityId: curriculum.id,
    details: { title, items: savedItems.length, circle_id: circleId },
    request,
  });

  return ok(
    {
      message: "تم إنشاء المنهج.",
      data: { curriculum: { ...curriculum, items: savedItems }, items: savedItems },
      curriculum: { ...curriculum, items: savedItems },
      items: savedItems,
    },
    201
  );
}

export async function onRequest(context) {
  const method = context.request.method.toUpperCase();
  if (method === "GET") return onRequestGet(context);
  if (method === "POST") return onRequestPost(context);
  return fail("METHOD_NOT_ALLOWED", "العملية غير مدعومة.", 405);
}

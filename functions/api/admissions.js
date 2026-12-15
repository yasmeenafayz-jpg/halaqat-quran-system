// =========================================================
// الأوَّابين — Admission applications
// functions/api/admissions.js
//
// Public:
//   GET  ?meta=1                  stages, tracks and options
//   GET  ?reference=..&phone=..   application status lookup
//   POST                          submit an application
//
// Signed in:
//   GET                           own applications (staff: all)
//   PATCH ?id=..                  staff decision / accept / reject
//
// Accepting an application creates a user, a student record and
// the guardian link only when they do not exist yet.
// =========================================================

import {
  json,
  getCurrentUser,
  writeAudit,
  hasPermission,
} from "./_auth.js";

import { hashPassword } from "./_password.js";

import { settingNumber, moveWallet, PRICE_NOT_SET_MESSAGE } from "./_billing.js";
import { hasGlobalScope } from "./_scope.js";

const EDUCATION_STAGES = [
  { value: "primary_1", label: "الصف الأول الابتدائي" },
  { value: "primary_2", label: "الصف الثاني الابتدائي" },
  { value: "primary_3", label: "الصف الثالث الابتدائي" },
  { value: "primary_4", label: "الصف الرابع الابتدائي" },
  { value: "primary_5", label: "الصف الخامس الابتدائي" },
  { value: "primary_6", label: "الصف السادس الابتدائي" },
  { value: "preparatory_1", label: "الصف الأول الإعدادي" },
  { value: "preparatory_2", label: "الصف الثاني الإعدادي" },
  { value: "preparatory_3", label: "الصف الثالث الإعدادي" },
  { value: "secondary_1", label: "الصف الأول الثانوي" },
  { value: "secondary_2", label: "الصف الثاني الثانوي" },
  { value: "secondary_3", label: "الصف الثالث الثانوي" },
  { value: "university_1", label: "الفرقة الأولى الجامعية" },
  { value: "university_2", label: "الفرقة الثانية الجامعية" },
  { value: "university_3", label: "الفرقة الثالثة الجامعية" },
  { value: "university_4", label: "الفرقة الرابعة الجامعية" },
];

const TRACKS = [
  {
    value: "group",
    label: "الحلقة الجماعية",
    description: "حلقة جماعية منتظمة مع معلمة ورفيقات.",
  },
  {
    value: "individual",
    label: "النظام الحر — فردي",
    description: "جلسات فردية في مواعيد تناسبك.",
  },
  {
    value: "pair",
    label: "النظام الحر — زوجي",
    description: "جلسة مشتركة بين طالبتين في نفس المستوى.",
  },
  {
    value: "azhari",
    label: "نظام أزهر",
    description: "مسار أزهري مع المرحلة الدراسية والرسوم والجدول الخاصين به.",
  },
];

const TRACK_LABELS = Object.fromEntries(
  TRACKS.map((track) => [track.value, track.label])
);

const TRACK_VALUES = TRACKS.map((track) => track.value);

const DECISIONS = [
  "pending",
  "under_review",
  "accepted",
  "rejected",
  "waitlisted",
  "cancelled",
];

function errorResponse(code, status = 400, extra = {}) {
  return json(
    {
      success: false,
      error: code,
      ...extra,
    },
    status
  );
}

function clean(value) {
  return typeof value === "string" ? value.trim() : "";
}

function nullable(value) {
  const text = clean(value);
  return text === "" ? null : text;
}

function validId(value) {
  const id = Number(value);
  return Number.isInteger(id) && id > 0;
}

function randomCode(length = 6) {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);

  return Array.from(bytes)
    .map((byte) => alphabet[byte % alphabet.length])
    .join("");
}

function randomPassword(length = 10) {
  const alphabet = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);

  return Array.from(bytes)
    .map((byte) => alphabet[byte % alphabet.length])
    .join("");
}

function normalizePhone(value) {
  return clean(value).replace(/[^\d+]/g, "");
}

async function findUserByIdentifier(db, phone, email) {
  const normalizedPhone = normalizePhone(phone);

  if (normalizedPhone) {
    const byPhone = await db
      .prepare(`
        SELECT id, role, full_name, status
        FROM users
        WHERE phone = ?1
        LIMIT 1
      `)
      .bind(normalizedPhone)
      .first();

    if (byPhone) return byPhone;
  }

  if (email) {
    return await db
      .prepare(`
        SELECT id, role, full_name, status
        FROM users
        WHERE LOWER(COALESCE(email, '')) = LOWER(?1)
        LIMIT 1
      `)
      .bind(email)
      .first();
  }

  return null;
}

/* ---------------------------------------------------------
   GET
--------------------------------------------------------- */

async function handleStatusLookup(db, url) {
  const reference = clean(
    url.searchParams.get("reference")
  ).toUpperCase();

  const phone = normalizePhone(
    url.searchParams.get("phone")
  );

  if (!reference || !phone) {
    return errorResponse("REFERENCE_AND_PHONE_REQUIRED");
  }

  const row = await db
    .prepare(`
      SELECT
        reference_code,
        full_name,
        track_type,
        education_stage,
        is_azhari,
        requested_package_id,
        requested_fee,
        requested_schedule,
        decision_status,
        decision_notes,
        rejection_reason,
        created_at,
        updated_at
      FROM admission_applications
      WHERE reference_code = ?1
        AND phone = ?2
      LIMIT 1
    `)
    .bind(reference, phone)
    .first();

  if (!row) {
    return errorResponse("APPLICATION_NOT_FOUND", 404);
  }

  return json({
    success: true,
    data: row,
  });
}

async function handleList(db, user) {
  const staff = hasGlobalScope(user);

  let rows;

  if (staff) {
    const result = await db
      .prepare(`
        SELECT *
        FROM admission_applications
        ORDER BY
          CASE decision_status
            WHEN 'pending' THEN 1
            WHEN 'under_review' THEN 2
            WHEN 'waitlisted' THEN 3
            ELSE 4
          END,
          created_at DESC
        LIMIT 300
      `)
      .all();

    rows = result?.results || [];
  } else {
    const result = await db
      .prepare(`
        SELECT *
        FROM admission_applications
        WHERE applicant_user_id = ?1
           OR phone = ?2
           OR LOWER(COALESCE(email, '')) = LOWER(?3)
        ORDER BY created_at DESC
        LIMIT 50
      `)
      .bind(
        user.id,
        user.phone || "",
        user.email || ""
      )
      .all();

    rows = result?.results || [];
  }

  const stageLabels = Object.fromEntries(
    EDUCATION_STAGES.map((stage) => [stage.value, stage.label])
  );

  const data = rows.map((row) => ({
    ...row,
    track_label: TRACK_LABELS[row.track_type] || row.track_type || null,
    stage_label: stageLabels[row.education_stage] || row.education_stage || null,
    is_azhari: Number(row.is_azhari || 0) === 1,
  }));

  return json({
    success: true,
    scope: staff ? "all" : "own",
    data,
  });
}

export async function onRequestGet(context) {
  const { request, env } = context;

  const db = env?.DB;

  if (!db) {
    return errorResponse("DATABASE_NOT_CONFIGURED", 503);
  }

  const url = new URL(request.url);

  if (url.searchParams.get("meta") === "1") {
    const packages = await db
      .prepare(`
        SELECT id, name, package_type, price, currency,
               sessions_per_month, duration_minutes, capacity
        FROM packages
        WHERE status = 'active'
        ORDER BY price ASC
      `)
      .all();

    return json({
      success: true,
      education_stages: EDUCATION_STAGES,
      tracks: TRACKS,
      packages: packages?.results || [],
    });
  }

  if (url.searchParams.has("reference")) {
    return handleStatusLookup(db, url);
  }

  const user = await getCurrentUser(request, env);

  if (!user) {
    return errorResponse("UNAUTHORIZED", 401);
  }

  return handleList(db, user);
}

/* ---------------------------------------------------------
   POST — public application
--------------------------------------------------------- */

export async function onRequestPost(context) {
  const { request, env } = context;

  const db = env?.DB;

  if (!db) {
    return errorResponse("DATABASE_NOT_CONFIGURED", 503);
  }

  let body;

  try {
    body = await request.json();
  } catch {
    return errorResponse("INVALID_JSON");
  }

  if (!body || typeof body !== "object") {
    return errorResponse("INVALID_REQUEST_BODY");
  }

  const fullName = clean(body.full_name);
  const phone = normalizePhone(body.phone);
  const email = clean(body.email).toLowerCase();

  const educationStage = nullable(body.education_stage);
  const trackType = clean(body.track_type);

  const isAzhari =
    trackType === "azhari" ||
    body.is_azhari === true ||
    body.is_azhari === 1 ||
    body.is_azhari === "1" ||
    body.is_azhari === "yes";

  if (fullName.length < 3) {
    return errorResponse("FULL_NAME_REQUIRED");
  }

  if (!phone) {
    return errorResponse("PHONE_REQUIRED");
  }

  if (!TRACK_VALUES.includes(trackType)) {
    return errorResponse("INVALID_TRACK");
  }

  if (isAzhari) {
    const allowed = EDUCATION_STAGES.some(
      (stage) => stage.value === educationStage
    );

    if (!allowed) {
      return errorResponse("EDUCATION_STAGE_REQUIRED");
    }
  }

  if (isAzhari && !educationStage) {
    return errorResponse("EDUCATION_STAGE_REQUIRED");
  }

  /*
   * The applicant may pick a package. The fee comes from that
   * package, so the admin sees the exact amount she chose.
   */
  const requestedPackageId = validId(body.requested_package_id)
    ? Number(body.requested_package_id)
    : null;

  let requestedPackage = null;

  if (requestedPackageId) {
    requestedPackage = await db
      .prepare(`
        SELECT id, name, price, currency, package_type
        FROM packages
        WHERE id = ?1 AND status = 'active'
        LIMIT 1
      `)
      .bind(requestedPackageId)
      .first();

    if (!requestedPackage) {
      return errorResponse("INVALID_PACKAGE");
    }

    if (!(Number(requestedPackage.price) > 0)) {
      return errorResponse("PRICE_NOT_SET", 400, { message: PRICE_NOT_SET_MESSAGE });
    }
  }

  const requestedFee =
    body.requested_fee !== undefined &&
    body.requested_fee !== null &&
    body.requested_fee !== "" &&
    Number.isFinite(Number(body.requested_fee))
      ? Number(body.requested_fee)
      : requestedPackage
        ? Number(requestedPackage.price)
        : null;

  const requestedSchedule =
    nullable(body.requested_schedule) ||
    [
      nullable(body.preferred_days),
      nullable(body.preferred_times),
    ]
      .filter(Boolean)
      .join(" — ") ||
    null;

  const guardianName = clean(
    body.guardian_full_name || body.guardian_name
  );

  if (!guardianName) {
    return errorResponse("GUARDIAN_NAME_REQUIRED");
  }

  const guardianPhone = normalizePhone(
    body.guardian_phone
  );

  if (!guardianPhone) {
    return errorResponse("GUARDIAN_PHONE_REQUIRED");
  }

  const active = await db
    .prepare(`
      SELECT id
      FROM admission_applications
      WHERE phone = ?1
        AND decision_status IN ('pending', 'under_review', 'waitlisted')
        AND status = 'active'
      LIMIT 1
    `)
    .bind(phone)
    .first();

  if (active) {
    return errorResponse("ACTIVE_APPLICATION_EXISTS", 409);
  }

  let referenceCode = `AW-${randomCode(6)}`;

  const clash = await db
    .prepare(`
      SELECT id
      FROM admission_applications
      WHERE reference_code = ?1
      LIMIT 1
    `)
    .bind(referenceCode)
    .first();

  if (clash) {
    referenceCode = `AW-${randomCode(8)}`;
  }

  const user = await getCurrentUser(request, env);

  try {
    const created = await db
      .prepare(`
        INSERT INTO admission_applications (
          applicant_user_id,
          reference_code,
          full_name,
          gender,
          birth_date,
          country,
          city,
          phone,
          email,
          is_azhari,
          education_stage,
          enrollment_type,
          track_type,
          preferred_pairing,
          guardian_full_name,
          guardian_phone,
          guardian_email,
          guardian_relationship,
          quran_memorized_amount,
          memorized_surahs,
          last_memorized_position,
          revision_amount,
          learning_goal,
          learning_goal_other,
          reading_level,
          tajweed_level,
          preferred_days,
          preferred_times,
          recitation_notes,
          requested_package_id,
          requested_fee,
          requested_schedule,
          age,
          memorized_juz,
          memorized_surahs_count,
          reviewed_juz,
          referral_code,
          decision_status,
          status
        )
        VALUES (
          ?1, ?2, ?3, ?4, ?5,
          ?6, ?7, ?8, ?9, ?10,
          ?11, ?12, ?13, ?14, ?15,
          ?16, ?17, ?18, ?19, ?20,
          ?21, ?22, ?23, ?24, ?25,
          ?26, ?27, ?28, ?29, ?30,
          ?31, ?32, ?33, ?34, ?35,
          ?36, ?37, 'pending', 'active'
        )
        RETURNING id, reference_code, full_name, created_at
      `)
      .bind(
        user?.id ?? null,
        referenceCode,
        fullName,
        nullable(body.gender),
        nullable(body.birth_date),
        nullable(body.country),
        nullable(body.city),
        phone,
        nullable(email),
        isAzhari ? 1 : 0,
        educationStage,
        trackType === "group" ? "group" : "individual",
        trackType,
        nullable(body.preferred_pairing),
        guardianName,
        guardianPhone,
        nullable(body.guardian_email),
        nullable(body.guardian_relationship),
        nullable(body.quran_memorized_amount),
        nullable(body.memorized_surahs),
        nullable(body.last_memorized_position),
        nullable(body.revision_amount),
        nullable(body.learning_goal),
        nullable(body.learning_goal_other),
        nullable(body.reading_level),
        nullable(body.tajweed_level),
        nullable(body.preferred_days),
        nullable(body.preferred_times),
        nullable(body.notes),
        requestedPackageId,
        requestedFee,
        requestedSchedule,
        Number.isFinite(Number(body.age)) && Number(body.age) > 0
          ? Number(body.age)
          : null,
        Number.isFinite(Number(body.memorized_juz)) && Number(body.memorized_juz) >= 0
          ? Number(body.memorized_juz)
          : null,
        Number.isFinite(Number(body.memorized_surahs_count)) && Number(body.memorized_surahs_count) >= 0
          ? Number(body.memorized_surahs_count)
          : null,
        Number.isFinite(Number(body.reviewed_juz)) && Number(body.reviewed_juz) >= 0
          ? Number(body.reviewed_juz)
          : null,
        nullable(body.referral_code)
          ? String(body.referral_code).trim().toUpperCase().slice(0, 40)
          : null
      )
      .first();

    await db
      .prepare(`
        INSERT INTO admission_application_events (
          application_id,
          event_type,
          new_status,
          notes,
          actor_user_id
        )
        VALUES (?1, 'submitted', 'pending', ?2, ?3)
      `)
      .bind(
        created.id,
        "تم استلام طلب الالتحاق.",
        user?.id ?? null
      )
      .run();

    /*
     * A referral code gives the new student a discount on the
     * prepaid amount and a reward to the code owner. Both amounts
     * come from the system settings.
     */
    const referralCode = nullable(body.referral_code)
      ? String(body.referral_code).trim().toUpperCase().slice(0, 40)
      : null;

    if (referralCode) {
      const ownerCode = await db
        .prepare(`SELECT * FROM referral_codes WHERE code = ?1 LIMIT 1`)
        .bind(referralCode)
        .first();

      if (ownerCode) {
        const discount = await settingNumber(db, "referral.new_discount_amount", 0);
        const reward = await settingNumber(db, "referral.owner_reward_amount", 0);

        await db
          .prepare(`
            INSERT INTO referrals
              (referral_code, application_id, new_discount, owner_reward,
               owner_reward_type, status)
            VALUES (?1, ?2, ?3, ?4, 'credit', 'pending')
          `)
          .bind(referralCode, created.id, discount, reward)
          .run();
      }
    }

    if (trackType === "individual") {
      await db
        .prepare(`
          INSERT INTO admission_application_events
            (application_id, event_type, new_status, notes, actor_user_id)
          VALUES (?1, 'trial_required', 'pending', ?2, ?3)
        `)
        .bind(
          created.id,
          "المسار الفردي يحتاج حلقة تجريبية لتحديد المستوى.",
          user?.id ?? null
        )
        .run()
        .catch(() => null);
    }

    return json(
      {
        success: true,
        message:
          "تم استلام طلبك. احتفظي برقم الطلب لمتابعة الحالة.",
        data: {
          id: created.id,
          reference_code: created.reference_code,
          trial_required: trackType === "individual",
          referral_code: referralCode,
          referral_discount: referralCode
            ? await settingNumber(db, "referral.new_discount_amount", 0)
            : 0,
        },
      },
      201
    );
  } catch (error) {
    // `notes` is not part of the original table. Retry without it.
    if (
      error instanceof Error &&
      error.message.includes("notes")
    ) {
      return errorResponse("APPLICATION_SAVE_FAILED", 500);
    }

    console.error("ADMISSION_POST_ERROR", error);

    return errorResponse("APPLICATION_SAVE_FAILED", 500);
  }
}

/* ---------------------------------------------------------
   PATCH — staff decision and conversion
--------------------------------------------------------- */

async function nextStudentCode(db) {
  const row = await db
    .prepare(`
      SELECT COUNT(*) AS count
      FROM students
    `)
    .first();

  const base = Number(row?.count || 0) + 1;

  for (let attempt = 0; attempt < 50; attempt += 1) {
    const candidate = `AW-ST-${String(base + attempt).padStart(5, "0")}`;

    const clash = await db
      .prepare(`
        SELECT id FROM students WHERE student_code = ?1 LIMIT 1
      `)
      .bind(candidate)
      .first();

    if (!clash) {
      return candidate;
    }
  }

  return `AW-ST-${Date.now()}`;
}

async function ensureRole(db, userId, role) {
  await db
    .prepare(`
      INSERT OR IGNORE INTO user_roles (user_id, role, enabled)
      VALUES (?1, ?2, 1)
    `)
    .bind(userId, role)
    .run();
}

async function convertApplication(db, application, actor) {
  if (!application) {
    return { error: "APPLICATION_NOT_FOUND" };
  }

  if (application.status === "converted" && application.student_id) {
    return {
      student_id: application.student_id,
      already_converted: true,
    };
  }

  /* --- student user account --- */
  let studentUser = await findUserByIdentifier(
    db,
    application.phone,
    application.email
  );

  const temporaryPassword = randomPassword(10);

  if (!studentUser) {
    const passwordHash = await hashPassword(temporaryPassword);

    studentUser = await db
      .prepare(`
        INSERT INTO users (
          role,
          full_name,
          phone,
          email,
          password_hash,
          status
        )
        VALUES ('student', ?1, ?2, ?3, ?4, 'active')
        RETURNING id, role, full_name
      `)
      .bind(
        application.full_name,
        application.phone,
        application.email || null,
        passwordHash
      )
      .first();

    await ensureRole(db, studentUser.id, "student");
  } else {
    await ensureRole(db, studentUser.id, "student");
  }

  /* --- student record --- */
  let studentId = application.student_id;

  if (!studentId) {
    const existingStudent = await db
      .prepare(`
        SELECT id
        FROM students
        WHERE user_id = ?1
          AND status != 'deleted'
        LIMIT 1
      `)
      .bind(studentUser.id)
      .first();

    if (existingStudent) {
      studentId = existingStudent.id;
    } else {
      const studentCode = await nextStudentCode(db);

      const student = await db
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
            country,
            address,
            educational_level,
            notes,
            status
          )
          VALUES (
            ?1, ?2, ?3, ?4, ?5,
            ?6, ?7, ?8, ?9, ?10,
            ?11, ?12, ?13, ?14,
            'active'
          )
          RETURNING id
        `)
        .bind(
          studentUser.id,
          studentCode,
          application.full_name,
          application.gender || null,
          application.birth_date || null,
          application.phone || null,
          application.email || null,
          application.guardian_full_name ||
            application.guardian_name ||
            null,
          application.guardian_phone || null,
          application.guardian_email || null,
          application.country || null,
          application.city || null,
          application.education_stage || null,
          application.reading_level ||
            application.quran_memorized_amount ||
            null
        )
        .first();

      studentId = student.id;
    }
  } else {
    await db
      .prepare(`
        UPDATE students
        SET user_id = COALESCE(user_id, ?2),
            updated_at = CURRENT_TIMESTAMP
        WHERE id = ?1
      `)
      .bind(studentId, studentUser.id)
      .run();
  }

  /* --- guardian account and link --- */
  let guardianUserId = null;

  if (
    application.guardian_full_name &&
    application.guardian_phone
  ) {
    let guardianUser = await findUserByIdentifier(
      db,
      application.guardian_phone,
      application.guardian_email
    );

    if (!guardianUser) {
      const guardianHash = await hashPassword(temporaryPassword);

      guardianUser = await db
        .prepare(`
          INSERT INTO users (
            role,
            full_name,
            phone,
            email,
            password_hash,
            status
          )
          VALUES ('guardian', ?1, ?2, ?3, ?4, 'active')
          RETURNING id
        `)
        .bind(
          application.guardian_full_name,
          application.guardian_phone,
          application.guardian_email || null,
          guardianHash
        )
        .first();

    }

    await ensureRole(db, guardianUser.id, "guardian");

    guardianUserId = guardianUser.id;

    let guardian = await db
      .prepare(`
        SELECT id
        FROM guardians
        WHERE user_id = ?1
        LIMIT 1
      `)
      .bind(guardianUserId)
      .first();

    if (!guardian) {
      guardian = await db
        .prepare(`
          INSERT INTO guardians (
            user_id,
            full_name,
            phone,
            email,
            relationship,
            status
          )
          VALUES (?1, ?2, ?3, ?4, ?5, 'active')
          RETURNING id
        `)
        .bind(
          guardianUserId,
          application.guardian_full_name,
          application.guardian_phone,
          application.guardian_email || null,
          application.guardian_relationship || null
        )
        .first();
    }

    await db
      .prepare(`
        INSERT OR IGNORE INTO student_guardians (
          student_id,
          guardian_id,
          is_primary
        )
        VALUES (?1, ?2, 1)
      `)
      .bind(studentId, guardian.id)
      .run();
  }

  await db
    .prepare(`
      UPDATE admission_applications
      SET student_id = ?2,
          guardian_user_id = ?3,
          converted_user_id = ?4,
          converted_at = CURRENT_TIMESTAMP,
          status = 'converted',
          updated_at = CURRENT_TIMESTAMP
      WHERE id = ?1
    `)
    .bind(
      application.id,
      studentId,
      guardianUserId,
      studentUser.id
    )
    .run();

  /* --- notification for the applicant account --- */
  await db
    .prepare(`
      INSERT INTO notifications (
        user_id,
        type,
        title,
        message,
        channel,
        status,
        sent_at
      )
      VALUES (
        ?1,
        'admission_accepted',
        'تم قبول طلب الالتحاق',
        ?2,
        'in_app',
        'sent',
        CURRENT_TIMESTAMP
      )
    `)
    .bind(
      studentUser.id,
      `مرحبًا ${application.full_name}. تم قبول طلبك في أكاديمية الأوَّابين. رقم الطلب: ${application.reference_code}.`
    )
    .run()
    .catch(() => {});

  return {
    student_id: studentId,
    student_user_id: studentUser.id,
    guardian_user_id: guardianUserId,
    temporary_password: temporaryPassword,
    already_converted: false,
    actor: actor?.id ?? null,
  };
}

export async function onRequestPatch(context) {
  const { request, env } = context;

  const db = env?.DB;

  if (!db) {
    return errorResponse("DATABASE_NOT_CONFIGURED", 503);
  }

  const user = await getCurrentUser(request, env);

  if (!user) {
    return errorResponse("UNAUTHORIZED", 401);
  }

  const allowed =
    hasGlobalScope(user) ||
    (await hasPermission(db, user, "reports.write"));

  if (!allowed) {
    return errorResponse("FORBIDDEN", 403);
  }

  let body;

  try {
    body = await request.json();
  } catch {
    return errorResponse("INVALID_JSON");
  }

  if (!body || typeof body !== "object") {
    return errorResponse("INVALID_REQUEST_BODY");
  }

  const url = new URL(request.url);

  const id = Number(
    url.searchParams.get("id") ||
    body.id ||
    body.application_id
  );

  if (!validId(id)) {
    return errorResponse("APPLICATION_ID_REQUIRED");
  }

  const application = await db
    .prepare(`
      SELECT *
      FROM admission_applications
      WHERE id = ?1
      LIMIT 1
    `)
    .bind(id)
    .first();

  if (!application) {
    return errorResponse("APPLICATION_NOT_FOUND", 404);
  }

  const decision = clean(body.decision_status || body.decision);
  const notes = nullable(body.decision_notes || body.notes);
  const rejection = nullable(
    body.rejection_reason
  );

  if (body.action === "convert" || decision === "accepted") {
    try {
      const result = await convertApplication(db, application, user);

      /*
       * Settle the referral of this application: mark it accepted,
       * link the new student and pay the owner reward as credit.
       */
      if (application.referral_code) {
        const referral = await db
          .prepare(`
            SELECT * FROM referrals
            WHERE application_id = ?1 AND status = 'pending'
            LIMIT 1
          `)
          .bind(id)
          .first();

        if (referral) {
          await db
            .prepare(`
              UPDATE referrals
              SET status = 'accepted', new_student_id = ?2,
                  settled_at = CURRENT_TIMESTAMP
              WHERE id = ?1
            `)
            .bind(referral.id, result.student_id || null)
            .run();

          const reward = Number(referral.owner_reward || 0);

          if (reward > 0) {
            const owner = await db
              .prepare(`SELECT * FROM referral_codes WHERE code = ?1 LIMIT 1`)
              .bind(referral.referral_code)
              .first();

            let ownerStudentId = owner?.owner_student_id || null;

            if (!ownerStudentId && owner?.owner_user_id) {
              const guarded = await db
                .prepare(`
                  SELECT sg.student_id FROM student_guardians sg
                  WHERE sg.guardian_user_id = ?1
                  LIMIT 1
                `)
                .bind(owner.owner_user_id)
                .first()
                .catch(() => null);

              ownerStudentId = guarded?.student_id || null;
            }

            if (ownerStudentId) {
              await moveWallet(db, {
                studentId: ownerStudentId,
                type: "credit",
                amount: reward,
                reason: `مكافأة إحالة ${referral.referral_code}`,
                reference: `referral:${referral.id}`,
                createdBy: user.id,
              }).catch(() => null);
            }
          }
        }
      }

      await db
        .prepare(`
          UPDATE admission_applications
          SET decision_status = 'accepted',
              decision_notes = COALESCE(?2, decision_notes),
              decided_by = ?3,
              decided_at = CURRENT_TIMESTAMP,
              updated_at = CURRENT_TIMESTAMP
          WHERE id = ?1
        `)
        .bind(id, notes, user.id)
        .run();

      await db
        .prepare(`
          INSERT INTO admission_application_events (
            application_id,
            event_type,
            old_status,
            new_status,
            notes,
            actor_user_id
          )
          VALUES (?1, 'accepted', ?2, 'accepted', ?3, ?4)
        `)
        .bind(
          id,
          application.decision_status,
          notes,
          user.id
        )
        .run();

      await writeAudit(env, {
        userId: user.id,
        action: "admission_accepted",
        entityType: "admission_application",
        entityId: id,
        details: {
          student_id: result.student_id,
          converted: !result.already_converted,
        },
        request,
      });

      return json({
        success: true,
        message: "تم قبول الطلب وتحويله إلى حساب وطالبة.",
        data: {
          student_id: result.student_id,
          student_user_id: result.student_user_id,
          guardian_user_id: result.guardian_user_id,
          temporary_password: result.temporary_password,
          reference_code: application.reference_code,
        },
      });
    } catch (error) {
      console.error("ADMISSION_CONVERT_ERROR", error);

      return errorResponse(
        "ADMISSION_CONVERT_FAILED",
        500
      );
    }
  }

  if (!DECISIONS.includes(decision)) {
    return errorResponse("INVALID_DECISION");
  }

  if (decision === "rejected" && !rejection) {
    return errorResponse("REJECTION_REASON_REQUIRED");
  }

  await db
    .prepare(`
      UPDATE admission_applications
      SET decision_status = ?2,
          decision_notes = ?3,
          rejection_reason = ?4,
          decided_by = ?5,
          decided_at = CURRENT_TIMESTAMP,
          updated_at = CURRENT_TIMESTAMP
      WHERE id = ?1
    `)
    .bind(
      id,
      decision,
      notes,
      rejection,
      user.id
    )
    .run();

  await db
    .prepare(`
      INSERT INTO admission_application_events (
        application_id,
        event_type,
        old_status,
        new_status,
        notes,
        actor_user_id
      )
      VALUES (?1, 'decision', ?2, ?3, ?4, ?5)
    `)
    .bind(
      id,
      application.decision_status,
      decision,
      notes,
      user.id
    )
    .run();

  if (application.applicant_user_id) {
    await db
      .prepare(`
        INSERT INTO notifications (
          user_id,
          type,
          title,
          message,
          channel,
          status,
          sent_at
        )
        VALUES (
          ?1,
          'admission_update',
          'تحديث حالة طلب الالتحاق',
          ?2,
          'in_app',
          'sent',
          CURRENT_TIMESTAMP
        )
      `)
      .bind(
        application.applicant_user_id,
        `حالة طلبك رقم ${application.reference_code} أصبحت: ${decision}.`
      )
      .run()
      .catch(() => {});
  }

  await writeAudit(env, {
    userId: user.id,
    action: "admission_decided",
    entityType: "admission_application",
    entityId: id,
    details: { decision },
    request,
  });

  return json({
    success: true,
    message: "تم تحديث حالة الطلب.",
    data: { id, decision_status: decision },
  });
}

export async function onRequest(context) {
  switch (context.request.method.toUpperCase()) {
    case "GET":
      return onRequestGet(context);
    case "POST":
      return onRequestPost(context);
    case "PATCH":
      return onRequestPatch(context);
    default:
      return errorResponse("METHOD_NOT_ALLOWED", 405);
  }
}

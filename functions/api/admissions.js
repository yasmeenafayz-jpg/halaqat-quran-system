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
import { checkRateLimit, clientIp } from "./_security.js";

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

async function openSeats(db, packageId = null) {
  const params = [];
  let packageFilter = "";

  if (packageId) {
    params.push(Number(packageId));
    packageFilter = ` AND (c.package_id = ?${params.length} OR c.package_id IS NULL)`;
  }

  const circles = await db
    .prepare(
      `SELECT c.id, c.capacity,
              (SELECT COUNT(*) FROM circle_enrollments ce
               WHERE ce.circle_id = c.id AND ce.status IN ('pending','active','paused')) AS enrolled
       FROM circles c
       WHERE c.status IN ('active','full') ${packageFilter}`
    )
    .bind(...params)
    .all();

  let seats = 0;
  for (const circle of circles.results || []) {
    seats += Math.max(0, Number(circle.capacity || 0) - Number(circle.enrolled || 0));
  }
  return seats;
}

async function decorateApplications(db, rows) {
  const ordered = [...rows].sort((a, b) => {
    if (a.decision_status === "waitlisted" && b.decision_status === "waitlisted") {
      return String(a.created_at || "").localeCompare(String(b.created_at || "")) || Number(a.id) - Number(b.id);
    }
    return 0;
  });

  const positions = new Map();
  let position = 0;
  for (const row of ordered) {
    if (row.decision_status === "waitlisted") {
      position += 1;
      positions.set(Number(row.id), position);
    }
  }

  const totalSeats = await openSeats(db);

  return rows.map((row) => {
    let seatAvailable = false;
    if (row.decision_status === "waitlisted") {
      seatAvailable = totalSeats > 0;
    }
    return {
      ...row,
      waitlist_position: positions.get(Number(row.id)) || null,
      seat_available: seatAvailable,
      seat_note:
        row.decision_status === "waitlisted"
          ? seatAvailable
            ? "يوجد مقعد متاح حاليًا — يمكن قبول الطلب بضغطة."
            : "لا يوجد مقعد متاح حاليًا؛ الطلب في قائمة الانتظار."
          : null,
    };
  });
}

async function notifyApplicant(db, application, title, message) {
  let userId = Number(application.applicant_user_id) || null;
  if (!userId) {
    const user = await findUserByIdentifier(db, application.phone, application.email);
    userId = user?.id || null;
  }
  if (!userId) return false;

  await db
    .prepare(`
      INSERT INTO notifications (user_id, type, title, message, channel, status, sent_at)
      VALUES (?1, 'admission_update', ?2, ?3, 'in_app', 'sent', CURRENT_TIMESTAMP)
    `)
    .bind(userId, title, message)
    .run()
    .catch(() => null);
  return true;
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
        waitlist_reason,
        admission_test_status,
        trial_scheduled_for,
        trial_result,
        trial_recommendation,
        request_source,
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
          CASE WHEN decision_status = 'waitlisted' THEN created_at END ASC,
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

  const decorated = staff ? await decorateApplications(db, rows) : rows;
  const data = decorated.map((row) => ({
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

  const activeRole = user.active_role || user.role;

  if (activeRole === "sponsor") {
    return errorResponse("FORBIDDEN", 403);
  }

  if (url.searchParams.get("scope") === "trial") {
    const staff = hasGlobalScope(user);

    if (!staff && activeRole !== "teacher") {
      return errorResponse("FORBIDDEN", 403);
    }

    let sql = `
      SELECT aa.*,
             ts.session_date AS trial_date,
             ts.start_time AS trial_start_time,
             ts.end_time AS trial_end_time,
             ts.status AS trial_session_status,
             ts.teacher_id AS trial_session_teacher_id,
             t.full_name AS trial_teacher_name
      FROM admission_applications aa
      LEFT JOIN sessions ts ON ts.id = aa.trial_session_id
      LEFT JOIN teachers t ON t.id = ts.teacher_id
      WHERE aa.track_type = 'individual'
    `;
    const params = [];

    if (!staff) {
      const teacherId = Number(user.teacher_id || 0);
      if (!teacherId) return errorResponse("TEACHER_PROFILE_NOT_LINKED", 404);
      params.push(teacherId, teacherId);
      sql += ` AND (aa.trial_teacher_id = ?1 OR ts.teacher_id = ?2)`;
    }

    sql += ` ORDER BY COALESCE(aa.trial_scheduled_for, aa.created_at) DESC LIMIT 200`;

    const result = await db.prepare(sql).bind(...params).all();
    const rows = await decorateApplications(db, result.results || []);

    return json({
      success: true,
      scope: staff ? "all" : "own",
      data: rows.map((row) => ({
        ...row,
        track_label: TRACK_LABELS[row.track_type] || row.track_type || null,
      })),
    });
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

  const applyLimit = await checkRateLimit(
    db,
    "admission-apply",
    clientIp(request),
    { limit: 15, windowSeconds: 600 }
  );

  if (!applyLimit.allowed) {
    return json(
      {
        success: false,
        error: "TOO_MANY_ATTEMPTS",
        message: "طلبات كثيرة من نفس الجهاز. حاولي بعد قليل.",
        retry_after: applyLimit.retryAfter,
      },
      429,
      { "Retry-After": String(applyLimit.retryAfter) }
    );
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
          referral_source,
          referral_source_other,
          request_source,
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
          ?36, ?37, ?38, ?39, ?40,
          'pending', 'active'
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
          : null,
        nullable(body.referral_source),
        nullable(body.referral_source_other),
        nullable(body.request_source) || nullable(body.referral_source)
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
     * come from the system settings, and the admin conditions
     * (max uses / valid days / no same-household referral) apply.
     */
    const referralCodeInput = nullable(body.referral_code)
      ? String(body.referral_code).trim().toUpperCase().slice(0, 40)
      : null;
    let referralApplied = false;
    let appliedDiscount = 0;

    if (referralCodeInput) {
      const ownerCode = await db
        .prepare(`SELECT * FROM referral_codes WHERE code = ?1 LIMIT 1`)
        .bind(referralCodeInput)
        .first();

      if (ownerCode) {
        const maxUses = await settingNumber(db, "referral.max_uses_per_code", 0);
        const validDays = await settingNumber(db, "referral.valid_days", 0);
        const used = await db
          .prepare(`SELECT COUNT(*) AS count FROM referrals WHERE referral_code = ?1 AND status != 'cancelled'`)
          .bind(referralCodeInput)
          .first();

        const createdMs = new Date(`${ownerCode.created_at || ""}Z`).getTime();
        const expired = validDays > 0 && Number.isFinite(createdMs) &&
          (Date.now() - createdMs) > validDays * 86400 * 1000;
        const limitReached = maxUses > 0 && Number(used?.count || 0) >= maxUses;

        let sameHousehold = false;
        if (ownerCode.owner_student_id) {
          const owner = await db
            .prepare(`SELECT phone, guardian_phone FROM students WHERE id = ?1 LIMIT 1`)
            .bind(ownerCode.owner_student_id)
            .first();
          const cleanPhone = (value) => String(value || "").replace(/[^\d+]/g, "");
          sameHousehold = Boolean(
            (owner?.phone && cleanPhone(owner.phone) === cleanPhone(phone)) ||
            (owner?.guardian_phone && cleanPhone(owner.guardian_phone) === cleanPhone(phone))
          );
        }
        if (!sameHousehold && ownerCode.owner_user_id) {
          const ownerUser = await db
            .prepare(`SELECT phone, email FROM users WHERE id = ?1 LIMIT 1`)
            .bind(ownerCode.owner_user_id)
            .first();
          const cleanPhone = (value) => String(value || "").replace(/[^\d+]/g, "");
          sameHousehold = Boolean(
            (ownerUser?.phone && cleanPhone(ownerUser.phone) === cleanPhone(phone)) ||
            (ownerUser?.email && email && String(ownerUser.email).toLowerCase() === email)
          );
        }

        if (!expired && !limitReached && !sameHousehold) {
          const discount = await settingNumber(db, "referral.new_discount_amount", 0);
          const reward = await settingNumber(db, "referral.owner_reward_amount", 0);

          await db
            .prepare(`
              INSERT INTO referrals
                (referral_code, application_id, new_discount, owner_reward,
                 owner_reward_type, status)
              VALUES (?1, ?2, ?3, ?4, 'credit', 'pending')
            `)
            .bind(referralCodeInput, created.id, discount, reward)
            .run();
          referralApplied = true;
          appliedDiscount = discount;
        }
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
          referral_code: referralApplied ? referralCodeInput : null,
          referral_discount: referralApplied ? appliedDiscount : 0,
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
            guardian_relationship,
            memorized_juz,
            memorized_surahs_count,
            reviewed_juz,
            quran_level,
            tajweed_level,
            status
          )
          VALUES (
            ?1, ?2, ?3, ?4, ?5,
            ?6, ?7, ?8, ?9, ?10,
            ?11, ?12, ?13, ?14,
            ?15, ?16, ?17, ?18, ?19, ?20,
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
            null,
          application.guardian_relationship || null,
          application.memorized_juz ?? null,
          application.memorized_surahs_count ?? null,
          application.reviewed_juz ?? null,
          application.reading_level || application.quran_memorized_amount || null,
          application.tajweed_level || null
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

  await db
    .prepare(`
      UPDATE students
      SET guardian_relationship = COALESCE(guardian_relationship, ?2),
          memorized_juz = COALESCE(memorized_juz, ?3),
          memorized_surahs_count = COALESCE(memorized_surahs_count, ?4),
          reviewed_juz = COALESCE(reviewed_juz, ?5),
          quran_level = COALESCE(quran_level, ?6),
          tajweed_level = COALESCE(tajweed_level, ?7),
          updated_at = CURRENT_TIMESTAMP
      WHERE id = ?1
    `)
    .bind(
      studentId,
      application.guardian_relationship || null,
      application.memorized_juz ?? null,
      application.memorized_surahs_count ?? null,
      application.reviewed_juz ?? null,
      application.reading_level || application.quran_memorized_amount || null,
      application.tajweed_level || null
    )
    .run()
    .catch(() => null);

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

  const activeRole = user.active_role || user.role;
  const globalStaff = hasGlobalScope(user);
  const canDecide =
    globalStaff ||
    (await hasPermission(db, user, "reports.write"));

  if (
    activeRole === "sponsor" ||
    activeRole === "student" ||
    activeRole === "guardian"
  ) {
    return errorResponse("FORBIDDEN", 403);
  }

  if (!canDecide && activeRole !== "teacher") {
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
  const action = clean(body.action);

  const id = Number(
    url.searchParams.get("id") ||
    body.id ||
    body.application_id
  );

  if (!validId(id) && action !== "notify-waitlist") {
    return errorResponse("APPLICATION_ID_REQUIRED");
  }

  let application = null;

  if (action !== "notify-waitlist") {
    application = await db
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
  }

  /* ---------- waitlist: notify applicants when a seat is open ---------- */

  if (action === "notify-waitlist") {
    if (!canDecide) return errorResponse("FORBIDDEN", 403);

    const seats = await openSeats(db);
    if (seats <= 0) {
      return json({
        success: true,
        notified: 0,
        seats: 0,
        message: "لا يوجد مقعد متاح حاليًا لقائمة الانتظار.",
      });
    }

    const waiting = await db
      .prepare(`
        SELECT * FROM admission_applications
        WHERE decision_status = 'waitlisted' AND status = 'active'
        ORDER BY created_at ASC, id ASC
      `)
      .all();

    let notified = 0;
    for (const row of waiting.results || []) {
      const sent = await notifyApplicant(
        db,
        row,
        "مقعد متاح في قائمة الانتظار",
        `يوجد مقعد متاح لطلبك رقم ${row.reference_code}. يمكن للإدارة قبول طلبك الآن.`
      );
      if (sent) notified += 1;
      await db
        .prepare(`UPDATE admission_applications SET waitlist_notified_at = CURRENT_TIMESTAMP WHERE id = ?1`)
        .bind(row.id)
        .run()
        .catch(() => null);
    }

    await writeAudit(env, {
      userId: user.id,
      action: "admission_waitlist_notified",
      entityType: "admission_application",
      details: { seats, waiting: (waiting.results || []).length, notified },
      request,
    });

    return json({
      success: true,
      notified,
      seats,
      message: `تم إشعار ${notified} طلبًا من قائمة الانتظار بوجود مقعد.`,
    });
  }

  /* ---------- trial session: schedule for individual applications ---------- */

  if (action === "schedule-trial") {
    if (!canDecide) return errorResponse("FORBIDDEN", 403);

    if (application.track_type !== "individual") {
      return errorResponse("TRIAL_ONLY_FOR_INDIVIDUAL", 400, {
        message: "الحلقة التجريبية للمسار الفردي فقط.",
      });
    }

    const teacherId = validId(body.teacher_id) ? Number(body.teacher_id) : null;
    const sessionDate = clean(body.session_date || body.trial_date);
    const startTime = clean(body.start_time);
    const endTime = clean(body.end_time);

    if (!teacherId || !/^\d{4}-\d{2}-\d{2}$/.test(sessionDate) || !/^\d{1,2}:\d{2}$/.test(startTime) || !/^\d{1,2}:\d{2}$/.test(endTime)) {
      return errorResponse("TRIAL_SCHEDULE_FIELDS_REQUIRED", 400);
    }

    const teacher = await db
      .prepare(`SELECT id, full_name, status FROM teachers WHERE id = ?1 LIMIT 1`)
      .bind(teacherId)
      .first();

    if (!teacher) return errorResponse("TEACHER_NOT_FOUND", 404);
    if (clean(teacher.status) !== "active") return errorResponse("TEACHER_IS_NOT_ACTIVE", 409);

    const trialNote = `trial:application:${id}`;

    if (application.trial_session_id) {
      await db
        .prepare(`
          UPDATE sessions
          SET teacher_id = ?2, session_date = ?3, start_time = ?4, end_time = ?5,
              status = 'scheduled', updated_at = CURRENT_TIMESTAMP
          WHERE id = ?1
        `)
        .bind(application.trial_session_id, teacherId, sessionDate, startTime, endTime)
        .run();
    }

    let sessionId = application.trial_session_id;

    if (!sessionId) {
      const createdSession = await db
        .prepare(`
          INSERT INTO sessions (teacher_id, session_type, session_date, start_time, end_time, status, notes, created_at, updated_at)
          VALUES (?1, 'trial', ?2, ?3, ?4, 'scheduled', ?5, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
          RETURNING id
        `)
        .bind(teacherId, sessionDate, startTime, endTime, trialNote)
        .first();
      sessionId = createdSession.id;
    }

    await db
      .prepare(`
        UPDATE admission_applications
        SET trial_session_id = ?2,
            trial_teacher_id = ?3,
            trial_scheduled_for = ?4,
            admission_test_status = 'scheduled',
            updated_at = CURRENT_TIMESTAMP
        WHERE id = ?1
      `)
      .bind(id, sessionId, teacherId, `${sessionDate} ${startTime} - ${endTime}`)
      .run();

    await db
      .prepare(`
        INSERT INTO admission_application_events (application_id, event_type, old_status, new_status, notes, actor_user_id)
        VALUES (?1, 'trial_scheduled', ?2, ?2, ?3, ?4)
      `)
      .bind(id, application.decision_status, `حلقة تجريبية: ${sessionDate} ${startTime} — ${endTime} مع ${teacher.full_name}`, user.id)
      .run();

    await notifyApplicant(
      db,
      application,
      "موعد الحلقة التجريبية",
      `تم تحديد حلقة تجريبية لطلبك رقم ${application.reference_code} في ${sessionDate} من ${startTime} إلى ${endTime}.`
    );

    await writeAudit(env, {
      userId: user.id,
      action: "admission_trial_scheduled",
      entityType: "admission_application",
      entityId: id,
      details: { teacher_id: teacherId, session_id: sessionId, session_date: sessionDate, start_time: startTime, end_time: endTime },
      request,
    });

    return json({
      success: true,
      message: "تم تحديد موعد الحلقة التجريبية.",
      data: {
        id,
        trial_session_id: sessionId,
        trial_teacher_id: teacherId,
        teacher_name: teacher.full_name,
        trial_scheduled_for: `${sessionDate} ${startTime} - ${endTime}`,
        admission_test_status: "scheduled",
      },
    });
  }

  /* ---------- trial result: teacher records result and recommendation ---------- */

  if (action === "trial-result") {
    if (!application.trial_session_id) {
      return errorResponse("TRIAL_NOT_SCHEDULED", 400);
    }

    if (!canDecide) {
      if (activeRole !== "teacher") return errorResponse("FORBIDDEN", 403);
      const teacherId = Number(user.teacher_id || 0);
      if (!teacherId || Number(application.trial_teacher_id) !== teacherId) {
        return errorResponse("FORBIDDEN", 403);
      }
    }

    const trialResult = clean(body.result || body.trial_result);
    const recommendation = clean(body.recommendation || body.trial_recommendation);
    let proposedLevelId = validId(body.proposed_level_id) ? Number(body.proposed_level_id) : (application.proposed_level_id || null);
    if (proposedLevelId) {
      const level = await db.prepare(`SELECT id FROM quran_levels WHERE id = ?1 LIMIT 1`).bind(proposedLevelId).first().catch(() => null);
      if (!level) return errorResponse("INVALID_LEVEL_ID", 400, { message: "المستوى المقترح غير موجود." });
    }
    const trialNotes = nullable(body.trial_notes || body.notes);

    if (!trialResult || !recommendation) {
      return errorResponse("TRIAL_RESULT_AND_RECOMMENDATION_REQUIRED", 400);
    }

    await db
      .prepare(`
        UPDATE admission_applications
        SET trial_result = ?2,
            trial_recommendation = ?3,
            admission_test_result = ?2,
            admission_test_status = 'completed',
            trial_completed_at = CURRENT_TIMESTAMP,
            proposed_level_id = ?4,
            updated_at = CURRENT_TIMESTAMP
        WHERE id = ?1
      `)
      .bind(id, trialResult, recommendation, proposedLevelId)
      .run();

    await db
      .prepare(`UPDATE sessions SET status = 'completed', updated_at = CURRENT_TIMESTAMP WHERE id = ?1`)
      .bind(application.trial_session_id)
      .run()
      .catch(() => null);

    await db
      .prepare(`
        INSERT INTO admission_application_events (application_id, event_type, old_status, new_status, notes, actor_user_id)
        VALUES (?1, 'trial_result', ?2, ?2, ?3, ?4)
      `)
      .bind(id, application.decision_status, `${trialResult} — ${recommendation}${trialNotes ? ` — ${trialNotes}` : ""}`, user.id)
      .run();

    await notifyApplicant(
      db,
      application,
      "نتيجة الحلقة التجريبية",
      `تم تسجيل نتيجة الحلقة التجريبية لطلبك رقم ${application.reference_code}: ${trialResult}. التوصية: ${recommendation}.`
    );

    await writeAudit(env, {
      userId: user.id,
      action: "admission_trial_result",
      entityType: "admission_application",
      entityId: id,
      details: { result: trialResult, recommendation, proposed_level_id: proposedLevelId },
      request,
    });

    return json({
      success: true,
      message: "تم تسجيل نتيجة الحلقة التجريبية.",
      data: {
        id,
        trial_result: trialResult,
        trial_recommendation: recommendation,
        proposed_level_id: proposedLevelId,
        admission_test_status: "completed",
      },
    });
  }

  if (!canDecide) {
    return errorResponse("FORBIDDEN", 403);
  }

  const decision = clean(body.decision_status || body.decision);
  const notes = nullable(body.decision_notes || body.notes);
  const rejection = nullable(
    body.rejection_reason
  );
  const waitlistReason = nullable(body.waitlist_reason || body.reason);

  if (body.action === "convert" || decision === "accepted") {
    if (application.track_type === "individual" && application.admission_test_status !== "completed") {
      return errorResponse("TRIAL_RESULT_REQUIRED", 409, {
        message: "لا يمكن قبول طلب فردي قبل تسجيل نتيجة الحلقة التجريبية وتوصية المستوى.",
      });
    }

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

  if (decision === "waitlisted" && !waitlistReason) {
    return errorResponse("WAITLIST_REASON_REQUIRED", 400, {
      message: "سبب الانتظار مطلوب عند وضع الطلب في قائمة الانتظار.",
    });
  }

  await db
    .prepare(`
      UPDATE admission_applications
      SET decision_status = ?2,
          decision_notes = ?3,
          rejection_reason = ?4,
          waitlist_reason = CASE WHEN ?2 = 'waitlisted' THEN ?5 ELSE waitlist_reason END,
          decided_by = ?6,
          decided_at = CURRENT_TIMESTAMP,
          updated_at = CURRENT_TIMESTAMP
      WHERE id = ?1
    `)
    .bind(
      id,
      decision,
      notes,
      rejection,
      waitlistReason,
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

  await notifyApplicant(
    db,
    application,
    "تحديث حالة طلب الالتحاق",
    `حالة طلبك رقم ${application.reference_code} أصبحت: ${decision}.${
      decision === "waitlisted" && waitlistReason ? ` سبب الانتظار: ${waitlistReason}.` : ""
    }`
  );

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

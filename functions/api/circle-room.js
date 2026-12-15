// =========================================================
// الأوَّابين — Circle room (فصل الحلقة)
// functions/api/circle-room.js
//
// GET  ?session_id=          room state, students, attendance,
//                            Jitsi room name and rights.
// POST action=open           teacher/admin opens the room.
// POST action=join           student joins; attendance is
//                            recorded automatically (present).
// POST action=attendance     teacher corrects one student.
// POST action=close          teacher ends the room.
//
// Audio/video runs on the free Jitsi Meet service, embedded in
// the lesson page. No paid service and no Cloudflare Calls.
// =========================================================

import {
  json,
  requireAuth,
  writeAudit,
} from "./_auth.js";

import {
  hasGlobalScope,
  resolveUserScope,
} from "./_scope.js";

import { chargeIndividualSession } from "./_billing.js";

const STATUSES = ["present", "absent", "late", "excused"];

function errorResponse(code, status = 400) {
  return json({ success: false, error: code }, status);
}

function number(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function cairoDate(date = new Date()) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Cairo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

function jitsiDomain() {
  return "meet.jit.si";
}

async function getSession(db, sessionId) {
  return db
    .prepare(`
      SELECT s.*, c.name AS circle_name, c.circle_type, c.teacher_id AS circle_teacher_id,
             t.full_name AS teacher_name
      FROM sessions s
      LEFT JOIN circles c ON c.id = s.circle_id
      LEFT JOIN teachers t ON t.id = s.teacher_id
      WHERE s.id = ?1
      LIMIT 1
    `)
    .bind(sessionId)
    .first();
}

async function getRoom(db, sessionId) {
  return db
    .prepare(`SELECT * FROM live_rooms WHERE session_id = ?1 LIMIT 1`)
    .bind(sessionId)
    .first();
}

async function ensureParticipant(db, roomId, userId, role) {
  const existing = await db
    .prepare(`
      SELECT * FROM live_room_participants
      WHERE room_id = ?1 AND user_id = ?2
      ORDER BY id DESC
      LIMIT 1
    `)
    .bind(roomId, userId)
    .first();

  if (existing) {
    await db
      .prepare(`
        UPDATE live_room_participants
        SET connection_status = 'connected',
            last_seen_at = CURRENT_TIMESTAMP,
            left_at = NULL,
            updated_at = CURRENT_TIMESTAMP
        WHERE id = ?1
      `)
      .bind(existing.id)
      .run();

    return existing;
  }

  return db
    .prepare(`
      INSERT INTO live_room_participants
        (room_id, user_id, participant_role, connection_status, media_role)
      VALUES (?1, ?2, ?3, 'connected', ?4)
      RETURNING *
    `)
    .bind(roomId, userId, role, role === "teacher" ? "speaker" : "listener")
    .first();
}

async function logEvent(db, roomId, sessionId, userId, type, metadata) {
  await db
    .prepare(`
      INSERT INTO live_room_events
        (room_id, session_id, actor_user_id, target_user_id, event_type, metadata_json)
      VALUES (?1, ?2, ?3, ?3, ?4, ?5)
    `)
    .bind(roomId, sessionId, userId, type, JSON.stringify(metadata || {}))
    .run();
}

async function circleStudents(db, circleId) {
  const rows = await db
    .prepare(`
      SELECT ce.student_id, ce.status AS enrollment_status,
             s.full_name, s.student_code, s.user_id
      FROM circle_enrollments ce
      INNER JOIN students s ON s.id = ce.student_id
      WHERE ce.circle_id = ?1
        AND ce.status IN ('active', 'paused')
      ORDER BY s.full_name
    `)
    .bind(circleId)
    .all();

  return rows?.results || [];
}

async function attendanceRows(db, sessionId) {
  const rows = await db
    .prepare(`
      SELECT a.id, a.student_id, a.status, a.late_minutes, a.note, a.updated_at,
             s.full_name AS student_name
      FROM attendance a
      INNER JOIN students s ON s.id = a.student_id
      WHERE a.session_id = ?1
      ORDER BY s.full_name
    `)
    .bind(sessionId)
    .all();

  return rows?.results || [];
}

async function isSessionTeacher(db, user, session) {
  if (hasGlobalScope(user)) return true;

  const scope = await resolveUserScope(db, user);

  const teacherIds = [
    Number(session.teacher_id),
    Number(session.circle_teacher_id),
  ].filter((id) => Number.isInteger(id) && id > 0);

  return teacherIds.some((id) => scope.teacherIds.includes(id));
}

async function isEnrolledStudent(db, user, session) {
  const studentId = Number(user.student_id);

  if (!Number.isInteger(studentId) || studentId <= 0 || !session.circle_id) {
    return false;
  }

  const row = await db
    .prepare(`
      SELECT 1 AS found
      FROM circle_enrollments
      WHERE circle_id = ?1
        AND student_id = ?2
        AND status IN ('active', 'paused')
      LIMIT 1
    `)
    .bind(session.circle_id, studentId)
    .first();

  return !!row;
}

function roomKeyFor(session) {
  return `aw-session-${session.id}-${String(session.circle_id || 0)}`;
}

function jitsiRoom(room, session) {
  return room?.room_key ? `alawabin-${room.room_key}` : `alawabin-${roomKeyFor(session)}`;
}

async function payload(db, session, room, user, rights) {
  const participants = room
    ? await db
        .prepare(`
          SELECT user_id, participant_role, connection_status, joined_at
          FROM live_room_participants
          WHERE room_id = ?1
          ORDER BY joined_at DESC
          LIMIT 100
        `)
        .bind(room.id)
        .all()
    : { results: [] };

  return {
    success: true,
    session: {
      id: session.id,
      circle_id: session.circle_id,
      circle_name: session.circle_name,
      circle_type: session.circle_type,
      teacher_id: session.teacher_id,
      teacher_name: session.teacher_name,
      session_date: session.session_date,
      start_time: session.start_time,
      end_time: session.end_time,
      session_type: session.session_type,
      status: session.status,
    },
    room: room
      ? {
          id: room.id,
          status: room.status,
          media_provider: room.media_provider,
          room_key: room.room_key,
        }
      : null,
    jitsi: {
      domain: jitsiDomain(),
      room_name: jitsiRoom(room, session),
      display_name: user.full_name || "",
    },
    rights,
    students: session.circle_id ? await circleStudents(db, session.circle_id) : [],
    attendance: await attendanceRows(db, session.id),
    participants: participants?.results || [],
    today: cairoDate(),
  };
}

export async function onRequestGet({ request, env }) {
  const auth = await requireAuth(request, env);

  if (!auth.ok) return auth.response;

  const db = env.DB;
  const url = new URL(request.url);
  const sessionId = Number(url.searchParams.get("session_id"));

  if (!Number.isInteger(sessionId) || sessionId <= 0) {
    return errorResponse("SESSION_ID_REQUIRED");
  }

  const session = await getSession(db, sessionId);

  if (!session) return errorResponse("SESSION_NOT_FOUND", 404);

  const room = await getRoom(db, sessionId);
  const teacher = await isSessionTeacher(db, auth.user, session);
  const student = await isEnrolledStudent(db, auth.user, session);

  if (!teacher && !student) {
    return errorResponse("ROOM_NOT_FOUND", 404);
  }

  return json(
    await payload(db, session, room, auth.user, {
      can_open: teacher,
      can_join: teacher || student,
      can_edit_attendance: teacher,
      can_use_board: teacher || student,
      is_teacher: teacher,
      is_student: student,
    })
  );
}

export async function onRequestPost({ request, env }) {
  const auth = await requireAuth(request, env);

  if (!auth.ok) return auth.response;

  const db = env.DB;
  const body = await request.json().catch(() => ({}));
  const action = String(body.action || "").trim();
  const sessionId = Number(body.session_id);

  if (!Number.isInteger(sessionId) || sessionId <= 0) {
    return errorResponse("SESSION_ID_REQUIRED");
  }

  const session = await getSession(db, sessionId);

  if (!session) return errorResponse("SESSION_NOT_FOUND", 404);

  const teacher = await isSessionTeacher(db, auth.user, session);

  if (action === "open") {
    if (!teacher) return errorResponse("FORBIDDEN", 403);

    let room = await getRoom(db, sessionId);

    if (!room) {
      room = await db
        .prepare(`
          INSERT INTO live_rooms
            (session_id, room_key, status, media_provider, created_by, updated_by)
          VALUES (?1, ?2, 'open', 'jitsi', ?3, ?3)
          RETURNING *
        `)
        .bind(sessionId, roomKeyFor(session), auth.user.id)
        .first();
    } else {
      await db
        .prepare(`
          UPDATE live_rooms
          SET status = 'open', updated_by = ?2, updated_at = CURRENT_TIMESTAMP
          WHERE id = ?1
        `)
        .bind(room.id, auth.user.id)
        .run();

      room = await getRoom(db, sessionId);
    }

    await db
      .prepare(`
        UPDATE sessions
        SET status = 'started', updated_at = CURRENT_TIMESTAMP
        WHERE id = ?1 AND status IN ('scheduled', 'postponed')
      `)
      .bind(sessionId)
      .run();

    await ensureParticipant(db, room.id, auth.user.id, "teacher");
    await logEvent(db, room.id, sessionId, auth.user.id, "room_opened", {});

    await writeAudit(env, {
      userId: auth.user.id,
      action: "circle_room.opened",
      entityType: "live_room",
      entityId: room.id,
      details: { session_id: sessionId },
      request,
    });

    const fresh = await getSession(db, sessionId);

    return json(
      await payload(db, fresh, room, auth.user, {
        can_open: true,
        can_join: true,
        can_edit_attendance: true,
        can_use_board: true,
        is_teacher: true,
        is_student: false,
      })
    );
  }

  if (action === "close") {
    if (!teacher) return errorResponse("FORBIDDEN", 403);

    const room = await getRoom(db, sessionId);

    if (room) {
      await db
        .prepare(`
          UPDATE live_rooms
          SET status = 'closed', updated_by = ?2, updated_at = CURRENT_TIMESTAMP
          WHERE id = ?1
        `)
        .bind(room.id, auth.user.id)
        .run();

      await db
        .prepare(`
          UPDATE live_room_participants
          SET connection_status = 'left',
              left_at = CURRENT_TIMESTAMP,
              updated_at = CURRENT_TIMESTAMP
          WHERE room_id = ?1 AND connection_status != 'left'
        `)
        .bind(room.id)
        .run();

      await logEvent(db, room.id, sessionId, auth.user.id, "room_closed", {});
    }

    await db
      .prepare(`
        UPDATE sessions
        SET status = 'completed', updated_at = CURRENT_TIMESTAMP
        WHERE id = ?1 AND status = 'started'
      `)
      .bind(sessionId)
      .run();

    const charging = await chargeIndividualSession(
      db,
      sessionId,
      auth.user.id
    ).catch(() => null);

    const fresh = await getSession(db, sessionId);

    return json({
      ...(await payload(db, fresh, await getRoom(db, sessionId), auth.user, {
        can_open: true,
        can_join: true,
        can_edit_attendance: true,
        can_use_board: true,
        is_teacher: true,
        is_student: false,
      })),
      charging,
    });
  }

  if (action === "join") {
    const enrolled = await isEnrolledStudent(db, auth.user, session);

    if (!teacher && !enrolled) {
      return errorResponse("ROOM_NOT_FOUND", 404);
    }

    const room = await getRoom(db, sessionId);

    if (!room || room.status === "closed" || room.status === "disabled") {
      return errorResponse("ROOM_NOT_OPEN", 409);
    }

    await ensureParticipant(
      db,
      room.id,
      auth.user.id,
      teacher ? "teacher" : "student"
    );

    if (enrolled) {
      const studentId = Number(auth.user.student_id);

      await db
        .prepare(`
          INSERT INTO session_registrations
            (session_id, student_id, status, registration_source)
          VALUES (?1, ?2, 'registered', 'student')
          ON CONFLICT(session_id, student_id)
          DO UPDATE SET
            status = CASE
              WHEN session_registrations.status = 'cancelled' THEN 'registered'
              ELSE session_registrations.status
            END,
            updated_at = CURRENT_TIMESTAMP
        `)
        .bind(sessionId, studentId)
        .run();

      await db
        .prepare(`
          INSERT INTO attendance
            (session_id, student_id, status, note)
          VALUES (?1, ?2, 'present', 'تسجيل تلقائي عند دخول غرفة الحلقة')
          ON CONFLICT(session_id, student_id)
          DO NOTHING
        `)
        .bind(sessionId, studentId)
        .run();

      await logEvent(db, room.id, sessionId, auth.user.id, "participant_joined", {
        student_id: studentId,
        attendance: "present",
      });
    }

    await writeAudit(env, {
      userId: auth.user.id,
      action: "circle_room.joined",
      entityType: "live_room",
      entityId: room.id,
      details: { session_id: sessionId },
      request,
    });

    return json(
      await payload(db, session, room, auth.user, {
        can_open: teacher,
        can_join: true,
        can_edit_attendance: teacher,
        can_use_board: true,
        is_teacher: teacher,
        is_student: enrolled,
      })
    );
  }

  if (action === "attendance") {
    if (!teacher) return errorResponse("FORBIDDEN", 403);

    const studentId = Number(body.student_id);
    const status = String(body.status || "").trim();

    if (!Number.isInteger(studentId) || studentId <= 0) {
      return errorResponse("STUDENT_ID_REQUIRED");
    }

    if (!STATUSES.includes(status)) {
      return errorResponse("INVALID_STATUS");
    }

    await db
      .prepare(`
        INSERT INTO attendance
          (session_id, student_id, status, late_minutes, note)
        VALUES (?1, ?2, ?3, ?4, ?5)
        ON CONFLICT(session_id, student_id)
        DO UPDATE SET
          status = ?3,
          late_minutes = ?4,
          note = ?5,
          updated_at = CURRENT_TIMESTAMP
      `)
      .bind(
        sessionId,
        studentId,
        status,
        Number(body.late_minutes) || 0,
        body.note ? String(body.note).slice(0, 300) : null
      )
      .run();

    try {
      const { recomputeAttendanceWarnings } = await import("./_attendance-warnings.js");
      await recomputeAttendanceWarnings(env, {
        studentId,
        circleId: session.circle_id || null,
        date: session.session_date || null,
      });
    } catch (warningError) {
      console.error("CIRCLE_ROOM_WARNING_ERROR", warningError);
    }

    await writeAudit(env, {
      userId: auth.user.id,
      action: "circle_room.attendance_updated",
      entityType: "attendance",
      entityId: studentId,
      details: { session_id: sessionId, status },
      request,
    });

    const room = await getRoom(db, sessionId);

    return json(
      await payload(db, session, room, auth.user, {
        can_open: true,
        can_join: true,
        can_edit_attendance: true,
        can_use_board: true,
        is_teacher: true,
        is_student: false,
      })
    );
  }

  return errorResponse("INVALID_ACTION");
}

export async function onRequest(context) {
  switch (context.request.method.toUpperCase()) {
    case "GET":
      return onRequestGet(context);
    case "POST":
      return onRequestPost(context);
    default:
      return errorResponse("METHOD_NOT_ALLOWED", 405);
  }
}

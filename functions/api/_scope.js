// =========================================================
// الأوَّابين — Data scope for read APIs
//
// Resolves what a signed-in user may read:
// - admin / supervisor / owner: everything
// - teacher: own circles and their students
// - student: own student record only
// - guardian: linked children only
//
// It only reads the existing schema.
// =========================================================

const GLOBAL_ROLES = [
  "admin",
  "owner",
];

const ENROLLMENT_STATUSES = [
  "pending",
  "active",
  "paused",
];

function rolesOf(user) {
  const active =
    typeof user?.active_role === "string" &&
    user.active_role.trim() !== ""
      ? user.active_role.trim()
      : null;

  const roles = active
    ? [active]
    : Array.isArray(user?.roles)
      ? user.roles
      : user?.role
        ? [user.role]
        : [];

  return [
    ...new Set(
      roles
        .filter(
          (role) =>
            typeof role === "string" &&
            role.trim() !== ""
        )
        .map((role) => role.trim())
    ),
  ];
}

export function userRoles(user) {
  return rolesOf(user);
}

export function hasGlobalScope(user) {
  const roles = rolesOf(user);

  return GLOBAL_ROLES.some((role) =>
    roles.includes(role)
  );
}

/**
 * Adds ids to the bind list and returns "?1, ?2, ...".
 * Returns an empty string when there are no ids.
 */
export function pushIds(ids, params) {
  const values = Array.isArray(ids)
    ? ids
        .map(Number)
        .filter(
          (id) =>
            Number.isInteger(id) &&
            id > 0
        )
    : [];

  if (!values.length) {
    return "";
  }

  const placeholders = [];

  for (const id of values) {
    params.push(id);
    placeholders.push(`?${params.length}`);
  }

  return placeholders.join(", ");
}

async function getStudentId(db, user) {
  const direct = Number(user?.student_id);

  if (
    Number.isInteger(direct) &&
    direct > 0
  ) {
    return direct;
  }

  const row = await db
    .prepare(`
      SELECT id
      FROM students
      WHERE user_id = ?1
        AND status != 'deleted'
      LIMIT 1
    `)
    .bind(Number(user?.id))
    .first();

  return Number(row?.id) || null;
}

async function getTeacherId(db, user) {
  const direct = Number(user?.teacher_id);

  if (
    Number.isInteger(direct) &&
    direct > 0
  ) {
    return direct;
  }

  const row = await db
    .prepare(`
      SELECT id
      FROM teachers
      WHERE user_id = ?1
      LIMIT 1
    `)
    .bind(Number(user?.id))
    .first();

  return Number(row?.id) || null;
}

async function getGuardianChildren(db, userId) {
  const result = await db
    .prepare(`
      SELECT sg.student_id
      FROM student_guardians sg
      INNER JOIN guardians g
        ON g.id = sg.guardian_id
      WHERE g.user_id = ?1
    `)
    .bind(Number(userId))
    .all();

  return (result?.results || [])
    .map((row) => Number(row.student_id))
    .filter(
      (id) =>
        Number.isInteger(id) &&
        id > 0
    );
}

async function getTeacherStudents(db, teacherId) {
  if (!teacherId) {
    return [];
  }

  const placeholders = ENROLLMENT_STATUSES
    .map((_, index) => `?${index + 2}`)
    .join(", ");

  const result = await db
    .prepare(`
      SELECT DISTINCT ce.student_id
      FROM circle_enrollments ce
      INNER JOIN circles c
        ON c.id = ce.circle_id
      WHERE c.teacher_id = ?1
        AND ce.status IN (${placeholders})
    `)
    .bind(
      Number(teacherId),
      ...ENROLLMENT_STATUSES
    )
    .all();

  return (result?.results || [])
    .map((row) => Number(row.student_id))
    .filter(
      (id) =>
        Number.isInteger(id) &&
        id > 0
    );
}

/**
 * @returns {{
 *   all: boolean,
 *   roles: string[],
 *   studentIds: number[],
 *   teacherIds: number[],
 *   userId: number|null
 * }}
 */
export async function resolveUserScope(db, user) {
  const roles = rolesOf(user);
  const userId =
    Number.isInteger(Number(user?.id))
      ? Number(user.id)
      : null;

  if (hasGlobalScope(user)) {
    return {
      all: true,
      roles,
      studentIds: [],
      teacherIds: [],
      circleIds: [],
      userId,
    };
  }

  const studentIds = new Set();
  const teacherIds = new Set();
  const circleIds = new Set();

  if (roles.includes("student")) {
    const studentId = await getStudentId(
      db,
      user
    );

    if (studentId) {
      studentIds.add(studentId);
    }
  }

  if (roles.includes("guardian")) {
    const children = await getGuardianChildren(
      db,
      user?.id
    );

    children.forEach((id) =>
      studentIds.add(id)
    );
  }

  if (roles.includes("teacher")) {
    const teacherId = await getTeacherId(
      db,
      user
    );

    if (teacherId) {
      teacherIds.add(teacherId);

      const students = await getTeacherStudents(
        db,
        teacherId
      );

      students.forEach((id) =>
        studentIds.add(id)
      );
    }
  }

  if (roles.includes("supervisor")) {
    const assigned = await db
      .prepare(`
        SELECT circle_id, teacher_id FROM supervisor_assignments
        WHERE supervisor_user_id = ?1 AND status = 'active'
      `)
      .bind(Number(user?.id))
      .all()
      .catch(() => ({ results: [] }));
    for (const row of assigned?.results || []) {
      if (Number(row.circle_id) > 0) circleIds.add(Number(row.circle_id));
      if (Number(row.teacher_id) > 0) teacherIds.add(Number(row.teacher_id));
    }
    if (teacherIds.size) {
      const rows = await db
        .prepare(`SELECT id, teacher_id FROM circles WHERE teacher_id IN (${[...teacherIds].map(() => "?").join(",")})`)
        .bind(...teacherIds)
        .all()
        .catch(() => ({ results: [] }));
      for (const row of rows?.results || []) {
        if (Number(row.id) > 0) circleIds.add(Number(row.id));
        if (Number(row.teacher_id) > 0) teacherIds.add(Number(row.teacher_id));
      }
    }
    if (circleIds.size) {
      const rows = await db
        .prepare(`SELECT id, teacher_id FROM circles WHERE id IN (${[...circleIds].map(() => "?").join(",")})`)
        .bind(...circleIds)
        .all()
        .catch(() => ({ results: [] }));
      for (const row of rows?.results || []) {
        if (Number(row.teacher_id) > 0) teacherIds.add(Number(row.teacher_id));
      }
      const students = await db
        .prepare(`
          SELECT DISTINCT student_id FROM circle_enrollments
          WHERE circle_id IN (${[...circleIds].map(() => "?").join(",")})
            AND status IN ('pending', 'active', 'paused')
        `)
        .bind(...circleIds)
        .all()
        .catch(() => ({ results: [] }));
      for (const row of students?.results || []) {
        if (Number(row.student_id) > 0) studentIds.add(Number(row.student_id));
      }
    }
  }

  return {
    all: false,
    roles,
    studentIds: [...studentIds],
    teacherIds: [...teacherIds],
    circleIds: [...circleIds],
    userId,
  };
}

/* ---------------------------------------------------------
   Write guards
   Use these before POST / PATCH / DELETE on a record.
--------------------------------------------------------- */

export async function scopeAllowsStudent(
  db,
  user,
  studentId
) {
  const id = Number(studentId);

  if (!Number.isInteger(id) || id <= 0) {
    return false;
  }

  const scope = await resolveUserScope(db, user);

  return (
    scope.all ||
    scope.studentIds.includes(id)
  );
}

export async function scopeAllowsTeacher(
  db,
  user,
  teacherId
) {
  const id = Number(teacherId);

  if (!Number.isInteger(id) || id <= 0) {
    return false;
  }

  const scope = await resolveUserScope(db, user);

  return (
    scope.all ||
    scope.teacherIds.includes(id)
  );
}

export async function scopeAllowsCircle(
  db,
  user,
  circleId
) {
  const id = Number(circleId);

  if (!Number.isInteger(id) || id <= 0) {
    return false;
  }

  const scope = await resolveUserScope(db, user);

  if (scope.all) {
    return true;
  }

  if ((scope.circleIds || []).includes(id)) {
    return true;
  }

  const circle = await db
    .prepare(`
      SELECT teacher_id
      FROM circles
      WHERE id = ?1
      LIMIT 1
    `)
    .bind(id)
    .first();

  if (!circle) {
    return false;
  }

  const teacherId = Number(circle.teacher_id);

  if (
    Number.isInteger(teacherId) &&
    scope.teacherIds.includes(teacherId)
  ) {
    return true;
  }

  if (!scope.studentIds.length) {
    return false;
  }

  const placeholders = scope.studentIds
    .map((_, index) => `?${index + 2}`)
    .join(", ");

  const enrollment = await db
    .prepare(`
      SELECT 1 AS found
      FROM circle_enrollments
      WHERE circle_id = ?1
        AND student_id IN (${placeholders})
      LIMIT 1
    `)
    .bind(id, ...scope.studentIds)
    .first();

  return !!enrollment;
}

/**
 * A session is in scope when:
 * - the user manages all data, or
 * - the user is the session teacher, or
 * - the user is the circle teacher, or
 * - the user is the session student (or a guardian of her).
 */
export async function scopeAllowsSession(
  db,
  user,
  session
) {
  if (!session) {
    return false;
  }

  const scope = await resolveUserScope(db, user);

  if (scope.all) {
    return true;
  }

  const teacherId = Number(session.teacher_id);

  if (
    Number.isInteger(teacherId) &&
    scope.teacherIds.includes(teacherId)
  ) {
    return true;
  }

  const studentId = Number(session.student_id);

  if (
    Number.isInteger(studentId) &&
    scope.studentIds.includes(studentId)
  ) {
    return true;
  }

  const circleId = Number(session.circle_id);

  if (Number.isInteger(circleId) && circleId > 0) {
    const circle = await db
      .prepare(`
        SELECT teacher_id
        FROM circles
        WHERE id = ?1
        LIMIT 1
      `)
      .bind(circleId)
      .first();

    const circleTeacher = Number(circle?.teacher_id);

    if (
      Number.isInteger(circleTeacher) &&
      scope.teacherIds.includes(circleTeacher)
    ) {
      return true;
    }
  }

  return false;
}

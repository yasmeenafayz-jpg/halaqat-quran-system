// =========================================================
// الأوَّابين — Finance helpers (Phase 4)
// Invoices, discounts, prepaid alerts, sponsor progress and
// teacher dues. Prices always come from settings and
// teacher_rates; no price constant lives in this file.
// =========================================================

async function settingNumber(db, key, fallback = 0) {
  const row = await db.prepare(`SELECT value FROM settings WHERE key = ?1 LIMIT 1`).bind(key).first();
  const value = Number(row?.value ?? fallback);
  return Number.isFinite(value) ? value : fallback;
}

async function settingPrice(db, key) {
  const row = await db.prepare(`SELECT value FROM settings WHERE key = ?1 LIMIT 1`).bind(key).first();
  const raw = String(row?.value ?? "").trim();
  if (!raw) return null;
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? value : null;
}

export function money(value) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
}

export function todayCairo() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Cairo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

export function addDays(dateText, days) {
  const base = new Date(`${dateText}T00:00:00Z`);
  base.setUTCDate(base.getUTCDate() + Number(days || 0));
  return base.toISOString().slice(0, 10);
}

export function resolvePeriod(period, dateValue, startValue, endValue) {
  const today = todayCairo();
  const safe = ["day", "month", "year"].includes(period) ? period : "month";
  const clean = String(dateValue || "").trim();
  let base = today;
  if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) base = clean;
  else if (/^\d{4}-\d{2}$/.test(clean)) base = `${clean}-01`;
  else if (/^\d{4}$/.test(clean)) base = `${clean}-01-01`;
  const year = Number(base.slice(0, 4));
  const month = Number(base.slice(5, 7));
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(startValue || "")) && /^\d{4}-\d{2}-\d{2}$/.test(String(endValue || ""))) {
    return { period: "custom", start: String(startValue), end: String(endValue), label: `${startValue} → ${endValue}` };
  }
  if (safe === "day") return { period: safe, start: base, end: base, label: base };
  if (safe === "year") {
    return { period: safe, start: `${year}-01-01`, end: `${year}-12-31`, label: String(year) };
  }
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const mm = String(month).padStart(2, "0");
  return {
    period: safe,
    start: `${year}-${mm}-01`,
    end: `${year}-${mm}-${String(lastDay).padStart(2, "0")}`,
    label: `${year}-${mm}`,
  };
}

export function csvResponse(rows, filename) {
  const cell = (value) => {
    const text = value === null || value === undefined ? "" : String(value);
    return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  const body = rows.map((row) => row.map(cell).join(",")).join("\r\n");
  return new Response(`\uFEFF${body}`, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
}

/** Creates one invoice/receipt and returns it with a sequential number. */
export async function createInvoice(db, input) {
  const amount = money(input.amount);
  const discount = money(input.discount_amount || 0);
  const net = input.net_amount !== undefined ? money(input.net_amount) : money(Math.max(0, amount - discount));
  const temp = `TMP-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  const inserted = await db
    .prepare(`
      INSERT INTO invoices (
        invoice_number, document_type, kind, student_id, student_name,
        amount, discount_amount, net_amount, paid_amount, currency, status,
        description, items_json, payment_method, proof_file_id, proof_reference,
        payment_id, wallet_transaction_id, prepaid_id, sponsorship_id,
        subscription_id, due_at, paid_at, created_by
      ) VALUES (
        ?1, ?2, ?3, ?4, ?5,
        ?6, ?7, ?8, ?9, ?10, ?11,
        ?12, ?13, ?14, ?15, ?16,
        ?17, ?18, ?19, ?20,
        ?21, ?22, ?23, ?24
      )
      RETURNING *
    `)
    .bind(
      temp,
      input.document_type || "invoice",
      input.kind || "fee",
      input.student_id || null,
      input.student_name || null,
      amount,
      discount,
      net,
      input.paid_amount !== undefined ? money(input.paid_amount) : (input.status === "paid" ? net : 0),
      input.currency || "EGP",
      input.status || "due",
      input.description || null,
      input.items_json || (input.items ? JSON.stringify(input.items) : null),
      input.payment_method || null,
      input.proof_file_id || null,
      input.proof_reference || null,
      input.payment_id || null,
      input.wallet_transaction_id || null,
      input.prepaid_id || null,
      input.sponsorship_id || null,
      input.subscription_id || null,
      input.due_at || null,
      input.paid_at || (input.status === "paid" ? new Date().toISOString() : null),
      input.created_by || null
    )
    .first();

  const number = `AW-INV-${String(inserted.id).padStart(6, "0")}`;
  return db
    .prepare(`UPDATE invoices SET invoice_number = ?2 WHERE id = ?1 RETURNING *`)
    .bind(inserted.id, number)
    .first();
}

export async function studentName(db, studentId) {
  const row = await db
    .prepare(`SELECT full_name FROM students WHERE id = ?1 LIMIT 1`)
    .bind(Number(studentId))
    .first();
  return row?.full_name || null;
}

export async function activeDiscounts(db, studentId, appliesTo = "all") {
  const today = todayCairo();
  try {
    const rows = await db
      .prepare(`
        SELECT * FROM discounts
        WHERE student_id = ?1
          AND status = 'active'
          AND (starts_on IS NULL OR starts_on = '' OR starts_on <= ?2)
          AND (ends_on IS NULL OR ends_on = '' OR ends_on >= ?2)
          AND (applies_to = 'all' OR applies_to = ?3)
        ORDER BY id
      `)
      .bind(Number(studentId), today, appliesTo)
      .all();
    return rows?.results || [];
  } catch {
    return [];
  }
}

/** Applies all active discounts to an amount. Discount never exceeds amount. */
export async function applyStudentDiscount(db, studentId, amount, appliesTo = "all") {
  const gross = money(amount);
  const discounts = await activeDiscounts(db, studentId, appliesTo);
  let discount = 0;
  for (const row of discounts) {
    const value = Number(row.value || 0);
    if (row.discount_type === "percentage") {
      discount += (gross * Math.min(100, Math.max(0, value))) / 100;
    } else {
      discount += Math.max(0, value);
    }
  }
  discount = money(Math.min(gross, discount));
  return {
    gross_amount: gross,
    discount_amount: discount,
    net_amount: money(gross - discount),
    discounts,
  };
}

export async function walletAlerts(db, studentId = null) {
  const threshold = await settingNumber(db, "fee.low_balance_threshold", 0);
  const renewalDaysRaw = await settingNumber(db, "fee.prepaid_renewal_days", 7);
  const renewalDays = Number.isFinite(renewalDaysRaw) && renewalDaysRaw >= 0 ? renewalDaysRaw : 7;
  const today = todayCairo();
  const cutoff = addDays(today, renewalDays);

  const scoped = Number.isInteger(Number(studentId)) && Number(studentId) > 0;
  const filterStudent = scoped ? Number(studentId) : null;
  const walletSql = scoped
    ? `SELECT sw.student_id, sw.balance, sw.currency, s.full_name AS student_name
       FROM student_wallets sw INNER JOIN students s ON s.id = sw.student_id
       WHERE sw.student_id = ?1 AND sw.balance < ?2`
    : `SELECT sw.student_id, sw.balance, sw.currency, s.full_name AS student_name
       FROM student_wallets sw INNER JOIN students s ON s.id = sw.student_id
       WHERE sw.balance < ?1`;
  const lowRows = threshold > 0
    ? await db.prepare(walletSql).bind(...(scoped ? [filterStudent, threshold] : [threshold])).all()
    : { results: [] };

  const prepaidSql = scoped
    ? `SELECT ps.*, s.full_name AS student_name FROM prepaid_subscriptions ps
       INNER JOIN students s ON s.id = ps.student_id
       WHERE ps.student_id = ?1 AND ps.status = 'active'`
    : `SELECT ps.*, s.full_name AS student_name FROM prepaid_subscriptions ps
       INNER JOIN students s ON s.id = ps.student_id
       WHERE ps.status = 'active'`;
  const plans = await db.prepare(prepaidSql).bind(...(scoped ? [filterStudent] : [])).all();

  const prepaidLow = [];
  const prepaidRenewal = [];
  for (const plan of plans?.results || []) {
    const remaining = Number(plan.remaining_amount || 0);
    if (threshold > 0 && remaining <= threshold) {
      prepaidLow.push({ ...plan, alert_type: "prepaid_low_balance" });
    }
    if (plan.ends_on && plan.ends_on <= cutoff) {
      prepaidRenewal.push({ ...plan, alert_type: "prepaid_renewal_due", days_left: Math.ceil((new Date(`${plan.ends_on}T00:00:00Z`) - new Date(`${today}T00:00:00Z`)) / 86400000) });
    }
  }

  return {
    low_balance_threshold: threshold,
    renewal_days: renewalDays,
    today,
    low_balance: lowRows?.results || [],
    prepaid_low: prepaidLow,
    prepaid_renewal: prepaidRenewal,
  };
}

export async function studentProgressForSponsor(db, studentId) {
  const student = await db
    .prepare(`SELECT id, full_name, student_code, status FROM students WHERE id = ?1 LIMIT 1`)
    .bind(Number(studentId))
    .first();
  if (!student) return null;

  const attendance = await db
    .prepare(`
      SELECT COUNT(*) AS total,
             SUM(CASE WHEN status = 'present' THEN 1 ELSE 0 END) AS present,
             SUM(CASE WHEN status = 'absent' THEN 1 ELSE 0 END) AS absent
      FROM attendance WHERE student_id = ?1
    `)
    .bind(studentId)
    .first();

  const recitations = await db
    .prepare(`
      SELECT COUNT(*) AS total,
             COALESCE(AVG(grade), 0) AS avg_grade
      FROM recitation_records WHERE student_id = ?1
    `)
    .bind(studentId)
    .first();

  const exams = await db
    .prepare(`
      SELECT COUNT(*) AS total,
             COALESCE(AVG(percentage), 0) AS avg_percentage
      FROM tests WHERE student_id = ?1
    `)
    .bind(studentId)
    .first();

  const curriculum = await db
    .prepare(`
      SELECT COUNT(*) AS completed_items
      FROM curriculum_progress WHERE student_id = ?1 AND status = 'completed'
    `)
    .bind(studentId)
    .first();

  return {
    student: {
      id: student.id,
      full_name: student.full_name,
      student_code: student.student_code,
      status: student.status,
    },
    progress: {
      attendance_total: Number(attendance?.total || 0),
      attendance_present: Number(attendance?.present || 0),
      attendance_absent: Number(attendance?.absent || 0),
      attendance_percent: Number(attendance?.total || 0)
        ? Math.round((Number(attendance.present || 0) / Number(attendance.total)) * 100)
        : null,
      recitations_count: Number(recitations?.total || 0),
      recitation_average: Number(recitations?.total || 0)
        ? Math.round(Number(recitations.avg_grade || 0) * 10) / 10
        : null,
      exams_count: Number(exams?.total || 0),
      exam_average: Number(exams?.total || 0)
        ? Math.round(Number(exams.avg_percentage || 0) * 10) / 10
        : null,
      curriculum_completed_items: Number(curriculum?.completed_items || 0),
    },
  };
}

export async function teacherDues(db, start, end) {
  const rows = await db
    .prepare(`
      SELECT s.id, s.teacher_id, s.start_time, s.end_time,
             t.full_name AS teacher_name,
             tr.hour_rate,
             tr.share_percent
      FROM sessions s
      INNER JOIN teachers t ON t.id = s.teacher_id
      LEFT JOIN teacher_rates tr ON tr.teacher_id = s.teacher_id
      WHERE s.status = 'completed'
        AND s.teacher_id IS NOT NULL
        AND s.session_date >= ?1
        AND s.session_date <= ?2
    `)
    .bind(start, end)
    .all();

  const fallbackRate = await settingPrice(db, "fee.individual_hour");
  const minutesOf = (startTime, endTime) => {
    const parse = (v) => {
      const m = /^(\d{1,2}):(\d{2})/.exec(String(v || ""));
      return m ? Number(m[1]) * 60 + Number(m[2]) : null;
    };
    const a = parse(startTime);
    const b = parse(endTime);
    return a !== null && b !== null && b > a ? b - a : 0;
  };

  const map = new Map();
  for (const row of rows?.results || []) {
    const key = Number(row.teacher_id);
    if (!map.has(key)) {
      map.set(key, {
        teacher_id: key,
        teacher_name: row.teacher_name,
        sessions: 0,
        minutes: 0,
        gross_total: 0,
        share_percent: Number(row.share_percent ?? 100),
        dues_total: 0,
        price_missing: 0,
      });
    }
    const entry = map.get(key);
    const minutes = minutesOf(row.start_time, row.end_time);
    const rate = Number(row.hour_rate) > 0 ? Number(row.hour_rate) : fallbackRate;
    entry.sessions += 1;
    entry.minutes += minutes;
    if (rate === null || rate === undefined) {
      entry.price_missing += 1;
      continue;
    }
    const gross = (rate * minutes) / 60;
    const share = entry.share_percent > 0 ? entry.share_percent : 100;
    entry.gross_total += gross;
    entry.dues_total += (gross * share) / 100;
  }

  return Array.from(map.values()).map((row) => ({
    ...row,
    gross_total: money(row.gross_total),
    dues_total: money(row.dues_total),
  }));
}

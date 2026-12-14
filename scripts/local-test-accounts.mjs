// Local test accounts for Al-Awwabeen.
//
// Prints SQL for the LOCAL D1 database only.
// Do not run this against production.
//
// Usage:
//   node scripts/local-test-accounts.mjs > /tmp/test-accounts.sql
//   npx wrangler d1 execute alawabin-db --local --file /tmp/test-accounts.sql
//
// Accounts:
//   owner   01022220000 / Owner12345
//   sponsor 01033330001 / Sponsor12345
//   sponsor 01033330002 / Sponsor12345

import crypto from "node:crypto";

function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = crypto.pbkdf2Sync(password, salt, 100000, 32, "sha256");

  const base64Url = (buffer) =>
    buffer
      .toString("base64")
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");

  return `pbkdf2-sha256$100000$${base64Url(salt)}$${base64Url(key)}`;
}

const accounts = [
  { phone: "01022220000", name: "مالكة اختبار محلي", role: "owner", password: "Owner12345" },
  { phone: "01033330001", name: "كافلة أولى اختبار", role: "sponsor", password: "Sponsor12345" },
  { phone: "01033330002", name: "كافلة ثانية اختبار", role: "sponsor", password: "Sponsor12345" },
];

const lines = [
  "PRAGMA foreign_keys = OFF;",
  "",
  "-- The legacy users.role column has no owner/sponsor value.",
  "-- The active role comes from user_roles.",
];

for (const account of accounts) {
  const baseRole = account.role === "owner" ? "admin" : "guardian";

  lines.push(
    `INSERT OR IGNORE INTO users (role, full_name, phone, password_hash, status) ` +
      `VALUES ('${baseRole}', '${account.name}', '${account.phone}', '${hashPassword(account.password)}', 'active');`
  );
  lines.push(
    `INSERT OR IGNORE INTO user_roles (user_id, role, enabled) ` +
      `SELECT id, '${account.role}', 1 FROM users WHERE phone = '${account.phone}';`
  );
}

lines.push(
  "",
  "-- Test sponsorships so each sponsor can only see her own rows.",
  `INSERT OR IGNORE INTO sponsorships (id, sponsor_user_id, sponsor_name, title, scope_type, allocated_seats, allocated_months, total_amount, remaining_amount, currency, start_date, end_date, status)
SELECT 9001, id, 'كافلة أولى اختبار', 'كفالة اختبار أولى', 'student', 1, 1, 1000, 1000, 'EGP', date('now'), date('now', '+1 year'), 'active' FROM users WHERE phone = '01033330001';`,
  `INSERT OR IGNORE INTO sponsorships (id, sponsor_user_id, sponsor_name, title, scope_type, allocated_seats, allocated_months, total_amount, remaining_amount, currency, start_date, end_date, status)
SELECT 9002, id, 'كافلة ثانية اختبار', 'كفالة اختبار ثانية', 'student', 1, 1, 2000, 2000, 'EGP', date('now'), date('now', '+1 year'), 'active' FROM users WHERE phone = '01033330002';`,
  "INSERT OR IGNORE INTO sponsorship_beneficiaries (sponsorship_id, student_id, allocated_months, allocated_amount, status) VALUES (9001, 1, 1, 1000, 'active');",
  "INSERT OR IGNORE INTO sponsorship_beneficiaries (sponsorship_id, student_id, allocated_months, allocated_amount, status) VALUES (9002, 2, 1, 2000, 'active');",
  "",
  "PRAGMA foreign_keys = ON;"
);

console.log(lines.join("\n"));

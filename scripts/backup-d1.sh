#!/usr/bin/env bash
# نسخة احتياطية من قاعدة بيانات الأكاديمية على Cloudflare D1.
# الاستخدام (بعد موافقة صاحبة المشروع فقط):
#   ./scripts/backup-d1.sh
#
# لا تحذف هذه الأداة شيئًا. تقرأ القاعدة فقط وتكتب ملف SQL محليًا.
# لا تُشغَّل تلقائيًا من أي نشر. تحتاج صلاحية wrangler على الحساب.

set -euo pipefail

DB_NAME="${D1_DATABASE:-alawabin-db}"
OUT_DIR="${BACKUP_DIR:-backups}"
STAMP="$(date +%Y-%m-%d_%H-%M)"
OUT_FILE="${OUT_DIR}/backup-${STAMP}.sql"

mkdir -p "$OUT_DIR"

if [ -e "$OUT_FILE" ]; then
  echo "الملف موجود بالفعل: $OUT_FILE" >&2
  exit 1
fi

echo "أخذ نسخة احتياطية من قاعدة $DB_NAME (إنتاج) إلى $OUT_FILE ..."
npx wrangler d1 export "$DB_NAME" --remote --output "$OUT_FILE"

if [ ! -s "$OUT_FILE" ]; then
  echo "فشل النسخ: الملف فارغ." >&2
  exit 1
fi

echo "تمّت النسخة الاحتياطية:"
echo "  الملف: $OUT_FILE"
echo "  الحجم: $(du -h "$OUT_FILE" | cut -f1)"
echo
echo "احفظي هذا الملف خارج الخادم قبل تطبيق أي Migration."

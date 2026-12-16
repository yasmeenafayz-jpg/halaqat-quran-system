# قائمة النشر — أوامر جاهزة للنسخ

هذه الصفحة للنسخ واللصق. لا تُنفَّذ أي خطوة منها دون موافقة صريحة من
مالكة الأكاديمية.

## 0) تحقق سريع قبل البدء

```bash
git status --short
git log --oneline -1
npx wrangler d1 migrations list alawabin-db --remote
```

المتوقع: شجرة نظيفة، وآخر التزام هو التزام هذه الجولة، وقائمة
Migrations تُظهر 054–065 بصفتها غير مطبقة.

## 1) نسخة احتياطية (قراءة فقط)

```bash
./scripts/backup-d1.sh
ls -lh backups/
```

احفظي الملف خارج الخادم. لا تُكملي إن كان الملف فارغًا.

## 2) تطبيق Migration 054 ثم 055 ثم 056 ثم 057 ثم 058 ثم 059 ثم 060 ثم 061 ثم 062 ثم 063 ثم 064 ثم 065

```bash
npx wrangler d1 migrations apply alawabin-db --remote
```

- **054**: حقول طلب الالتحاق وجدول رموز استعادة كلمة المرور.
- **055**: صلاحيات المالكة والكافلة، ونسخ الدور القديم إلى `user_roles`.
  لا تمسّ `users` ولا الجلسات ولا الطالبات.
- **056**: جداول سلسلة الإنجاز والشارات، وثلاثة أعمدة جديدة
  لمسار الالتحاق والرسوم والجدول المطلوبين. جداول جديدة فقط.
- **057**: المحفظة والأسعار والاشتراك المقدم والإحالات والبديلة
  والسرد الأسبوعي، وأعمدة التسميع والالتحاق الجديدة. جداول وأعمدة
  جديدة فقط، ولا تلمس بيانات قائمة. جدول الشهادات موجود مسبقًا
  ويُستخدم كما هو.
- **058**: جدول تقييم الطالبات وأولياء الأمور للمعلمة. جدول جديد فقط.
- **059**: جدول `price_history` لتسجيل كل تغيير في الأسعار (من عدّل، ومتى،
  والقيمة القديمة والجديدة). جدول جديد فقط، ولا يلمس أي بيانات قائمة.
- **060**: عمود `active_role` في `auth_sessions` مع فهرس، لتعدد الأدوار
  والانتقال بينها في الجلسة نفسها. عمود جديد فقط، لا يعدل بيانات قائمة.
- **061**: أعمدة إضافية فقط لطلبات الالتحاق (الانتظار والتجريبية والمصدر)،
  والطالبات (الحفظ والمستوى وصفة ولي الأمر)، والمعلمات (الرواية والإجازة)،
  وأعمدة الحلقات الموسعة (`extended_type` و`lifecycle_status`) بدون حذف بيانات،
  وجداول `student_circle_transfers` و`upload_files` وفهارس. الرفع محلي افتراضيًا؛
  للتحويل إلى R2 أنشئي Bucket واربطي `UPLOADS` ثم اجعلي إعداد
  `storage.provider = r2`.
- **062**: جداول وأعمدة إضافية فقط لمرحلة التسميع والحضور والاختبارات والمناهج:
  `recitation_records`، وأعمدة `guardian_notified_at` و`action_taken` و`action_by`
  و`action_at` في `attendance_warnings`، وأعمدة الاختبارات في `tests`
  (`circle_id`، `curriculum_id`، `part_label`، `duration_minutes`،
  `passing_percentage`، `status`، `graded_by`، `graded_at`، `updated_at`)
  وجدول `test_questions`، وجداول `curricula` و`curriculum_items`
  و`curriculum_progress` و`curriculum_certificates` و`library_materials`.
  لا حذف ولا تعديل لبيانات قائمة.
- **063**: جداول وأعمدة إضافية فقط للمرحلة المالية: `invoices` و`discounts` و`sponsorship_renewals`، وأعمدة الرصيد قبل/بعد وطريقة الدفع والإثبات والفاتورة في `wallet_transactions`، وأعمدة الاشتراك المقدم (`coverage_type`، `curriculum_id`، `remaining_amount`، التنبيهات، الدفع والإثبات والفاتورة)، وأعمدة الكفالة والإحالة. لا حذف بيانات.
- **064**: دور المشرفة: `supervisor_assignments` (إسناد مشرفة ↔ حلقة/معلمة) و`supervisor_notices` و`teacher_attendance`، وأعمدة رفع العذر للإدارة (`escalated_by`، `escalated_at`، `escalation_note`). إضافي فقط.
- **065**: حصر صلاحيات `supervisor` في `role_permissions` على القراءة المتابعة والإشعارات فقط، وإزالة أي صلاحية مالية أو أسعار أو إعدادات أو إدارة أدوار أو حذف (يستبدل صفوف دور المشرفة القديمة فقط ولا يمس أدوارًا أخرى).

إن ظهر خطأ: توقّفي، لا تعيدي المحاولة، وأرسلي نص الخطأ.

## 3) تأكيد أن الجداول الجديدة موجودة

```bash
npx wrangler d1 execute alawabin-db --remote \
  --command "SELECT name FROM sqlite_master WHERE name IN ('password_reset_codes','user_roles','role_permissions','daily_activity_logs','student_streaks','student_streak_badges','student_wallets','wallet_transactions','referral_codes','weekly_recitations','teacher_feedback','price_history','student_circle_transfers','upload_files')"

npx wrangler d1 execute alawabin-db --remote \
  --command "SELECT name FROM pragma_table_info('auth_sessions') WHERE name = 'active_role'"

npx wrangler d1 execute alawabin-db --remote \
  --command "SELECT name FROM pragma_table_info('students') WHERE name IN ('memorized_juz','quran_level','guardian_relationship')"

npx wrangler d1 execute alawabin-db --remote \
  --command "SELECT name FROM pragma_table_info('circles') WHERE name IN ('extended_type','lifecycle_status')"

npx wrangler d1 execute alawabin-db --remote \
  --command "SELECT name FROM sqlite_master WHERE name IN ('recitation_records','test_questions','curricula','curriculum_items','curriculum_progress','curriculum_certificates','library_materials')"

npx wrangler d1 execute alawabin-db --remote \
  --command "SELECT name FROM pragma_table_info('attendance_warnings') WHERE name IN ('guardian_notified_at','action_taken','action_by','action_at')"
```

## 4) بناء الواجهة ثم النشر

```bash
npm ci
npm run build
npx wrangler pages deploy dist --project-name alawabin
```

## 5) إضافة أدوار المالكة والكافلة على الإنتاج (بعد إنشاء الحسابات)

```sql
INSERT OR IGNORE INTO user_roles (user_id, role, enabled)
SELECT id, 'owner', 1 FROM users WHERE phone = 'رقم هاتف المالكة';

INSERT OR IGNORE INTO user_roles (user_id, role, enabled)
SELECT id, 'sponsor', 1 FROM users WHERE phone = 'رقم هاتف الكافلة';
```

## 6) فحص بعد النشر

1. الصفحة الرئيسية على الهاتف.
1. نموذج طلب الالتحاق يعرض حقل «كيف عرفتِ عن الأكاديمية؟»، وقائمة الانتظار والتجريبية في لوحة الإدارة.
2. دخول الإدارة → اللوحة تعرض الأعداد الحقيقية.
3. الإيرادات والمصروفات + سجل العمليات.
4. حساب كافلة → كفالتها فقط.
5. طلب التحاق جديد → يظهر في مراجعة الالتحاق.
6. الإشعارات تظهر لحساب الكافلة.
7. «مساعد المعلمة» يعرض الحلقة والطالبات.
8. «غرفة الحلقة»: المعلمة تفتح، والطالبة تدخل، ويظهر الصوت والصورة.
9. «سلسلة الإنجاز» تعرض مهام اليوم.
10. تقرير المالية وتصدير CSV.
11. «الجداول»: المالكة/الإدارة ترى جدول المعلمات اليومي وجدول الإدارة والجدول الأسبوعي للحلقات.
12. حساب معلمة: ترى جدولها اليومي فقط والجدول الأسبوعي لحلقاتها.
13. حساب كافلة: ترى لوحة الكفالة وتقرير المكفولة دون بيانات خاصة (الهاتف/المالية/الملاحظات).
14. حساب متعدد الأدوار (إن وُجد): أزرار تبديل الدور تعمل وتحدّث الصلاحيات والصفحات.

## 7) للرجوع عند الحاجة

النسخة الاحتياطية ملف SQL. استرجاعها قرار منفصل ويحتاج مراجعة،
ولا يُنفَّذ تلقائيًا.

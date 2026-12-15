# CLAUDE.md — أكاديمية الأوَّابين

دليل العمل داخل هذا المستودع. اقرأه قبل أي تعديل.

## ما هو المشروع

نظام إدارة أكاديمية قرآن: طلبات التحاق، طالبات، معلمات، حلقات،
جداول، حضور، حفظ ومراجعة، اختبارات، مدفوعات، كفالات، تقارير،
إشعارات، مستندات، إعدادات، وسجل عمليات.

- المستودع: `yasmeenafayz-jpg/halaqat-quran-system`
- الفرع الأساسي: `main` (لا تعدّل عليه مباشرة)
- الإنتاج: Cloudflare Pages + Functions + D1
- الواجهة: Vite + JavaScript بدون إطار عمل، RTL، Mobile First، PWA

## البنية

```
index.html            صفحة التطبيق
src/main.js            نقطة البداية
src/app.js             التطبيق كامل (واجهة + لوحات + وحدات)
src/styles/app.css     التنسيق الأساسي
src/styles/public.css  هوية الصفحات العامة واللوحات
functions/api/*.js     Cloudflare Functions (كل ملف = واجهة API)
functions/api/_auth.js المصادقة والصلاحيات والتدقيق
functions/api/_scope.js نطاق البيانات حسب الدور
functions/api/teacher-assistant.js مساعد المعلمة
functions/api/circle-room.js       فصل الحلقة (Jitsi + حضور تلقائي)
functions/api/streak.js            السلسلة والشارات وأوجه القصور
functions/api/wallet.js            المحفظة والاشتراك المقدم والأسعار وسجل تغيير الأسعار
functions/api/_billing.js          حركة الرصيد وخصم الحصة الفردية بالوقت
functions/api/referrals.js         أكواد الإحالة والخصومات
functions/api/certificates.js      الشهادات والتحقق العلني
functions/api/reports.js           تقرير الطالبة وتقرير المعلمات ولوحة الإدارة
functions/api/buddy-recitation.js  التسميع اليومي مع الرفيقة والبديلة والتنبيهات
functions/api/recitations.js        سجل التسميع الكامل وتقارير الفترات الست
functions/api/attendance-warnings.js تنبيهات 3 غيابات غير معذورة
functions/api/_attendance-warnings.js إعادة حساب التنبيهات بتوقيت Africa/Cairo
functions/api/_cairo.js            تواريخ وأشهر القاهرة
functions/api/exams.js             الاختبارات والأسئلة من البنك/الحرة والدرجات
functions/api/curriculum.js        المناهج المرتبة والتقدم والشهادة والمكتبة
functions/api/weekly-recitation.js السرد الأسبوعي
functions/api/timetable.js         الجداول: المعلمة اليومي، جدول الإدارة، والأسبوعي للحلقات
functions/api/_storage.js          طبقة التخزين المشتركة للرفع (محلي افتراضيًا، R2-ready)
functions/api/uploads.js           رفع المستندات وتحميلها وقائمة الملفات
functions/api/guardians.js         ملف ولي الأمر وربط الأبناء بحساب واحد
functions/api/transfers.js         النقل الموحد بين الحلقات مع السجل والتحقق
migrations/*.sql       مخطط D1 (62 ملفًا حتى الآن؛ 054–062 غير مطبقة على الإنتاج)
scripts/api-smoke.mjs  اختبار API محلي
scripts/phase1-smoke.mjs اختبار المرحلة الأولى (الأدوار المتعددة والجداول وتقرير الكافلة)
scripts/phase2-smoke.mjs اختبار المرحلة الثانية (القبول والانتظار والتجريبية والملفات والحلقات والنقل والرفع)
scripts/phase3-smoke.mjs اختبار المرحلة الثالثة (التسميع والرفيقة والأعذار والتنبيهات والاختبارات والمناهج والمكتبة)
docs/MASTER_GAPS.md    خريطة الفجوات للأقسام الـ23 في المواصفات
docs/                  القرارات والحالة وتعليمات النشر
```

## الأوامر

```bash
npm ci                                   # تثبيت الاعتماديات
node --check src/app.js                  # فحص صياغة الواجهة
npm run build                            # بناء dist
npx wrangler pages dev dist --port 8790 --ip 127.0.0.1   # API محلي
npm run dev -- --port 3000 --host 0.0.0.0                # واجهة مع proxy
npx wrangler d1 migrations apply alawabin-db --local      # D1 محلية
node scripts/api-smoke.mjs                                # اختبار API الأساسي
node scripts/api-modules-smoke.mjs                        # اختبار الوحدات التسع
node scripts/phase1-smoke.mjs                              # اختبار المرحلة الأولى (يحتاج تجهيز بيانات محلية مؤقتة)
node scripts/phase2-smoke.mjs                              # اختبار المرحلة الثانية (ينشئ وينظف بياناته المحلية)
node scripts/phase3-smoke.mjs                              # اختبار المرحلة الثالثة (ينشئ وينظف بياناته المحلية)
./scripts/backup-d1.sh                                    # نسخة احتياطية (بموافقة فقط)
```

لا تشغّل `wrangler d1 migrations apply --remote` ولا `wrangler pages deploy`
دون موافقة صريحة من مالكة الأكاديمية.

## الأدوار الستة

| الدور | المصدر |
|---|---|
| `student` طالبة | `user_roles` |
| `guardian` ولي أمر | `user_roles` |
| `teacher` معلمة | `user_roles` |
| `admin` إدارة | `user_roles` |
| `owner` مالكة | `user_roles` + `users.role = 'admin'` كدور أساسي قديم |
| `sponsor` كافلة | `user_roles` + `users.role = 'guardian'` كدور أساسي قديم |

- `user_roles` هو المصدر الرسمي للأدوار، ويسمح بأكثر من دور للحساب.
- العمود `users.role` عمود قديم للتوافق فقط، ولا يحتمل إلا الأدوار
  الخمسة الأساسية. لا تبنِ عليه صلاحية جديدة.
- المالكة تُعامل كإدارة كاملة في `functions/api/_auth.js`.
- الكافلة تقرأ كفالاتها فقط، ويُقيَّد كل صف بـ`sponsor_user_id` في الكود.
- `auth_sessions.active_role` (Migration 060) هو دور الجلسة الحالي؛
  `POST /api/auth?action=switch-role` يبدّله بين أدوار المستخدم المسجلة
  في `user_roles` دون حساب مكرر، و`rolesOf`/`hasPermission`/`userHasRole`
  و`isPriceAdmin` تقرأ الدور الفعلي.
- تقرير الكافلة عبر `/api/reports?type=student&student_id=` يعيد
  `privacy: sponsor_limited` للمكفولة فقط، دون الهاتف/المالية/الملاحظات.

## قواعد الأمان

1. الحماية على الخادم، وليس بإخفاء الأزرار.
2. كل قراءة تمر عبر `resolveUserScope` أو شرط ملكية صريح.
3. كل كتابة على سجل تتحقق من ملكيته (`scopeAllowsStudent`,
   `scopeAllowsTeacher`, `scopeAllowsCircle`, `scopeAllowsSession`).
4. السجل غير المسموح يعيد 404 لا 403، حتى لا يُكشف وجوده.
5. العمليات الحساسة تُسجَّل في `audit_logs` عبر `writeAudit`.
6. كلمات المرور بـPBKDF2-SHA256 (100000 دورة)، والجلسات هاش SHA-256
   في كوكي `alawabin_session` (HttpOnly, Secure, SameSite=Lax).

## قواعد التعديل

- لا تبدأ من الصفر، ولا تحذف جدولًا أو ملفًا دون مراجعة الاعتماديات.
- لا تكرر دالة أو وحدة موجودة. تحقق من `src/app.js` أولًا.
- لا بيانات وهمية لإظهار نجاح اختبار.
- لا نظام تأجير أكاديميات أو فواتير إيجار.
- كل Migration جديد: ملف جديد فقط، ولا يُطبَّق على الإنتاج دون موافقة.
- بعد كل تغيير: `node --check` + `npm run build` + اختبار API عند اللزوم.
- رفع الملفات يمر كله عبر `functions/api/_storage.js`: محلي داخل `upload_files` افتراضيًا، وللتحويل إلى R2 اضبطي إعداد `storage.provider = 'r2'` مع ربط `UPLOADS` (حد 20MB وأنواع PDF/PNG/JPG/WEBP).
- المرحلة الثالثة: التسميع من المعلمة فقط ولا رفع صوت من الطالبة (`recitations.js`)، شهر التنبيهات والأعذار بتوقيت `Africa/Cairo`، الأعذار خلال 24 ساعة من بدء الجلسة فقط، والغياب المعتمد بعذر لا يُحسب في تنبيه 3 غيابات. الاختبارات في `exams.js` والمناهج/المكتبة في `curriculum.js`، وكلاهما 403 للكافلة.
- لا تسجيل مباشر بالبريد؛ القبول عبر طلب الالتحاق ثم مراجعة الإدارة، ولا بوابة دفع.

## الاختبار المحلي

- الحسابات المحلية موجودة في D1 المحلية فقط (`scripts/local-test-accounts.mjs`).
- خادم `wrangler pages dev` يقرأ نفس D1 المحلية فقط إذا شُغّل بدون `--d1`.
- الملفات المتعددة الجمل تُنفَّذ بـ`--file`.
- لا تقتل العمليات بـ`pkill -f`؛ استخدم PID من `ss -ltnp`.

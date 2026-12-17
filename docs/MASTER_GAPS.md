# خريطة فجوات أكاديمية الأوَّابين — المرجع: `specs/alawwabin-master-brief.md`

آخر تحديث: 2026-12-17 (جولة الإغلاق والهوية البصرية الجديدة + المرحلتان الرابعة والخامسة — المركز المالي والمحفظة والاشتراك المقدم والفواتير والخصومات والإحالات والكفالات والتقارير المالية، ثم دور المشرفة السابع وإسناد الحلقات والمعلمات ولوحة الإشراف والأعذار والإشعارات والتقارير الدورية).

هذه الخريطة تغطي الأقسام الـ23 في المواصفات الرسمية. لكل بند حالة، وأسماء الملفات والجداول وواجهات API المرتبطة به. هي خريطة الطريق للمراحل التالية ولا يُحذف منها بند.

## دليل الرموز

- ✅ **موجود وشغال**: الملف والجدول والـAPI والواجهة موجودة، ومختبرة وظيفيًا (API على الأقل، والواجهة عند وجود تغيير).
- 🟡 **موجود وناقص**: أصل الوحدة يعمل، لكن بندًا فرعيًا أو ربطًا أو تجربة واجهة ناقص.
- ⛔ **معطل**: موجود لكنه لا يعمل حاليًا.
- ❌ **غير موجود**: لا يوجد له أصل في الكود أو القاعدة.

> ملاحظة: الواجهة كلها في `src/app.js` (Vite) مع `src/main.js` و`src/styles/`، والـAPI في `functions/api/*.js`، والقاعدة في `migrations/*.sql` (66 ملفًا حتى `066_security_audit_and_limits.sql` (066 محلي فقط ولم يُطبق على الإنتاج)). الاختبارات المحلية في `scripts/`. لا توجد بيانات تجريبية معروضة في الإنتاج؛ الحسابات المحلية في D1 المحلية فقط.

---

## 1) تعليمات أساسية وبنية العمل (أولًا)

**الحالة العامة: 🟡 منفّذة القواعد، مع استمرار العمل على البنود المفتوحة.**

- ✅ **1.1 عدم البدء من الصفر والحفاظ على الكود الموجود**: كل الوحدات السابقة بقيت (`functions/api/*.js`، `src/app.js`، التراحيل 001–060).
- ✅ **1.2 عدم الحذف قبل فحص الاعتماديات**: لم يُحذف ملف أو جدول أو API. توجد نسختان احتياطيتان `functions/api/_auth.backup-20260904-210303.js` و`functions/api/test-engine.backup-20260904-205006.js` غير مستوردتين، تُراجعان في مرحلة تنظيف لاحقة.
- 🟡 **1.3 عدم وجود أزرار/صفحات شكلية**: الوحدات الأساسية حقيقية. أُخفيت صفحات الكافلة غير المصرح بها من قائمة التنقل في هذه المرحلة (`navigationItems` في `src/app.js`) بعد أن كانت تظهر وتُرجع 403. يبقى تدقيق بصري نهائي لكل الأزرار في مرحلة الواجهات.
- ✅ **1.4 قاعدة بيانات مترابطة بلا بيانات تجريبية تُعرض كحقيقية**: اختبارات المرحلة الأولى على D1 المحلية فقط وتُنظّف بعدها.
- ✅ **1.5 لا Migration مدمرة ولا نشر دون موافقة**: كل تغيير جديد في ملف Migration مستقل (آخرها `065_restrict_supervisor_permissions.sql`). الإنتاج لم يُلمس، وتطبيق 054–065 عليه ينتظر موافقة المالكة الصريحة ومفتاح النشر.

---

## 2) الهوية والتصميم (ثانيًا)

**الحالة العامة: ✅ غالبًا، مع 🟡 في الرسوم وتوحيد الصفحات.**

- ✅ **2.1 عربية كاملة وRTL**: `index.html` و`src/app.js` (`dir="rtl"`) و`src/styles/app.css` و`public.css`.
- ✅ **2.2 الهوية والألوان الجديدة (أزرق #2563EB، أسود #14161A، رمادي #6B7280، خلفية #F3F4F6، لمسات بينك #F2A7B8 وموف #8E6BB1)**: طُبقت على `public.css` و`app.css` و`src/app.js` و`index.html` وmanifest، RTL كامل وMobile First.
- ✅ **2.3 Mobile First وPWA**: تنسيقات متجاوبة، `manifest` وservice worker (راجع `public/` و`index.html`).
- 🟡 **2.4 بطاقات إحصائية ورسوم بيانية وتقارير**: البطاقات والجداول موجودة، وأُضيف رسم أداء البرامج وتقريره في لوحة الإدارة، مع تحسين الهوية البصرية والبطاقات؛ مكتبة رسوم متقدمة ما زالت غير مستخدمة.
- 🟡 **2.5 بلا تكرار للصفحات والوظائف**: توجد صفحات متقاربة (`today` و`schedule` و`timetable` الجديدة)؛ الجديدة تبني على `schedule_series` و`recurring_schedules` وتوضح الفرق، ويُفضل دمجها بصريًا لاحقًا دون حذف أي API.
- ✅ **2.6 سهولة الاستخدام لغير المتخصصات**: تسميات عربية وقوائم واضحة في `src/app.js`.

---

## 3) الحسابات والأدوار والصلاحيات (ثالثًا)

**الحالة العامة: ✅ مكتملة ومختبرة في هذه المرحلة.**

المصدر: `user_roles` + `users.role` القديم للتوافق، وجلسة `auth_sessions.active_role` (Migration `060`). الملفات: `functions/api/_auth.js`، `functions/api/auth.js`، `functions/api/_scope.js`، `functions/api/_billing.js`، `functions/api/dashboard.js`، `functions/api/reports.js`، `src/app.js`. الاختبار: `scripts/phase1-smoke.mjs` (**64/64**).

- ✅ **3.1 الأدوار الستة**: الطالبة `student`، ولي الأمر `guardian`، المعلمة `teacher`، الإدارة `admin`، المالكة `owner`، الكافلة `sponsor` — في `user_roles` و`migrations/055_owner_and_sponsor_roles.sql`. المالكة تُعامل كإدارة كاملة مع الاحتفاظ بـ`active_role = owner`.
- ✅ **3.2 تعدد الأدوار في حساب واحد**: `user_roles` متعدد الصفوف لكل مستخدم، و`effectiveRoles`/`rolesOf` تقرآن الأدوار الفعلية. اختُبر حساب بدورين (طالبة + ولي أمر) ودخوله بالأدوار الاثنين.
- ✅ **3.3 الانتقال بين الأدوار دون حساب مكرر**: `POST /api/auth?action=switch-role` يتحقق أن الدور من أدوار المستخدم، يحدّث `auth_sessions.active_role`، يسجّل `role.switched` في `audit_logs`، ويعيد المستخدم. اختُبر التبديل ذهابًا وعودة ورفض دور غير مسند (403) ورفض التبديل بدون دخول (401). الواجهة: أزرار تبديل الدور في `updateUser()` و`switchRole()` في `src/app.js`.
- ✅ **3.4 صلاحية الطالبة**: ملفها وجدولها ووردها وحفظها ونتائجها وحضورها ومدفوعاتها فقط — `_scope.js` + `wallet.js` + `quran-progress.js` + `wird.js` + `timetable.js`.
- ✅ **3.5 صلاحية ولي الأمر**: أبناؤه فقط في `dashboard.js` و`reports.js` و`timetable.js` و`buddy.js`/`wird.js`؛ اختُبر أن لوحة ولي الأمر لا تُظهر إلا الابن المرتبط.
- ✅ **3.6 صلاحية المعلمة**: حلقاتها وطالباتها وتسميعها وحضورها وخططها؛ رفض الإعدادات والمالية وسجل العمليات ولوحة الإدارة وجدول الإدارة (403) واختبار الطالبة خارج حلقاتها (403/404).
- ✅ **3.7 صلاحية الإدارة**: شؤون الأكاديمية والقبول والطالبات والمعلمات والحلقات والتقارير والإعدادات والمالية.
- ✅ **3.8 صلاحية المالكة الكاملة**: اختُبرت قراءة الإعدادات والمالية وسجل العمليات ولوحة الإدارة والمكافآت والحلقات وجدول المعلمات وجدول الإدارة، وكتابة إعداد جديد (201) وتعديل الأسعار (في `price-admin-smoke`: 44/44).
- ✅ **3.9 صلاحية الكافلة المحدودة**: ترى كفالاتها ومكفوليها فقط (`sponsorships` 9001 فقط، وفتح كفالة غيرها 404)، وممنوعة من المدفوعات (403) والجدول الأسبوعي العام (403). تقرير الطالبة عبر `GET /api/reports?type=student&student_id=` يقبل الكافلة فقط للمكفولة عبر `sponsorship_beneficiaries` + `sponsorships.sponsor_user_id`، ويعيد `privacy: "sponsor_limited"` دون الهاتف/الميلاد/ولي الأمر/المالية/ملاحظات المعلمة؛ وغير المكفولة 403. الواجهة: `renderStudentReportModule` و`renderStudentReportDetail` مع إخفاء الرصيد والملاحظات والمالية.
- ✅ **3.10 فحص الصلاحيات على الخادم ورفض غير المصرح**: مصفوفة الرفض في `phase1-smoke` للأدوار الأربعة غير الإدارية على الإعدادات والمالية وسجل العمليات ولوحة الإدارة وجدول الإدارة (403)، وكلها تمر. إخفاء الصفحات في الواجهة إضافة لا بديل عن فحص الخادم.

---

## 4) التسجيل والقبول والالتحاق (رابعًا)

**الحالة العامة: 🟡 قوي؛ الفجوات في الإرسال الخارجي للإشعارات/البريد فقط، مع بقاء منع التسجيل المباشر بالبريد بقرار التصميم.**

الملفات: `functions/api/admissions.js`، `functions/api/auth.js`، `functions/api/password-reset.js`، `functions/api/documents.js`، `src/app.js`. الجداول: `admission_applications`، `admission_events`، `admission_documents`، `users`، `password_reset_tokens`، `students`. التراحيل: `039`، `054`، `056`.

- 🟡 **4.1 إنشاء حساب بالبريد وكلمة المرور**: الدخول يعمل بالهاتف أو البريد (`auth.js`)، واستعادة كلمة المرور تعمل بإصدار رمز من الإدارة؛ التسجيل العام يتم عبر طلب الالتحاق ثم تحويل المقبول إلى مستخدم، ولا توجد شاشة تسجيل مباشر بالبريد (متعمّد ومختبر: `POST /api/auth?action=register` مرفوض). الإرسال التلقائي للبريد يحتاج مزود بريد.
- ✅ **4.2 نموذج طلب التحاق متعدد الخطوات**: `renderPublicAdmission` في `src/app.js` + `POST /api/admissions` (الخطوات العامة والمراجعة).
- ✅ **4.3 الاسم وتاريخ الميلاد والهاتف والبريد**: حقول `admission_applications` و`admissions.js`.
- ✅ **4.4 سؤال «هل أنتِ أزهرية؟» والمراحل والمسارات**: مسار أزهر مع المرحلة الدراسية، أو حلقة جماعية/نظام حر (فردي/زوجي) في `admissions.js` والواجهة (`migrations/056`).
- ✅ **4.5 اختيار البرنامج التعليمي والباقات المناسبة**: `requested_package_id` + `packages`، وعرض الباقات المناسبة حسب المسار في الواجهة.
- ✅ **4.6 رفع المستندات عند الحاجة**: طبقة الرفع المشتركة `_storage.js` + `uploads.js` (محلي افتراضيًا داخل `upload_files`، وجاهزة لـR2 بمفتاح `storage.provider = r2` مع ربط `UPLOADS`، حد 20MB وأنواع PDF/PNG/JPG/WEBP). تُربط المستندات بالطالبة/المعلمة وتظهر في ملف الطالبة وشاشة المستندات، مع فحص الصلاحيات (الكافلة 403).
- ✅ **4.7 إرسال الطلب ومتابعته والحالات**: `GET /api/admissions` + متابعة علنية بالرقم المرجعي والهاتف؛ الحالات `new`، `under_review`، `accepted`، `rejected`، `waitlisted`.
- ✅ **4.8 القبول أو الرفض مع تسجيل السبب**: قرار الإدارة وسجل `admission_events` وإشعار داخلي.
- ✅ **4.9 تحويل المقبول إلى ملف طالبة دون إعادة إدخال**: `convert`/`accepted` في `admissions.js` ينشئ `students` ويربط ولي الأمر.
- ✅ **4.10 قائمة الانتظار**: حالة `waitlisted` مع سبب إلزامي وترتيب حسب تاريخ الطلب، وملاحظة توفر المقعد، وإشعار القائمة، وقبول بضغطة واحدة يقلّب الطلب إلى طالبة ويعيد ترتيب البقية (`admissions.js` + `renderAdmissionsModule`).
- 🟡 **4.11 إشعار النتيجة**: إشعار داخلي مسجل عند القبول/الرفض/موعد التجريبية/نتيجتها/إشعار الانتظار؛ الإشعار الخارجي (بريد/واتساب/SMS) غير موجود.
- ✅ **4.12 الحلقة التجريبية للمسار الفردي**: الإدارة تحدد المعلمة والموعد (`schedule-trial`، للمسار الفردي فقط)، والمعلمة المسندة تسجل النتيجة والتوصية والمستوى المقترح (`trial-result`) مع منع غير المعلمة (403)، والقبول محجوب قبل اكتمال التجريبية (409 `TRIAL_RESULT_REQUIRED`)، ثم تبني الإدارة القبول على النتيجة. صفحة `trial-sessions` + API `GET /api/admissions?scope=trial`، والجماعي/الأزهر مباشران بعد القبول.

---

## 5) إدارة الطالبات وأولياء الأمور (خامسًا)

**الحالة العامة: ✅ ملف الطالبة وولي الأمر والرفع مكتملان ومختبران؛ يبقى تصدير CSV لقوائم الطالبات (5.11).**

الملفات: `functions/api/students.js`، `functions/api/enrollments.js`، `functions/api/circles.js`، `functions/api/quran-progress.js`، `functions/api/tests.js`، `functions/api/attendance.js`، `functions/api/attendance-excuses.js`، `functions/api/payments.js`، `functions/api/wallet.js`، `functions/api/sponsorships.js`، `functions/api/documents.js`، `functions/api/certificates.js`، `functions/api/reports.js`، `src/app.js`. الجداول: `students`، `guardians`، `student_guardians`، `circle_enrollments`، `attendance`، `quran_records`، `test_results`، `wallet_transactions`، `documents`، `certificates`.

- ✅ **5.1 البيانات الشخصية والتواصل**: `students.js` GET/POST/PATCH مقيدة بالصلاحيات وتشمل الحقول الجديدة (صفة ولي الأمر، مستوى القرآن والتجويد، المحفوظ والمراجَع)؛ شاشة الإضافة/التعديل اختُبرت API، وملف الطالبة الكامل (بيانات، مستوى، حلقات وجدول، ولي أمر، كفالة، اشتراك، حالة، سجل النقل، مستندات) في صفحة واحدة للموظف والطالبة/ولي الأمر ضمن نطاقهم.
- ✅ **5.2 ولي الأمر وربط الأبناء بحسابه**: `guardians.js` + `student_guardians` + `_scope.js`؛ واجهة `guardians` تعرض ملف ولي الأمر وأبناءه، وتنشئ حساب ولي أمر وتربط أكثر من ابن/ابنة بحساب واحد (مختبر 201 و2 أبناء في نفس الحساب)، والطالبة/غير المرتبط ممنوع (403/404).
- ✅ **5.3 البرنامج والمسار والمعلمة والحلقة وتاريخ الالتحاق**: حقول `students` و`circle_enrollments` و`circles`.
- ✅ **5.4 حالة الاشتراك**: `subscriptions.js` و`wallet.js` و`billing-cycles.js`.
- ✅ **5.5 الحضور والغياب والأعذار**: `attendance.js` و`attendance-excuses.js`.
- ✅ **5.6 سجل الحفظ والمراجعة والتمكين**: `quran-progress.js` + `quran_records` (أنواع الحفظ/المراجعة/التمكين).
- ✅ **5.7 نتائج الاختبارات**: `tests.js` + `test-engine.js`.
- ✅ **5.8 التقارير الدورية**: `reports.js` (`studentReport`) + صفحة `student-report` وتصدير PDF بالطباعة.
- ✅ **5.9 المدفوعات والخصومات والكفالات**: `payments.js`، `payment-exemptions.js`، `wallet.js`، `sponsorships.js`.
- ✅ **5.10 المستندات والشهادات**: الشهادات كاملة (`certificates.js`)؛ المستندات تُرفع عبر الطبقة المشتركة وتُعرض في الملف وشاشة المستندات مع تحميل محمي (401 بلا دخول، 403 للكافلة).
- ✅ **5.11 البحث والتصفية والتعديل والتصدير وفق الصلاحيات**: `students.js` يدعم البحث والتصفية، وأُضيف تصدير CSV لقائمة الطالبات مع مراعاة الصلاحيات والتدقيق.

---

## 6) إدارة المعلمات (سادسًا)

**الحالة العامة: 🟡 جيدة؛ اكتمل ملف المؤهلات والرواية والإجازة والجدول والإجازات، ويبقى ربط البرامج والتقييم المعتمد.**

الملفات: `functions/api/teachers.js`، `functions/api/teacher-leaves.js`، `functions/api/teacher-assistant.js`، `functions/api/reports.js` (`teacher` report)، `functions/api/wallet.js` (سعر المعلمة)، `src/app.js`. الجداول: `teachers`، `teacher_leave_requests`، `teacher_rates`، `circles`، `schedule_series`.

- ✅ **6.1 ملفات المعلمات والبيانات والتواصل**: `teachers.js` GET/POST/PATCH + شاشة المعلمات؛ الإضافة والتعديل (المؤهل، الرواية، الإجازة، التخصص، الخبرة) اختُبرتا API (201/200)، وملف المعلمة يعرض الحلقات والمواعيد والإجازات، والمعلمة تقرأ ملفها فقط (403 لغيره).
- ✅ **6.2 المؤهلات والخبرات والإجازات**: حقول المؤهلات والخبرة + `riwaya` و`ijaza` (061) في `teachers` وواجهة الإضافة/التعديل، و`teacher_leave_requests` دورة الطلب والاعتماد، وتظهر في ملف المعلمة.
- 🟡 **6.3 التخصصات والبرامج التي تدرسها**: التخصصات نصية؛ لا ربط تفصيلي بين المعلمة والبرامج/المواد.
- ✅ **6.4 إسناد الحلقات والطالبات**: `circles.teacher_id` و`circle_enrollments`.
- ✅ **6.5 الجداول والمواعيد**: `schedule-center.js` + `schedule-series.js` + `timetable.js` الجديد (جدول يومي للمعلمة وأسبوعي للحلقات).
- ✅ **6.6 متابعة الأداء والتقارير**: `reports.js?type=teacher` + `teacher-assistant.js` (الطالبات، الحلقات، الالتزام، الجودة، السردات).
- ✅ **6.7 المستحقات المالية**: `teacher_rates` و`wallet.js` و`_billing.js` وتقرير المعلمات (مستحقات).
- 🟡 **6.8 سجل المهام والتعديلات**: التعديلات الحساسة في `audit_logs`؛ سجل مهام مستقل للمعلمة غير موجود.
- 🟡 **6.9 تقييم الأداء وفق معايير واضحة**: مؤشرات في تقرير المعلمات؛ نموذج تقييم معتمد بدرجات ومعايير غير موجود.

---

## 7) الحلقات والبرامج (سابعًا)

**الحالة العامة: ✅ الأنواع الخمسة وإدارة الحلقة والنقل الموحد مكتملة ومختبرة.**

الملفات: `functions/api/circles.js`، `functions/api/enrollments.js`، `functions/api/schedule-series.js`، `functions/api/schedule-generate.js`، `functions/api/timetable.js`، `functions/api/packages.js`، `functions/api/individual-session-offerings.js`، `src/app.js`. الجداول: `circles`، `circle_enrollments`، `schedule_series`، `recurring_schedules`، `packages`، `individual_session_offerings`.

- ✅ **7.1 الأنواع**: فردية، جماعية، زوجية (سعة افتراضية 2)، أزهرية، مكثفة — في `circles.js` والواجهة (`renderCirclesModule` و`openCircleEditForm`) مع توافق الباقات، والتجريبية تُدار عبر الحلقة التجريبية للمسار الفردي في `admissions.js`.
- ✅ **7.2 بيانات الحلقة**: الاسم والنوع والمعلمة والطالبات والعدد المسموح (`circles.capacity` + `_circle-capacity.js`) في `circles.js`.
- ✅ **7.3 الجدول الأسبوعي ومواعيد البداية والنهاية**: `schedule_series` (`weekdays_json` 0=الأحد..6=السبت، `start_date`، `end_date`، `start_time`، `end_time`) + `recurring_schedules`؛ الجدول الأسبوعي الجديد `GET /api/timetable?type=weekly` يعرض كل حلقة بمعلمتها وطالباتها ومواعيدها في أيام الأسبوع، ويعلّم الحلقات التي بلا مواعيد (`missing_schedule`).
- ✅ **7.4 البرنامج والمستوى والرسوم والاشتراك**: `level_name`/`path_name`/`package_id` وربط الباقات والأسعار اليدوية.
- ✅ **7.5 الحالة وتقارير الحضور والإنجاز**: حالات الحلقة مفتوحة/مكتملة (سعة)/مكتملة/مغلقة/مغلقة مؤقتًا/مؤرشفة مع إدارة كاملة (تعديل الاسم والنوع والباقة والمعلمة والسعة والحالة، وعرض الطالبات والمواعيد)؛ `attendance.js` + `reports.js` + `teacher-assistant.js`.
- ✅ **7.6 نقل الطالبة بين الحلقات مع حفظ السجل السابق**: `functions/api/transfers.js` + `student_circle_transfers` (061) + نموذج النقل في ملف الطالبة: عملية موحّدة بسبب وتاريخ إلزاميين، تنقل التسجيل والاشتراك وتحدّث حالة الحلقتين، وتمنع التكرار في نفس التاريخ (409 `DUPLICATE_TRANSFER`) والتعارض في المواعيد (409 `SCHEDULE_CONFLICT`) وامتلاء الهدف (409 `TARGET_CIRCLE_FULL`)، وتظهر في ملف الطالبة وتقريرها، والإدارة/المالكة فقط (403 للباقي).

---

## 8) القرآن والتسميع والمتابعة (ثامنًا)

**الحالة العامة: ✅ سجل التسميع الكامل وتقارير الفترات الست وتسميع الرفيقة والبديلة مكتملة ومختبرة.**

الملفات: `functions/api/recitations.js` (جديد)، `functions/api/_cairo.js` (جديد)، `functions/api/quran-progress.js`، `functions/api/wird.js`، `functions/api/learning-plan.js`، `functions/api/buddy-recitation.js` (مع `buddy_substitute_requests` من 057 و`buddy_daily_followups` من 021)، `functions/api/weekly-recitation.js`، `functions/api/buddy.js`، `functions/api/quran-annotations.js`، `functions/api/quran-resources.js`، `functions/api/streak.js`، `functions/api/reports.js`، `functions/api/students.js`. الجداول: `recitation_records` (062)، `quran_records`، `daily_wirds`، `learning_plans`، `buddy_daily_followups`، `buddy_pairs`، `buddy_substitute_requests`، `weekly_recitations`، `student_streaks`، `quran_annotations`.

- ✅ **8.1 الحفظ الجديد والمراجعة والتمكين**: `quran-progress.js` + `quran_records` (أنواع النشاط).
- ✅ **8.2 التسميع التراكمي**: `wird.js` + `learning-plan.js` + `buddy-recitation.js` + `weekly-recitation.js`، وتسميع الرفيقة يسجل تم/لم يتم + ملاحظة، وتعتمده المعلمة فيدخل نشاطه في `daily_activity_logs` وسلسلة الإنجاز، وغياب الرفيقة يظهر تنبيهًا للمعلمة مع طلب «أطلب رفيقة» بديلة لليوم فقط من نفس الحلقة وعودة الأصلية تلقائيًا في اليوم التالي.
- ✅ **8.3 الورد اليومي**: `daily_wirds` و`wird.js` و`streak.js`.
- ✅ **8.4 الخطط الأسبوعية والشهرية**: `learning-plan.js` + `migrations/052_learning_plan_and_entitlements.sql`.
- 🟡 **8.5 متابعة الختمات**: تتبع الحفظ والأجزاء والسور موجود في `quran-progress.js` والتقارير؛ لا وحدة «ختمة» مستقلة بعدد الختمات وتواريخها.
- ✅ **8.6 حقول جلسة التسميع الكاملة**: `recitations.js` + `recitation_records` (062): النوع (ورد يومي/سرد أسبوعي/سورة مكتملة/مراجعة)، المقدار من/إلى وصفحات مصحف المدينة، الحفظ والمراجعة والتمكين، نوع الخطأ وعدده وموضعه، الدرجة، ملاحظة المعلمة، والتاريخ. التسجيل من المعلمة فقط (الطالبة 403، ولا رفع صوت)، وسجل كامل لكل طالبة بفلترة بالنوع والفترة، ويظهر في ملف الطالبة وتقريرها.
- ✅ **8.7 سجل زمني متكامل لمستوى الطالبة**: `recitation_records` + `quran_records` + `reports.js` + `streak.js`.
- ✅ **8.8 التقارير: يومي/أسبوعي/شهري/تراكمي/موسمي/سنوي**: `GET /api/recitations?action=report` يعيد الفترات الست (يومي/أسبوعي/شهري/ربع/نصف/سنوي) محسوبة بتوقيت `Africa/Cairo` مع عدد التسميعات والمتوسطات والأخطاء، إضافة إلى تقارير الطالبة والسرد والسلسلة.
- ✅ **8.9 عدم مطالبة الطالبة بتسجيل صوتها**: التسميع وتقييمه من المعلمة أو الرفيقة (`recitations.js`، `wird.js`، `buddy-recitation.js`)؛ لا يوجد أي حقل أو نموذج لرفع صوت من الطالبة.

---

## 9) الحضور والغياب والاعتذارات (تاسعًا)

**الحالة العامة: ✅ معظمه مكتمل؛ 🟡 حضور المعلمات المستقلة ورفع مستندات الأعذار.**

الملفات: `functions/api/attendance.js`، `functions/api/attendance-excuses.js`، `functions/api/attendance-warnings.js`، `functions/api/_attendance-warnings.js`، `functions/api/_cairo.js`، `functions/api/teacher-leaves.js`، `functions/api/sessions.js`، `functions/api/circle-room.js`، `src/app.js`. الجداول: `attendance`، `attendance_excuses`، `attendance_warnings`، `teacher_leave_requests`، `sessions`.

- ✅ **9.1 حضور وغياب الطالبات**: `attendance.js` والربط بالجلسة والحلقة والطالبة، والحماية على الخادم.
- ✅ **9.2 حضور المعلمات**: سجل `teacher_attendance` (Migration 064) وتسجيل حضور المعلمات من لوحة المشرفة عبر `/api/supervisor` مع اختبار `supervisor-smoke`.
- ✅ **9.3 الربط بالحلقة والجدول**: `session_id` + `circle_id` + `schedule_series`/`sessions`.
- 🟡 **9.4 الاعتذارات والاستئذانات مع إرفاق مستند وسبب**: `attendance-excuses.js` يسجل السبب والدورة والاعتماد؛ إرفاق المستند كرابط/بيانات مع رفع ثنائي مؤجل.
- ✅ **9.5 اعتماد العذر من الإدارة**: `attendance-excuses.js` + الإشعارات.
- ✅ **9.6 تقديم العذر خلال 24 ساعة**: الطالبة أو ولي الأمر يقدمان العذر من واجهة/API خلال 24 ساعة من بدء الجلسة فقط، وبعدها يُرفض الطلب (409 `EXCUSE_DEADLINE_PASSED`) برسالة تظهر السبب. اعتُمد أن تكون المهلة من بدء الجلسة لا من منتصف اليوم، وأُصلح احتساب الموعد السابق الذي كان يرفض كل الأعذار. الإدارة/المعلمة تعتمان أو ترفضان، ويصبح الحضور `excused` عند الاعتماد ويعود `absent` عند الرفض مع إشعار الطالبة.
- ✅ **9.7 تنبيه تجاوز 3 غيابات في الشهر**: `_attendance-warnings.js` + `attendance-warnings.js` + `migrations/062`: يعيد الحساب عند كل تسجيل/تعديل حضور وعند اعتماد/رفض عذر، ويحسب الشهر الميلادي بتوقيت `Africa/Cairo`، ويستبعد الغياب المعتمد بعذر، وينشئ/يحدّث تنبيهًا عند 3 غيابات غير معذورة أو أكثر مع العدد والشهر وإجراء (تنبيه ولي الأمر/فصل)، ويظهر في لوحة التنبيهات وملف الطالبة وتقريرها مع إشعارات للمعلمة والإدارة، ويُغلق تلقائيًا إذا انخفض العدد.
- ✅ **9.8 إشعارات للمعنية**: `_notifications.js` + `notifications.js` مرتبطة بغياب/عذر/قبول.
- ✅ **9.9 تقارير شهرية**: تقارير الحضور والإحصاءات في `attendance.js`/`reports.js`/`dashboard.js`.
- ✅ **9.10 سجل تاريخي محمي**: تعديل الحضور/العذر مقيد بالدور و`scopeAllowsSession`، والعمليات الحساسة في `audit_logs`.

---

## 10) الاختبارات وبنك الأسئلة (عاشرًا)

**الحالة العامة: ✅ الإنشاء من بنك الأسئلة أو أسئلة حرة ورصد الدرجات والنتيجة وسجل الطالبة وربطها بالتقرير مكتملة؛ 🟡 تقييم المستوى المستقل.**

الملفات: `functions/api/exams.js`، `functions/api/question-bank.js`، `functions/api/tests.js`، `functions/api/test-engine.js`، `functions/api/reports.js`، `functions/api/students.js`، `src/app.js`. الجداول: `question_bank`، `tests` (موسّع في 062)، `test_questions` (062)، `test_results`، `test_answers`.

- ✅ **10.1 بنك أسئلة مصنف بالمادة والمستوى**: `question-bank.js` + `question_bank` (أنواع شفهي/اختياري، مستوى، مادة).
- ✅ **10.2 اختبارات القرآن والحفظ والمراجعة والتجويد**: `test-engine.js` يدعم الأسئلة من البنك والإنشاء المباشر.
- ✅ **10.3 إنشاء اختبارات ودرجات وأسئلة ووقت**: `exams.js` + `tests`/`test_questions` (062) يدعم اختبارًا لحلقة أو لطالبة، مرتبطًا بمنهج أو جزء، بدرجة عظمى ومدة ونسبة نجاح وأسئلة من بنك الأسئلة أو حرة، مع صلاحيات المعلمة لحلقاتها والإدارة والمالكة للكل والكافلة 403.
- ✅ **10.4 التصحيح والنتائج**: `exams.js` يرصد الدرجات ويحسب النسبة والنتيجة والنجاح/الرسوب تلقائيًا، ويعيد سجل اختبارات كل طالبة، ويظهر في ملفها وتقريرها.
- 🟡 **10.5 تقييم المستوى**: النتائج والدرجات والمقارنة محفوظة؛ تصنيف مستوى الطالبة تلقائيًا بناء على النتائج غير مكتمل.
- ✅ **10.6 تقارير الأداء ومقارنة النتائج**: `reports.js` + `teacher-assistant.js` + `exams.js` (نتائج الاختبارات مرتبطة بتقرير الطالبة).
- ✅ **10.7 حفظ سجل الاختبارات**: `exams.js` + `tests` + `tests.js` + `test_results`، والسجل محفوظ ويظهر لكل دور داخل نطاقه فقط.

---

## 11) المناهج والمواد (حادي عشر)

**الحالة العامة: ✅ التصنيف والمحتوى والمناهج المرتبة وشهادات الانتقال ومكتبة المواد بالملفات مكتملة ومختبرة.**

الملفات: `functions/api/curriculum.js`، `functions/api/academic-materials.js`، `functions/api/quran-resources.js`، `functions/api/session-materials.js`، `functions/api/documents.js`، `functions/api/uploads.js`، `src/app.js`. الجداول: `curricula`، `curriculum_items`، `curriculum_progress`، `curriculum_certificates`، `library_materials`، `academic_materials`، `academic_material_items`، `quran_resources`، `session_materials`، `documents`.

- ✅ **11.1 المواد: القرآن، التجويد، القاعدة النورانية، نور البيان، التفسير، الفقه، الحديث، السيرة**: `academic-materials.js` يدعم المواد والتصنيفات والمستويات، ويمكن إضافة غيرها.
- ✅ **11.2 إضافة برامج ومواد أخرى**: إدارة المواد والدروس عبر API والواجهة.
- ✅ **11.3 مكتبة مناهج وملفات ومرفقات مرتبطة بالمعلمات والطالبات والمستويات**: `curriculum.js` + `curriculum_*` (062) لمنهج لكل حلقة/مستوى ببنود مرتبة (سورة/جزء/صفحات/مهارة تجويد) ونسبة إنجاز وشهادة انتقال مستوى في `certificates` عند الإتمام وربطها بملف الطالبة وتقريرها. المكتبة تقبل الروابط والملفات المرفوعة عبر `uploads.js` وطبقة `_storage.js` (`document_type = library_material`)، وتقرأها الطالبة لحلقاتها والمعلمة لحلقاتها والإدارة والمالكة للكل، والكافلة 403.

---

## 12) النظام المالي والمحاسبي (ثاني عشر)

**الحالة العامة: ✅ قوي ومختبر؛ 🟡 إثبات الدفع الثنائي والربط ببوابات الدفع.**

الملفات: `functions/api/wallet.js`، `functions/api/_billing.js`، `functions/api/payments.js`، `functions/api/finance.js`، `functions/api/subscriptions.js`، `functions/api/billing-cycles.js`، `functions/api/payment-exemptions.js`، `functions/api/packages.js`، `functions/api/individual-session-offerings.js`، `functions/api/referrals.js`، `functions/api/sponsorships.js`، `functions/api/reports.js`. الجداول: `wallet_transactions`، `payments`، `subscriptions`، `billing_cycles`، `finance_expenses`، `payment_exemptions`، `teacher_rates`، `packages`، `individual_session_offerings`، `price_history`، `system_settings`.

- ✅ **12.1 الاشتراكات الشهرية**: `subscriptions.js` + `billing-cycles.js` + إعدادات الأسعار.
- ✅ **12.2 تسجيل المدفوعات والمتأخرات**: `payments.js` + `billing_cycles` + تنبيه الرصيد المنخفض.
- ✅ **12.3 الإيرادات والمصروفات**: `finance.js` (تسجيل مصروف، ملخص، تقارير يومية/شهرية/سنوية).
- ✅ **12.4 مستحقات المعلمات**: `teacher_rates` + `wallet.js` + تقرير المعلمات.
- ✅ **12.5 الخصومات والإعفاءات**: `payment-exemptions.js` + `referrals.js` + خصومات الحالات.
- ✅ **12.6 الكفالات**: `sponsorships.js` + `sponsorship-support.js` + الترحيلات 040–051.
- 🟡 **12.7 سجل التحصيل وإثبات الدفع**: سجل التحصيل والحركات والتقارير موجودة؛ إثبات الدفع بصورة/ملف مرفوع يحتاج تخزينًا (R2).
- ✅ **12.8 تقارير الإيرادات والمصروفات والصافي شهريًا وسنويًا**: `reports.js`/`finance.js` + CSV عربي.
- ✅ **12.9 سجل مالي لكل طالبة ومعلمة**: `wallet.js` محفظة الطالبة وحركاتها، وتقرير مستحقات المعلمة.
- 🟡 **12.10 إدارة طرق الدفع والمحافظ الإلكترونية**: حقول/طرق دفع مسجلة ومرجعية؛ لا ربط بوابة دفع إلكترونية (اختيار مقصود حتى توافق المالكة).
- ✅ **12.11 الأسعار تُدخل يدويًا ولا ثابتة في الكود**: كل الأسعار من `settings`/`teacher_rates`/`packages`/`individual_session_offerings` عبر شاشة «المحفظة والرسوم»، و`isPriceAdmin` للإدارة/المالكة فقط، وسجل `price_history` (059). الأسعار المرجعية في المواصفات (100/150 جماعي، 299/499/699/899 فردي، 1000 مكثف 5 أيام) غير مكتوبة في الكود.

---

## 13) نظام الكفالات (ثالث عشر)

**الحالة العامة: ✅ الأساس قوي ومختبر؛ 🟡 التجديد والدفعات.**

الملفات: `functions/api/sponsorships.js`، `functions/api/sponsorship-support.js`، `functions/api/reports.js`، `functions/api/dashboard.js`، `src/app.js`. الجداول: `sponsorships`، `sponsorship_beneficiaries`، `sponsorship_allocations`، `sponsorship_payments`، `sponsorship_billing_usage`، `sponsorship_support_requests`. التراحيل: 040–051.

- ✅ **13.1 تسجيل الكافلات**: `sponsorships.js` + دور `sponsor` + `sponsorships` 9001/9002 المحلية.
- ✅ **13.2 ربط الكافلة بطالبة أو أكثر**: `sponsorship_beneficiaries` + `sponsorships.scope_type` و`allocated_seats`؛ الكافلة ترى مكفوليها فقط.
- ✅ **13.3 قيمة الكفالة ومدتها**: `total_amount`، `remaining_amount`، `start_date`، `end_date`، `allocated_months`.
- ✅ **13.4 متابعة المدفوعات والمستحقات**: `sponsorship_payments`، `sponsorship_billing_usage`، `sponsorship-support.js`.
- ✅ **13.5 بداية ونهاية الكفالة والتجديد**: أُضيف تجديد منظم للكفالة (تمديد المدة/الرصيد وسجل `sponsorship_renewals`) في المركز المالي، ومختبر في `phase4-smoke`.
- ✅ **13.6 تقارير المكفولات وعرض التقدم وفق الصلاحيات**: لوحة الكافلة تعرض الكفالات والمكفولين، و`GET /api/reports?type=student&student_id=` يعيد تقريرًا محدودًا للمكفولة فقط (`sponsor_limited`) ويظهر في صفحة «تقرير طالبة».
- ✅ **13.7 خصوصية بيانات الطالبات والكافلات**: `sponsorSafeReport` يحذف بيانات التواصل والمالية والملاحظات، و`sponsorships` مقيدة بـ`sponsor_user_id` ويعيد 404 لغير المصرح.

---

## 14) الخصومات والإحالات (رابع عشر)

**الحالة العامة: 🟡 الأساس يعمل؛ الشروط والمتابعة التفصيلية ناقصة.**

الملفات: `functions/api/referrals.js`، `functions/api/admissions.js`، `functions/api/wallet.js`، `src/app.js`. الجداول: `referral_codes`، `referrals`، `settings` (`referral.*`) / `price_history`.

- ✅ **14.1 خصم ترحيبي للطالبة الجديدة**: خصم الإحالة الجديدة (`referral.new_discount_amount`) يُحتسب في الطلب.
- ✅ **14.2 مكافأة للمحيلة**: `referral.owner_reward_amount` تُسجل للمحيلة عند القبول.
- ✅ **14.3 تسجيل مصدر الإحالة**: `referrals` + `referral_codes` + ربط الطلب بالكود.
- ✅ **14.4 احتساب الخصومات والمكافآت**: `referrals.js` + `admissions.js`.
- ✅ **14.5 شروط الخصم من الإدارة**: أُضيفت إعدادات حد الاستخدام وعدد الأيام (`referral.max_uses_per_code` و`referral.valid_days`) من واجهة الإحالات مع التحقق على الخادم.
- 🟡 **14.6 متابعة المستخدم والمتبقي**: صفحة الإحالات تعرض الأكواد ومن أحال من وقيم الخصم والمتبقي من الاستخدام؛ تقرير تفصيلي لكل مستخدم ما زال محدودًا.
- ✅ **14.7 منع تكرار الاستفادة غير المصرح بها**: منع الإحالة الذاتية/نفس الحساب، ومنع التكرار، وحد الاستخدام وصلاحية الكود، والتحقق من الإحالة داخل `finance-center.js`، ومختبر في `phase4-smoke`.

---

## 15) المجتمع والتواصل (خامس عشر)

**الحالة العامة: ✅ مكتمل.**

الملفات: `functions/api/motivation.js` و`_motivation.js`/`_motivation-achievements.js` (المجتمع/التحديات/الإنجازات)، `functions/api/notifications.js`، `functions/api/academic-materials.js`، `src/app.js`. الجداول: `community_posts`/`community_channels` (حسب الترحيلات 024/035)، `notifications`.

- ✅ **15.1 إعلانات الإدارة وإعلانات المعلمات والمنشورات والتنبيهات**: وحدة المجتمع + `notifications.js` + `notification_type`.
- ✅ **15.2 التعليقات وفق الصلاحيات**: `motivation.js`/`community` مع عزل الأدوار (أُصلح سابقًا في الجولة الثالثة).
- ✅ **15.3 التواصل المرتبط بالحلقة**: قنوات/منشورات الحلقة والرفقاء.
- ✅ **15.4 الرسائل والإشعارات**: `notifications.js` + `_notifications.js`.
- ✅ **15.5 مشاركة المواد التعليمية**: `academic-materials.js` + `session-materials.js` + `quran-resources.js`.
- ✅ **15.6 حماية بيانات الطالبات ومنع عرض الخاص للعامة**: `_scope.js` والعزل حسب الدور وتقارير الكافلة المحدودة.

---

## 16) الجلسات المباشرة (سادس عشر)

**الحالة العامة: ✅ معظمها يعمل؛ 🟡 التسجيل المرئي.**

الملفات: `functions/api/sessions.js`، `functions/api/circle-room.js`، `functions/api/live-room.js`، `functions/api/live-board.js`، `functions/api/livekit-token.js`، `functions/api/session-registration.js`، `functions/api/schedule-series.js`، `functions/api/schedule-generate.js`، `functions/api/timetable.js`، `src/app.js`. الجداول: `sessions`، `live_rooms`، `live_room_*`، `schedule_exceptions`.

- ✅ **16.1 إنشاء جلسة وتحديد المعلمة والطالبات والموعد**: `sessions.js` + `schedule-series.js` + `schedule-generate.js`.
- ✅ **16.2 إرسال رابط الجلسة**: `meeting_url` + إشعارات الجلسة + عرض الرابط في `circle-room`.
- ✅ **16.3 عرض الجلسات القادمة وحالة الجلسة**: `sessions.js` + `dashboard.js` + `timetable.js` (اليومي/الإداري).
- ✅ **16.4 الربط بالحلقات**: `sessions.circle_id` و`series_id`.
- ✅ **16.5 سجل الجلسات المنفذة**: `sessions` بحالات `scheduled/completed/cancelled` + `schedule_exceptions`.
- ✅ **16.6 غرفة الفصل المباشر**: `circle-room.js` + `live-room.js` + Jitsi (`meet.jit.si`) + حضور تلقائي عند الدخول + سبورة.
- 🟡 **16.7 تسجيل الجلسات**: جداول `live_room_recordings` (027–030) موجودة، لكن التسجيل الفعلي/التخزين يحتاج مزودًا ومخزنًا (R2/LiveKit) وموافقة.

---

## 17) الإشعارات والتنبيهات (سابع عشر)

**الحالة العامة: 🟡 مركز داخلي قوي؛ الإرسال الخارجي غير موجود وبعض التذكيرات تحتاج Cron.**

الملفات: `functions/api/notifications.js`، `functions/api/_notifications.js`، `functions/api/schedule-generate-cron.js`، `src/app.js`. الجداول: `notifications`، `notification_preferences` (إن وجدت في 034)، `schedule_series`.

- ✅ **17.1 مركز إشعارات داخل التطبيق**: `notifications.js` + صفحة `notifications` لكل الأدوار الستة.
- ✅ **17.2 إشعار قبول/رفض التسجيل**: `admissions.js` + `_notifications.js`.
- ✅ **17.3 تذكير بمواعيد الحلقات**: أُضيفت مهام `_reminder-jobs.js` و`notifications-cron.js` لتذكير الجلسات والاشتراكات والفواتير، وتشغيلها من الإدارة/المالكة أو Cron، مع تسجيل التدقيق.
- ✅ **17.4 الغياب وتأخر الاشتراك وتسجيل الدفع**: إشعارات الغياب والاشتراك والفواتير والدفع مرتبطة بالمهام المجدولة ولوحة الإشعارات.
- ✅ **17.5 الواجبات ونتائج الاختبارات**: `wird.js`/`learning-plan.js`/`tests.js` + `_notifications.js`.
- ✅ **17.6 الكفالات وإعلانات الإدارة**: `sponsorships.js` + `motivation.js`/الإعلانات.
- ✅ **17.7 تنبيهات المعلمات والطالبات وأولياء الأمور**: `notifications.js` يفلتر حسب الدور/المستخدم.
- ✅ **17.8 تحكم الإشعارات حسب الدور**: صلاحيات `notifications.read` في `migrations/034` والمسارات، والكافلة أُضيفت سابقًا.
- ❌ **17.9 إرسال خارجي (بريد/واتساب/SMS)**: غير موجود؛ يحتاج مزودًا وموافقة المالكة (نفس عائق استعادة كلمة المرور).

---

## 18) التقارير ولوحة التحكم (ثامن عشر)

**الحالة العامة: ✅ التقارير الأساسية موجودة؛ 🟡 الرسوم والأداء المقارن والتصدير الشامل.**

الملفات: `functions/api/dashboard.js`، `functions/api/reports.js`، `functions/api/finance.js`، `functions/api/teacher-assistant.js`، `functions/api/streak.js`، `functions/api/timetable.js`، `src/app.js`.

- ✅ **18.1 لوحة مختلفة لكل دور**: `dashboard.js` يبني `student`/`guardian`/`sponsor`/`teacher`/staff حسب `active_role`، و`renderDashboard` في الواجهة.
- ✅ **18.2 لوحة المالكة/الإدارة: الطالبات/النشطات/الطلبات/المعلمات/الحلقات**: `dashboard.js` + `admissions.js` + `teachers.js` + `circles.js`.
- ✅ **18.3 الحضور والغياب ونسب الإنجاز والاشتراكات والمدفوعات والإيرادات والمصروفات والكفالات ومستحقات المعلمات**: `dashboard.js` + `finance.js` + `wallet.js` + `reports.js` + `sponsorships.js`.
- ✅ **18.4 أداء البرامج والحلقات**: أُضيف تقرير أداء البرامج (`type=programs`) ومقارنة الحضور/الجلسات/التسميع والتصدير CSV من لوحة الإدارة.
- ✅ **18.5 إحصائيات شهرية وسنوية**: تقارير `finance.js`/`reports.js` اليومية والشهرية والسنوية + CSV.
- 🟡 **18.6 رسوم بيانية**: أُضيف مخطط أعمدة لأداء البرامج وتوحيد ألوان المخططات بالهوية الجديدة؛ مكتبة رسوم متقدمة ما زالت غير مستخدمة.
- ✅ **18.7 تقارير قابلة للبحث والتصفية والتصدير**: أُضيف CSV للطالبات وتقرير البرامج وسجل التدقيق (بفلاتر) وقائمة الانتظار/الطلبات، مع بقاء الطباعة/PDF لتقرير الطالبة.
- ✅ **18.8 تقرير طالبة شامل**: `GET /api/reports?type=student&student_id=` + `renderStudentReportDetail` (ملخص، حفظ، سرد، تسميع، حضور، اختبارات، سلسلة، أوجه قصور، مالية، ملاحظات، PDF).
- ✅ **18.9 تقرير المعلمات للإدارة**: `GET /api/reports?type=teacher` + `renderTeacherReport`.
- ✅ **18.10 تقرير الكافلة المحدود**: أُضيف في هذه المرحلة (`sponsorSafeReport`) ومختبر في API وواجهة المتصفح.

---

## 19) المستندات والشهادات (تاسع عشر)

**الحالة العامة: ✅ الشهادات كاملة ورفع المستندات يعمل محليًا وجاهز لـR2.**

الملفات: `functions/api/documents.js`، `functions/api/certificates.js`، `src/app.js`. الجداول: `documents`، `student_documents`، `teacher_documents`، `certificates` (057).

- ✅ **19.1 رفع ملفات الطالبات والمعلمات وتنظيمها حسب النوع**: طبقة تخزين مشتركة واحدة `_storage.js` + `uploads.js` تستخدمها كل الواجهات، وتنظّم المستندات حسب النوع/المالك/الصلاحيات، مع واجهة رفع في ملف الطالبة وشاشة المستندات وروابط فتح محمية.
- ✅ **19.2 PDF والصور وحد أقصى 20 ميجابايت**: تحقق فعلي من النوع (PDF/PNG/JPG/WEBP) والحجم (20MB، فوقه 413 `FILE_TOO_LARGE`) في `_storage.js`/`uploads.js`؛ التخزين المحلي افتراضي داخل D1 (`upload_files`) والتحويل إلى R2 بمفتاح `storage.provider = r2` مع ربط `UPLOADS` دون تغيير الكود.
- ✅ **19.3 شهادات إتمام البرامج والختمات**: `certificates.js` (أنواع `juz`/`completion`/… + الترحيل 057).
- ✅ **19.4 شهادات قابلة للطباعة**: عرض الشهادة وزر الطباعة + صفحة تحقق علنية.
- ✅ **19.5 سجل الشهادات الصادرة**: جدول `certificates` + `GET /api/certificates` + `AW-CERT-…` والتحقق بلا دخول.

---

## 20) الإعدادات والصلاحيات وسجل العمليات (عشرون)

**الحالة العامة: ✅ الإعدادات والسجل يعملان؛ 🟡 إدارة الأدوار من الواجهة.**

الملفات: `functions/api/settings.js`، `functions/api/audit-logs.js`، `functions/api/auth.js`، `functions/api/wallet.js`، `src/app.js`. الجداول: `system_settings`، `audit_logs`، `user_roles`، `price_history`.

- ✅ **20.1 إعدادات الأكاديمية واسمها وشعارها**: `settings.js` + `system_settings` + تبويبات الإعدادات (الاسم والشعار URL والمنطقة الزمنية والعملة).
- ✅ **20.2 لوحة إعدادات شاملة**: أُضيفت إدارة أدوار المستخدمين من تبويب الإعدادات عبر `/api/roles` (قراءة واستبدال الأدوار مع حماية آخر إدارة، للمالكة/الإدارة فقط، وتدقيق `user.roles_updated`)، إضافة إلى الأقسام السابقة.
- ✅ **20.3 Audit Log كامل**: `audit_logs` عبر `writeAudit` يسجل المستخدم والعملية والبيانات المتأثرة والوقت والتفاصيل، و`price_history` يحفظ القيمة القديمة والجديدة لكل تغيير سعر.
- ✅ **20.4 مراجعة التعديلات الإدارية والمالية وتتبع المسؤول**: `audit-logs.js` (للإدارة/المالكة فقط، 403 لغيرهم) + `price_history` في واجهة المحفظة.

---

## 21) الأمان وحماية البيانات (حادي وعشرون)

**الحالة العامة: ✅ قوي؛ 🟡 تحديد معدل الطلبات/رؤوس الحماية.**

الملفات: `functions/api/_auth.js`، `functions/api/_password.js`، `functions/api/_scope.js`، `functions/api/_billing.js`، `functions/api/auth.js`، `functions/api/reports.js`، `src/app.js`.

- ✅ **21.1 تشفير كلمات المرور**: PBKDF2-SHA256 (100000 دورة) في `_password.js`/`_auth.js`.
- ✅ **21.2 التحقق من الصلاحية في الخادم لا الواجهة**: `requireAuth`/`requirePermission`/`resolveUserScope` في كل المسارات الحساسة؛ اختبار الرفض في `phase1-smoke` (64/64).
- ✅ **21.3 منع الوصول غير المصرح به وعزل البيانات**: `_scope.js`، 404 للسجل خارج النطاق (كفالات/تقارير/جلسات)، و`active_role` في الجلسة يحدد الصلاحيات.
- ✅ **21.4 حماية البيانات المالية والشخصية والملفات**: تقارير الكافلة محدودة، والمالية للإدارة/المالكة، والملفات مقيدة بالملكية؛ رفع الملفات الثنائي لاحقًا عبر R2 مع سياسات وصول.
- ✅ **21.5 التحقق من المدخلات**: تحقق من الحقول والأنواع والحالات في `admissions.js`، `sessions.js`، `timetable.js`، `wallet.js`، وغيرها.
- ✅ **21.6 منع تكرار العمليات المالية**: مرجع فريد (`reference`) للخصم والإيداع و`session:<id>`، وقيود `UNIQUE` في الترحيلات (045/051).
- ✅ **21.7 سجلات العمليات**: `audit_logs` لكل عملية حساسة (دخول، دور، إعدادات، أسعار، مالية).
- ✅ **21.8 إدارة الجلسات وتسجيل الخروج**: `auth_sessions` مع `active_role` (060)، كوكي HttpOnly/Secure/SameSite، `logout` يلغي الجلسة.
- ✅ **21.9 حماية API الإضافية**: أُضيفت رؤوس أمان صريحة عبر `functions/_middleware.js` (CSP بدون سكربتات inline، COOP، HSTS، nosniff) ومحدد معدل الطلبات في `_security.js` مع جدول `api_rate_limits` (Migration 066) للدخول والاستعادة والقبول والإحالات.

---

## 22) البنية التقنية (ثاني وعشرون)

**الحالة العامة: ✅ مطابقة؛ 🟡 نشر 054–065 معلق بموافقة المالكة.**

- ✅ **22.1 GitHub + Cloudflare Pages + Cloudflare Functions + Cloudflare D1 + Vite**: المستودع `yasmeenafayz-jpg/halaqat-quran-system`، `wrangler.toml`، `functions/`، `migrations/`، `src/`.
- ✅ **22.2 PWA**: `manifest` + service worker وربط في `index.html`/`src/main.js`.
- ✅ **22.3 اسم التطبيق**: «أكاديمية الأوَّابين» في `index.html` والواجهة والسياسات.
- ✅ **22.4 المنطقة الزمنية Africa/Cairo**: `wrangler.toml`/`settings` (`default_timezone`) و`timetable.js`/`_notifications.js` يستخدمان `Africa/Cairo`.
- ✅ **22.5 لا بنية جديدة أو قاعدة بديلة دون ضرورة**: لا تغيير في البنية؛ فقط Migration 060 جديد على D1 نفسها.
- 🟡 **22.6 تطبيق التراحيل 054–066 على الإنتاج**: مطبقة محليًا ومختبرة؛ الإنتاج لم يُلمس وينتظر موافقة صريحة ومفتاح `CLOUDFLARE_API_TOKEN`.

---

## 23) المطلوب تنفيذه فعليًا (ثالث وعشرون)

**الحالة العامة: 🟡 المرحلة الأولى أنجزت الفحص والأدوار والجداول والإصلاحات؛ بقية البنود مستمرة في المراحل التالية.**

- ✅ **23.1 فحص المستودع والملفات والوحدات والقاعدة والـAPIs**: تم في هذه المرحلة (69 ملف دالة، 60 Migration، `src/app.js`، الاختبارات).
- ✅ **23.2 خريطة الوظائف الموجودة والناقصة والمعطلة**: هذا الملف `docs/MASTER_GAPS.md`.
- ✅ **23.3 فحص الاعتماديات والترابط**: فُحصت الاستدعاءات وأُصلحت أعطال الترابط (دور المالكة في `schedule-center`/`finance`/`wallet`، `active_role` في العزل، تقرير الكافلة، وعرض الكافلة في التنقل).
- 🟡 **23.4 استكمال الناقص دون حذف الصحيح**: مستمر؛ المرحلة الأولى أضافت `timetable.js` و`060` وتقرير الكافلة وتبديل الدور.
- 🟡 **23.5 ربط الواجهات بالقاعدة والـAPIs الفعلية**: الجداول الجديدة وتبديل الدور وتقرير الكافلة مربوط بالـAPI ومختبر في المتصفح؛ بعض شاشات الإضافة/التعديل القديمة تحتاج اختبارًا/استكمالًا.
- ✅ **23.6 تنفيذ الصلاحيات الحقيقية لكل دور**: الأدوار الآن سبعة (طالبة، ولي أمر، معلمة، مشرفة، إدارة، مالكة، كافلة) + تعدد الأدوار + رفض API (403/404) مختبرة في `phase1-smoke` و`supervisor-smoke`؛ المشرفة بلا أي صلاحية مالية أو أسعار أو إعدادات أو إدارة أدوار أو حذف (المصدر `supervisor_assignments` + Migration 065).
- 🟡 **23.7 ربط الوحدات التعليمية والإدارية والمالية**: الدورة الأساسية مترابطة (قبول → طالبة → حلقة → جدول → حضور → حفظ/تسميع → اختبار → اشتراك/محفظة → فاتورة/خصم → تقارير)، وأُضيف في المرحلة الرابعة المركز المالي والفواتير والخصومات والإحالات وتجديد الكفالة وتقرير أثر الكافلة، وفي الخامسة إسناد المشرفات ومتابعة الحلقات والمعلمات؛ تبقّى التذكيرات المجدولة الخارجية والبوابة البنكية/الدفع الإلكتروني.
- ✅ **23.8 اختبار دورة الاستخدام الكاملة**: أُضيف `scripts/full-cycle-smoke.mjs` (23/23) يغطي من طلب الالتحاق والقبول إلى الحلقة والحضور والتسميع والاختبار والمالية والكفالة والإشراف والتقارير وCSV ورؤوس الأمان.
- 🟡 **23.9 اختبار الهاتف والحاسوب**: تحسينات Mobile First وRTL والهوية الجديدة مطبقة ومبنية؛ لا يتوفر متصفح آلي في هذه البيئة لإغلاق جولة الفحص البصري على 390px.
- 🟡 **23.10 إصلاح كل الأخطاء التي تظهر**: أُصلحت أخطاء هذه المرحلة (دور المالكة، تبديل الدور، الجداول، تقرير الكافلة)؛ مستمر مع كل مرحلة.
- ✅ **23.11 تشغيل فحوصات البناء والاختبارات**: `node --check`، `npm run build`، `api-smoke` (45/45)، `api-modules-smoke` (128/128)، `price-admin-smoke` (44/44)، `phase1-smoke` (64/64)، `phase2-smoke` (111/111)، `phase3-smoke` (126/126)، `phase4-smoke` (68/68)، `supervisor-smoke` (66/66).
- ✅ **23.12 تقرير بما تم وما بقي**: تقارير الجولات السابقة + التقرير العربي لهذه المرحلة.
- 🟡 **23.13 معيار الاكتمال (دورة الاستخدام كاملة)**: الدورة الكاملة مختبرة آليًا (`full-cycle-smoke` 23/23) وكل الاختبارات الخمسة عشرية تمر؛ تبقى الفجوات المذكورة أعلاه (الدفع الإلكتروني، مزود البريد/واتساب، R2/التسجيل، القرارات الإدارية) قبل الاكتمال النهائي.

---

## ملخص الأرقام

| البند | العدد | النسبة |
|---|---:|---:|
| إجمالي البنود المرصودة في الأقسام الـ23 | **181** | 100% |
| ✅ موجود وشغال | **146** | 80.7% |
| 🟡 موجود وناقص | **34** | 18.8% |
| ⛔ معطل حاليًا | **0** | 0% |
| ❌ غير موجود | **1** | 0.6% |

**تفصيل سريع:**
- الأقسام المكتملة بالكامل (كل بنودها ✅): الأدوار والصلاحيات (3)، المجتمع والتواصل (15) — مع ملاحظات الجولات السابقة.
- أكبر تجمعات النواقص 🟡: التسجيل والقبول (2)، الطالبات (1)، المعلمات (3)، الحضور (3)، الإحالات (3)، الامتثال/المطلوب تنفيذه (7).
- البند ❌ الوحيد: **الإرسال الخارجي للإشعارات (بريد/واتساب/SMS)**، ويتبعه عائق إرسال رمز استعادة كلمة المرور تلقائيًا؛ كلاهما يحتاج مزود خدمة وموافقة المالكة.
- أبرز الفجوات المشتركة للمراحل التالية: تفعيل R2 الفعلي عند جاهزية الحساب، الإرسال الخارجي للإشعارات والبريد، بوابة الدفع الإلكتروني/البنكي (الإيداع اليدوي بالإثبات هو المعتمد حاليًا)، التذكيرات المجدولة الخارجية، الرسوم البيانية والتصدير الشامل لقوائم الطالبات، اختبار E2E آلي كامل، ثم تطبيق 054–065 على الإنتاج بعد الموافقة.

## ما أُنجز في المرحلة الأولى تحديدًا

- `migrations/060_multi_role_active_session.sql`: عمود `active_role` في `auth_sessions` + فهرس.
- `_auth.js`/`auth.js`: `active_role` في الجلسة، `owner → admin` للتوافق، `switch-role` مع التحقق والتسجيل في `audit_logs`.
- `_scope.js`/`_billing.js`/`dashboard.js`/`certificates.js`/`buddy.js`/`wird.js`: اعتماد `active_role` في العزل والصلاحيات.
- `functions/api/timetable.js` + `renderTimetableModule` في `src/app.js`: جدول يومي للمعلمة، جدول للإدارة (الاجتماعات وعبء المعلمات)، جدول أسبوعي لكل الحلقات بالمعلمات والطالبات والمواعيد من `schedule_series` و`recurring_schedules`، مع تصفية حسب الدور.
- `functions/api/reports.js` + `renderStudentReportModule`/`renderStudentReportDetail`: تقرير الكافلة المحدود للمكفولة فقط دون بيانات خاصة.
- واجهة تبديل الدور في `updateUser`/`switchRole` وإخفاء صفحات الكافلة غير المصرح بها.
- اختبار `scripts/phase1-smoke.mjs`: **64/64** ناجح.
- هذا الملف + تحديث `docs/STATUS.md` و`CHANGELOG.md` و`docs/DEPLOY-CHECKLIST.md` و`CLAUDE.md`.

## ما أُنجز في المرحلة الثانية تحديدًا

- `migrations/061_phase2_admissions_profiles_transfers_storage.sql`: أعمدة الانتظار والتجريبية والمصدر في `admission_applications`، وأعمدة الحفظ والمستوى وصفة ولي الأمر في `students`، والرواية والإجازة في `teachers`، وأعمدة النوع/الحالة الموسعة للحلقات بدون حذف بيانات، وجداول `student_circle_transfers` و`upload_files` وفهارس.
- `functions/api/admissions.js`: مصدر الطلب، قائمة انتظار بسبب إلزامي وترتيب وتوفر مقعد وإشعار وقبول بضغطة، جدولة التجريبية للمسار الفردي فقط، تسجيل المعلمة نتيجتها وتوصيتها ومستوى مقترح، منع القبول الفردي قبل النتيجة (409)، ونقل حقول الملف الجديدة للطالبة.
- `functions/api/_storage.js` + `functions/api/uploads.js`: طبقة رفع واحدة (محلي افتراضيًا داخل `upload_files`، R2-ready بمفتاح `storage.provider = r2` وربط `UPLOADS`)، حد 20MB وأنواع PDF/PNG/JPG/WEBP، وصلاحيات ملكية/أبناء/حلقات مع 403 للكافلة.
- `functions/api/students.js` + `functions/api/guardians.js` + `functions/api/teachers.js`: ملف الطالبة الكامل (بيانات، مستوى وحفظ، حلقات ومواعيد، أولياء أمور، كفالة، اشتراك، نقل، مستندات)، ملف ولي الأمر مع ربط أكثر من ابن، ملف المعلمة بالرواية والإجازة والحلقات والإجازات، وكلها بنطاق صلاحيات صارم.
- `functions/api/circles.js`: الأنواع الخمسة (فردية/جماعية/زوجية/أزهرية/مكثفة) والحالات (مفتوحة/مكتملة/مغلقة/…) مع توافق الباقات والسعة، وتفاصيل الحلقة بالطالبات والمواعيد.
- `functions/api/transfers.js` + `functions/api/reports.js`: النقل الموحد مع السجل والسبب والتاريخ ومنع التكرار والتعارض والامتلاء، وظهور النقل في ملف الطالبة وتقريرها.
- `src/app.js`: حقل مصدر الطلب في نموذج الالتحاق العام، شاشات القبول والانتظار والتجريبية `trial-sessions`، ملف الطالبة مع الرفع والنقل، صفحة `guardians`، حقول المعلمة وملفها، إدارة الحلقات الكاملة، ورفع المستندات للمستخدمين.
- `scripts/phase2-smoke.mjs`: **111/111** فحصًا للمرحلة الثانية، مع تنظيف بيانات الاختبار.
- تحديث `docs/STATUS.md` و`CHANGELOG.md` و`docs/DEPLOY-CHECKLIST.md` و`CLAUDE.md`.

## ما أُنجز في المرحلة الثالثة تحديدًا

- `migrations/062_phase3_recitations_attendance_exams_curriculum.sql`: جدول `recitation_records`، وأعمدة `guardian_notified_at`/`action_taken`/`action_by`/`action_at` في `attendance_warnings`، وأعمدة الاختبارات في `tests` (`circle_id`، `curriculum_id`، `part_label`، `duration_minutes`، `passing_percentage`، `status`، `graded_by`، `graded_at`، `updated_at`) وجدول `test_questions`، وجداول `curricula`/`curriculum_items`/`curriculum_progress`/`curriculum_certificates`/`library_materials` وفهارس، كلها إضافية. أما بديلة الرفيقة فتستخدم `buddy_substitute_requests` الموجود من 057.
- `functions/api/recitations.js` + `functions/api/_cairo.js`: تسجيل التسميع من المعلمة فقط، سجل كامل لكل طالبة بفلترة بالنوع والفترة، وتقرير الفترات الست (يومي/أسبوعي/شهري/ربع/نصف/سنوي) بتوقيت القاهرة.
- `functions/api/buddy-recitation.js`: تسجيل الرفيقة تم/لم يتم + ملاحظة، اعتماد المعلمة وإدخال النشاط في السلسلة، تنبيه غياب الرفيقة للمعلمة، طلب «أطلب رفيقة» بديلة لليوم فقط، وعودة الأصلية في اليوم التالي.
- `functions/api/attendance-excuses.js` + `functions/api/attendance-warnings.js` + `functions/api/_attendance-warnings.js`: مهلة 24 ساعة من بدء الجلسة مع رفض واضح بعدها، اعتماد/رفض المعلمة والإدارة، حساب الغيابات غير المعذورة في الشهر الميلادي بتوقيت `Africa/Cairo`، تنبيه 3 غيابات مع العدد والشهر والإجراء في لوحة التنبيهات وملف الطالبة وتقريرها، وتحديث تلقائي عند الحضور/العذر.
- `functions/api/exams.js`: اختبار لحلقة أو طالبة مرتبط بمنهج/جزء، درجة عظمى ومدة ونسبة نجاح، أسئلة من البنك أو حرة، رصد الدرجات وحساب النتيجة والنجاح/الرسوب، سجل لكل طالبة، وربطه بتقريرها وملفها.
- `functions/api/curriculum.js` + `functions/api/uploads.js`: منهج لكل حلقة/مستوى ببنود مرتبة ونسبة إنجاز وشهادة انتقال مستوى، ومكتبة مواد بروابط وملفات عبر طبقة الرفع (`library_material`).
- `functions/api/students.js` + `functions/api/reports.js` + `src/app.js`: إظهار التسميع والاختبارات والتنبيهات والمناهج في ملف الطالبة وتقريرها، وصفحات تنقل جديدة: `recitations`، `exams`، `curriculum`، `attendance-warnings`، وتحديث صفحتي تسميع الرفيقة والاعتذارات، مع إخفاء نماذج الإنشاء/الإجراء عن الطالبة.
- `scripts/phase3-smoke.mjs`: **126/126** فحصًا للمرحلة الثالثة (تسميع وتقارير الفترات، أعذار 24 ساعة، تنبيه 3 غيابات بتوقيت القاهرة، اختبارات وبنك أسئلة وربط التقرير، مناهج وشهادات ومكتبة ورفع، ورفض 403 للكافلة وغير المصرح لهم)، مع تنظيف بيانات الاختبار.
- تحديث `docs/STATUS.md` و`CHANGELOG.md` و`docs/DEPLOY-CHECKLIST.md` و`CLAUDE.md`.

## ما أُنجز في المرحلة الرابعة تحديدًا (المالي والكفالات والخصومات والإحالات)

- `migrations/063_phase4_finance_sponsorships_discounts_referrals.sql` (إضافي فقط): جداول `invoices` و`discounts` و`sponsorship_renewals`، وأعمدة الرصيد قبل/بعد وطريقة الدفع والإثبات والفاتورة في `wallet_transactions`، وأعمدة الاشتراك المقدم (`coverage_type`، `curriculum_id`، `remaining_amount`، التنبيهات، طريقة الدفع والإثبات والفاتورة)، وأعمدة الكفالة (`billing_type`، `installment_amount`، `last_renewed_at`) والإحالة (`new_discount_applied`، `owner_reward_credited`، `applied_student_id`).
- `functions/api/_finance.js` + `functions/api/finance-center.js`: ترقيم فواتير تسلسلي `AW-INV-000001` بهوية الأكاديمية والتاريخ، خصومات مبلغ/نسبة بسبب ومدة ومعتمِد، خصم إخوة تلقائي من إعداد النسبة، إحالات (كود لطالبة/ولي أمر، خصم للمحال ومكافأة لصاحب الكود، منع التكرار 409 والإحالة الذاتية 400، تقرير الإحالات)، تنبيهات الرصيد المنخفض ومتبقي الاشتراك وقرب التجديد، تقارير إيراد/مصروف/صافي/مستحقات/متأخرات ومستحقات المعلمات وCSV و«اللي محتاج تصرف»، وتقرير أثر الكفالة (تقدم المكفولة فقط دون رصيد أو ملاحظات داخلية).
- `functions/api/wallet.js` + `_billing.js`: إيداع يدوي كاش/تحويل/محفظة بإثبات إلزامي للتحويل والمحفظة، تسجيل الرصيد قبل وبعد والمنفّذ وطريقة الدفع والإثبات، اشتراك مقدم فترة أو مقرر مع الرصيد المتبقي والتنبيه والتجديد، وربط الفواتير والإيصالات، وخصم الحصة الفردية بالوقت × سعر ساعة المعلمة المعتمد مع تطبيق الخصومات وإنشاء فاتورة مدفوعة؛ غياب السعر يعيد `PRICE_NOT_SET` برسالة «السعر غير محدد، تحدده الإدارة».
- `functions/api/sponsorships.js` + `finance-center`: دعم الكفالة الشهرية/المرة الواحدة، تجديد الكفالة بتمديد المدة/المبلغ وإنشاء إيصال، وتقرير أثر الكافلة المحدود؛ الكافلة 403 على كل ما عدا تقرير أثرها، والمعلمة والمشرفة 403 على المالية.
- `functions/api/reports.js` + `payments.js` + `referrals.js` + `uploads.js`: إضافة المتأخرات وتنبيهات الاشتراك المقدم إلى «يحتاج تصرف»، حصر المالية في الإدارة/المالكة، ونوع رفع `payment_proof`.
- `src/app.js` + `src/styles/app.css`: صفحة «المركز المالي» (`finance-center`) ببطاقات وهوية أخضر داكن/ذهبي/كريمي، نماذج الإيداع والاشتراك المقدم والفواتير والخصومات والإحالة وتجديد الكفالة، جدول فواتير قابل للطباعة/PDF، وعرض خاص للطالبة/ولي الأمر دون نماذج إدارية، صفحة «أثر الكفالة» (`sponsor-impact`)، وحقول نسبة خصم الإخوة وأيام تنبيه التجديد في «المحفظة والرسوم»، وإظهار المتأخرات وتنبيهات الاشتراك في لوحة الإدارة.
- `scripts/phase4-smoke.mjs`: **68/68** فحصًا (إيداع بإثبات، اشتراك فترة/مقرر وتنبيهات وتجديد، خصم حصة و`PRICE_NOT_SET`، فاتورة وخصم وتحصيل وتأخير، خصم إخوة، إحالة ومنع تكرار، تجديد كفالة وتقرير كافلة بلا بيانات مالية، تقارير وCSV، ومصفوفة 403)، مع تنظيف البيانات واستعادة الأسعار.

## ما أُنجز في المرحلة الخامسة تحديدًا (دور المشرفة)

- `migrations/064_phase5_supervisor_role_assignments.sql` (إضافي فقط): جدول `supervisor_assignments` (مشرفة ↔ حلقة/معلمة، حالة وملاحظات ومن أسندها) وفهارس فريدة جزئية، جدول `supervisor_notices`، جدول `teacher_attendance`، وأعمدة رفع العذر للإدارة (`escalated_by`، `escalated_at`، `escalation_note`).
- `migrations/065_restrict_supervisor_permissions.sql`: حصر صلاحيات المشرفة في القراءة المتابعة والإشعارات فقط (طلبات، معلمات، حلقات، حضور، قرآن وورد، اختبارات، مستندات، جداول، تقارير) وإزالة أي صلاحية مالية أو أسعار أو إعدادات أو إدارة أدوار أو حذف.
- `functions/api/_scope.js` + `_supervisor.js` + `supervisor.js`: دور `supervisor` خارج النطاق العام، نطاقه يُحل من إسناداته (حلقات ومعلمات وطالبات الحلقات المسندة فقط)، لوحة خاصة وتقرير دوري وCSV وسجل نشاط، اعتماد/رفض أعذار الطالبات المسندات أو رفعها للإدارة مع إشعار الإدارة، حضور المعلمات، ملاحظات للمعلمة وإعلانات للحلقة مع إشعارات، متابعة الخطط والأوراد.
- إدارة الإسناد للإدارة/المالكة: منح/إيقاف دور المشرفة، إسناد/إلغاء حلقات ومعلمات، تعيين إسنادات كاملة، واستعراض دليل المشرفات، كلها مسجلة في `audit_logs`.
- `dashboard.js` + `students.js` + `attendance-excuses.js`: لوحة المشرفة في `/api/dashboard`، عزل قائمة وملف الطالبات بنطاق المشرفة، ومراجعة الأعذار مع التصعيد و403 لغير المسند.
- `src/app.js` + `src/styles/app.css`: صفحة «الإشراف» (`supervision`) لواجهة إدارة الإسناد ولوحة المشرفة الكاملة (بطاقات، حلقات، معلمات وحضور، طالبات وتقدم وتعثر، أعذار، رسائل، خطط وأوراد، تقرير دوري/CSV/طباعة، سجل تدقيق)، إضافة دور «مشرفة» إلى تسمية الأدوار وتبديل الدور، وإخفاء كل الصفحات المالية والإدارية عن المشرفة.
- `scripts/supervisor-smoke.mjs`: **66/66** فحصًا (منح الدور والإسناد، تبديل الدور، نطاق القراءة والعزل، 403 على المالية والأسعار والإعدادات والتدقيق والإدارة، حضور المعلمات، الإشعارات، الاعتماد/الرفض/التصعيد، التقارير وCSV، سجل التدقيق، وإيقاف الدور)، مع تنظيف البيانات.
- إعادة تشغيل كل الانحدارات بعد المرحلتين: `api-smoke` 45/45، `api-modules-smoke` 128/128، `price-admin-smoke` 44/44، `phase1-smoke` 64/64، `phase2-smoke` 111/111، `phase3-smoke` 126/126، وفحص متصفح فعلي للإدارة والطالبة والكافلة والمشرفة دون أخطاء JavaScript.

### الفجوات المتبقية بعد المرحلتين

- 🟡 الإرسال الخارجي للإشعارات (بريد/واتساب/SMS) وتذكيرات المواعيد المجدولة: يحتاج مزود خدمة وموافقة المالكة.
- 🟡 الدفع الإلكتروني/البوابة البنكية: المعتمد حاليًا إيداع يدوي بإثبات (كاش/تحويل/محفظة) وفواتير قابلة للطباعة/PDF.
- 🟡 تطبيق التراحيل 063–065 على الإنتاج: لم يُطبَّق أي شيء على الإنتاج أو D1 الحقيقية؛ ينتظر موافقة المالكة ومفتاح `CLOUDFLARE_API_TOKEN`.
- 🟡 اختبار E2E آلي شامل واحد من التسجيل للمتابعة المالية والتعليمية، وفحص أحجام الهاتف/اللوحي بصريًا.


---

## جولة الإغلاق — 2026-12-17

- **الهوية البصرية الجديدة**: استُبدلت ألوان الأخضر/الذهبي/الكريمي في `src/styles/app.css` و`public.css` و`src/app.js` و`index.html` وmanifest باللوحة الجديدة: الأزرق `#2563EB` للأساس والأزرار، الأسود `#14161A` للنصوص والعناوين، الرمادي `#6B7280`، الخلفية `#F3F4F6`، ولمسات البينك `#F2A7B8` والموف `#8E6BB1`. أُضيفت طبقات تحسين Mobile First وRTL وتركيز الحقول والبطاقات والجداول دون تغيير اللوجو أو الختم.
- **الأمان والتدقيق والإشعارات**: `_middleware.js` لرؤوس الأمان، `_security.js` لمحدد المعدل، `roles.js` لإدارة الأدوار، `_reminder-jobs.js` و`notifications-cron.js` للمهام المجدولة، وتوسعة `audit_logs` والتدقيق والإعدادات والقبول والصلاحيات، والترحيل `066_security_audit_and_limits.sql` (محلي فقط).
- **الاختبارات**: `api-smoke` 45/45، `api-modules-smoke` 128/128، `price-admin-smoke` 44/44، `phase1-smoke` 64/64، `phase2-smoke` 111/111، `phase3-smoke` 126/126، `phase4-smoke` 68/68، `supervisor-smoke` 66/66، و`full-cycle-smoke` 23/23، و`npm run build` ناجح. بعض اختبارات `phase1-smoke` و`price-admin-smoke` احتاجت تجهيز بيانات محلية مؤقتة ثم مُسحت بعد التشغيل.

### عوائق متبقية تحتاج قرار المالكة أو مزودًا خارجيًا

- **17.9 و4.1 و4.11** الإرسال الخارجي للبريد/واتساب/SMS: يحتاج مزود خدمة وبيانات اتصال وموافقة المالكة.
- **12.7 و16.7** رفع/تخزين إثباتات الدفع والتسجيل المرئي: يحتاج R2/مزود تخزين وتسجيل وقرار المالكة.
- **12.10** بوابة الدفع الإلكتروني: المعتمد حاليًا إيداع يدوي بإثبات وفواتير قابلة للطباعة/PDF حتى تختار المالكة البوابة.
- **22.6** تطبيق التراحيل 058–066 على الإنتاج: يحتاج موافقة المالكة ومفتاح النشر، ولم يُلمس الإنتاج أو D1 الحقيقية.
- **6.3 و6.8 و6.9 و8.5 و9.4 و10.5** وحدات مساندة (ربط برامج المعلمات، سجل مهام مستقل، معايير تقييم معتمدة، متابعة ختمات مستقلة، رفع ثنائي لمستندات الأعذار، تصنيف مستوى تلقائي): تحتاج قرار نطاق/تصميم من المالكة ولا تُنفذ دون طلب.
- **فحص بصري يدوي على 390px**: لم يتوفر متصفح آلي في البيئة؛ يُنصح بفتح الصفحات الأساسية على الهاتف أو DevTools 390px للتأكد النهائي من ظهور اللوحة الجديدة.


function renderSmartAttempt(container, attempt, questions) {
  const escapeHtml = value => {
    return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");
  };

  const parseOptions = value => {
    if (Array.isArray(value)) return value;

    if (typeof value !== "string" || !value.trim()) {
      return [];
    }

    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  };

  const renderQuestion = (question, index) => {
    const type = String(question.question_type || "").toLowerCase();
    const text = escapeHtml(question.question_text || "السؤال");
    const id = Number(question.id);
    const points = Number(question.points) || 1;

    let answerHtml = "";

    if (
      type === "mcq" ||
      type === "multiple_choice" ||
      type === "choice" ||
      type === "single_choice"
    ) {
      const options = parseOptions(question.options_json);

      answerHtml = options.length
        ? `
          <div class="test-options">
            ${options.map((option, optionIndex) => {
              const value =
                typeof option === "object"
                  ? (option.value ?? option.id ?? option.text ?? "")
                  : option;

              const label =
                typeof option === "object"
                  ? (option.label ?? option.text ?? option.value ?? "")
                  : option;

              return `
                <label class="test-option">
                  <input
                    type="radio"
                    name="question_${id}"
                    value="${escapeHtml(value)}"
                  >
                  <span>${escapeHtml(label)}</span>
                </label>
              `;
            }).join("")}
          </div>
        `
        : `
          <input
            class="form-input"
            name="question_${id}"
            type="text"
            autocomplete="off"
            placeholder="اكتب الإجابة"
          >
        `;
    } else if (
      type === "true_false" ||
      type === "boolean"
    ) {
      answerHtml = `
        <div class="test-options">
          <label class="test-option">
            <input
              type="radio"
              name="question_${id}"
              value="true"
            >
            <span>صحيح</span>
          </label>

          <label class="test-option">
            <input
              type="radio"
              name="question_${id}"
              value="false"
            >
            <span>خطأ</span>
          </label>
        </div>
      `;
    } else if (
      type === "oral" ||
      type === "memorization"
    ) {
      answerHtml = `
        <textarea
          class="form-input"
          name="question_${id}"
          rows="4"
          placeholder="سجل إجابة الطالب أو ملاحظات التصحيح اليدوي"
        ></textarea>
        <div class="status-pill">
          هذا السؤال يحتاج إلى تصحيح المعلم.
        </div>
      `;
    } else {
      answerHtml = `
        <textarea
          class="form-input"
          name="question_${id}"
          rows="3"
          placeholder="اكتب الإجابة"
        ></textarea>
      `;
    }

    return `
      <div class="card smart-test-question">
        <div class="section-heading">
          <div>
            <span class="eyebrow">السؤال ${index + 1}</span>
            <h3>${text}</h3>
          </div>
          <span class="status-pill">${points} درجة</span>
        </div>

        ${answerHtml}
      </div>
    `;
  };

  const title =
    attempt?.title ||
    "الاختبار الذكي";

  container.innerHTML = `
    <div class="card">
      <div class="section-heading">
        <div>
          <span class="eyebrow">الاختبار الذكي</span>
          <h3>${escapeHtml(title)}</h3>
          <p>
            أجب عن جميع الأسئلة ثم اضغط «تسليم الاختبار».
          </p>
        </div>

        <div>
          <span class="status-pill">
            عدد الأسئلة: ${questions.length}
          </span>
        </div>
      </div>

      <form id="smart-attempt-form">
        <div id="smart-attempt-questions">
          ${questions.map(renderQuestion).join("")}
        </div>

        <div id="smart-attempt-message"></div>

        <div>
          <button
            class="primary-button"
            type="submit"
            id="submit-smart-attempt"
          >
            تسليم الاختبار
          </button>

          <button
            class="secondary-button"
            type="button"
            id="cancel-smart-attempt"
          >
            إغلاق
          </button>
        </div>
      </form>
    </div>
  `;

  const form = container.querySelector("#smart-attempt-form");
  const message = container.querySelector("#smart-attempt-message");
  const submitButton =
    container.querySelector("#submit-smart-attempt");

  container
    .querySelector("#cancel-smart-attempt")
    ?.addEventListener("click", () => {
      container.innerHTML = "";
    });

  form?.addEventListener("submit", async event => {
    event.preventDefault();

    if (!Number.isInteger(Number(attempt?.id))) {
      message.innerHTML =
        `<div class="status-pill">رقم محاولة الاختبار غير صالح.</div>`;
      return;
    }

    const attemptId = Number(attempt.id);

    const answers = questions.map(question => {
      const questionId = Number(question.id);
      const field =
        form.querySelector(`[name="question_${questionId}"]:checked`) ||
        form.querySelector(`[name="question_${questionId}"]`);

      const value = field?.value ?? "";

      const type =
        String(question.question_type || "").toLowerCase();

      if (
        type === "mcq" ||
        type === "multiple_choice" ||
        type === "choice" ||
        type === "single_choice"
      ) {
        return {
          attempt_question_id: questionId,
          selected_option: value,
          answer_text: ""
        };
      }

      return {
        attempt_question_id: questionId,
        selected_option: "",
        answer_text: value
      };
    });

    const unanswered = answers.filter(answer => {
      return !String(
        answer.selected_option || answer.answer_text || ""
      ).trim();
    }).length;

    if (unanswered > 0) {
      const confirmed = window.confirm(
        `يوجد ${unanswered} سؤال بدون إجابة. هل تريد تسليم الاختبار؟`
      );

      if (!confirmed) {
        return;
      }
    }

    submitButton.disabled = true;
    message.innerHTML =
      `<div class="status-pill">جاري تصحيح الاختبار...</div>`;

    try {
      const response = await fetch(
        "/api/test-engine?action=submit",
        {
          method: "PATCH",
          credentials: "include",
          headers: {
            "Content-Type": "application/json",
            "Accept": "application/json"
          },
          body: JSON.stringify({
            attempt_id: attemptId,
            answers
          })
        }
      );

      const payload =
        await response.json().catch(() => ({}));

      if (!response.ok) {
        throw new Error(
          payload?.error ||
          payload?.message ||
          `HTTP ${response.status}`
        );
      }

      const result =
        payload?.data?.result ||
        payload?.result ||
        {};

      const savedAnswers =
        Array.isArray(payload?.data?.answers)
          ? payload.data.answers
          : [];

      const manualPending =
        Boolean(
          result.manual_pending ||
          savedAnswers.some(
            answer => answer.auto_graded === false
          )
        );

      const score =
        Number(result.score);

      const maxScore =
        Number(result.max_score);

      const percentage =
        Number(result.percentage);

      message.innerHTML = `
        <div class="card">
          <div class="section-heading">
            <div>
              <span class="eyebrow">تم التسليم</span>
              <h3>
                ${
                  manualPending
                    ? "تم تسليم الاختبار ويحتاج بعض الأسئلة إلى تصحيح المعلم."
                    : "تم تصحيح الاختبار بنجاح."
                }
              </h3>
            </div>
          </div>

          <div class="form-grid">
            <div class="status-pill">
              الدرجة:
              ${
                Number.isFinite(score)
                  ? score
                  : "—"
              }
              /
              ${
                Number.isFinite(maxScore)
                  ? maxScore
                  : "—"
              }
            </div>

            <div class="status-pill">
              النسبة:
              ${
                Number.isFinite(percentage)
                  ? `${percentage}%`
                  : "—"
              }
            </div>

            ${
              manualPending
                ? `
                  <div class="status-pill">
                    الحالة: بانتظار تصحيح المعلم
                  </div>
                `
                : ""
            }
          </div>
        </div>
      `;

      submitButton.remove();
    } catch (error) {
      message.innerHTML =
        `<div class="status-pill">${escapeHtml(
          error?.message ||
          "تعذر تسليم الاختبار."
        )}</div>`;

      submitButton.disabled = false;
    }
  });
}

export class App {
  constructor(root) {
    this.root = root;
    this.user = null;
    this.active = "dashboard";
    this.mobileOpen = false;
    this.classroom = null;
    this.render();
  }

  async render() {
    this.root.innerHTML = `
      <div class="app-shell" dir="rtl">
        <aside class="sidebar" id="sidebar">
          <div class="brand">
            <div class="brand-mark">أ</div>
            <div>
              <div class="brand-title">الأوَّابين</div>
              <div class="brand-subtitle">أكاديمية القرآن والتعليم</div>
            </div>
          </div>

          <nav class="main-navigation">
            ${this.navigationItems()}
          </nav>

          <div class="sidebar-footer">
            <div class="security-badge">
              <span>●</span>
              <div>
                <strong>منصة آمنة</strong>
                <small>صلاحيات وحماية متقدمة</small>
              </div>
            </div>
          </div>
        </aside>

        <div class="main-content">
          <header class="topbar">
            <button class="mobile-menu" id="mobile-menu" type="button">☰</button>
            <div class="page-heading">
              <h1 id="page-title">لوحة التحكم</h1>
              <small id="page-subtitle">نظرة شاملة على الأكاديمية</small>
            </div>
            <div class="topbar-actions">
              <button class="icon-button notification-topbar-button" id="notification-topbar-button" type="button" title="الإشعارات" aria-label="الإشعارات">
                <span>🔔</span>
                <span class="notification-count-badge" id="notification-count-badge" hidden>0</span>
              </button>
              <div class="topbar-user" id="topbar-user">جاري التحقق...</div>
            </div>
          </header>

          <main class="page-content" id="app-content">
            <div class="loading-state">
              <div class="loading-spinner"></div>
              <h2>جاري تجهيز منصة الأوَّابين...</h2>
              <p>يتم التحقق من جلسة الدخول وتأمين حسابك.</p>
            </div>
          </main>
        </div>
      </div>
    `;

    this.root.querySelector("#mobile-menu").addEventListener("click", () => {
      this.mobileOpen = !this.mobileOpen;
      this.root.querySelector("#sidebar").classList.toggle("open", this.mobileOpen);
    });

    this.root.querySelector("#notification-topbar-button")?.addEventListener("click", () => {
      this.active = "notifications";
      this.root.querySelectorAll(".nav-item").forEach((item) => {
        item.classList.toggle("active", item.dataset.page === "notifications");
      });
      this.renderModule("notifications");
    });

    try {
      const response = await fetch("/api/auth?action=me", {
        credentials: "include",
        headers: { Accept: "application/json" }
      });

      const data = await response.json().catch(() => ({}));

      if (response.ok && data.authenticated) {
        this.user = data.user;
        this.updateUser();
        this.refreshNavigation();
        this.renderDashboard();
        this.refreshNotificationCount();
      } else {
        this.renderPublicLanding();
      }
    } catch {
      this.renderPublicLanding(
        "تعذر الاتصال بخدمة تسجيل الدخول."
      );
    }
  }

  async renderIndividualBookingModule() {
    const content = this.root.querySelector("#app-content");
    if (!content) return;

    if (this.user?.role !== "student") {
      this.setHeading("الحجز الفردي", "هذه الخدمة مخصصة للطلاب");
      content.innerHTML = "<section class=\"content-card\"><h2>الخدمة مخصصة للطلاب</h2><p>يمكن للطالب حجز جلسة فردية ومتابعة طلباته من هنا.</p></section>";
      return;
    }

    this.setHeading("الحجز الفردي", "احجزي جلسة فردية واختاري الموعد المناسب لك");

    content.innerHTML = `
      <section class="content-card" id="individual-booking-root">
        <div class="section-heading">
          <div>
            <span class="eyebrow">جلسة فردية</span>
            <h2>احجزي جلسة فردية</h2>
            <p>اختاري نوع الجلسة ثم اليوم والموعد المناسب.</p>
          </div>
          <span class="status-pill">الحجز الفردي</span>
        </div>

        <div id="individual-booking-message"></div>

        <div class="form-grid">
          <label>
            نوع الجلسة
            <select id="individual-offering">
              <option value="">جاري تحميل الجلسات...</option>
            </select>
          </label>

          <label>
            اليوم
            <input id="individual-date" type="date">
          </label>
        </div>

        <div id="individual-offering-info"></div>

        <div class="section-heading" style="margin-top:20px">
          <div>
            <span class="eyebrow">المواعيد</span>
            <h3>المواعيد المتاحة</h3>
          </div>
        </div>

        <div id="individual-slots">
          <div class="empty-state">اختاري نوع الجلسة واليوم.</div>
        </div>

        <div class="section-heading" style="margin-top:28px">
          <div>
            <span class="eyebrow">المتابعة</span>
            <h3>طلباتي وحجوزاتي</h3>
          </div>
        </div>

        <div id="individual-my-requests"><div class="empty-state">جاري التحميل...</div></div>
        <div id="individual-my-bookings" style="margin-top:16px"><div class="empty-state">جاري التحميل...</div></div>

        <div class="section-heading" style="margin-top:28px">
          <div>
            <span class="eyebrow">دعم تعليمي سري</span>
            <h3>هل تحتاجين مساعدة في تكلفة الحلقة أو المستوى؟</h3>
            <p>يمكنك إرسال طلب دعم تعليمي بسرية، وتتم مراجعته وفق الحاجة وتوفر التمويل.</p>
          </div>
        </div>

        <div class="content-card" id="educational-support-root">
          <div id="educational-support-message"></div>

          <div class="form-grid">
            <label>
              نوع الدعم
              <select id="support-scope">
                <option value="subscription">اشتراك</option>
                <option value="circle">حلقة</option>
                <option value="level">مستوى</option>
                <option value="other">أخرى</option>
              </select>
            </label>

            <label>
              عدد الأشهر المطلوبة
              <input id="support-months" type="number" min="1" step="1" placeholder="مثال: 1">
            </label>

            <label>
              المبلغ المطلوب إن كان محددًا
              <input id="support-amount" type="number" min="0" step="1" placeholder="اختياري">
            </label>
          </div>

          <label style="display:block;margin-top:14px">
            سبب طلب الدعم
            <textarea id="support-reason" rows="4" maxlength="2000"
              placeholder="اكتبي باختصار ما ترغبين في توضيحه للجنة المراجعة..."></textarea>
          </label>

          <label style="display:block;margin-top:14px">
            ملاحظة عن الالتزام
            <textarea id="support-commitment" rows="3"
              placeholder="اختياري: أي ملاحظة تساعد في توضيح التزامك بالدراسة والمتابعة."></textarea>
          </label>

          <div style="margin-top:14px">
            <button class="primary-button" id="support-submit" type="button">
              إرسال طلب الدعم بسرية
            </button>
          </div>

          <div id="educational-support-history" style="margin-top:18px">
            <div class="empty-state">جاري تحميل طلبات الدعم السابقة...</div>
          </div>
        </div>
      </section>
    `;

    const root = content.querySelector("#individual-booking-root");
    const offeringSelect = root.querySelector("#individual-offering");
    const dateInput = root.querySelector("#individual-date");
    const slotsBox = root.querySelector("#individual-slots");
    const offeringInfo = root.querySelector("#individual-offering-info");
    const messageBox = root.querySelector("#individual-booking-message");
    const requestsBox = root.querySelector("#individual-my-requests");
    const bookingsBox = root.querySelector("#individual-my-bookings");

    const supportRoot = root.querySelector("#educational-support-root");
    const supportMessage = root.querySelector("#educational-support-message");
    const supportScope = root.querySelector("#support-scope");
    const supportMonths = root.querySelector("#support-months");
    const supportAmount = root.querySelector("#support-amount");
    const supportReason = root.querySelector("#support-reason");
    const supportCommitment = root.querySelector("#support-commitment");
    const supportSubmit = root.querySelector("#support-submit");
    const supportHistory = root.querySelector("#educational-support-history");

    const supportStatus = (value) => ({
      pending_review: "قيد المراجعة",
      needs_info: "تحتاج معلومات إضافية",
      approved: "تمت الموافقة",
      partially_approved: "تمت الموافقة جزئيًا",
      waiting_funding: "في انتظار توفر التمويل",
      rejected: "لم تتم الموافقة حاليًا",
      closed: "مغلق"
    }[value] || value || "—");

    const loadSupportRequests = async () => {
      try {
        const response = await this.apiGet("/api/sponsorship-support");
        const rows = Array.isArray(response?.data) ? response.data : [];

        if (!rows.length) {
          supportHistory.innerHTML =
            '<div class="empty-state">لا توجد طلبات دعم سابقة.</div>';
          return;
        }

        supportHistory.innerHTML = `
          <div class="section-heading">
            <div>
              <span class="eyebrow">المتابعة</span>
              <h4>طلبات الدعم السابقة</h4>
            </div>
          </div>
          <div style="display:grid;gap:10px">
            ${rows.map((row) => `
              <div class="content-card" style="padding:12px">
                <strong>${esc(supportStatus(row.status))}</strong>
                <div style="margin-top:6px">${esc(row.public_message || "")}</div>
                <div style="margin-top:6px">
                  النطاق: ${esc({
                    subscription: "اشتراك",
                    circle: "حلقة",
                    level: "مستوى",
                    other: "أخرى"
                  }[row.requested_scope] || row.requested_scope)}
                </div>
                ${row.requested_months ? `<div style="margin-top:4px">المدة المطلوبة: ${esc(row.requested_months)} شهر</div>` : ""}
                ${row.eligibility_review_until ? `<div style="margin-top:4px">المراجعة حتى: ${esc(row.eligibility_review_until)}</div>` : ""}
              </div>
            `).join("")}
          </div>
        `;
      } catch {
        supportHistory.innerHTML =
          '<div class="empty-state">تعذر تحميل طلبات الدعم حاليًا.</div>';
      }
    };

    supportSubmit?.addEventListener("click", async () => {
      const reason = String(supportReason?.value || "").trim();

      if (reason.length < 10) {
        supportMessage.innerHTML =
          '<div class="quick-strip">يرجى كتابة سبب مختصر لطلب الدعم.</div>';
        supportReason?.focus();
        return;
      }

      supportSubmit.disabled = true;
      supportMessage.innerHTML =
        '<div class="quick-strip">جاري إرسال الطلب بسرية...</div>';

      try {
        const payload = {
          action: "request_support",
          requested_scope: supportScope?.value || "subscription",
          requested_months: supportMonths?.value || null,
          requested_amount: supportAmount?.value || null,
          reason,
          commitment_note: String(supportCommitment?.value || "").trim()
        };

        const response = await this.apiPost(
          "/api/sponsorship-support",
          payload
        );

        supportMessage.innerHTML =
          `<div class="quick-strip">${esc(
            response?.data?.public_message ||
            "تم استلام طلبك وسيتم مراجعته بسرية."
          )}</div>`;

        if (supportMonths) supportMonths.value = "";
        if (supportAmount) supportAmount.value = "";
        if (supportReason) supportReason.value = "";
        if (supportCommitment) supportCommitment.value = "";

        await loadSupportRequests();
      } catch (error) {
        const code = String(error?.message || "");
        const errors = {
          SPONSORSHIP_SEATS_CLOSED:
            "التقديم على الدعم مغلق حاليًا من إدارة الأكاديمية.",
          ACTIVE_SUPPORT_REQUEST_EXISTS:
            "لديك طلب دعم قائم بالفعل، ويمكنك متابعة حالته في الأسفل.",
          SUPPORT_REASON_REQUIRED:
            "يرجى كتابة سبب طلب الدعم.",
          SUPPORT_REASON_TOO_LONG:
            "سبب الطلب أطول من الحد المسموح."
        };

        supportMessage.innerHTML =
          `<div class="quick-strip">${esc(
            errors[code] || "تعذر إرسال طلب الدعم حاليًا."
          )}</div>`;

        await loadSupportRequests();
      } finally {
        supportSubmit.disabled = false;
      }
    });

    const now = new Date();
    const today = new Date(now.getTime() - now.getTimezoneOffset() * 60000)
      .toISOString().slice(0, 10);
    dateInput.value = today;
    dateInput.min = today;

    const esc = (value) => this.escape(String(value ?? "—"));

    const message = (text) => {
      messageBox.innerHTML = `<div class="content-card" style="margin:12px 0;padding:12px">${esc(text)}</div>`;
    };

    const money = (amount, currency = "EGP") => {
      const value = Number(amount);
      if (!Number.isFinite(value)) return "—";
      return `${value.toLocaleString("ar-EG")} ${esc(currency)}`;
    };

    const status = (value) => ({
      pending: "قيد المراجعة",
      confirmed: "مؤكد",
      completed: "مكتمل",
      cancelled: "ملغى",
      rejected: "مرفوض"
    }[value] || value || "—");

    let offerings = [];

    const renderOffering = () => {
      const selected = offerings.find((o) => String(o.id) === String(offeringSelect.value));
      if (!selected) {
        offeringInfo.innerHTML = "";
        return;
      }
      offeringInfo.innerHTML = `<div class="content-card" style="margin-top:14px"><span class="eyebrow">تفاصيل الجلسة</span><h4>${esc(selected.name)}</h4>${selected.description ? `<p>${esc(selected.description)}</p>` : ""}<strong>${money(selected.price, selected.currency)}</strong><span style="margin-inline-start:10px">${esc(selected.duration_minutes)} دقيقة</span></div>`;
    };

    const loadOfferings = async () => {
      const response = await this.apiGet("/api/individual-session-offerings");
      offerings = Array.isArray(response?.data) ? response.data : [];

      if (!offerings.length) {
        offeringSelect.innerHTML = "<option value=\"\">لا توجد جلسات متاحة حاليًا</option>";
        offeringInfo.innerHTML = "<div class=\"empty-state\">لا توجد عروض جلسات فردية متاحة حاليًا.</div>";
        return;
      }

      offeringSelect.innerHTML =
        "<option value=\"\">اختاري نوع الجلسة</option>" +
        offerings.map((o) => `<option value="${esc(o.id)}">${esc(o.name)} — ${money(o.price, o.currency)} — ${esc(o.duration_minutes)} دقيقة</option>`).join("");
      renderOffering();
    };

    const loadRequests = async () => {
      try {
        const response = await this.apiGet("/api/individual-scheduling?type=requests");
        const rows = Array.isArray(response?.data) ? response.data : [];
        if (!rows.length) {
          requestsBox.innerHTML = "<div class=\"empty-state\">لا توجد طلبات حجز حتى الآن.</div>";
          return;
        }
        requestsBox.innerHTML = `<div class="content-card"><div class="section-heading"><h4>طلباتي</h4><span class="status-pill">${rows.length} طلب</span></div><div style="display:grid;gap:10px">${rows.map((r) => `<div class="content-card" style="padding:12px"><strong>${esc(r.teacher_name || "المعلم")}</strong><div>${esc(r.requested_date)} — ${esc(r.requested_start_time)} إلى ${esc(r.requested_end_time)}</div><div style="margin-top:6px">الحالة: <strong>${esc(status(r.status))}</strong></div>${r.teacher_response_note ? `<div style="margin-top:6px">ملاحظة: ${esc(r.teacher_response_note)}</div>` : ""}</div>`).join("")}</div></div>`;
      } catch {
        requestsBox.innerHTML = "<div class=\"empty-state\">تعذر تحميل طلبات الحجز.</div>";
      }
    };

    const loadBookings = async () => {
      try {
        const response = await this.apiGet("/api/individual-scheduling?type=bookings");
        const rows = Array.isArray(response?.data) ? response.data : [];
        if (!rows.length) {
          bookingsBox.innerHTML = "<div class=\"empty-state\">لا توجد حجوزات مؤكدة حتى الآن.</div>";
          return;
        }
        bookingsBox.innerHTML = `<div class="content-card"><div class="section-heading"><h4>جلساتي الفردية</h4></div><div style="display:grid;gap:10px">${rows.map((b) => { const o = offerings.find((x) => String(x.id) === String(b.offering_id)); return `<div class="content-card" style="padding:12px"><strong>${esc(b.teacher_name || "المعلم")}</strong><div>${esc(b.booking_date)} — ${esc(b.start_time)} إلى ${esc(b.end_time)}</div>${o ? `<div style="margin-top:6px">الجلسة: ${esc(o.name)}</div><div style="margin-top:6px">المبلغ: <strong>${money(o.price, o.currency)}</strong></div>` : ""}<div style="margin-top:6px">حالة الجلسة: <strong>${esc(status(b.status))}</strong></div></div>`; }).join("")}</div></div>`;
      } catch {
        bookingsBox.innerHTML = "<div class=\"empty-state\">تعذر تحميل الحجوزات.</div>";
      }
    };

    const minutes = (time) => {
      const parts = String(time || "").split(":");
      if (parts.length < 2) return NaN;
      return Number(parts[0]) * 60 + Number(parts[1]);
    };

    const addMinutes = (time, amount) => {
      const value = minutes(time) + Number(amount);
      if (!Number.isFinite(value)) return time;
      const h = Math.floor(value / 60) % 24;
      const m = value % 60;
      return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
    };

    const loadSlots = async () => {
      const offering = offerings.find((o) => String(o.id) === String(offeringSelect.value));
      if (!offering || !dateInput.value) {
        slotsBox.innerHTML = "<div class=\"empty-state\">اختاري نوع الجلسة واليوم.</div>";
        return;
      }

      slotsBox.innerHTML = "<div class=\"empty-state\">جاري تحميل المواعيد...</div>";

      try {
        const response = await this.apiGet("/api/individual-scheduling?type=slots&date=" + encodeURIComponent(dateInput.value));
        const rows = Array.isArray(response?.data) ? response.data : [];
        const duration = Number(offering.duration_minutes);

        const usable = rows.filter((slot) => {
          const start = slot.start_time || slot.startTime;
          const end = slot.end_time || slot.endTime;
          return start && end && Number.isFinite(duration) && minutes(end) - minutes(start) >= duration;
        });

        if (!usable.length) {
          slotsBox.innerHTML = "<div class=\"empty-state\">لا يوجد موعد مناسب لمدة الجلسة المختارة في هذا اليوم.</div>";
          return;
        }

        slotsBox.innerHTML = `<div style="display:grid;gap:10px">${usable.map((slot) => {
          const teacherId = slot.teacher_id ?? slot.teacherId;
          const teacherName = slot.teacher_name ?? slot.teacherName ?? slot.teacher?.full_name ?? "المعلم";
          const start = slot.start_time ?? slot.startTime;
          const slotId = slot.id ?? slot.slot_id ?? slot.availability_slot_id;
          const end = addMinutes(start, duration);
          return `<button type="button" class="secondary-button individual-slot-btn" data-slot-id="${esc(slotId)}" data-teacher-id="${esc(teacherId)}" data-start="${esc(start)}" data-end="${esc(end)}" style="text-align:right;padding:14px"><strong>${esc(teacherName)}</strong><br>${esc(start)} — ${esc(end)}<br><small>${esc(duration)} دقيقة</small></button>`;
        }).join("")}</div>`;

        slotsBox.querySelectorAll(".individual-slot-btn").forEach((button) => {
          button.addEventListener("click", async () => {
            button.disabled = true;
            try {
              await this.apiPost("/api/individual-scheduling", {
                action: "request",
                availability_slot_id: Number(button.dataset.slotId),
                teacher_id: Number(button.dataset.teacherId),
                offering_id: Number(offering.id),
                requested_date: dateInput.value,
                requested_start_time: button.dataset.start,
                requested_end_time: button.dataset.end
              });
              message("تم إرسال طلب الحجز بنجاح. ستظهر حالة الطلب في قسم طلباتي.");
              await loadRequests();
              await loadBookings();
              await loadSlots();
            } catch (error) {
              const code = String(error?.message || "");
              const errors = {
                INDIVIDUAL_BOOKING_CLOSED: "الحجز الفردي مغلق حاليًا من إدارة الأكاديمية.",
                TIME_ALREADY_BOOKED: "هذا الموعد تم حجزه بالفعل.",
                TIME_ALREADY_REQUESTED: "يوجد طلب آخر على هذا الموعد.",
                SLOT_NOT_AVAILABLE: "هذا الموعد لم يعد متاحًا.",
                REQUEST_DURATION_MUST_MATCH_OFFERING: "مدة الموعد لا تطابق مدة الجلسة المختارة."
              };
              message(errors[code] || "تعذر إرسال طلب الحجز. قد يكون الموعد حُجز قبل الإرسال.");
            } finally {
              button.disabled = false;
            }
          });
        });
      } catch {
        slotsBox.innerHTML = "<div class=\"empty-state\">تعذر تحميل المواعيد المتاحة.</div>";
      }
    };

    offeringSelect.addEventListener("change", async () => {
      renderOffering();
      await loadSlots();
    });
    dateInput.addEventListener("change", loadSlots);

    try {
      await loadOfferings();
      await Promise.all([
        loadRequests(),
        loadBookings(),
        loadSupportRequests()
      ]);
    } catch {
      message("تعذر تحميل بيانات الحجز الفردي حاليًا.");
    }
  }


  nav(id, title, subtitle) {
    return `
      <button class="nav-item ${this.active === id ? "active" : ""}" data-page="${id}" type="button">
        <span>${title}</span>
        <small>${subtitle}</small>
      </button>
    `;
  }

  updateUser() {
    const el = this.root.querySelector("#topbar-user");
    if (!el) return;

    const name = this.escape(this.user?.full_name || "المستخدم");
    const roles = this.allRoles();
    const active = this.user?.active_role || this.user?.role;

    el.innerHTML = `<strong>${name}</strong><small>${this.escape(
      this.roleLabel(active)
    )}</small>${
      roles.length > 1
        ? `<div class="role-switcher" style="display:flex;gap:4px;flex-wrap:wrap;margin-top:4px;">${roles
            .map(
              (role) =>
                `<button type="button" class="secondary-button" data-switch-role="${this.escape(role)}" style="padding:3px 8px;font-size:11px;${role === active ? "border-color:#14161a;font-weight:700;" : ""}">${this.escape(this.roleLabel(role))}</button>`
            )
            .join("")}</div>`
        : ""
    }`;

    el.querySelectorAll("[data-switch-role]").forEach((button) => {
      button.addEventListener("click", () => this.switchRole(button.dataset.switchRole));
    });
  }

  async switchRole(role) {
    if (!role || role === (this.user?.active_role || this.user?.role)) return;

    try {
      const response = await fetch("/api/auth?action=switch-role", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ role }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.success) {
        throw new Error(data.message || data.error || "تعذر تبديل الدور.");
      }
      this.user = { ...this.user, ...data.user };
      this.active = "dashboard";
      this.updateUser();
      this.refreshNavigation();
      await this.renderDashboard();
    } catch (error) {
      window.alert(error?.message || "تعذر تبديل الدور.");
    }
  }

  refreshNavigation() {
    const nav = this.root.querySelector(".main-navigation");

    if (!nav) return;

    nav.innerHTML = this.navigationItems();

    const activeItem = nav.querySelector(
      `.nav-item[data-page="${this.active}"]`
    );

    activeItem?.classList.add("active");
  }

  bindNavigation() {
    this.root.querySelectorAll(".nav-item").forEach((button) => {
      button.addEventListener("click", () => {
        this.active = button.dataset.page;
        this.root.querySelectorAll(".nav-item").forEach((item) => item.classList.remove("active"));
        button.classList.add("active");

        const sidebar = this.root.querySelector("#sidebar");
        sidebar?.classList.remove("open");
        this.mobileOpen = false;

        if (this.active === "dashboard") {
          this.renderDashboard();
        } else if (this.active === "admissions") {
          this.renderAdmissionsModule();
        } else {
          this.renderModule(this.active);
        }
      });
    });
  }

  stat(icon, label, value, hint) {
    return `
      <article class="stat-card">
        <div class="stat-icon">${icon}</div>
        <span>${label}</span>
        <strong>${value}</strong>
        <small>${hint}</small>
      </article>
    `;
  }

  feature(icon, title, description, page) {
    return `
      <article class="feature-card">
        <div class="feature-icon">${icon}</div>
        <h3>${title}</h3>
        <p>${description}</p>
        <button class="secondary-button" type="button" data-page-action="${page}">فتح القسم</button>
      </article>
    `;
  }


  async renderMotivationModule(page = "achievements") {
    const title =
      page === "competitions"
        ? "المسابقات والتحديات"
        : "المسار التحفيزي";

    const subtitle =
      page === "competitions"
        ? "تحديات تشجيعية مرتبطة بالتقدم الحقيقي."
        : "رحلة نقاط وإنجازات تشجع الاستمرار في القرآن والتعلم.";

    this.root.innerHTML = `
      <section class="aw-motivation">
        <div class="aw-motivation-hero">
          <div>
            <span class="aw-motivation-kicker">أكاديمية الأوابين</span>
            <h2>${title}</h2>
            <p>${subtitle}</p>
          </div>
          <div class="aw-motivation-icon">★</div>
        </div>

        <div id="aw-motivation-content">
          <div class="aw-motivation-loading">
            جاري تحميل المسار التحفيزي...
          </div>
        </div>
      </section>
    `;

    try {
      const data = await this.apiGet(
        "/api/motivation"
      );

      const content =
        document.getElementById(
          "aw-motivation-content"
        );

      if (!content) return;

      if (!data?.success || !data.summary) {
        content.innerHTML = `
          <div class="aw-motivation-empty">
            <strong>المسار التحفيزي</strong>
            <p>
              ${data?.message || "لا توجد بيانات تحفيزية لهذا الحساب حاليًا."}
            </p>
          </div>
        `;
        return;
      }

      const summary = data.summary;

      const points =
        Number(summary.points?.totalPoints || 0);

      const level =
        summary.level || null;

      const nextLevel =
        summary.nextLevel || null;

      const nextPoints =
        nextLevel
          ? Number(nextLevel.min_points || 0)
          : null;

      const currentLevelPoints =
        level
          ? Number(level.min_points || 0)
          : 0;

      const progress =
        nextPoints !== null &&
        nextPoints > currentLevelPoints
          ? Math.max(
              0,
              Math.min(
                100,
                ((points - currentLevelPoints) /
                  (nextPoints - currentLevelPoints)) *
                  100
              )
            )
          : 100;

      const achievements =
        Array.isArray(summary.achievements)
          ? summary.achievements
          : [];

      const recentEvents =
        Array.isArray(summary.recentEvents)
          ? summary.recentEvents
          : [];

      const challenges =
        Array.isArray(summary.activeChallenges)
          ? summary.activeChallenges
          : [];

      const availableChallenges =
        Array.isArray(summary.availableChallenges)
          ? summary.availableChallenges
          : [];

      const eventTotals =
        Array.isArray(summary.eventTotals)
          ? summary.eventTotals
          : [];

      content.innerHTML = `
        <div class="aw-motivation-summary">

          <article class="aw-motivation-card aw-motivation-points">
            <span>الرصيد التحفيزي</span>
            <strong>${points}</strong>
            <small>نقطة</small>
          </article>

          <article class="aw-motivation-card">
            <span>المستوى التحفيزي</span>
            <strong>
              ${level?.icon || "🌱"}
              ${level?.name || "البداية المباركة"}
            </strong>
            <small>
              ${level?.description || "بداية رحلة الاستمرار والإنجاز."}
            </small>
          </article>

          <article class="aw-motivation-card">
            <span>الإنجازات</span>
            <strong>${achievements.length}</strong>
            <small>شارات مكتسبة</small>
          </article>

        </div>

        <article class="aw-motivation-panel">

          <div class="aw-motivation-panel-head">
            <div>
              <h3>طريق التقدم</h3>
              <p>
                النقاط هنا للتشجيع فقط، وليست درجة أكاديمية.
              </p>
            </div>

            ${
              nextLevel
                ? `<strong>${nextPoints} نقطة للمستوى التالي</strong>`
                : `<strong>أعلى مستوى تحفيزي</strong>`
            }
          </div>

          <div class="aw-motivation-progress">
            <span style="width:${progress}%"></span>
          </div>

          <div class="aw-motivation-progress-labels">
            <span>${currentLevelPoints} نقطة</span>
            <span>${nextLevel ? nextPoints : points} نقطة</span>
          </div>

        </article>

        <div class="aw-motivation-grid">

          <article class="aw-motivation-panel">

            <div class="aw-motivation-panel-head">
              <h3>الشارات والإنجازات</h3>
              <span>${achievements.length}</span>
            </div>

            ${
              achievements.length
                ? `
                  <div class="aw-achievements">
                    ${achievements.map((item) => `
                      <div class="aw-achievement">

                        <div class="aw-achievement-icon">
                          ${item.icon || "★"}
                        </div>

                        <div>
                          <strong>
                            ${item.name || "إنجاز"}
                          </strong>

                          <p>
                            ${item.description || ""}
                          </p>
                        </div>

                      </div>
                    `).join("")}
                  </div>
                `
                : `
                  <div class="aw-motivation-empty">
                    لم تُسجل شارات بعد.
                    كل تقدم حقيقي في الرحلة يمكن أن يصنع إنجازًا جديدًا.
                  </div>
                `
            }

          </article>

          <article class="aw-motivation-panel">

            <div class="aw-motivation-panel-head">
              <h3>مصادر النقاط</h3>
            </div>

            ${
              eventTotals.length
                ? `
                  <div class="aw-motivation-source-list">

                    ${eventTotals.map((item) => `
                      <div class="aw-motivation-source">
                        <span>
                          ${this.motivationEventLabel(item.event_type)}
                        </span>

                        <strong>
                          ${Number(item.points || 0)} نقطة
                        </strong>
                      </div>
                    `).join("")}

                  </div>
                `
                : `
                  <div class="aw-motivation-empty">
                    لم تُسجل أحداث نقاط بعد.
                  </div>
                `
            }

          </article>

        </div>

        <article class="aw-motivation-panel">

          <div class="aw-motivation-panel-head">
            <div>
              <h3>التحديات الحالية</h3>
              <p>
                تحديات تشجيعية اختيارية مرتبطة بالتقدم.
              </p>
            </div>
          </div>

          ${
            challenges.length
              ? `
                <div class="aw-challenge-list">

                  ${challenges.map((item) => `
                    <div class="aw-challenge">

                      <div>
                        <strong>
                          ${item.title || "تحدٍ"}
                        </strong>

                        <p>
                          ${item.description || ""}
                        </p>
                      </div>

                      <div class="aw-challenge-value">
                        ${Number(item.progress_value || 0)}
                        ${
                          item.target_value !== null &&
                          item.target_value !== undefined
                            ? ` / ${Number(item.target_value)}`
                            : ""
                        }
                      </div>

                    </div>
                  `).join("")}

                </div>
              `
              : `
                <div class="aw-motivation-empty">
                  لا توجد تحديات نشطة حاليًا.
                </div>
              `
          }

        </article>

        <article class="aw-motivation-panel">

          <div class="aw-motivation-panel-head">
            <div>
              <h3>تحديات متاحة</h3>
              <p>
                يمكنك اختيار التحديات المناسبة والانضمام إليها.
              </p>
            </div>
          </div>

          ${
            availableChallenges.length
              ? `
                <div class="aw-challenge-list">

                  ${availableChallenges.map((item) => `
                    <div class="aw-challenge">

                      <div>
                        <strong>
                          ${item.title || "تحدٍ جديد"}
                        </strong>

                        <p>
                          ${item.description || ""}
                        </p>

                        ${
                          item.end_date
                            ? `
                              <small>
                                ينتهي في ${item.end_date}
                              </small>
                            `
                            : ""
                        }
                      </div>

                      <div>
                        <div class="aw-challenge-value">
                          ${
                            item.reward_points !== null &&
                            item.reward_points !== undefined
                              ? `${Number(item.reward_points)} نقطة`
                              : "تحدٍ تحفيزي"
                          }
                        </div>

                        <button
                          class="secondary-button aw-challenge-join"
                          type="button"
                          data-challenge-id="${Number(item.id)}"
                        >
                          انضمام للتحدي
                        </button>
                      </div>

                    </div>
                  `).join("")}

                </div>
              `
              : `
                <div class="aw-motivation-empty">
                  لا توجد تحديات جديدة متاحة لك حاليًا.
                </div>
              `
          }

        </article>

        <article class="aw-motivation-panel">

          <div class="aw-motivation-panel-head">

            <div>
              <h3>آخر الإنجازات</h3>
              <p>
                سجل شفاف للأحداث التي أضافت إلى الرصيد.
              </p>
            </div>

          </div>

          ${
            recentEvents.length
              ? `
                <div class="aw-motivation-events">

                  ${recentEvents.map((item) => `
                    <div class="aw-motivation-event">

                      <div>
                        <strong>
                          ${item.reason || "إنجاز تحفيزي"}
                        </strong>

                        <small>
                          ${this.motivationEventLabel(item.event_type)}
                        </small>
                      </div>

                      <strong class="aw-event-points">
                        ${Number(item.points || 0) > 0 ? "+" : ""}
                        ${Number(item.points || 0)}
                      </strong>

                    </div>
                  `).join("")}

                </div>
              `
              : `
                <div class="aw-motivation-empty">
                  سيظهر هنا سجل التقدم التحفيزي.
                </div>
              `
          }

        </article>
      `;

      content
        .querySelectorAll(".aw-challenge-join")
        .forEach((button) => {
          button.addEventListener("click", async () => {
            const challengeId =
              Number(button.dataset.challengeId);

            if (!Number.isInteger(challengeId) || challengeId <= 0) {
              return;
            }

            const originalText = button.textContent;

            button.disabled = true;
            button.textContent = "جارٍ الانضمام...";

            try {
              const result = await this.apiPost(
                "/api/motivation",
                {
                  action: "join_challenge",
                  challenge_id: challengeId,
                }
              );

              if (!result?.success) {
                throw new Error(
                  result?.message ||
                  "تعذر الانضمام إلى التحدي."
                );
              }

              await this.renderMotivationModule(page);
            } catch (error) {
              console.error(
                "Challenge join error",
                error
              );

              button.disabled = false;
              button.textContent = originalText;

              alert(
                error?.message ||
                "تعذر الانضمام إلى التحدي."
              );
            }
          });
        });

    } catch (error) {
      console.error(
        "Motivation module error",
        error
      );

      const content =
        document.getElementById(
          "aw-motivation-content"
        );

      if (content) {
        content.innerHTML = `
          <div class="aw-motivation-empty">
            تعذر تحميل المسار التحفيزي حاليًا.
          </div>
        `;
      }
    }
  }

  motivationEventLabel(type) {
    const labels = {
      quran_progress: "تقدم قرآني",
      wird_completion: "إتمام الورد",
      buddy_followup: "متابعة مع الرفيقة",
      attendance: "حضور",
      test: "اختبار",
    };

    return labels[type] || "إنجاز تحفيزي";
  }

  async renderModule(page) {
    if (page === "individual-booking") {
      await this.renderIndividualBookingModule();
      return;
    }

    if (page === "admissions") {
      await this.renderAdmissionsModule();
      return;
    }


    const titles = {
      dashboard: ["لوحة التحكم", "نظرة عامة على الأكاديمية"],
      today: ["جدول اليوم", "الجلسات والمواعيد وفق الصلاحيات"],
      schedule: ["الجدول", "مركز الجدول والمواعيد والإجازات"],
      timetable: ["الجداول", "جدول المعلمة اليومي وجدول الإدارة والجدول الأسبوعي للحلقات"],
      "individual-booking": ["الحجز الفردي", "احجز جلسة فردية وتابع طلباتك وحجوزاتك"],
      students: ["الطلاب", "إدارة ملفات الطلاب والمتابعة"],
      teachers: ["المعلمون", "إدارة فريق الأكاديمية"],
      circles: ["الحلقات", "الحلقات الفردية والجماعية"],
      quran: ["القرآن والورد", "الحفظ والمراجعة والسرد اليومي"],
      attendance: ["الحضور", "الحضور والمتابعة والتنبيهات"],
    tests: ["الاختبارات", "اختبارات الطلاب والنتائج"],
    "question-bank": ["بنك الأسئلة", "إدارة بنك الأسئلة والمواد التعليمية"],
      "academic-materials": ["المواد الأكاديمية", "المناهج والدروس والمواد العلمية المعتمدة"],
      payments: ["المالية", "المدفوعات والاشتراكات والفواتير"],
      finance: ["الإيرادات والمصروفات", "الملخص المالي وتسجيل المصروفات"],
      audit: ["سجل العمليات", "العمليات الإدارية الحساسة"],
      packages: ["الباقات", "إدارة الباقات والأسعار والجلسات"],
      subscriptions: ["الاشتراكات", "الباقات والاشتراكات"],
      achievements: ["الإنجازات", "النقاط والشارات والمكافآت"],
      competitions: ["المسابقات", "الألعاب والتحديات والتحفيز"],
      community: ["المجتمع", "قنوات التواصل الداخلية"],
      board: ["السبورة", "التعليم التفاعلي داخل الجلسات"],
      "circle-room": ["غرفة الحلقة", "الحصة المباشرة والصوت والصورة"],
      "teacher-assistant": ["مساعد المعلمة", "تحضير الحلقة وتقارير الطالبات"],
      streak: ["سلسلة الإنجاز", "الورد والكتابة والرفيقة والتسميع"],
      wallet: ["المحفظة والرسوم", "الاشتراك المقدم والأرصدة والأسعار"],
      "finance-center": ["المركز المالي", "الفواتير والاشتراك المقدم والخصومات والإحالات"],
      "sponsor-impact": ["أثر الكفالة", "تقدم المكفولة فقط"],
      supervision: ["الإشراف", "متابعة الحلقات والمعلمات المسندة"],
      referrals: ["الإحالات", "الأكواد والخصومات والمكافآت"],
      certificates: ["الشهادات", "شهادات الإتمام والتحقق"],
      "trial-sessions": ["الحلقات التجريبية", "جدولة الحلقة التجريبية وتسجيل نتيجتها وتوصية المستوى"],
      guardians: ["أولياء الأمور", "ملف ولي الأمر وربط الأبناء بحسابه"],
      "student-report": ["تقرير طالبة", "ملف واحد شامل مع تصدير PDF"],
      "teacher-report": ["تقرير المعلمات", "الالتزام والأداء والمستحقات"],
      "admin-insights": ["لوحة الإدارة", "أرقام اليوم وما يحتاج تصرفًا"],
      "buddy-recitation": ["التسميع مع الرفيقة", "تم أو لم يتم واعتماد المعلمة"],
      "weekly-recitation": ["السرد الأسبوعي", "سرد المحفوظ موزعًا على الأيام"],
      reports: ["التقارير", "الإحصائيات والتحليلات"],
      notifications: ["الإشعارات", "التنبيهات والرسائل"],
      "attendance-excuses": ["الاعتذارات", "مراجعة اعتذارات الغياب والفوترة"],
      "teacher-leaves": ["إجازات المعلمين", "طلبات الإجازات واعتمادها"],
      documents: ["المستندات", "المستندات والملفات التعليمية"],
      settings: ["الإعدادات", "إدارة إعدادات الأكاديمية"]
    };

    const info = titles[page] || ["الأوَّابين", "قسم الأكاديمية"];
    this.setHeading(info[0], info[1]);

    const content = this.root.querySelector("#app-content");
    if (!content) return;

    content.innerHTML = `
      <section class="module-hero">
        <span class="eyebrow">منصة الأوَّابين</span>
        <h2>${this.escape(info[0])}</h2>
        <p>${this.escape(info[1])}</p>
      </section>

      <section class="content-card" id="module-live-content">
        <div class="loading-state">
          <div class="loading-spinner"></div>
          <h3>جاري تحميل البيانات الفعلية...</h3>
        </div>
      </section>
    `;

    try {
      const endpoints = {
        students: "/api/students",
        teachers: "/api/teachers",
        circles: "/api/circles",
        quran: "/api/quran-progress",
        attendance: "/api/attendance",
      tests: "/api/tests",
      "question-bank": "/api/question-bank",
      "academic-materials": "/api/academic-materials",
        payments: "/api/payments",
      "packages": "/api/packages",
        subscriptions: "/api/subscriptions",
        today: "/api/sessions",
        schedule: "/api/schedule-center",
        reports: "/api/dashboard",
        notifications: "/api/notifications",
      "attendance-excuses": "/api/attendance-excuses",
      "teacher-leaves": "/api/teacher-leaves",
      documents: "/api/documents",
      settings: "/api/settings"
      };

      const fields = {
        students: ["full_name", "student_code", "phone", "gender", "status"],
        teachers: ["full_name", "phone", "email", "status"],
        circles: ["name", "type", "status"],
        quran: ["student_name", "surah_name", "progress_type", "amount"],
        attendance: ["student_name", "session_id", "status", "created_at"],
        payments: ["student_name", "amount", "status", "payment_date"],
        subscriptions: ["student_name", "package_name", "status", "start_date"],
        today: ["student_name", "teacher_name", "session_type", "start_time", "status"],
        reports: [],
        notifications: [],
        "attendance-excuses": [
          "student_name",
          "session_id",
          "excuse_text",
          "status",
          "submitted_at"
        ],
        "teacher-leaves": [
          "teacher_name",
          "leave_type",
          "start_date",
          "end_date",
          "status"
        ],
        documents: [
          "title",
          "document_type",
          "storage_type",
          "status",
          "created_at"
        ],
        settings: [
          "setting_key",
          "setting_value",
          "value_type",
          "scope_type",
          "is_editable"
        ]
      };

        if (
      page === "achievements" ||
      page === "competitions"
    ) {
      await this.renderMotivationModule(page);
      return;
    }

    if (page === "packages") {
          await this.renderPackagesModule(info[0]);
          return;
        }

      if (page === "schedule") {
        await this.renderScheduleCenter(info[0]);
        return;
      }

      if (page === "timetable") {
        await this.renderTimetableModule(info[0]);
        return;
      }

      if (page === "circles") {
        await this.renderCirclesModule(info[0]);
        return;
      }

      if (page === "today") {
        await this.renderTodayModule(info[0]);
        return;
      }

      if (page === "community") {
        await this.renderCommunityModule(info[0]);
        return;
      }

      if (page === "board") {
        await this.renderBoardModule(info[0]);
        return;
      }

      if (page === "circle-room") {
        await this.renderCircleRoomModule(info[0]);
        return;
      }

      if (page === "teacher-assistant") {
        await this.renderTeacherAssistantModule(info[0]);
        return;
      }

      if (page === "streak") {
        await this.renderStreakModule(info[0]);
        return;
      }

      if (page === "wallet") {
        await this.renderWalletModule(info[0]);
        return;
      }

      if (page === "referrals") {
        await this.renderReferralsModule(info[0]);
        return;
      }

      if (page === "finance-center") {
        await this.renderFinanceCenterModule(info[0]);
        return;
      }

      if (page === "sponsor-impact") {
        await this.renderSponsorImpactModule(info[0]);
        return;
      }

      if (page === "supervision") {
        await this.renderSupervisionModule(info[0]);
        return;
      }

      if (page === "certificates") {
        await this.renderCertificatesModule(info[0]);
        return;
      }

      if (page === "student-report") {
        await this.renderStudentReportModule(info[0]);
        return;
      }

      if (page === "teacher-report") {
        await this.renderTeacherReportModule(info[0]);
        return;
      }

      if (page === "admin-insights") {
        await this.renderAdminInsightsModule(info[0]);
        return;
      }

      if (page === "buddy-recitation") {
        await this.renderBuddyRecitationModule(info[0]);
        return;
      }

      if (page === "weekly-recitation") {
        await this.renderWeeklyRecitationModule(info[0]);
        return;
      }

      if (page === "recitations") {
        await this.renderRecitationsModule(info[0]);
        return;
      }

      if (page === "exams") {
        await this.renderExamsModule(info[0]);
        return;
      }

      if (page === "curriculum") {
        await this.renderCurriculumModule(info[0]);
        return;
      }

      if (page === "attendance-warnings") {
        await this.renderAttendanceWarningsModule(info[0]);
        return;
      }

      if (page === "quran") {
        await this.renderQuranModule(info[0]);
        return;
      }

      if (page === "reports") {
        await this.renderReportsModule(
          info[0],
          endpoints[page]
        );
        return;
      }

      if (page === "finance") {
        await this.renderFinanceModule();
        return;
      }

      if (page === "audit") {
        await this.renderAuditModule();
        return;
      }

      if (page === "tests") {
        await this.renderTestsModule(info[0]);
        return;
      }

      if (page === "question-bank") {
        await this.renderQuestionBankModule(info[0]);
        return;
      }

      if (page === "academic-materials") {
        await this.renderAcademicMaterialsModule(info[0]);
        return;
      }

      if (page === "attendance") {
      await this.renderAttendanceModule(info[0]);
      return;
    }

    if (page === "attendance-excuses") {
        await this.renderAttendanceExcusesModule(info[0]);
        return;
      }

      if (page === "teacher-leaves") {
        await this.renderTeacherLeavesModule(info[0]);
        return;
      }

      if (page === "documents") {
        await this.renderDocumentsModule(info[0]);
        return;
      }

      if (page === "settings") {
        await this.renderSettingsModule(info[0]);
        return;
      }

      if (page === "trial-sessions") {
        await this.renderTrialSessionsModule(info[0]);
        return;
      }

      if (page === "guardians") {
        await this.renderGuardiansModule(info[0]);
        return;
      }

      if (page === "students") {
        await this.renderStudentsModule(info[0]);
        return;
      }

      if (page === "teachers") {
        await this.renderTeachersModule(info[0]);
        return;
      }

      if (page === "notifications") {
        await this.renderNotificationsModule(info[0]);
        return;
      }

      if (page === "payments") {
        await this.renderPaymentsModule(info[0]);
        return;
      }

      if (endpoints[page]) {
        await this.renderSimpleListModule(
          info[0],
          endpoints[page],
          fields[page],
          page
        );
        return;
      }

      content.innerHTML = `
        <div class="empty-state premium-empty">
          <div class="empty-icon">✦</div>
          <h3>${this.escape(info[0])}</h3>
          <p>الواجهة الأساسية جاهزة، وسيتم توصيل هذا القسم بالـ API في المرحلة التالية.</p>
          <span class="status-pill">قيد البناء</span>
        </div>
      `;
    } catch (error) {
      content.innerHTML = `
        <div class="empty-state premium-empty">
          <div class="empty-icon">!</div>
          <h3>تعذر تحميل البيانات</h3>
          <p>${this.escape(error?.message || "حدث خطأ غير متوقع")}</p>
          <button class="secondary-button" id="module-retry" type="button">
            إعادة المحاولة
          </button>
        </div>
      `;

      content.querySelector("#module-retry")?.addEventListener(
        "click",
        () => this.renderModule(page)
      );
    }

    this.bindNavigation();
  }

  async renderPackagesModule(title) {
    const root = document.querySelector("#module-live-content");
    if (!root) return;

    root.innerHTML = `
      <section class="module-section">
        <div class="section-header">
          <div>
            <h2>إدارة الباقات</h2>
            <p>إدارة الباقات الفردية والجماعية والأسعار والجلسات.</p>
          </div>

          <button
            type="button"
            class="primary-button"
            data-package-action="new"
          >
            إضافة باقة
          </button>
        </div>

        <div id="package-form-container" style="display:none;"></div>

        <div id="packages-list">
          <p>جارٍ تحميل الباقات...</p>
        </div>
      </section>
    `;

    const newButton = root.querySelector('[data-package-action="new"]');
    const formContainer = root.querySelector("#package-form-container");

    if (newButton && formContainer) {
      newButton.addEventListener("click", () => {
        formContainer.style.display = "block";

        formContainer.innerHTML = `
          <div class="card" style="margin-top:16px;">
            <div class="section-heading">
              <div>
                <h3>إضافة باقة جديدة</h3>
                <p>أدخل بيانات الباقة ثم احفظها.</p>
              </div>
            </div>

            <form id="package-create-form">
              <div class="form-grid">

                <label>
                  اسم الباقة
                  <input
                    type="text"
                    name="name"
                    required
                    maxlength="120"
                    placeholder="مثال: باقة الحفظ الجماعية"
                  >
                </label>

                <label>
                  نوع الباقة
                  <select name="package_type" required>
                    <option value="group">جماعية</option>
                    <option value="individual">فردية</option>
                  </select>
                </label>

                <label>
                  السعر
                  <input
                    type="number"
                    name="price"
                    min="0"
                    step="0.01"
                    value="0"
                    required
                  >
                </label>

                <label>
                  العملة
                  <input
                    type="text"
                    name="currency"
                    value="EGP"
                    maxlength="10"
                  >
                </label>

                <label>
                  عدد الجلسات شهريًا
                  <input
                    type="number"
                    name="sessions_per_month"
                    min="0"
                    step="1"
                    value="0"
                    required
                  >
                </label>

                <label>
                  مدة الجلسة بالدقائق
                  <input
                    type="number"
                    name="duration_minutes"
                    min="1"
                    step="1"
                    value="30"
                    required
                  >
                </label>

                <label>
                  سعة الحلقة
                  <input
                    type="number"
                    name="capacity"
                    min="1"
                    step="1"
                    placeholder="اتركها فارغة للفردية"
                  >
                </label>

                <label>
                  مدة التجربة بالأيام
                  <input
                    type="number"
                    name="trial_days"
                    min="0"
                    step="1"
                    value="0"
                    required
                  >
                </label>

                <label style="grid-column:1/-1;">
                  وصف الباقة
                  <textarea
                    name="description"
                    rows="3"
                    placeholder="وصف مختصر للباقة"
                  ></textarea>
                </label>

                <label style="grid-column:1/-1;">
                  قواعد الباقة
                  <textarea
                    name="rules"
                    rows="4"
                    placeholder="شروط وقواعد الباقة"
                  ></textarea>
                </label>

              </div>

              <div
                id="package-form-message"
                style="margin-top:12px;"
              ></div>

              <div
                style="
                  display:flex;
                  gap:8px;
                  margin-top:16px;
                  flex-wrap:wrap;
                "
              >
                <button
                  type="submit"
                  class="primary-button"
                >
                  حفظ الباقة
                </button>

                <button
                  type="button"
                  class="secondary-button"
                  data-package-action="cancel"
                >
                  إلغاء
                </button>
              </div>
            </form>
          </div>
        `;

        const form = formContainer.querySelector("#package-create-form");
        const cancelButton =
          formContainer.querySelector('[data-package-action="cancel"]');
        const message =
          formContainer.querySelector("#package-form-message");

        if (cancelButton) {
          cancelButton.addEventListener("click", () => {
            formContainer.style.display = "none";
            formContainer.innerHTML = "";
          });
        }

        if (form) {
          const typeSelect = form.querySelector('[name="package_type"]');
          const capacityInput = form.querySelector('[name="capacity"]');

          const syncCapacity = () => {
            if (!typeSelect || !capacityInput) return;

            if (typeSelect.value === "individual") {
              capacityInput.value = "";
              capacityInput.disabled = true;
              capacityInput.placeholder = "غير مطلوبة للفردية";
            } else {
              capacityInput.disabled = false;
              capacityInput.placeholder = "مثال: 10";
            }
          };

          if (typeSelect) {
            typeSelect.addEventListener("change", syncCapacity);
            syncCapacity();
          }

          form.addEventListener("submit", async (event) => {
            event.preventDefault();

            if (message) {
              message.innerHTML = "<p>جارٍ حفظ الباقة...</p>";
            }

            const data = new FormData(form);

            const packageType = data.get("package_type");
            const capacityValue = data.get("capacity");

            const payload = {
              name: String(data.get("name") || "").trim(),
              package_type: packageType,
              price: Number(data.get("price") || 0),
              currency:
                String(data.get("currency") || "EGP").trim() || "EGP",
              sessions_per_month:
                Number(data.get("sessions_per_month") || 0),
              duration_minutes:
                Number(data.get("duration_minutes") || 30),
              capacity:
                packageType === "individual" || capacityValue === ""
                  ? null
                  : Number(capacityValue),
              trial_days:
                Number(data.get("trial_days") || 0),
              description:
                String(data.get("description") || "").trim() || null,
              rules:
                String(data.get("rules") || "").trim() || null
            };

            try {
              const response = await fetch("/api/packages", {
                method: "POST",
                credentials: "include",
                headers: {
                  "Content-Type": "application/json",
                  "Accept": "application/json"
                },
                body: JSON.stringify(payload)
              });

              const result = await response.json().catch(() => ({}));

              if (!response.ok) {
                throw new Error(
                  result.error ||
                  result.message ||
                  `HTTP ${response.status}`
                );
              }

              if (!result.success) {
                throw new Error(
                  result.error || "تعذر حفظ الباقة"
                );
              }

              if (message) {
                message.innerHTML =
                  "<p>تم حفظ الباقة بنجاح.</p>";
              }

              formContainer.style.display = "none";
              formContainer.innerHTML = "";

              await this.loadPackages();

            } catch (error) {
              if (message) {
                message.innerHTML = `
                  <div class="empty-state">
                    <p>تعذر حفظ الباقة.</p>
                    <small>
                      ${this.escape(
                        error.message || "خطأ غير معروف"
                      )}
                    </small>
                  </div>
                `;
              }
            }
          });
        }
      });
    }

    await this.loadPackages();
  }

  async loadPackages() {
    const root = document.querySelector("#packages-list");
    if (!root) return;

    try {
      const data = await this.apiGet("/api/packages");

      if (!data.success) {
        throw new Error(data.error || "تعذر تحميل الباقات");
      }

      const packages = data.packages || [];

      if (!packages.length) {
        root.innerHTML = `
          <div class="empty-state">
            <p>لا توجد باقات مضافة حاليًا.</p>
          </div>
        `;
        return;
      }

      root.innerHTML = packages.map((pkg) => `
        <article class="card" style="margin-top:12px;">
          <h3>${this.escape(pkg.name || "—")}</h3>
          <p>
            النوع:
            ${pkg.package_type === "group" ? "جماعية" : "فردية"}
          </p>
          <p>
            السعر:
            ${this.escape(String(pkg.price ?? 0))}
            ${this.escape(pkg.currency || "EGP")}
          </p>
          <p>
            الجلسات شهريًا:
            ${this.escape(String(pkg.sessions_per_month ?? 0))}
          </p>
          <p>
            مدة الجلسة:
            ${this.escape(String(pkg.duration_minutes ?? 30))}
            دقيقة
          </p>
          <p>
            السعة:
            ${
              pkg.capacity == null
                ? "غير محددة"
                : this.escape(String(pkg.capacity))
            }
          </p>
          <p>
            التجربة:
            ${this.escape(String(pkg.trial_days ?? 0))}
            يوم
          </p>
          <p>
            الحالة:
            ${pkg.status === "active" ? "نشطة" : "غير نشطة"}
          </p>
        </article>
      `).join("");
    } catch (error) {
      root.innerHTML = `
        <div class="empty-state">
          <p>تعذر تحميل الباقات.</p>
          <small>
            ${this.escape(error.message || "خطأ غير معروف")}
          </small>
        </div>
      `;
    }
  }

  async renderCommunityModule(title) {
    const content = this.root.querySelector("#module-live-content");
    if (!content) return;

    content.innerHTML = `
      <div class="section-heading">
        <div>
          <span class="eyebrow">الرفيقة</span>
          <h3>${this.escape(title)}</h3>
          <p>المتابعة اليومية بين الطالبة ورفيقتها دون تسجيل صوتي.</p>
        </div>
        <button class="secondary-button" id="community-refresh" type="button">
          تحديث
        </button>
      </div>

      <div id="community-content">
        <div class="loading-state">
          <div class="loading-spinner"></div>
          <h3>جاري تحميل الرفقاء...</h3>
        </div>
      </div>
    `;

    content.querySelector("#community-refresh")?.addEventListener(
      "click",
      () => this.renderCommunityModule(title)
    );

    const area = content.querySelector("#community-content");

    try {
      const data = await this.apiGet("/api/buddy");
      const pairs = Array.isArray(data?.pairs) ? data.pairs : [];

      if (!pairs.length) {
        area.innerHTML = `
          <div class="empty-state">
            <div class="empty-icon">♢</div>
            <h3>لا توجد رفيقة نشطة</h3>
            <p>سيظهر الزوج النشط هنا بعد اعتماده من المعلم أو الإدارة.</p>
          </div>
        `;
        return;
      }

      area.innerHTML = pairs.map((pair) => `
        <article class="content-card" style="margin-bottom:16px;">
          <div class="section-heading">
            <div>
              <span class="eyebrow">رفيقة نشطة</span>
              <h3>
                ${this.escape(pair.student_name || "طالب")}
              </h3>
              <p>
                الرفيقة:
                <strong>
                  ${this.escape(pair.buddy_name || "غير محددة")}
                </strong>
              </p>
            </div>

            <span class="status-pill">
              ${this.escape(pair.status || "active")}
            </span>
          </div>

          <label style="display:block;margin-top:14px;">
            <span>ملاحظة المتابعة اليومية</span>
            <textarea
              id="buddy-note-${pair.id}"
              rows="3"
              style="width:100%;margin-top:8px;"
              placeholder="اختياري"
            ></textarea>
          </label>

          <div style="margin-top:12px;">
            <button
              type="button"
              class="secondary-button"
              data-buddy-followup="${pair.id}"
            >
              تسجيل تأكيدي اليوم
            </button>
          </div>

          <p
            id="buddy-result-${pair.id}"
            style="margin-top:10px;"
          ></p>
        </article>
      `).join("");

      area.querySelectorAll("[data-buddy-followup]").forEach(
        (button) => {
          button.addEventListener("click", async () => {
            const pairId = Number(
              button.getAttribute("data-buddy-followup")
            );

            const note =
              area.querySelector(`#buddy-note-${pairId}`)
                ?.value
                ?.trim() || "";

            const result =
              area.querySelector(`#buddy-result-${pairId}`);

            button.disabled = true;
            result.textContent = "جاري تسجيل تأكيدك...";

            try {
              await this.apiPost("/api/buddy", {
                action: "followup",
                pair_id: pairId,
                note
              });

              result.textContent =
                "تم تسجيل تأكيدك اليوم. اكتمال المتابعة يتطلب تأكيد الطرف الآخر أيضًا.";
            } catch (error) {
              result.textContent =
                `تعذر تسجيل المتابعة: ${error?.message || "خطأ غير متوقع"}`;
              button.disabled = false;
            }
          });
        }
      );
    } catch (error) {
      area.innerHTML = `
        <div class="empty-state">
          <div class="empty-icon">!</div>
          <h3>تعذر تحميل الرفقاء</h3>
          <p>${this.escape(error?.message || "حدث خطأ غير متوقع")}</p>
        </div>
      `;
    }
  }

  async renderBoardModule(title) {
    const content = this.root.querySelector("#module-live-content");
    if (!content) return;

    content.innerHTML = `
      <div class="section-heading">
        <div>
          <span class="eyebrow">الجلسات المباشرة</span>
          <h3>${this.escape(title)}</h3>
          <p>اختاري الجلسة لعرض سبورتها وحفظ ملاحظات الدرس.</p>
        </div>
        <button class="secondary-button" id="board-refresh" type="button">
          تحديث
        </button>
      </div>

      <section class="content-card">
        <label style="display:block;">
          <span>الجلسة</span>
          <select id="board-session" style="width:100%;margin-top:8px;">
            <option value="">جاري تحميل الجلسات...</option>
          </select>
        </label>
      </section>

      <div id="board-area"></div>
    `;

    const select = content.querySelector("#board-session");
    const area = content.querySelector("#board-area");
    const canManage = this.isStaff() || this.hasRole("teacher");

    const putBoard = async (body) => {
      const response = await fetch("/api/live-board", {
        method: "PUT",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json"
        },
        body: JSON.stringify(body)
      });

      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        throw new Error(data?.message || data?.error || `HTTP ${response.status}`);
      }

      return data;
    };

    const boardText = (board) => {
      const state = board?.state || {};

      if (typeof state.text === "string" && state.text.trim()) {
        return state.text;
      }

      if (Array.isArray(state.lines)) {
        return state.lines.join("\n");
      }

      const keys = Object.keys(state);
      return keys.length ? JSON.stringify(state, null, 2) : "";
    };

    const loadBoard = async (sessionId) => {
      if (!sessionId) {
        area.innerHTML = `
          <div class="empty-state">
            <div class="empty-icon">✦</div>
            <h3>اختاري جلسة</h3>
            <p>تظهر السبورة بعد اختيار جلسة من القائمة.</p>
          </div>
        `;
        return;
      }

      area.innerHTML = `
        <div class="loading-state">
          <div class="loading-spinner"></div>
          <h3>جاري تحميل السبورة...</h3>
        </div>
      `;

      try {
        const data = await this.apiGet(`/api/live-board?session_id=${encodeURIComponent(sessionId)}`);
        const board = data?.board || null;
        const text = boardText(board);
        let items = Array.isArray(board?.state?.items) ? board.state.items : [];

        area.innerHTML = `
          <section class="content-card">
            <div class="section-heading">
              <div>
                <span class="eyebrow">سبورة الجلسة</span>
                <h3>الجلسة #${this.escape(String(sessionId))}</h3>
              </div>
              <span class="status-pill">
                ${this.escape(board?.status || "غير منشأة")}
              </span>
            </div>

            ${
              canManage
                ? `
                  <label style="display:block;margin-top:14px;">
                    <span>محتوى السبورة</span>
                    <textarea id="board-text" rows="8" style="width:100%;margin-top:8px;" placeholder="اكتبي ملاحظات الدرس هنا">${this.escape(text)}</textarea>
                  </label>

                  <div class="section-actions" style="margin-top:12px;">
                    <button class="primary-button" id="board-save" type="button">حفظ السبورة</button>
                    <button class="secondary-button" id="board-clear" type="button">مسح السبورة</button>
                  </div>

                  <div style="margin-top:14px;">
                    <label>إضافة صورة أو فيديو أو ملف برابط
                      <input id="board-media-url" type="url" placeholder="https://..." style="width:100%;margin-top:6px;direction:ltr;text-align:left;">
                    </label>
                    <button class="secondary-button" id="board-media-add" type="button" style="margin-top:8px;">إضافة إلى السبورة</button>
                  </div>

                  <div id="board-items" style="margin-top:14px;"></div>
                `
                : `<pre style="white-space:pre-wrap;margin-top:14px;">${this.escape(text || "السبورة فارغة.")}</pre>
                   <div id="board-items" style="margin-top:14px;"></div>`
            }
          </section>
        `;

        const renderItems = () => {
          const box = area.querySelector("#board-items");
          if (!box) return;

          box.innerHTML = items.length
            ? items.map((item, index) => {
                const url = this.escape(item.url);
                const type = item.type || "link";

                if (type === "image") {
                  return `<figure style="margin:0 0 12px;"><img src="${url}" alt="صورة السبورة" style="max-width:100%;border-radius:12px;">${canManage ? `<button class="secondary-button" type="button" data-board-remove="${index}" style="margin-top:6px;">حذف</button>` : ""}</figure>`;
                }

                if (type === "video") {
                  return `<figure style="margin:0 0 12px;"><video src="${url}" controls style="max-width:100%;border-radius:12px;"></video>${canManage ? `<button class="secondary-button" type="button" data-board-remove="${index}" style="margin-top:6px;">حذف</button>` : ""}</figure>`;
                }

                if (type === "document") {
                  return `<div class="dash-row" style="margin-bottom:8px;"><a href="${url}" target="_blank" rel="noopener" style="direction:ltr;text-align:left;">${url}</a>${canManage ? `<button class="secondary-button" type="button" data-board-remove="${index}">حذف</button>` : ""}</div>`;
                }

                return `<div class="dash-row" style="margin-bottom:8px;"><a href="${url}" target="_blank" rel="noopener" style="direction:ltr;text-align:left;">${url}</a>${canManage ? `<button class="secondary-button" type="button" data-board-remove="${index}">حذف</button>` : ""}</div>`;
              }).join("")
            : `<p class="muted">لا توجد صور أو ملفات على السبورة.</p>`;

          box.querySelectorAll("[data-board-remove]").forEach((button) => {
            button.addEventListener("click", () => {
              items.splice(Number(button.dataset.boardRemove), 1);
              renderItems();
            });
          });
        };

        renderItems();

        area.querySelector("#board-media-add")?.addEventListener("click", () => {
          const input = area.querySelector("#board-media-url");
          const url = (input?.value || "").trim();
          if (!url) return;

          const type = /\.(png|jpe?g|gif|webp|svg)(\?|$)/i.test(url)
            ? "image"
            : /\.(mp4|webm|ogg|mov)(\?|$)/i.test(url)
              ? "video"
              : /\.pdf(\?|$)/i.test(url)
                ? "document"
                : "link";

          items.push({ type, url });
          if (input) input.value = "";
          renderItems();
        });

        if (canManage) {
          const feedback = (ok, textValue) => {
            let note = area.querySelector(".board-feedback");

            if (!note) {
              note = document.createElement("p");
              note.className = "board-feedback muted";
              area.querySelector(".content-card")?.append(note);
            }

            note.textContent = textValue;
            note.style.color = ok ? "" : "#b3261e";
          };

          area.querySelector("#board-save")?.addEventListener("click", async () => {
            const value = area.querySelector("#board-text")?.value || "";

            try {
              await putBoard({
                session_id: Number(sessionId),
                state: { text: value, items }
              });
              feedback(true, "تم حفظ السبورة.");
            } catch (error) {
              feedback(false, error?.message || "تعذر حفظ السبورة.");
            }
          });

          area.querySelector("#board-clear")?.addEventListener("click", async () => {
            try {
              await putBoard({
                session_id: Number(sessionId),
                action: "clear"
              });
              const box = area.querySelector("#board-text");
              if (box) box.value = "";
              feedback(true, "تم مسح السبورة.");
            } catch (error) {
              feedback(false, error?.message || "تعذر مسح السبورة.");
            }
          });
        }
      } catch (error) {
        const status = String(error?.message || "");

        area.innerHTML = `
          <div class="empty-state">
            <div class="empty-icon">✦</div>
            <h3>السبورة غير متاحة لهذه الجلسة</h3>
            <p>
              ${
                status.includes("LIVE_ROOM_NOT_FOUND") || status.includes("404")
                  ? "لا توجد غرفة مباشرة لهذه الجلسة بعد. تُنشأ الغرفة والسبورة عند بدء الجلسة المباشرة."
                  : this.escape(status || "حدث خطأ غير متوقع")
              }
            </p>
          </div>
        `;
      }
    };

    try {
      const data = await this.apiGet("/api/sessions?limit=50");
      const rows = Array.isArray(data?.data) ? data.data : [];

      select.innerHTML = `
        <option value="">اختاري الجلسة</option>
        ${rows.map((row) => `
          <option value="${this.escape(String(row.id))}">
            ${this.escape(
              `#${row.id} — ${row.circle_name || row.session_type || "جلسة"} — ${row.session_date || ""}`
            )}
          </option>
        `).join("")}
      `;

      if (!rows.length) {
        area.innerHTML = `
          <div class="empty-state">
            <div class="empty-icon">✦</div>
            <h3>لا توجد جلسات</h3>
            <p>ستظهر الجلسات هنا بعد إضافتها من مركز الجدول.</p>
          </div>
        `;
      }
    } catch (error) {
      select.innerHTML = `<option value="">تعذر تحميل الجلسات</option>`;
      area.innerHTML = `
        <div class="empty-state">
          <div class="empty-icon">!</div>
          <h3>تعذر تحميل الجلسات</h3>
          <p>${this.escape(error?.message || "حدث خطأ غير متوقع")}</p>
        </div>
      `;
    }

    select.addEventListener("change", () => loadBoard(select.value));
    content.querySelector("#board-refresh")?.addEventListener(
      "click",
      () => this.renderBoardModule(title)
    );
  }

  async renderTeacherAssistantModule(title) {
    const content = this.root.querySelector("#module-live-content");
    if (!content) return;

    let data;

    try {
      data = await this.apiGet(
        this._assistantCircle
          ? `/api/teacher-assistant?circle_id=${encodeURIComponent(this._assistantCircle)}`
          : "/api/teacher-assistant"
      );
    } catch (error) {
      content.innerHTML = `<div class="empty-state"><h3>تعذر تحميل مساعد المعلمة</h3><p>${this.escape(
        error?.message || ""
      )}</p></div>`;
      return;
    }

    const circles = Array.isArray(data?.circles) ? data.circles : [];

    if (!circles.length) {
      content.innerHTML = `
        <div class="empty-state">
          <div class="empty-icon">✦</div>
          <h3>لا توجد حلقات مسندة إليك</h3>
          <p>تظهر الحلقة هنا بعد إسنادها من الإدارة.</p>
        </div>`;
      return;
    }

    const circle = data.circle || circles[0];
    const students = Array.isArray(data.students) ? data.students : [];
    const sessions = Array.isArray(data.sessions) ? data.sessions : [];
    const reviewPlan = Array.isArray(data.review_plan) ? data.review_plan : [];
    const summary = data.summary || {};

    const num = (value) => (value === null || value === undefined ? "—" : String(value));

    content.innerHTML = `
      <div class="section-heading">
        <div>
          <span class="eyebrow">مساعد المعلمة</span>
          <h3>${this.escape(title)}</h3>
          <p>جدول الحلقة، توزيع المراجعة، السردات، والقوة والضعف والانضباط.</p>
        </div>
        <button class="secondary-button" id="assistant-refresh" type="button">تحديث</button>
      </div>

      <section class="content-card">
        <label style="display:block;">
          <span>الحلقة</span>
          <select id="assistant-circle" style="width:100%;margin-top:8px;">
            ${circles.map((row) => `
              <option value="${this.escape(String(row.id))}" ${Number(row.id) === Number(circle.id) ? "selected" : ""}>
                ${this.escape(row.name)} — ${this.escape(row.circle_type === "group" ? "جماعية" : "فردية")}
              </option>`).join("")}
          </select>
        </label>
      </section>

      <div class="reports-grid" style="margin-top:16px;">
        <article class="report-card"><div class="report-card-icon">👩‍🎓</div><div class="report-card-body"><span class="report-card-label">الطالبات</span><strong class="report-card-value">${students.length}</strong></div></article>
        <article class="report-card"><div class="report-card-icon">📋</div><div class="report-card-body"><span class="report-card-label">متوسط الانضباط</span><strong class="report-card-value">${num(summary.average_discipline)}%</strong></div></article>
        <article class="report-card"><div class="report-card-icon">📝</div><div class="report-card-body"><span class="report-card-label">متوسط الاختبارات</span><strong class="report-card-value">${num(summary.average_tests)}%</strong></div></article>
        <article class="report-card"><div class="report-card-icon">🕌</div><div class="report-card-body"><span class="report-card-label">إجمالي السردات</span><strong class="report-card-value">${this.escape(String(summary.total_recitations || 0))}</strong></div></article>
      </div>

      <section class="content-card" style="margin-top:16px;">
        <div class="section-heading"><div><span class="eyebrow">الجدول</span><h3>أقرب جلسات الحلقة</h3></div></div>
        ${sessions.length
          ? `<div class="dash-list">${sessions.map((row) => `
              <div class="dash-row">
                <div><strong>${this.escape(row.session_date)}</strong><small>${this.escape(row.start_time)} – ${this.escape(row.end_time)}</small></div>
                <span class="status-pill">${this.escape(row.status)}</span>
              </div>`).join("")}</div>`
          : `<div class="empty-state"><h3>لا توجد جلسات قادمة</h3><p>أضيفي الجلسة من مركز الجدول.</p></div>`}
      </section>

      <section class="content-card" style="margin-top:16px;">
        <div class="section-heading"><div><span class="eyebrow">المراجعة</span><h3>توزيع أوارد المراجعة</h3></div></div>
        ${reviewPlan.length
          ? `<div class="dash-list">${reviewPlan.map((day) => `
              <div class="dash-row" style="align-items:flex-start;">
                <div>
                  <strong>${this.escape(day.date)}</strong>
                  <small>${day.rows.map((row) => `${this.escape(row.student_name || "—")}: ${this.escape(row.surah_name || row.title || "ورد")} (${this.escape(row.status || "pending")})`).join(" · ")}</small>
                </div>
                <span class="status-pill">${day.rows.length}</span>
              </div>`).join("")}</div>`
          : `<div class="empty-state"><h3>لا توجد أوارد حديثة</h3><p>تُضاف من وحدة الورد عند حفظ الورد الأسبوعي.</p></div>`}
      </section>

      <section class="content-card" style="margin-top:16px;">
        <div class="section-heading"><div><span class="eyebrow">التقرير</span><h3>قوة كل طالبة وضعفها وانضباطها</h3></div></div>
        ${students.length
          ? `<div style="overflow-x:auto;"><table class="data-table" style="width:100%;">
              <thead><tr><th>الطالبة</th><th>السردات</th><th>الحفظ</th><th>المراجعة</th><th>الاختبارات</th><th>الجودة</th><th>الانضباط</th><th>القوة</th><th>الضعف</th><th>تسميع</th></tr></thead>
              <tbody>${students.map((student) => `
                <tr>
                  <td>${this.escape(student.full_name)}</td>
                  <td>${student.recitations_count}</td>
                  <td>${student.memorization_count}</td>
                  <td>${student.review_count}</td>
                  <td>${num(student.test_average)}%</td>
                  <td>${num(student.quality)}%</td>
                  <td>${num(student.discipline)}%</td>
                  <td>${this.escape(student.strengths.map((item) => `${item.label} ${item.value}%`).join("، ") || "—")}</td>
                  <td>${this.escape(student.weaknesses.map((item) => `${item.label} ${item.value}%`).join("، ") || "—")}</td>
                  <td><button class="secondary-button" type="button" data-recitation="${student.id}">من البنك</button></td>
                </tr>`).join(" ")}</tbody>
            </table></div>`
          : `<div class="empty-state"><h3>لا توجد طالبات في هذه الحلقة</h3></div>`}
      </section>

      <section class="content-card" style="margin-top:16px;">
        <div class="section-heading"><div><span class="eyebrow">التسميع</span><h3>أسئلة من بنك الأسئلة</h3></div></div>
        <div id="assistant-recitation"><p class="muted">اختاري «من البنك» بجانب الطالبة لعرض أسئلة التسميع.</p></div>
      </section>
    `;

    content.querySelector("#assistant-circle")?.addEventListener("change", async (event) => {
      this._assistantCircle = event.target.value;
      content.innerHTML = `<div class="loading-state"><div class="loading-spinner"></div><h3>جاري تحميل الحلقة...</h3></div>`;
      await this.renderTeacherAssistantModule(title);
    });

    content.querySelector("#assistant-refresh")?.addEventListener("click", () =>
      this.renderTeacherAssistantModule(title)
    );

    content.querySelectorAll("[data-recitation]").forEach((button) => {
      button.addEventListener("click", async () => {
        const studentId = button.dataset.recitation;
        const area = content.querySelector("#assistant-recitation");
        if (!area) return;

        area.innerHTML = `<div class="loading-state"><div class="loading-spinner"></div><h3>جاري اختيار الأسئلة...</h3></div>`;

        try {
          const result = await this.apiGet(
            `/api/teacher-assistant?action=recitation&student_id=${encodeURIComponent(studentId)}&limit=5`
          );

          const questions = Array.isArray(result?.questions) ? result.questions : [];

          area.innerHTML = questions.length
            ? `<div class="dash-list">${questions.map((question, index) => `
                <div class="dash-row" style="align-items:flex-start;">
                  <div><strong>${index + 1}. ${this.escape(question.question_text)}</strong><small>${this.escape(question.question_type)} · ${this.escape(question.difficulty || "")}${question.surah_number ? ` · سورة ${question.surah_number}` : ""}</small></div>
                </div>`).join("")}</div>`
            : `<div class="empty-state"><h3>لا توجد أسئلة تسميع في البنك</h3><p>أضيفي أسئلة من نوع شفهي أو حفظ في بنك الأسئلة.</p></div>`;
        } catch (error) {
          area.innerHTML = `<div class="empty-state"><h3>تعذر تحميل الأسئلة</h3><p>${this.escape(error?.message || "")}</p></div>`;
        }
      });
    });
  }

  async renderCircleRoomModule(title) {
    const content = this.root.querySelector("#module-live-content");
    if (!content) return;

    let sessions = [];

    try {
      const data = await this.apiGet("/api/sessions?limit=50");
      sessions = Array.isArray(data?.data) ? data.data : [];
    } catch {
      sessions = [];
    }

    if (!sessions.length) {
      content.innerHTML = `<div class="empty-state"><h3>لا توجد جلسات</h3><p>أضيفي جلسة من مركز الجدول أولًا.</p></div>`;
      return;
    }

    const selected = Number(content.dataset.roomSession || sessions[0].id);

    content.innerHTML = `
      <div class="section-heading">
        <div>
          <span class="eyebrow">فصل الحلقة</span>
          <h3>${this.escape(title)}</h3>
          <p>المعلمة تفتح الحلقة، والطالبات يدخلن بحسابهن. الصوت والصورة عبر Jitsi المجاني.</p>
        </div>
        <button class="secondary-button" id="room-refresh" type="button">تحديث</button>
      </div>

      <section class="content-card">
        <label style="display:block;">
          <span>الجلسة</span>
          <select id="room-session" style="width:100%;margin-top:8px;">
            ${sessions.map((row) => `<option value="${this.escape(String(row.id))}" ${Number(row.id) === selected ? "selected" : ""}>#${row.id} — ${this.escape(row.circle_name || row.session_type || "جلسة")} — ${this.escape(row.session_date || "")}</option>`).join("")}
          </select>
        </label>
      </section>

      <div id="room-area"><div class="loading-state"><div class="loading-spinner"></div><h3>جاري تحميل الغرفة...</h3></div></div>
    `;

    const area = content.querySelector("#room-area");

    const bindRoom = (data) => {
      const room = data?.room;
      const rights = data?.rights || {};
      const students = Array.isArray(data?.students) ? data.students : [];
      const attendance = Array.isArray(data?.attendance) ? data.attendance : [];
      const roomOpen = room && ["open", "ready"].includes(room.status);

      area.innerHTML = `
        <section class="content-card" style="margin-top:16px;">
          <div class="section-heading">
            <div>
              <span class="eyebrow">الحصة</span>
              <h3>${this.escape(data?.session?.circle_name || "الحلقة")} — ${this.escape(data?.session?.session_date || "")}</h3>
              <small>${this.escape(data?.session?.start_time || "")} – ${this.escape(data?.session?.end_time || "")}</small>
            </div>
            <span class="status-pill">${this.escape(room ? room.status : "مغلقة")}</span>
          </div>

          <div class="section-actions" style="margin-top:12px;">
            ${rights.can_open ? `<button class="primary-button" id="room-open" type="button" ${roomOpen ? "disabled" : ""}>افتح الحلقة</button>` : ""}
            ${roomOpen ? `<button class="secondary-button" id="room-join" type="button">دخول الحلقة (صوت وصورة)</button>` : ""}
            ${rights.can_open ? `<button class="secondary-button danger" id="room-close" type="button">إنهاء الحلقة</button>` : ""}
          </div>

          ${!roomOpen && !rights.can_open ? `<p class="muted" style="margin-top:10px;">لم تفتح المعلمة الحلقة بعد.</p>` : ""}

          <div id="jitsi-wrap" style="margin-top:14px;">
            <div id="jitsi-container" style="width:100%;min-height:420px;background:#14161a;border-radius:16px;"></div>
          </div>
        </section>

        <section class="content-card" style="margin-top:16px;">
          <div class="section-heading"><div><span class="eyebrow">الحضور</span><h3>حضور اليوم ${rights.can_edit_attendance ? "— يمكن للمعلمة التعديل" : ""}</h3></div></div>
          ${students.length
            ? `<div class="dash-list">${students.map((student) => {
                const row = attendance.find((item) => Number(item.student_id) === Number(student.student_id));
                const status = row?.status || "لم يُسجل";
                return `<div class="dash-row">
                  <div><strong>${this.escape(student.full_name)}</strong><small>${this.escape(status)}${row?.late_minutes ? ` · تأخر ${row.late_minutes} دقيقة` : ""}</small></div>
                  ${rights.can_edit_attendance ? `<select data-attendance="${student.student_id}" style="width:auto;">
                    ${["present", "late", "absent", "excused"].map((value) => `<option value="${value}" ${row?.status === value ? "selected" : ""}>${({ present: "حاضرة", late: "متأخرة", absent: "غائبة", excused: "بعذر" })[value]}</option>`).join("")}
                  </select>` : ""}
                </div>`;
              }).join("")}</div>`
            : `<div class="empty-state"><h3>لا توجد طالبات في الحلقة</h3></div>`}
        </section>

        <section class="content-card" style="margin-top:16px;">
          <div class="section-heading"><div><span class="eyebrow">السبورة</span><h3>سبورة الحصة</h3></div><button class="secondary-button" id="room-board-load" type="button">تحميل السبورة</button></div>
          <textarea id="room-board-text" rows="5" style="width:100%;margin-top:10px;" placeholder="اكتبي ملاحظات الدرس هنا"></textarea>
          <div class="section-actions" style="margin-top:10px;">
            <button class="secondary-button" id="room-board-media" type="button">إضافة صورة/فيديو/ملف من رابط</button>
            ${rights.can_open ? `<button class="primary-button" id="room-board-save" type="button">حفظ السبورة</button>` : ""}
          </div>
          <div id="room-media-list" style="margin-top:12px;"></div>
        </section>
      `;

      let mediaItems = [];
      let boardId = null;
      let jitsiLoaded = false;

      const renderMedia = () => {
        const list = area.querySelector("#room-media-list");
        if (!list) return;

        list.innerHTML = mediaItems.length
          ? mediaItems.map((item) => `
              <div class="dash-row" style="margin-bottom:8px;">
                <div>
                  <strong>${this.escape(item.type)}</strong>
                  <small style="direction:ltr;text-align:left;">${this.escape(item.url)}</small>
                </div>
                <button class="secondary-button" type="button" data-remove-media="${item.url}">حذف</button>
              </div>`).join("")
          : `<p class="muted">لا توجد صور أو ملفات مضافة.</p>`;

        list.querySelectorAll("[data-remove-media]").forEach((button) => {
          button.addEventListener("click", () => {
            mediaItems = mediaItems.filter((item) => item.url !== button.dataset.removeMedia);
            renderMedia();
          });
        });
      };

      const detectType = (url) => {
        if (/\.(png|jpe?g|gif|webp|svg)(\?|$)/i.test(url)) return "image";
        if (/\.(mp4|webm|ogg|mov)(\?|$)/i.test(url)) return "video";
        if (/\.(pdf)(\?|$)/i.test(url)) return "document";
        return "link";
      };

      area.querySelector("#room-board-load")?.addEventListener("click", async () => {
        try {
          const data = await this.apiGet(`/api/live-board?session_id=${encodeURIComponent(selected)}`);
          boardId = data?.board?.id || null;
          area.querySelector("#room-board-text").value = data?.board?.state?.text || "";
          mediaItems = Array.isArray(data?.board?.state?.items) ? data.board.state.items : [];
          renderMedia();
        } catch (error) {
          area.querySelector("#room-board-text").value = "";
          renderMedia();
        }
      });

      area.querySelector("#room-board-media")?.addEventListener("click", () => {
        const url = window.prompt("رابط الصورة أو الفيديو أو الملف:");
        if (!url) return;
        mediaItems.push({ type: detectType(url), url });
        renderMedia();
      });

      area.querySelector("#room-board-save")?.addEventListener("click", async () => {
        try {
          await fetch("/api/live-board", {
            method: "PUT",
            credentials: "include",
            headers: { Accept: "application/json", "Content-Type": "application/json" },
            body: JSON.stringify({
              session_id: Number(selected),
              state: {
                text: area.querySelector("#room-board-text")?.value || "",
                items: mediaItems,
              },
            }),
          }).then(async (response) => {
            const result = await response.json().catch(() => ({}));
            if (!response.ok) throw new Error(result?.message || result?.error || "تعذر الحفظ");
            return result;
          });

          window.alert("تم حفظ السبورة.");
        } catch (error) {
          window.alert(error?.message || "تعذر حفظ السبورة.");
        }
      });

      area.querySelector("#room-open")?.addEventListener("click", async () => {
        try {
          const result = await this.apiPost("/api/circle-room", { action: "open", session_id: Number(selected) });
          bindRoom(result);
        } catch (error) {
          window.alert(error?.message || "تعذر فتح الحلقة.");
        }
      });

      area.querySelector("#room-close")?.addEventListener("click", async () => {
        if (!confirm("إنهاء الحلقة الآن؟")) return;
        try {
          const result = await this.apiPost("/api/circle-room", { action: "close", session_id: Number(selected) });
          bindRoom(result);
        } catch (error) {
          window.alert(error?.message || "تعذر إنهاء الحلقة.");
        }
      });

      area.querySelector("#room-join")?.addEventListener("click", async () => {
        try {
          const result = await this.apiPost("/api/circle-room", { action: "join", session_id: Number(selected) });
          bindRoom(result);
          startJitsi(result?.jitsi);
        } catch (error) {
          window.alert(error?.message || "تعذر دخول الحلقة.");
        }
      });

      const startJitsi = (jitsi) => {
        if (jitsiLoaded || !jitsi?.domain || !jitsi?.room_name) return;
        jitsiLoaded = true;

        const container = area.querySelector("#jitsi-container");
        if (!container) return;

        const script = document.createElement("script");
        script.src = `https://${jitsi.domain}/external_api.js`;
        script.async = true;
        script.onload = () => {
          const api = new window.JitsiMeetExternalAPI(jitsi.domain, {
            roomName: jitsi.room_name,
            parentNode: container,
            width: "100%",
            height: 480,
            userInfo: { displayName: jitsi.display_name || "" },
            configOverwrite: { startWithAudioMuted: true, startWithVideoMuted: true },
            interfaceConfigOverwrite: { SHOW_JITSI_WATERMARK: false },
          });
          api.addEventListener("videoConferenceLeft", () => api.dispose());
        };
        script.onerror = () => {
          container.innerHTML = `<p class="muted" style="padding:16px;">تعذر تحميل Jitsi. تحققي من الشبكة ثم أعدي المحاولة.</p>`;
        };
        document.head.appendChild(script);
      };

      area.querySelectorAll("[data-attendance]").forEach((select) => {
        select.addEventListener("change", async () => {
          try {
            const result = await this.apiPost("/api/circle-room", {
              action: "attendance",
              session_id: Number(selected),
              student_id: Number(select.dataset.attendance),
              status: select.value,
            });
            bindRoom(result);
          } catch (error) {
            window.alert(error?.message || "تعذر تعديل الحضور.");
          }
        });
      });

      renderMedia();

      if (roomOpen && rights.is_student) {
        startJitsi(data?.jitsi);
      }
    };

    const load = async (sessionId) => {
      area.innerHTML = `<div class="loading-state"><div class="loading-spinner"></div><h3>جاري تحميل الغرفة...</h3></div>`;

      try {
        const data = await this.apiGet(`/api/circle-room?session_id=${encodeURIComponent(sessionId)}`);
        content.dataset.roomSession = String(sessionId);
        bindRoom(data);
      } catch (error) {
        area.innerHTML = `<div class="empty-state"><h3>الغرفة غير متاحة</h3><p>${this.escape(error?.message || "")}</p></div>`;
      }
    };

    content.querySelector("#room-session")?.addEventListener("change", (event) => load(event.target.value));
    content.querySelector("#room-refresh")?.addEventListener("click", () => load(selected));

    await load(selected);
  }

  async renderStreakModule(title) {
    const content = this.root.querySelector("#module-live-content");
    if (!content) return;

    let data;

    try {
      data = await this.apiGet("/api/streak");
    } catch (error) {
      content.innerHTML = `<div class="empty-state"><h3>تعذر تحميل السلسلة</h3><p>${this.escape(error?.message || "")}</p></div>`;
      return;
    }

    if (!data?.student_id) {
      const students = Array.isArray(data?.students) ? data.students : [];

      content.innerHTML = `
        <div class="section-heading">
          <div><span class="eyebrow">الإنجاز</span><h3>${this.escape(title)}</h3><p>اختاري الطالبة لعرض سلسلتها.</p></div>
        </div>
        <section class="content-card">
          <div class="dash-list">
            ${students.map((row) => `<div class="dash-row"><strong>${this.escape(row.full_name)}</strong><button class="secondary-button" type="button" data-streak-student="${row.id}">عرض</button></div>`).join("" ) || `<p class="muted">لا توجد طالبات في نطاق حسابك.</p>`}
          </div>
        </section>`;

      content.querySelectorAll("[data-streak-student]").forEach((button) => {
        button.addEventListener("click", async () => {
          content.innerHTML = `<div class="loading-state"><div class="loading-spinner"></div><h3>جاري التحميل...</h3></div>`;
          await this.renderStreakModuleDetail(title, button.dataset.streakStudent);
        });
      });
      return;
    }

    return this.renderStreakModuleDetail(title, data.student_id, data);
  }

  async renderStreakModuleDetail(title, studentId, preloaded = null) {
    const content = this.root.querySelector("#module-live-content");
    if (!content) return;

    let data = preloaded;

    if (!data) {
      try {
        data = await this.apiGet(`/api/streak?student_id=${encodeURIComponent(studentId)}`);
      } catch (error) {
        content.innerHTML = `<div class="empty-state"><h3>تعذر تحميل السلسلة</h3><p>${this.escape(error?.message || "")}</p></div>`;
        return;
      }
    }

    const activities = Array.isArray(data?.activities) ? data.activities : [];
    const badges = Array.isArray(data?.badges) ? data.badges : [];
    const days = Array.isArray(data?.days) ? data.days : [];
    const weak = Array.isArray(data?.weak_areas) ? data.weak_areas : [];
    const achievements = Array.isArray(data?.achievements) ? data.achievements : [];
    const streak = data?.streak || {};

    content.innerHTML = `
      <div class="section-heading">
        <div>
          <span class="eyebrow">سلسلة الإنجاز</span>
          <h3>${this.escape(title)} — ${this.escape(data?.student?.full_name || "")}</h3>
          <p>الورد القرآني والكتابة اليومية والرفيقة والتسميع. تنكسر السلسلة إذا فات اليوم.</p>
        </div>
        <button class="secondary-button" id="streak-refresh" type="button">تحديث</button>
      </div>

      <div class="reports-grid">
        <article class="report-card"><div class="report-card-icon">🔥</div><div class="report-card-body"><span class="report-card-label">السلسلة الحالية</span><strong class="report-card-value">${this.escape(String(streak.current || 0))} يوم</strong></div></article>
        <article class="report-card"><div class="report-card-icon">🏆</div><div class="report-card-body"><span class="report-card-label">أطول سلسلة</span><strong class="report-card-value">${this.escape(String(streak.longest || 0))} يوم</strong></div></article>
        <article class="report-card"><div class="report-card-icon">⭐</div><div class="report-card-body"><span class="report-card-label">نقاط اليوم</span><strong class="report-card-value">${this.escape(String(data?.points_today || 0))}</strong></div></article>
        <article class="report-card"><div class="report-card-icon">📚</div><div class="report-card-body"><span class="report-card-label">إجمالي النقاط</span><strong class="report-card-value">${this.escape(String(data?.points_total || 0))}</strong></div></article>
      </div>

      <section class="content-card" style="margin-top:16px;">
        <div class="section-heading"><div><span class="eyebrow">اليوم</span><h3>مهام اليوم</h3></div></div>
        <div class="dash-list">
          ${activities.map((item) => `
            <div class="dash-row">
              <div><strong>${item.done ? "✓" : "○"} ${this.escape(item.label)}</strong><small>${item.done ? "تم اليوم" : "لم يُسجل بعد"} · ${item.points} نقطة</small></div>
              ${!item.done && (item.type === "writing" || item.type === "recitation")
                ? `<button class="secondary-button" type="button" data-streak-log="${item.type}">تسجيل</button>`
                : item.done ? '<span class="status-pill gold">مكتمل</span>' : '<span class="status-pill">بانتظار السجل</span>'}
            </div>`).join("")}
        </div>
      </section>

      <section class="content-card" style="margin-top:16px;">
        <div class="section-heading"><div><span class="eyebrow">٣٠ يومًا</span><h3>خريطة الالتزام</h3></div></div>
        <div style="display:grid;grid-template-columns:repeat(10,1fr);gap:6px;">
          ${days.map((day) => `<span title="${this.escape(day.date)}" style="height:26px;border-radius:6px;display:flex;align-items:center;justify-content:center;font-size:11px;background:${day.complete ? "#14161a;color:#fff" : day.activities.length ? "#dbeafe" : "#eee"};">${day.activities.length ? "•" : ""}</span>`).join("")}
        </div>
      </section>

      <section class="content-card" style="margin-top:16px;">
        <div class="section-heading"><div><span class="eyebrow">الشارات</span><h3>مراحل السلسلة</h3></div></div>
        ${badges.length
          ? `<div class="dash-list">${badges.map((badge) => `<div class="dash-row"><div><strong>${this.escape(badge.icon || "🏅")} ${this.escape(badge.title)}</strong><small>${this.escape(badge.description || "")} · ${this.escape(String(badge.awarded_at || ""))}</small></div></div>`).join("")}</div>`
          : `<div class="empty-state"><h3>لا توجد شارات بعد</h3><p>أكملي ٣ أيام متتالية لتحصلي على أول شارة.</p></div>`}
        ${data?.next_badge ? `<p class="muted" style="margin-top:10px;">الشارة القادمة: ${this.escape(data.next_badge.icon || "")} ${this.escape(data.next_badge.title)} بعد ${this.escape(String(data.next_badge.threshold_days))} يوم.</p>` : ""}
      </section>

      <section class="content-card" style="margin-top:16px;">
        <div class="section-heading"><div><span class="eyebrow">التقرير</span><h3>سجل الإنجازات وأوجه القصور</h3></div></div>
        ${weak.length
          ? `<div class="dash-list">${weak.map((area) => `<div class="dash-row"><div><strong>${this.escape(area.label)}</strong><small>الحالي ${this.escape(String(area.value))}% · المستهدف ${this.escape(String(area.target))}%</small></div><span class="status-pill" style="color:#b3261e;">يحتاج تحسين</span></div>`).join("")}</div>`
          : `<div class="empty-state"><h3>لا أوجه قصور مسجلة</h3><p>كل المؤشرات في المستوى المستهدف أو لا توجد بيانات كافية.</p></div>`}
        ${achievements.length
          ? `<div class="dash-list" style="margin-top:12px;">${achievements.map((item) => `<div class="dash-row"><div><strong>${this.escape(item.icon || "🏅")} ${this.escape(item.name)}</strong><small>${this.escape(item.description || "")} · ${this.escape(String(item.awarded_at || ""))}</small></div></div>`).join("")}</div>`
          : `<p class="muted" style="margin-top:10px;">لا توجد إنجازات محفوظة بعد.</p>`}
      </section>
    `;

    content.querySelector("#streak-refresh")?.addEventListener("click", () =>
      this.renderStreakModuleDetail(title, studentId)
    );

    content.querySelectorAll("[data-streak-log]").forEach((button) => {
      button.addEventListener("click", async () => {
        button.disabled = true;
        try {
          await this.apiPost("/api/streak", {
            action: "log",
            student_id: Number(studentId),
            activity_type: button.dataset.streakLog,
          });
          await this.renderStreakModuleDetail(title, studentId);
        } catch (error) {
          window.alert(error?.message || "تعذر تسجيل النشاط.");
          button.disabled = false;
        }
      });
    });
  }

  /* =======================================================
     Round 3: wallet, referrals, certificates, reports,
     daily buddy recitation and weekly recitation
  ======================================================= */

  r3PrintStyle() {
    return `<style>@media print{.app-sidebar,.main-navigation,.module-hero,.no-print,header,footer{display:none !important}body,.app-main,#app-content{padding:0 !important;margin:0 !important;background:#fff !important}.content-card{box-shadow:none !important;border:1px solid #ddd}.r3-print-title{display:block !important}}</style>`;
  }

  r3StudentOptions(students) {
    return (students || [])
      .map((row) => `<option value="${row.id}">${this.escape(row.full_name || row.id)}</option>`)
      .join("");
  }

  async renderWalletModule(title) {
    const content = this.root.querySelector("#module-live-content");
    if (!content) return;

    let data;

    try {
      data = await this.apiGet("/api/wallet");
    } catch (error) {
      content.innerHTML = `<div class="empty-state"><h3>تعذر تحميل المحفظة</h3><p>${this.escape(error?.message || "")}</p></div>`;
      return;
    }

    const canEditPrices = this.hasRole("admin") || this.hasRole("owner");
    const pricing = data?.pricing || {};
    const isList = Array.isArray(data?.students) && !data?.wallet;

    if (isList) {
      const wallets = new Map((data.wallets || []).map((row) => [row.student_id, row]));
      const threshold = Number(data.low_balance_threshold || 0);

      content.innerHTML = `
        <div class="section-heading">
          <div><span class="eyebrow">الرسوم</span><h3>${this.escape(title)}</h3><p>الاشتراك المقدم يُحوَّل رصيدًا، والحصة الفردية تُخصم بالوقت بعد انتهائها.</p></div>
        </div>

        ${canEditPrices ? `
        <section class="content-card" id="wallet-pricing">
          <div class="section-heading"><div><span class="eyebrow">إعدادات</span><h3>الأسعار</h3><p>لا يوجد سعر ثابت في الكود. الإدارة وحدها تضيف الأسعار أو تعدّلها أو توقفها، وكل تغيير يُسجَّل بالتاريخ.</p></div></div>
          <div style="display:grid;gap:12px;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));">
            <label>سعر الاشتراك المقدم<input id="price-subscription" type="number" min="0" step="0.01" placeholder="غير محدد" value="${pricing.subscription_amount != null ? Number(pricing.subscription_amount) : ""}"></label>
            <label>سعر ساعة الفردي<input id="price-hour" type="number" min="0" step="0.01" placeholder="غير محدد" value="${pricing.individual_hour != null ? Number(pricing.individual_hour) : ""}"></label>
            <label>حد التنبيه للرصيد المنخفض<input id="price-threshold" type="number" min="0" step="0.01" value="${Number(pricing.low_balance_threshold || 0)}"><small class="muted">0 = بدون تنبيه</small></label>
            <label>نسبة خصم الإخوة %<input id="price-sibling" type="number" min="0" max="100" step="0.01" value="${Number(pricing.sibling_discount_percentage || 0)}"><small class="muted">تُطبق عند تفعيل خصم الإخوة</small></label>
            <label>أيام التنبيه قبل تجديد الاشتراك<input id="price-renewal-days" type="number" min="0" step="1" value="${Number(pricing.prepaid_renewal_days || 7)}"></label>
          </div>
          <h4 style="margin-top:16px;">سعر مختلف لكل معلمة</h4>
          <div class="dash-list" id="teacher-rates">
            ${(pricing.teachers || []).map((teacher) => {
              const rate = (pricing.teacher_rates || []).find((row) => Number(row.teacher_id) === Number(teacher.id));
              return `<div class="dash-row"><strong>${this.escape(teacher.full_name)}</strong><div style="display:flex;gap:8px;align-items:center;"><input data-rate-teacher="${teacher.id}" type="number" min="0" step="0.01" placeholder="غير محدد" value="${rate?.hour_rate != null ? Number(rate.hour_rate) : ""}" style="max-width:140px;"><span class="muted">ج.م/ساعة</span></div></div>`;
            }).join("") || `<p class="muted">لا توجد معلمات نشطات.</p>`}
          </div>
          <h4 style="margin-top:16px;">أسعار الباقات</h4>
          <div class="dash-list" id="package-prices">
            ${(pricing.packages || []).map((pkg) => `<div class="dash-row"><div><strong>${this.escape(pkg.name)}</strong><small>${pkg.package_type === "group" ? "جماعية" : "فردية"} · ${pkg.status === "active" ? "نشطة" : "موقوفة"}</small></div><div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;"><input data-package-price="${pkg.id}" type="number" min="0" step="0.01" placeholder="غير محدد" value="${pkg.price != null ? Number(pkg.price) : ""}" style="max-width:130px;"><span class="muted">${this.escape(pkg.currency || "EGP")}</span><button class="secondary-button" type="button" data-package-status="${pkg.id}" data-package-next="${pkg.status === "active" ? "inactive" : "active"}">${pkg.status === "active" ? "إيقاف" : "تفعيل"}</button></div></div>`).join("") || `<p class="muted">لا توجد باقات.</p>`}
          </div>
          ${(pricing.offerings || []).length ? `
          <h4 style="margin-top:16px;">أسعار الجلسات الفردية</h4>
          <div class="dash-list" id="offering-prices">
            ${(pricing.offerings || []).map((row) => `<div class="dash-row"><div><strong>${this.escape(row.name)}</strong><small>${this.escape(String(row.duration_minutes || 0))} دقيقة · ${row.status === "active" ? "نشطة" : "موقوفة"}</small></div><div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;"><input data-offering-price="${row.id}" type="number" min="0" step="0.01" placeholder="غير محدد" value="${row.price != null ? Number(row.price) : ""}" style="max-width:130px;"><span class="muted">${this.escape(row.currency || "EGP")}</span><button class="secondary-button" type="button" data-offering-status="${row.id}" data-offering-next="${row.status === "active" ? "inactive" : "active"}">${row.status === "active" ? "إيقاف" : "تفعيل"}</button></div></div>`).join("")}
          </div>` : ""}
          <button class="primary-button" id="wallet-save-pricing" type="button" style="margin-top:14px;">حفظ الأسعار</button>
          <h4 style="margin-top:22px;">سجل تغيير الأسعار</h4>
          <p class="muted" style="margin-bottom:8px;">كل تعديل يُسجَّل بمن عدّله ومتى والقيمة القديمة والجديدة. الفواتير والخصومات القديمة لا تتغير.</p>
          <div class="dash-list" id="price-history">
            ${(pricing.history || []).map((row) => `<div class="dash-row"><div><strong>${this.escape(row.label || row.price_key)}</strong><small>${this.escape(String(row.changed_at || ""))} · ${this.escape(row.changed_by_name || "الإدارة")}</small></div><span class="status-pill">${row.old_value == null ? "غير محدد" : Number(row.old_value).toFixed(2)} ← ${row.new_value == null ? "غير محدد" : Number(row.new_value).toFixed(2)}</span></div>`).join("") || `<p class="muted">لا يوجد سجل تغييرات بعد.</p>`}
          </div>
        </section>` : ""}

        <section class="content-card" style="margin-top:16px;">
          <div class="section-heading"><div><span class="eyebrow">الأرصدة</span><h3>محافظ الطالبات</h3></div></div>
          <div class="dash-list">
            ${(data.students || []).map((row) => {
              const wallet = wallets.get(row.id) || {};
              const balance = Number(wallet.balance || 0);
              const low = threshold > 0 && balance < threshold;
              return `<div class="dash-row">
                <div><strong>${this.escape(row.full_name)}</strong><small>${this.escape(row.student_code || "")} · الرصيد ${balance.toFixed(2)} ${this.escape(wallet.currency || "EGP")}</small></div>
                <div style="display:flex;gap:6px;align-items:center;">
                  ${low ? '<span class="status-pill" style="color:#b3261e;">رصيد منخفض</span>' : ""}
                  <button class="secondary-button" type="button" data-wallet-deposit="${row.id}">إيداع</button>
                  <button class="secondary-button" type="button" data-wallet-charge="${row.id}">خصم</button>
                  <button class="secondary-button" type="button" data-wallet-open="${row.id}">السجل</button>
                </div>
              </div>`;
            }).join("") || `<p class="muted">لا توجد طالبات.</p>`}
          </div>
        </section>`;

      content.querySelector("#wallet-save-pricing")?.addEventListener("click", async (event) => {
        event.target.disabled = true;
        try {
          await this.apiPost("/api/wallet", {
            action: "pricing",
            subscription_amount: content.querySelector("#price-subscription")?.value ?? "",
            individual_hour: content.querySelector("#price-hour")?.value ?? "",
            low_balance_threshold: content.querySelector("#price-threshold")?.value ?? "",
            sibling_discount_percentage: content.querySelector("#price-sibling")?.value ?? "",
            prepaid_renewal_days: content.querySelector("#price-renewal-days")?.value ?? "",
            teacher_rates: Array.from(content.querySelectorAll("[data-rate-teacher]")).map((input) => ({
              teacher_id: Number(input.dataset.rateTeacher),
              hour_rate: input.value === "" ? null : Number(input.value),
            })),
            packages: Array.from(content.querySelectorAll("[data-package-price]")).map((input) => ({
              id: Number(input.dataset.packagePrice),
              price: input.value === "" ? null : Number(input.value),
            })),
            offerings: Array.from(content.querySelectorAll("[data-offering-price]")).map((input) => ({
              id: Number(input.dataset.offeringPrice),
              price: input.value === "" ? null : Number(input.value),
            })),
          });
          await this.renderWalletModule(title);
        } catch (error) {
          window.alert(error?.message || "تعذر حفظ الأسعار.");
          event.target.disabled = false;
        }
      });

      content.querySelectorAll("[data-package-status]").forEach((button) => {
        button.addEventListener("click", async () => {
          button.disabled = true;
          try {
            const response = await fetch("/api/packages", {
              method: "PATCH",
              credentials: "include",
              headers: { "Content-Type": "application/json", "Accept": "application/json" },
              body: JSON.stringify({ id: Number(button.dataset.packageStatus), status: button.dataset.packageNext }),
            });
            const result = await response.json().catch(() => ({}));
            if (!response.ok || !result.success) throw new Error(result.error || "تعذر تغيير حالة الباقة.");
            await this.renderWalletModule(title);
          } catch (error) {
            window.alert(error?.message || "تعذر تغيير حالة الباقة.");
            button.disabled = false;
          }
        });
      });

      content.querySelectorAll("[data-offering-status]").forEach((button) => {
        button.addEventListener("click", async () => {
          button.disabled = true;
          try {
            const response = await fetch("/api/individual-session-offerings", {
              method: "PATCH",
              credentials: "include",
              headers: { "Content-Type": "application/json", "Accept": "application/json" },
              body: JSON.stringify({ id: Number(button.dataset.offeringStatus), status: button.dataset.offeringNext }),
            });
            const result = await response.json().catch(() => ({}));
            if (!response.ok || !result.success) throw new Error(result.error || "تعذر تغيير حالة الجلسة.");
            await this.renderWalletModule(title);
          } catch (error) {
            window.alert(error?.message || "تعذر تغيير حالة الجلسة.");
            button.disabled = false;
          }
        });
      });

      content.querySelectorAll("[data-wallet-deposit]").forEach((button) => {
        button.addEventListener("click", async () => {
          const amount = window.prompt("قيمة الإيداع (اشتراك مقدم أو رصيد):");
          if (!amount) return;
          const reason = window.prompt("سبب الإيداع:", "اشتراك مقدم") || "إيداع رصيد";
          try {
            await this.apiPost("/api/wallet", { action: "deposit", student_id: Number(button.dataset.walletDeposit), amount: Number(amount), reason });
            await this.renderWalletModule(title);
          } catch (error) { window.alert(error?.message || "تعذر الإيداع."); }
        });
      });

      content.querySelectorAll("[data-wallet-charge]").forEach((button) => {
        button.addEventListener("click", async () => {
          const amount = window.prompt("قيمة الخصم:");
          if (!amount) return;
          const reason = window.prompt("سبب الخصم:", "خصم يدوي") || "خصم يدوي";
          try {
            await this.apiPost("/api/wallet", { action: "charge", student_id: Number(button.dataset.walletCharge), amount: Number(amount), reason });
            await this.renderWalletModule(title);
          } catch (error) { window.alert(error?.message || "تعذر الخصم."); }
        });
      });

      content.querySelectorAll("[data-wallet-open]").forEach((button) => {
        button.addEventListener("click", () => this.renderWalletStudent(title, button.dataset.walletOpen));
      });

      return;
    }

    return this.renderWalletStudent(title, data?.student?.id, data);
  }

  async renderWalletStudent(title, studentId, preloaded = null) {
    const content = this.root.querySelector("#module-live-content");
    if (!content) return;

    let data = preloaded;

    if (!data) {
      try {
        data = await this.apiGet(`/api/wallet?student_id=${encodeURIComponent(studentId)}`);
      } catch (error) {
        content.innerHTML = `<div class="empty-state"><h3>تعذر تحميل المحفظة</h3><p>${this.escape(error?.message || "")}</p></div>`;
        return;
      }
    }

    const wallet = data?.wallet || {};
    const transactions = data?.transactions || [];

    content.innerHTML = `
      <div class="section-heading">
        <div><span class="eyebrow">المحفظة</span><h3>${this.escape(data?.student?.full_name || title)}</h3><p>${this.escape(data?.circle?.name || "غير مرتبطة بحلقة")} ${data?.circle?.teacher_name ? `· ${this.escape(data.circle.teacher_name)}` : ""}</p></div>
        <button class="secondary-button" id="wallet-back" type="button">رجوع</button>
      </div>
      <div class="reports-grid">
        <article class="report-card"><div class="report-card-icon">💰</div><div class="report-card-body"><span class="report-card-label">الرصيد الحالي</span><strong class="report-card-value">${Number(wallet.balance || 0).toFixed(2)} ${this.escape(wallet.currency || "EGP")}</strong></div></article>
        <article class="report-card"><div class="report-card-icon">⏱️</div><div class="report-card-body"><span class="report-card-label">سعر الساعة</span><strong class="report-card-value">${data?.hour_rate == null ? "غير محدد" : Number(data.hour_rate).toFixed(2)}</strong></div></article>
        <article class="report-card"><div class="report-card-icon">📦</div><div class="report-card-body"><span class="report-card-label">سعر الاشتراك المقدم</span><strong class="report-card-value">${data?.subscription_amount == null ? "غير محدد" : Number(data.subscription_amount).toFixed(2)}</strong></div></article>
        <article class="report-card"><div class="report-card-icon">⚠️</div><div class="report-card-body"><span class="report-card-label">حد التنبيه</span><strong class="report-card-value">${Number(wallet.low_balance_threshold || 0).toFixed(2)}</strong></div></article>
      </div>
      ${wallet.low_balance ? `<div class="aw-notice" style="margin-top:12px;">تنبيه: رصيدك أقل من الحد المحدد. يرجى تجديد الاشتراك المقدم.</div>` : ""}
      ${(data?.alerts?.prepaid_renewal || []).length ? `<div class="aw-notice" style="margin-top:8px;">تنبيه تجديد الاشتراك المقدم: ${data.alerts.prepaid_renewal.map((p) => `ينتهي ${this.escape(String(p.ends_on || ""))} والمتبقي ${Number(p.remaining_amount || 0).toFixed(2)}`).join(" · ")}</div>` : ""}
      <section class="content-card" style="margin-top:16px">
        <div class="section-heading"><div><span class="eyebrow">الحركة</span><h3>سجل العمليات</h3><p>لكل حركة الرصيد قبل وبعد ومن عملها وطريقة الدفع والإثبات.</p></div></div>
        <div class="dash-list">
          ${transactions.map((row) => `<div class="dash-row"><div><strong>${this.escape(row.reason || row.tx_type)}</strong><small>${this.escape(String(row.created_at || ""))} · ${this.escape(row.created_by_name || "النظام")}${row.payment_method ? ` · ${this.escape(row.payment_method)}` : ""}${row.proof_reference ? ` · إثبات: ${this.escape(row.proof_reference)}` : ""}${row.proof_file_id ? ` · ملف #${row.proof_file_id}` : ""}</small></div><span class="status-pill ${Number(row.amount) < 0 ? "" : "gold"}">${Number(row.amount) > 0 ? "+" : ""}${Number(row.amount).toFixed(2)} · قبل ${Number(row.balance_before || 0).toFixed(2)} ← بعد ${Number(row.balance_after || 0).toFixed(2)}</span></div>`).join("") || `<p class="muted">لا توجد عمليات بعد.</p>`}
        </div>
      </section>
      <section class="content-card" style="margin-top:16px">
        <div class="section-heading"><div><span class="eyebrow">الاشتراك المقدم</span><h3>الأرصدة والخطط</h3></div></div>
        <div class="dash-list">${(data?.prepaid || []).map((p) => `<div class="dash-row"><div><strong>${p.coverage_type === "curriculum" ? `مقرر: ${this.escape(p.curriculum_name || p.curriculum_id || "")}` : `فترة: ${this.escape(String(p.starts_on || ""))} — ${this.escape(String(p.ends_on || "مفتوحة"))}`}</strong><small>${this.escape(p.package_name || "")} · المتبقي ${Number(p.remaining_amount || 0).toFixed(2)} من ${Number(p.amount || 0).toFixed(2)}</small></div><span class="status-pill gold">${this.escape(this.statusLabel(p.status))}</span></div>`).join("") || `<p class="muted">لا يوجد اشتراك مقدم بعد.</p>`}</div>
      </section>`;

    content.querySelector("#wallet-back")?.addEventListener("click", () => this.renderModule("wallet"));
  }

  async renderReferralsModule(title) {
    const content = this.root.querySelector("#module-live-content");
    if (!content) return;

    let data;

    try {
      data = await this.apiGet("/api/referrals");
    } catch (error) {
      content.innerHTML = `<div class="empty-state"><h3>تعذر تحميل الإحالات</h3><p>${this.escape(error?.message || "")}</p></div>`;
      return;
    }

    const staff = this.isStaff();

    if (!staff) {
      content.innerHTML = `
        <div class="section-heading"><div><span class="eyebrow">الإحالة</span><h3>${this.escape(title)}</h3><p>شاركي كودك مع صديقة. عند تسجيلها تحصلان على خصم ومكافأة.</p></div></div>
        <section class="content-card" style="text-align:center;">
          <p class="muted">كودك الخاص</p>
          <div style="font-size:34px;letter-spacing:4px;font-weight:800;color:#14161a;margin:10px 0;" id="ref-code">${this.escape(data?.code?.code || "—")}</div>
          <p class="muted">خصم الطالبة الجديدة: ${Number(data?.new_discount_amount || 0).toFixed(2)} · مكافأتك: ${Number(data?.owner_reward_amount || 0).toFixed(2)}</p>
          <button class="secondary-button" id="ref-copy" type="button">نسخ الكود</button>
        </section>
        <section class="content-card" style="margin-top:16px;">
          <div class="section-heading"><div><span class="eyebrow">السجل</span><h3>من جاءت بكودك</h3></div></div>
          <div class="dash-list">${(data?.referrals || []).map((row) => `<div class="dash-row"><div><strong>${this.escape(row.new_student_name || "طلب قيد المراجعة")}</strong><small>${this.escape(String(row.created_at || ""))}</small></div><span class="status-pill">${row.status === "accepted" ? "مقبولة" : "قيد المراجعة"} · ${Number(row.owner_reward || 0).toFixed(2)}</span></div>`).join("") || `<p class="muted">لا توجد إحالات بعد.</p>`}</div>
        </section>`;

      content.querySelector("#ref-copy")?.addEventListener("click", () => {
        navigator.clipboard?.writeText(data?.code?.code || "").catch(() => {});
      });
      return;
    }

    content.innerHTML = `
      <div class="section-heading"><div><span class="eyebrow">الإحالات</span><h3>${this.escape(title)}</h3><p>من أحالت من، وكم طالبة جاءت من كل كود، وقيمة الخصومات.</p></div></div>
      <div class="reports-grid">
        <article class="report-card"><div class="report-card-icon">👥</div><div class="report-card-body"><span class="report-card-label">إجمالي الإحالات</span><strong class="report-card-value">${data?.totals?.referrals || 0}</strong></div></article>
        <article class="report-card"><div class="report-card-icon">✅</div><div class="report-card-body"><span class="report-card-label">مقبولة</span><strong class="report-card-value">${data?.totals?.accepted || 0}</strong></div></article>
        <article class="report-card"><div class="report-card-icon">🎁</div><div class="report-card-body"><span class="report-card-label">قيمة خصومات الجديدات</span><strong class="report-card-value">${Number(data?.totals?.new_discounts || 0).toFixed(2)}</strong></div></article>
        <article class="report-card"><div class="report-card-icon">💳</div><div class="report-card-body"><span class="report-card-label">مكافآت أصحاب الأكواد</span><strong class="report-card-value">${Number(data?.totals?.owner_rewards || 0).toFixed(2)}</strong></div></article>
      </div>
      ${this.hasRole("admin") || this.hasRole("owner") ? `<section class="content-card" style="margin-top:16px;">
        <div class="section-heading"><div><span class="eyebrow">إعدادات</span><h3>قيم الخصم والمكافأة</h3><p>الإدارة وحدها تعدّل هذه القيم، وكل تغيير يُسجَّل في سجل تغيير الأسعار.</p></div></div>
        <div style="display:flex;gap:12px;flex-wrap:wrap;">
          <label>خصم الطالبة الجديدة<input id="ref-discount" type="number" min="0" step="0.01" value="${Number(data?.new_discount_amount || 0)}"></label>
          <label>مكافأة صاحبة الكود<input id="ref-reward" type="number" min="0" step="0.01" value="${Number(data?.owner_reward_amount || 0)}"></label>
          <label>أقصى عدد استخدامات للكود (0 = بلا حد)<input id="ref-max-uses" type="number" min="0" step="1" value="${Number(data?.max_uses_per_code || 0)}"></label>
          <label>صلاحية الكود بالأيام (0 = بلا حد)<input id="ref-valid-days" type="number" min="0" step="1" value="${Number(data?.valid_days || 0)}"></label>
          <button class="primary-button" id="ref-save" type="button" style="align-self:end;">حفظ</button>
        </div>
      </section>` : ""}
      <section class="content-card" style="margin-top:16px;">
        <div class="section-heading"><div><span class="eyebrow">الأكواد</span><h3>مقارنة الأكواد</h3></div></div>
        <div class="dash-list">
          ${(data?.codes || []).map((row) => `<div class="dash-row"><div><strong>${this.escape(row.code)} — ${this.escape(row.owner_student_name || row.owner_user_name || "")}</strong><small>${row.total_referrals || 0} إحالة · ${row.accepted_referrals || 0} مقبولة · خصومات ${Number(row.total_new_discounts || 0).toFixed(2)}</small></div><span class="status-pill">${Number(row.total_owner_rewards || 0).toFixed(2)} مكافأة · ${row.remaining_uses === null || row.remaining_uses === undefined ? "بلا حد" : "متبقي " + row.remaining_uses}</span></div>`).join("") || `<p class="muted">لا توجد أكواد.</p>`}
        </div>
      </section>
      <section class="content-card" style="margin-top:16px;">
        <div class="section-heading"><div><span class="eyebrow">السجل</span><h3>مَن أحال مَن</h3></div></div>
        <div class="dash-list">
          ${(data?.referrals || []).map((row) => `<div class="dash-row"><div><strong>${this.escape(row.owner_student_name || row.owner_user_name || row.referral_code)} → ${this.escape(row.new_student_name || row.applicant_name || "قيد المراجعة")}</strong><small>${this.escape(row.referral_code)} · ${this.escape(String(row.created_at || ""))}</small></div><span class="status-pill">${row.status === "accepted" ? "مقبولة" : "قيد المراجعة"} · خصم ${Number(row.new_discount || 0).toFixed(2)}</span></div>`).join("") || `<p class="muted">لا توجد إحالات.</p>`}
        </div>
      </section>`;

    content.querySelector("#ref-save")?.addEventListener("click", async () => {
      try {
        await this.apiPost("/api/referrals", {
          action: "pricing",
          new_discount_amount: content.querySelector("#ref-discount")?.value,
          owner_reward_amount: content.querySelector("#ref-reward")?.value,
          max_uses_per_code: content.querySelector("#ref-max-uses")?.value,
          valid_days: content.querySelector("#ref-valid-days")?.value,
        });
        await this.renderReferralsModule(title);
      } catch (error) { window.alert(error?.message || "تعذر الحفظ."); }
    });
  }

  async renderFinanceCenterModule(title) {
    const content = this.root.querySelector("#module-live-content");
    if (!content) return;
    const staff = this.isStaff();
    let data = null;
    let report = null;
    let students = [];
    let referral = null;
    let wallet = null;
    try {
      data = await this.apiGet("/api/finance-center");
      if (staff) {
        report = (await this.apiGet("/api/finance-center?action=reports&period=month"))?.report || null;
        referral = await this.apiGet("/api/finance-center?action=referrals").catch(() => null);
        wallet = await this.apiGet("/api/wallet").catch(() => null);
        students = Array.isArray(wallet?.students) ? wallet.students : [];
      } else {
        wallet = await this.apiGet("/api/wallet").catch(() => null);
      }
    } catch (error) {
      content.innerHTML = `<div class="empty-state"><h3>تعذر تحميل المركز المالي</h3><p>${this.escape(error?.message || "")}</p></div>`;
      return;
    }
    const alerts = data?.alerts || {};
    const invoices = data?.invoices || [];
    const prepaid = data?.prepaid || [];
    const discounts = data?.discounts || [];
    const studentOptions = students.map((s) => `<option value="${s.id}">${this.escape(s.full_name)}${s.student_code ? ` (${this.escape(s.student_code)})` : ""}</option>`).join("");
    const dueTotal = invoices.filter((i) => ["due", "overdue"].includes(i.status)).reduce((sum, i) => sum + Number(i.net_amount || 0), 0);
    const invoiceRows = invoices.map((inv) => `<tr>
      <td><strong>${this.escape(inv.invoice_number || "")}</strong><br><small class="muted">${this.escape(inv.kind || "")}</small></td>
      <td>${this.escape(inv.student_name || (staff ? "—" : ""))}</td>
      <td>${this.escape(inv.description || "—")}</td>
      <td>${Number(inv.amount || 0).toFixed(2)}</td>
      <td>${Number(inv.discount_amount || 0).toFixed(2)}</td>
      <td><strong>${Number(inv.net_amount || 0).toFixed(2)}</strong></td>
      <td><span class="status-pill ${inv.status === "paid" ? "gold" : inv.status === "overdue" ? "danger" : ""}">${inv.status === "paid" ? "مدفوعة" : inv.status === "overdue" ? "متأخرة" : inv.status === "due" ? "مستحقة" : this.escape(inv.status || "")}</span></td>
      <td><button class="secondary-button" type="button" data-print-invoice="${inv.id}">طباعة / PDF</button>${staff && inv.status !== "paid" && inv.status !== "cancelled" ? `<button class="primary-button" type="button" data-pay-invoice="${inv.id}" style="margin-inline-start:6px">تحصيل</button>` : ""}</td>
    </tr>`).join("") || `<tr><td colspan="8"><p class="muted">لا توجد فواتير بعد.</p></td></tr>`;

    content.innerHTML = `
      <section class="fc-hero">
        <div><span class="eyebrow">الأوَّابين · المركز المالي</span><h3>${this.escape(title)}</h3><p>المحفظة والاشتراك المقدم والفواتير والخصومات والإحالات والتقارير المالية. كل الأسعار من شاشة «المحفظة والرسوم».</p></div>
        <div class="fc-hero-badge">${staff ? `${invoices.length} فاتورة` : `${Number(wallet?.wallet?.balance || 0).toFixed(2)} ${this.escape(wallet?.wallet?.currency || "EGP")}`}</div>
      </section>
      <div class="fc-grid">
        <article class="fc-card"><span>${staff ? "فواتير مستحقة" : "رصيدي"}</span><strong>${staff ? Number(dueTotal).toFixed(2) : Number(wallet?.wallet?.balance || 0).toFixed(2)}</strong><small>${staff ? `متأخرات: ${(alerts.overdue_invoices || []).length}` : "الرصيد المتاح في المحفظة"}</small></article>
        <article class="fc-card"><span>اشتراكات مقدم نشطة</span><strong>${prepaid.filter((p) => p.status === "active").length}</strong><small>${prepaid.filter((p) => p.status === "active").map((p) => Number(p.remaining_amount || 0).toFixed(0)).reduce((a, b) => a + b, 0).toFixed(2)} متبقي</small></article>
        <article class="fc-card"><span>خصومات نشطة</span><strong>${discounts.filter((d) => d.status === "active").length}</strong><small>${staff ? "يشمل خصم الإخوة والإحالات" : "الخصومات المطبقة على حسابك"}</small></article>
        <article class="fc-card"><span>تنبيهات مالية</span><strong>${(alerts.prepaid_renewal || []).length + (alerts.low_balance || []).length}</strong><small>رصيد منخفض أو قرب تجديد</small></article>
      </div>
      ${(alerts.low_balance || []).length || (alerts.prepaid_renewal || []).length || (alerts.prepaid_low || []).length ? `
      <section class="content-card fc-section">
        <div class="section-heading"><div><span class="eyebrow">تنبيهات</span><h3>قبل نفاد الرصيد وقبل التجديد</h3></div></div>
        <div class="dash-list">
          ${(alerts.low_balance || []).map((r) => `<div class="dash-row"><strong>${this.escape(r.student_name || "طالبة")}</strong><span class="status-pill danger">رصيد منخفض: ${Number(r.balance || 0).toFixed(2)}</span></div>`).join("")}
          ${(alerts.prepaid_low || []).map((r) => `<div class="dash-row"><strong>${this.escape(r.student_name || "طالبة")}</strong><span class="status-pill danger">متبقي الاشتراك ${Number(r.remaining_amount || 0).toFixed(2)}</span></div>`).join("")}
          ${(alerts.prepaid_renewal || []).map((r) => `<div class="dash-row"><strong>${this.escape(r.student_name || "طالبة")}</strong><span class="status-pill">تجديد قريب: ${this.escape(String(r.ends_on || ""))}</span></div>`).join("")}
        </div>
      </section>` : ""}
      ${staff && report ? `
      <section class="content-card fc-section">
        <div class="section-heading"><div><span class="eyebrow">تقارير الفترة</span><h3>إيراد ومصروف ومستحقات</h3><p>${this.escape(report.range?.label || "")} · مستحقات المعلمات ${Number(report.teacher_dues_total || 0).toFixed(2)}</p></div><div style="display:flex;gap:8px;flex-wrap:wrap;"><a class="secondary-button" href="/api/finance-center?action=reports&period=month&format=csv" target="_blank">تصدير CSV</a><button class="secondary-button" type="button" id="fc-print-report">طباعة / PDF</button></div></div>
        <div class="fc-grid">
          <article class="fc-card"><span>إجمالي الإيراد</span><strong>${Number(report.revenue?.total || 0).toFixed(2)}</strong><small>دفعات ${Number(report.revenue?.payments || 0).toFixed(2)} + إيداعات ${Number(report.revenue?.wallet_deposits || 0).toFixed(2)} + كفالات ${Number(report.revenue?.sponsorship_payments || 0).toFixed(2)}</small></article>
          <article class="fc-card"><span>المصروف</span><strong>${Number(report.expenses?.total || 0).toFixed(2)}</strong><small>${Number(report.expenses?.count || 0)} مصروف</small></article>
          <article class="fc-card"><span>الصافي</span><strong>${Number(report.net || 0).toFixed(2)}</strong><small>إيراد − مصروف</small></article>
          <article class="fc-card"><span>المتأخرات</span><strong>${Number(report.receivables?.overdue_total || 0).toFixed(2)}</strong><small>${Number(report.receivables?.overdue_count || 0)} فاتورة متأخرة</small></article>
        </div>
        <h4 style="margin-top:14px">مستحقات المعلمات</h4>
        <div class="dash-list">${(report.teacher_dues || []).map((t) => `<div class="dash-row"><div><strong>${this.escape(t.teacher_name)}</strong><small>${t.sessions} حصة · ${t.minutes} دقيقة · نسبة ${t.share_percent}%</small></div><span class="status-pill gold">${Number(t.dues_total || 0).toFixed(2)}</span></div>`).join("") || `<p class="muted">لا توجد مستحقات في الفترة.</p>`}</div>
        <h4 style="margin-top:14px">اللي محتاج تصرف</h4>
        <div class="dash-list">${(report.needs_action?.overdue_invoices || []).map((i) => `<div class="dash-row"><strong>فاتورة ${this.escape(i.invoice_number)} — ${this.escape(i.student_name || "")}</strong><span class="status-pill danger">${Number(i.net_amount || 0).toFixed(2)} · ${this.escape(String(i.due_at || ""))}</span></div>`).join("") || `<p class="muted">لا توجد متأخرات.</p>`}</div>
      </section>` : ""}
      ${staff ? `
      <section class="content-card fc-section">
        <div class="section-heading"><div><span class="eyebrow">عمليات</span><h3>إيداع واشتراك مقدم وفواتير وخصومات</h3><p>الإيداع البنكي أو المحفظة يحتاج إثباتًا (رقم مرجع أو ملف مرفوع).</p></div></div>
        <div id="fc-message"></div>
        <div class="fc-forms">
          <form id="fc-deposit-form" class="fc-form"><h4>إيداع يدوي</h4><select id="fc-dep-student" required>${studentOptions}</select><input id="fc-dep-amount" type="number" min="0.01" step="0.01" placeholder="المبلغ" required><select id="fc-dep-method"><option value="cash">كاش</option><option value="bank_transfer">تحويل بنكي</option><option value="mobile_wallet">محفظة إلكترونية</option></select><input id="fc-dep-proof" placeholder="رقم/مرجع الإثبات"><input id="fc-dep-reason" placeholder="السبب"><button class="primary-button" type="submit">حفظ الإيداع</button></form>
          <form id="fc-prepaid-form" class="fc-form"><h4>اشتراك مقدم جديد</h4><select id="fc-pre-student" required>${studentOptions}</select><input id="fc-pre-amount" type="number" min="0.01" step="0.01" placeholder="القيمة قبل الخصم" required><select id="fc-pre-coverage"><option value="period">مدة</option><option value="curriculum">مقرر</option></select><input id="fc-pre-curriculum" type="number" min="1" placeholder="رقم المقرر (للمقرر)"><input id="fc-pre-start" type="date"><input id="fc-pre-end" type="date"><select id="fc-pre-method"><option value="cash">كاش</option><option value="bank_transfer">تحويل بنكي</option><option value="mobile_wallet">محفظة إلكترونية</option></select><input id="fc-pre-proof" placeholder="مرجع الإثبات"><button class="primary-button" type="submit">إنشاء الاشتراك</button></form>
          <form id="fc-invoice-form" class="fc-form"><h4>فاتورة جديدة</h4><select id="fc-inv-student" required>${studentOptions}</select><select id="fc-inv-kind"><option value="fee">رسوم</option><option value="subscription">اشتراك</option></select><input id="fc-inv-amount" type="number" min="0.01" step="0.01" placeholder="المبلغ" required><input id="fc-inv-due" type="date"><input id="fc-inv-desc" placeholder="وصف الفاتورة"><button class="primary-button" type="submit">إنشاء الفاتورة</button></form>
          <form id="fc-discount-form" class="fc-form"><h4>خصم مبلغ أو نسبة</h4><select id="fc-disc-student" required>${studentOptions}</select><select id="fc-disc-type"><option value="amount">مبلغ</option><option value="percentage">نسبة %</option></select><input id="fc-disc-value" type="number" min="0.01" step="0.01" placeholder="القيمة" required><input id="fc-disc-reason" placeholder="السبب" required><input id="fc-disc-end" type="date"><button class="primary-button" type="submit">إضافة الخصم</button></form>
          <form id="fc-sibling-form" class="fc-form"><h4>خصم الإخوة</h4><input id="fc-sib-guardian" type="number" min="1" placeholder="رقم حساب ولي الأمر"><input id="fc-sib-student" type="number" min="1" placeholder="أو رقم طالبة من الإخوة"><input id="fc-sib-value" type="number" min="0.01" max="100" step="0.01" placeholder="نسبة الخصم (اتركيه فارغًا لاستخدام الإعداد)"><button class="primary-button" type="submit">تطبيق خصم الإخوة</button></form>
          <form id="fc-referral-form" class="fc-form"><h4>تطبيق إحالة</h4><input id="fc-ref-code" placeholder="كود الإحالة AW…" required><select id="fc-ref-student" required>${studentOptions}</select><button class="primary-button" type="submit">تطبيق الإحالة</button></form>
          <form id="fc-sponsor-renew-form" class="fc-form"><h4>تجديد كفالة</h4><input id="fc-sp-id" type="number" min="1" placeholder="رقم الكفالة" required><input id="fc-sp-months" type="number" min="0" placeholder="عدد الأشهر"><input id="fc-sp-amount" type="number" min="0" step="0.01" placeholder="مبلغ مضاف"><input id="fc-sp-end" type="date" placeholder="تاريخ نهاية جديد"><button class="primary-button" type="submit">تجديد الكفالة</button></form>
        </div>
      </section>` : ""}
      <section class="content-card fc-section">
        <div class="section-heading"><div><span class="eyebrow">فواتير وإيصالات</span><h3>سجل الفواتير</h3><p>ترقيم تسلسلي وتاريخ وهوية الأكاديمية، قابلة للطباعة أو الحفظ PDF من المتصفح.</p></div></div>
        <div style="overflow-x:auto"><table class="data-table"><thead><tr><th>الرقم</th><th>الطالبة</th><th>الوصف</th><th>المبلغ</th><th>الخصم</th><th>الصافي</th><th>الحالة</th><th>إجراء</th></tr></thead><tbody>${invoiceRows}</tbody></table></div>
      </section>
      <div class="fc-two">
        <section class="content-card fc-section"><div class="section-heading"><div><span class="eyebrow">اشتراكات مقدم</span><h3>الخطط والأرصدة المتبقية</h3></div></div><div class="dash-list">${prepaid.map((p) => `<div class="dash-row"><div><strong>${this.escape(p.student_name || "")} — ${p.coverage_type === "curriculum" ? `مقرر ${this.escape(p.curriculum_name || p.curriculum_id || "")}` : `${this.escape(String(p.starts_on || ""))} → ${this.escape(String(p.ends_on || ""))}`}</strong><small>${this.escape(p.package_name || "")} · متبقي ${Number(p.remaining_amount || 0).toFixed(2)} من ${Number(p.amount || 0).toFixed(2)}</small></div><span class="status-pill gold">${this.escape(this.statusLabel(p.status))}</span></div>`).join("") || `<p class="muted">لا توجد اشتراكات مقدمة.</p>`}</div></section>
        <section class="content-card fc-section"><div class="section-heading"><div><span class="eyebrow">خصومات</span><h3>الخصومات المعتمدة</h3></div></div><div class="dash-list">${discounts.map((d) => `<div class="dash-row"><div><strong>${this.escape(d.student_name || "")} — ${d.discount_type === "percentage" ? `${Number(d.value)}%` : Number(d.value).toFixed(2)}</strong><small>${this.escape(d.reason || "")} · ${d.source === "sibling" ? "إخوة" : d.source === "referral" ? "إحالة" : "إدارة"}${d.ends_on ? ` · حتى ${this.escape(d.ends_on)}` : ""}</small></div><span class="status-pill ${d.status === "active" ? "gold" : ""}">${d.status === "active" ? "نشط" : "موقوف"}</span></div>`).join("") || `<p class="muted">لا توجد خصومات.</p>`}</div></section>
      </div>
      ${staff && referral ? `<section class="content-card fc-section"><div class="section-heading"><div><span class="eyebrow">إحالات</span><h3>تقرير الإحالات</h3><p>${referral.totals?.referrals || 0} إحالة · ${referral.totals?.accepted || 0} مقبولة · خصومات ${Number(referral.totals?.new_discounts || 0).toFixed(2)} · مكافآت ${Number(referral.totals?.owner_rewards || 0).toFixed(2)}</p></div><a class="secondary-button" href="/api/referrals" target="_blank">واجهة الإحالات</a></div><div class="dash-list">${(referral.referrals || []).slice(0, 15).map((r) => `<div class="dash-row"><div><strong>${this.escape(r.owner_student_name || r.owner_user_name || r.referral_code)} → ${this.escape(r.new_student_name || "—")}</strong><small>${this.escape(r.referral_code)} · خصم المحال ${Number(r.new_discount || 0).toFixed(2)} · مكافأة صاحب الكود ${Number(r.owner_reward || 0).toFixed(2)}${r.owner_reward_credited ? " ✓ مصروفة" : ""}</small></div><span class="status-pill ${r.status === "accepted" ? "gold" : ""}">${r.status === "accepted" ? "مقبولة" : "قيد المراجعة"}</span></div>`).join("") || `<p class="muted">لا توجد إحالات.</p>`}</div></section>` : ""}
    `;

    const msg = content.querySelector("#fc-message");
    const post = async (url, payload) => {
      await this.apiPost(url, payload);
      await this.renderFinanceCenterModule(title);
    };
    const bind = (id, handler) => {
      const form = content.querySelector(`#${id}`);
      if (!form) return;
      form.addEventListener("submit", async (event) => {
        event.preventDefault();
        try { await handler(form); } catch (error) { if (msg) msg.innerHTML = `<div class="aw-notice">${this.escape(error?.message || "تعذر الحفظ")}</div>`; else window.alert(error?.message || "تعذر الحفظ"); }
      });
    };
    bind("fc-deposit-form", (f) => post("/api/wallet", { action: "deposit", student_id: Number(content.querySelector("#fc-dep-student").value), amount: Number(content.querySelector("#fc-dep-amount").value), method: content.querySelector("#fc-dep-method").value, proof_reference: content.querySelector("#fc-dep-proof").value, reason: content.querySelector("#fc-dep-reason").value || "إيداع يدوي" }));
    bind("fc-prepaid-form", (f) => post("/api/finance-center", { action: "prepaid", student_id: Number(content.querySelector("#fc-pre-student").value), amount: Number(content.querySelector("#fc-pre-amount").value), coverage_type: content.querySelector("#fc-pre-coverage").value, curriculum_id: Number(content.querySelector("#fc-pre-curriculum").value) || null, starts_on: content.querySelector("#fc-pre-start").value || undefined, ends_on: content.querySelector("#fc-pre-end").value || undefined, method: content.querySelector("#fc-pre-method").value, proof_reference: content.querySelector("#fc-pre-proof").value || undefined }));
    bind("fc-invoice-form", (f) => post("/api/finance-center", { action: "invoice", student_id: Number(content.querySelector("#fc-inv-student").value), kind: content.querySelector("#fc-inv-kind").value, amount: Number(content.querySelector("#fc-inv-amount").value), due_at: content.querySelector("#fc-inv-due").value || undefined, description: content.querySelector("#fc-inv-desc").value }));
    bind("fc-discount-form", (f) => post("/api/finance-center", { action: "discount", student_id: Number(content.querySelector("#fc-disc-student").value), discount_type: content.querySelector("#fc-disc-type").value, value: Number(content.querySelector("#fc-disc-value").value), reason: content.querySelector("#fc-disc-reason").value, ends_on: content.querySelector("#fc-disc-end").value || undefined }));
    bind("fc-sibling-form", (f) => post("/api/finance-center", { action: "sibling-discounts", guardian_user_id: Number(content.querySelector("#fc-sib-guardian").value) || undefined, student_id: Number(content.querySelector("#fc-sib-student").value) || undefined, value: Number(content.querySelector("#fc-sib-value").value) || undefined }));
    bind("fc-referral-form", (f) => post("/api/finance-center", { action: "apply-referral", referral_code: content.querySelector("#fc-ref-code").value, new_student_id: Number(content.querySelector("#fc-ref-student").value) }));
    bind("fc-sponsor-renew-form", (f) => post("/api/finance-center", { action: "renew-sponsorship", sponsorship_id: Number(content.querySelector("#fc-sp-id").value), extension_months: Number(content.querySelector("#fc-sp-months").value) || undefined, added_amount: Number(content.querySelector("#fc-sp-amount").value) || undefined, end_date: content.querySelector("#fc-sp-end").value || undefined }));

    const byId = new Map(invoices.map((i) => [Number(i.id), i]));
    content.querySelectorAll("[data-print-invoice]").forEach((btn) => btn.addEventListener("click", () => {
      const inv = byId.get(Number(btn.dataset.printInvoice));
      if (!inv) return;
      const w = window.open("", "_blank", "width=820,height=900");
      if (!w) { window.print(); return; }
      w.document.write(`<!doctype html><html dir="rtl" lang="ar"><head><meta charset="utf-8"><title>${this.escape(inv.invoice_number)}</title><style>body{font-family:Tahoma,Arial,sans-serif;padding:32px;color:#14161a;background:#f9fafb}.h{border-bottom:4px solid #8e6bb1;padding-bottom:14px;margin-bottom:20px}.h h1{margin:0;color:#14161a}.h p{margin:4px 0;color:#6b7280}table{width:100%;border-collapse:collapse;margin-top:18px}td,th{border:1px solid #e5e7eb;padding:10px;text-align:right}.tot{font-size:20px;font-weight:700;color:#2563eb}.f{margin-top:28px;font-size:12px;color:#6b7280}</style></head><body><div class="h"><h1>أكاديمية الأوَّابين</h1><p>${this.escape(inv.document_type === "receipt" ? "إيصال" : "فاتورة")} ${this.escape(inv.invoice_number)} · ${this.escape(String(inv.created_at || ""))}</p><p>الطالبة: ${this.escape(inv.student_name || "—")} · الحالة: ${this.escape(inv.status || "")}</p></div><p>${this.escape(inv.description || "")}</p><table><tr><th>البند</th><th>القيمة</th></tr><tr><td>المبلغ</td><td>${Number(inv.amount || 0).toFixed(2)} ${this.escape(inv.currency || "EGP")}</td></tr><tr><td>الخصم</td><td>${Number(inv.discount_amount || 0).toFixed(2)}</td></tr><tr><td class="tot">الصافي</td><td class="tot">${Number(inv.net_amount || 0).toFixed(2)} ${this.escape(inv.currency || "EGP")}</td></tr></table><p class="f">${inv.payment_method ? `طريقة الدفع: ${this.escape(inv.payment_method)} · ` : ""}${inv.due_at ? `تاريخ الاستحقاق: ${this.escape(inv.due_at)} · ` : ""}هوية الأكاديمية: الأوَّابين لتعليم القرآن الكريم</p><script>window.onload=()=>setTimeout(()=>window.print(),200)<\/script></body></html>`);
      w.document.close();
    }));
    content.querySelectorAll("[data-pay-invoice]").forEach((btn) => btn.addEventListener("click", async () => {
      try { await this.apiPost("/api/finance-center", { action: "pay-invoice", id: Number(btn.dataset.payInvoice), method: "cash" }); await this.renderFinanceCenterModule(title); } catch (error) { window.alert(error?.message || "تعذر التحصيل"); }
    }));
    content.querySelector("#fc-print-report")?.addEventListener("click", () => window.print());
  }

  async renderSponsorImpactModule(title) {
    const content = this.root.querySelector("#module-live-content");
    if (!content) return;
    let sponsorships = [];
    let selected = Number(this._sponsorImpactId) || null;
    try {
      const list = await this.apiGet("/api/sponsorships");
      sponsorships = list?.data?.sponsorships || list?.data || [];
      if (!Array.isArray(sponsorships)) sponsorships = [];
    } catch (error) {
      content.innerHTML = `<div class="empty-state"><h3>تعذر تحميل الكفالات</h3><p>${this.escape(error?.message || "")}</p></div>`;
      return;
    }
    if (sponsorships.length && !sponsorships.some((s) => Number(s.id) === Number(selected))) selected = Number(sponsorships[0].id);
    let report = null;
    if (selected) report = await this.apiGet(`/api/finance-center?action=sponsor-report&sponsorship_id=${selected}`).catch((error) => ({ error: error?.message || "تعذر تحميل التقرير" }));
    const escape = (v) => this.escape(v);
    content.innerHTML = `
      <section class="fc-hero"><div><span class="eyebrow">أثر الكفالة</span><h3>${escape(title)}</h3><p>تقدم المكفولة فقط: الحضور والتسميع والاختبارات وإنجاز المنهج. بدون أي رصيد أو ملاحظات داخلية.</p></div></section>
      ${sponsorships.length ? `<section class="content-card fc-section"><label>اختر الكفالة<select id="sponsor-impact-select">${sponsorships.map((s) => `<option value="${s.id}" ${Number(s.id) === selected ? "selected" : ""}>${escape(s.title || `كفالة #${s.id}`)} · ${escape(s.status || "")}</option>`).join("")}</select></label></section>` : `<div class="empty-state"><h3>لا توجد كفالات مرتبطة بحسابك</h3></div>`}
      ${report && !report.error ? `
      <section class="fc-hero fc-section" style="margin-top:14px"><div><span class="eyebrow">${escape(report.sponsorship?.status || "")}</span><h3>${escape(report.sponsorship?.title || "تقرير الأثر")}</h3><p>${escape(report.sponsorship?.start_date || "")} — ${escape(report.sponsorship?.end_date || "")}</p></div><button class="secondary-button" type="button" data-print-page="1">طباعة / PDF</button></section>
      <div class="fc-grid">${(report.beneficiaries || []).map((b) => `<article class="fc-card"><span>${escape(b.student?.full_name || "")}</span><strong>حضور ${b.progress?.attendance_percent == null ? "—" : `${b.progress.attendance_percent}%`}</strong><small>تسميع ${b.progress?.recitations_count || 0} · متوسط ${b.progress?.recitation_average ?? "—"} · اختبارات ${b.progress?.exams_count || 0} · متوسط ${b.progress?.exam_average ?? "—"} · بنود منهج مكتملة ${b.progress?.curriculum_completed_items || 0}</small></article>`).join("") || `<p class="muted">لا توجد مكفولات مرتبطة بهذه الكفالة.</p>`}</div>` : report?.error ? `<div class="aw-notice">${escape(report.error)}</div>` : ""}
    `;
    content.querySelector("#sponsor-impact-select")?.addEventListener("change", (e) => { this._sponsorImpactId = Number(e.target.value); this.renderSponsorImpactModule(title); });
    content.querySelectorAll("[data-print-page]").forEach((btn) => btn.addEventListener("click", () => window.print()));
  }

  async renderSupervisionModule(title) {
    const content = this.root.querySelector("#module-live-content");
    if (!content) return;
    const esc = (v) => this.escape(v);
    if (this.isStaff()) {
      let dir;
      try { dir = await this.apiGet("/api/supervisor?action=supervisors"); } catch (error) { content.innerHTML = `<div class="empty-state"><h3>تعذر تحميل الإشراف</h3><p>${esc(error?.message || "")}</p></div>`; return; }
      const supervisors = dir?.supervisors || [];
      const assignments = dir?.assignments || [];
      const circles = dir?.circles || [];
      const teachers = dir?.teachers || [];
      const users = dir?.assignable_users || [];
      content.innerHTML = `
        <section class="fc-hero"><div><span class="eyebrow">الإدارة · الإشراف</span><h3>${esc(title)}</h3><p>إسناد دور المشرفة للمستخدمين وتحديد الحلقات والمعلمات المسندة لكل مشرفة. المشرفة لا ترى أي بيانات مالية أو إعدادات أو إدارة أدوار.</p></div><div class="fc-hero-badge">${supervisors.length} مشرفة</div></section>
        <div id="sup-admin-msg"></div>
        <section class="content-card fc-section">
          <div class="section-heading"><div><span class="eyebrow">دور جديد</span><h3>إسناد دور المشرفة</h3></div></div>
          <form id="sup-grant-form" class="fc-form" style="max-width:520px"><select id="sup-grant-user" required><option value="">اختر مستخدمة…</option>${users.map((u) => `<option value="${u.id}">${esc(u.full_name)} · ${esc(u.phone || u.email || "")}</option>`).join("")}</select><button class="primary-button" type="submit">إسناد دور المشرفة</button></form>
        </section>
        ${supervisors.map((s) => {
          const mine = assignments.filter((a) => Number(a.supervisor_user_id) === Number(s.id));
          return `<section class="content-card fc-section" data-supervisor="${s.id}">
            <div class="section-heading"><div><span class="eyebrow">مشرفة</span><h3>${esc(s.full_name)}</h3><p>${esc(s.phone || "")} · ${esc(s.email || "")} · ${mine.length} إسناد نشط</p></div><button class="secondary-button" type="button" data-sup-revoke="${s.id}">إيقاف الدور</button></div>
            <div class="dash-list">${mine.map((a) => `<div class="dash-row"><div><strong>${a.circle_id ? `حلقة: ${esc(a.circle_name || `#${a.circle_id}`)}` : `معلمة: ${esc(a.teacher_name || `#${a.teacher_id}`)}`}</strong><small>${a.teacher_name && a.circle_id ? `المعلمة: ${esc(a.teacher_name)} · ` : ""}أسندها: ${esc(a.assigned_by_name || "الإدارة")}</small></div><button class="secondary-button" type="button" data-sup-unassign="${a.id}">إلغاء</button></div>`).join("") || `<p class="muted">لا توجد إسنادات بعد.</p>`}</div>
            <div class="fc-forms" style="margin-top:12px">
              <div class="fc-form"><h4>إسناد حلقة</h4><select data-sup-circle-select="${s.id}">${circles.map((c) => `<option value="${c.id}">${esc(c.name)}${c.teacher_name ? ` — ${esc(c.teacher_name)}` : ""}</option>`).join("")}</select><button class="primary-button" type="button" data-sup-assign-circle="${s.id}">إسناد الحلقة</button></div>
              <div class="fc-form"><h4>إسناد معلمة</h4><select data-sup-teacher-select="${s.id}">${teachers.map((t) => `<option value="${t.id}">${esc(t.full_name)}${t.specialization ? ` — ${esc(t.specialization)}` : ""}</option>`).join("")}</select><button class="primary-button" type="button" data-sup-assign-teacher="${s.id}">إسناد المعلمة</button></div>
            </div>
          </section>`;
        }).join("") || `<div class="empty-state"><h3>لا توجد مشرفات بعد</h3><p>ابدئي بإسناد دور المشرفة لمستخدمة من النموذج أعلاه.</p></div>`}
      `;
      const msg = content.querySelector("#sup-admin-msg");
      const run = async (fn) => { try { await fn(); await this.renderSupervisionModule(title); } catch (error) { if (msg) msg.innerHTML = `<div class="aw-notice">${esc(error?.message || "تعذرت العملية")}</div>`; } };
      content.querySelector("#sup-grant-form")?.addEventListener("submit", (e) => { e.preventDefault(); run(() => this.apiPost("/api/supervisor", { action: "grant-role", user_id: Number(content.querySelector("#sup-grant-user").value) })); });
      content.querySelectorAll("[data-sup-revoke]").forEach((b) => b.addEventListener("click", () => run(() => this.apiPost("/api/supervisor", { action: "revoke-role", user_id: Number(b.dataset.supRevoke) }))));
      content.querySelectorAll("[data-sup-unassign]").forEach((b) => b.addEventListener("click", () => run(() => this.apiPost("/api/supervisor", { action: "unassign", id: Number(b.dataset.supUnassign) }))));
      content.querySelectorAll("[data-sup-assign-circle]").forEach((b) => b.addEventListener("click", () => { const id = b.dataset.supAssignCircle; run(() => this.apiPost("/api/supervisor", { action: "assign-circle", supervisor_user_id: Number(id), circle_id: Number(content.querySelector(`[data-sup-circle-select="${id}"]`).value) })); }));
      content.querySelectorAll("[data-sup-assign-teacher]").forEach((b) => b.addEventListener("click", () => { const id = b.dataset.supAssignTeacher; run(() => this.apiPost("/api/supervisor", { action: "assign-teacher", supervisor_user_id: Number(id), teacher_id: Number(content.querySelector(`[data-sup-teacher-select="${id}"]`).value) })); }));
      return;
    }
    let data, plans, report, activity;
    try {
      [data, plans, report, activity] = await Promise.all([
        this.apiGet("/api/supervisor"),
        this.apiGet("/api/supervisor?action=plans"),
        this.apiGet("/api/supervisor?action=reports&period=month"),
        this.apiGet("/api/supervisor?action=activity"),
      ]);
    } catch (error) {
      content.innerHTML = `<div class="empty-state"><h3>تعذر تحميل لوحة الإشراف</h3><p>${esc(error?.message || "")}</p></div>`;
      return;
    }
    const summary = data?.summary || {};
    const circles = data?.circles || [];
    const teachers = data?.teachers || [];
    const students = data?.students || [];
    const excuses = data?.excuses || [];
    const notices = data?.notices || [];
    const teacherAttendance = data?.teacher_attendance || [];
    const rep = report?.report || {};
    const rStudents = rep.students || {};
    const rTeachers = rep.teachers || {};
    const rExcuses = rep.excuses || {};
    const pendingExcuses = excuses.filter((e) => e.status === "pending");
    content.innerHTML = `
      <section class="fc-hero"><div><span class="eyebrow">المشرفة · ${esc(data?.today || "")}</span><h3>${esc(title)}</h3><p>متابعة الحلقات والمعلمات المسندة والطالبات والأعذار والخطط والأوراد. لا صلاحيات مالية أو أسعار أو إعدادات أو حذف.</p></div><div class="fc-hero-badge">${Number(summary.circles || 0)} حلقة · ${Number(summary.teachers || 0)} معلمة</div></section>
      <div id="sup-msg"></div>
      <div class="fc-grid">
        <article class="fc-card"><span>الحلقات المسندة</span><strong>${Number(summary.circles || 0)}</strong><small>${Number(summary.sessions_completed || 0)} حصة مكتملة</small></article>
        <article class="fc-card"><span>المعلمات المسندات</span><strong>${Number(summary.teachers || 0)}</strong><small>متابعة الحضور والتسميع</small></article>
        <article class="fc-card"><span>الطالبات</span><strong>${Number(summary.students || 0)}</strong><small>${Number(summary.recitations || 0)} تسميع · ${Number(summary.attendance_warnings || 0)} تنبيه غياب</small></article>
        <article class="fc-card"><span>أعذار قيد المراجعة</span><strong>${Number(summary.pending_excuses || 0)}</strong><small>${Number(summary.escalated_excuses || 0)} مرفوعة للإدارة</small></article>
      </div>
      <section class="content-card fc-section">
        <div class="section-heading"><div><span class="eyebrow">الحلقات</span><h3>الحلقات المسندة إليّ</h3></div></div>
        <div class="fc-cards">${circles.map((c) => `<article class="fc-mini-card"><strong>${esc(c.name)}</strong><small>${esc(c.teacher_name || "بدون معلمة")} · ${esc(c.circle_type || "")} · ${Number(c.students_count || 0)} طالبة</small><span class="status-pill gold">${Number(c.sessions_completed || 0)}/${Number(c.sessions_total || 0)} حصة</span></article>`).join("") || `<p class="muted">لا توجد حلقات مسندة.</p>`}</div>
      </section>
      <section class="content-card fc-section">
        <div class="section-heading"><div><span class="eyebrow">المعلمات</span><h3>حضور المعلمات والتسميع والخطط</h3><p>سجّلي حضور المعلمة المسندة وتابعي انتظام التسميع.</p></div></div>
        <div class="fc-forms" style="margin-bottom:12px">
          <form id="sup-attendance-form" class="fc-form"><h4>تسجيل حضور معلمة</h4><select id="sup-att-teacher" required>${teachers.map((t) => `<option value="${t.id}">${esc(t.full_name)}</option>`).join("")}</select><input id="sup-att-date" type="date" value="${esc(data?.today || "")}"><select id="sup-att-status"><option value="present">حاضرة</option><option value="absent">غائبة</option><option value="late">متأخرة</option><option value="excused">بعذر</option></select><input id="sup-att-note" placeholder="ملاحظة"><button class="primary-button" type="submit">حفظ الحضور</button></form>
        </div>
        <div style="overflow-x:auto"><table class="data-table"><thead><tr><th>المعلمة</th><th>الحلقات</th><th>الحصص المكتملة</th><th>التسميعات</th><th>آخر تسميع</th><th>حضور / غياب</th><th>إجازات معلقة</th></tr></thead><tbody>${teachers.map((t) => `<tr><td><strong>${esc(t.full_name)}</strong><br><small class="muted">${esc(t.specialization || "")}</small></td><td>${Number(t.circles_count || 0)}</td><td>${Number(t.sessions_completed || 0)}/${Number(t.sessions_total || 0)}</td><td>${Number(t.recitations_count || 0)}</td><td>${esc(t.last_recitation_date || "—")}</td><td>${Number(t.attendance_present || 0)} / ${Number(t.attendance_absent || 0)}</td><td>${Number(t.pending_leaves || 0)}</td></tr>`).join("") || `<tr><td colspan="7"><p class="muted">لا توجد معلمات مسندات.</p></td></tr>`}</tbody></table></div>
        <div class="dash-list" style="margin-top:10px">${teacherAttendance.slice(0, 12).map((a) => `<div class="dash-row"><div><strong>${esc(a.teacher_name)} — ${esc(String(a.attendance_date || ""))}</strong><small>${esc(a.note || "")} · سجلتها: ${esc(a.recorded_by_name || "")}</small></div><span class="status-pill ${a.status === "present" ? "gold" : a.status === "absent" ? "danger" : ""}">${esc(this.statusLabel(a.status))}</span></div>`).join("")}</div>
      </section>
      <section class="content-card fc-section">
        <div class="section-heading"><div><span class="eyebrow">الطالبات</span><h3>الحضور والتقدم والتعثر</h3><p>نسبة الحضور، التسميع، الاختبارات، إنجاز المنهج، التنبيهات والأعذار.</p></div></div>
        <div style="overflow-x:auto"><table class="data-table"><thead><tr><th>الطالبة</th><th>الحضور</th><th>غياب</th><th>تنبيهات</th><th>التسميع</th><th>متوسط التسميع</th><th>الاختبارات</th><th>متوسط الاختبار</th><th>منهج مكتمل</th><th>خطط / أوراد</th><th>أعذار معلقة</th></tr></thead><tbody>${students.map((st) => { const pct = Number(st.attendance_total || 0) ? Math.round((Number(st.attendance_present || 0) / Number(st.attendance_total)) * 100) : null; const struggling = (Number(st.attendance_absent || 0) >= 3 || Number(st.warnings_count || 0) > 0 || (pct != null && pct < 70)); return `<tr><td><strong>${esc(st.full_name)}</strong>${struggling ? ` <span class="status-pill danger">تحتاج متابعة</span>` : ""}<br><small class="muted">${esc(st.student_code || "")}</small></td><td>${pct == null ? "—" : `${pct}%`}</td><td>${Number(st.attendance_absent || 0)}</td><td>${Number(st.warnings_count || 0)}</td><td>${Number(st.recitations_count || 0)}</td><td>${Number(st.recitation_avg || 0).toFixed(1)}</td><td>${Number(st.exams_count || 0)}</td><td>${Number(st.exam_avg || 0).toFixed(1)}</td><td>${Number(st.curriculum_completed || 0)}</td><td>${Number(st.plans_count || 0)} / ${Number(st.wirds_count || 0)}</td><td>${Number(st.pending_excuses || 0)}</td></tr>`; }).join("") || `<tr><td colspan="11"><p class="muted">لا توجد طالبات في الحلقات المسندة.</p></td></tr>`}</tbody></table></div>
      </section>
      <div class="fc-two">
        <section class="content-card fc-section">
          <div class="section-heading"><div><span class="eyebrow">الأعذار</span><h3>مراجعة أعذار الطالبات</h3><p>اعتماد أو رفض أو رفع للإدارة مع تسجيل العملية في سجل التدقيق.</p></div></div>
          <div class="dash-list">${pendingExcuses.map((e) => `<div class="dash-row"><div><strong>${esc(e.student_name || "")} — ${esc(String(e.session_date || ""))}</strong><small>${esc(e.reason || e.note || "")} · ${esc(e.circle_name || "")}${e.escalated_at ? " · مرفوع للإدارة" : ""}</small></div><div style="display:flex;gap:6px;flex-wrap:wrap"><button class="primary-button" type="button" data-sup-excuse="${e.id}" data-sup-decision="approved">اعتماد</button><button class="secondary-button" type="button" data-sup-excuse="${e.id}" data-sup-decision="rejected">رفض</button><button class="secondary-button" type="button" data-sup-escalate="${e.id}">رفع للإدارة</button></div></div>`).join("") || `<p class="muted">لا توجد أعذار معلقة.</p>`}</div>
          <div class="dash-list" style="margin-top:8px">${excuses.filter((e) => e.status !== "pending").slice(0, 8).map((e) => `<div class="dash-row"><div><strong>${esc(e.student_name || "")} — ${esc(String(e.session_date || ""))}</strong><small>${esc(e.circle_name || "")} · راجعتها: ${esc(e.reviewed_by_name || "")}</small></div><span class="status-pill ${e.status === "approved" ? "gold" : ""}">${e.status === "approved" ? "معتمد" : "مرفوض"}</span></div>`).join("")}</div>
        </section>
        <section class="content-card fc-section">
          <div class="section-heading"><div><span class="eyebrow">التواصل</span><h3>ملاحظات وتنبيهات وإعلانات</h3><p>إرسال ملاحظة أو تنبيه للمعلمة، أو إعلان لحلقة مسندة (إشعار داخل النظام).</p></div></div>
          <form id="sup-notice-form" class="fc-form"><select id="sup-notice-target-type"><option value="teacher">معلمة</option><option value="circle">حلقة</option></select><select id="sup-notice-target">${teachers.map((t) => `<option value="t:${t.id}">${esc(t.full_name)}</option>`).join("")}${circles.map((c) => `<option value="c:${c.id}">حلقة: ${esc(c.name)}</option>`).join("")}</select><select id="sup-notice-type"><option value="note">ملاحظة</option><option value="alert">تنبيه</option><option value="announcement">إعلان</option></select><input id="sup-notice-title" placeholder="العنوان (اختياري)"><textarea id="sup-notice-message" rows="2" placeholder="نص الرسالة" required></textarea><button class="primary-button" type="submit">إرسال</button></form>
          <div class="dash-list" style="margin-top:10px">${notices.slice(0, 12).map((n) => `<div class="dash-row"><div><strong>${esc(n.title)}</strong><small>${esc(n.message)} · ${n.target_type === "circle" ? "حلقة" : "معلمة"} #${esc(n.target_id)} · ${esc(String(n.created_at || ""))}</small></div><span class="status-pill ${n.notice_type === "alert" ? "danger" : "gold"}">${n.notice_type === "announcement" ? "إعلان" : n.notice_type === "alert" ? "تنبيه" : "ملاحظة"}</span></div>`).join("") || `<p class="muted">لا توجد رسائل مرسلة بعد.</p>`}</div>
        </section>
      </div>
      <section class="content-card fc-section">
        <div class="section-heading"><div><span class="eyebrow">الخطط والأوراد</span><h3>خطط المعلمات والأوراد والتسميع</h3></div></div>
        <div class="fc-two">
          <div><h4>خطط التعلم (${(plans?.plans || []).length})</h4><div class="dash-list">${(plans?.plans || []).slice(0, 10).map((p) => `<div class="dash-row"><div><strong>${esc(p.student_name || "")}</strong><small>${esc(p.title || p.plan_title || p.description || "")} · ${esc(this.statusLabel(p.status || ""))}</small></div></div>`).join("") || `<p class="muted">لا توجد خطط.</p>`}</div></div>
          <div><h4>الأوراد (${(plans?.wirds || []).length})</h4><div class="dash-list">${(plans?.wirds || []).slice(0, 10).map((w) => `<div class="dash-row"><div><strong>${esc(w.student_name || (w.circle_name ? `حلقة ${w.circle_name}` : ""))}</strong><small>${esc(w.title || w.description || w.amount_label || "")} · ${esc(String(w.status || ""))}</small></div></div>`).join("") || `<p class="muted">لا توجد أوراد.</p>`}</div></div>
        </div>
      </section>
      <section class="content-card fc-section">
        <div class="section-heading"><div><span class="eyebrow">تقرير دوري</span><h3>تقرير الإشراف الشهري</h3><p>${esc(rep.range?.label || "")} · النطاق: ${Number(rep.scope?.circles || 0)} حلقة · ${Number(rep.scope?.teachers || 0)} معلمة · ${Number(rep.scope?.students || 0)} طالبة</p></div><div style="display:flex;gap:8px;flex-wrap:wrap"><a class="secondary-button" href="/api/supervisor?action=reports&period=month&format=csv" target="_blank">تصدير CSV</a><button class="secondary-button" type="button" data-print-page="1">طباعة / PDF</button></div></div>
        <div class="fc-grid">
          <article class="fc-card"><span>نسبة حضور الطالبات</span><strong>${rStudents.attendance_percent == null ? "—" : `${rStudents.attendance_percent}%`}</strong><small>${Number(rStudents.attendance_present || 0)} حضور · ${Number(rStudents.attendance_absent || 0)} غياب</small></article>
          <article class="fc-card"><span>التسميعات</span><strong>${Number(rStudents.recitations_count || 0)}</strong><small>متوسط ${rStudents.recitation_average ?? "—"}</small></article>
          <article class="fc-card"><span>الاختبارات</span><strong>${Number(rStudents.exams_count || 0)}</strong><small>متوسط ${rStudents.exam_average ?? "—"} · ناجحة ${Number(rStudents.exams_passed || 0)}</small></article>
          <article class="fc-card"><span>الأعذار</span><strong>${Number(rExcuses.total || 0)}</strong><small>معلقة ${Number(rExcuses.pending || 0)} · معتمدة ${Number(rExcuses.approved || 0)} · مرفوعة ${Number(rExcuses.escalated || 0)}</small></article>
          <article class="fc-card"><span>حضور المعلمات</span><strong>${Number(rTeachers.attendance_present || 0)} / ${Number(rTeachers.attendance_total || 0)}</strong><small>غياب ${Number(rTeachers.attendance_absent || 0)} · تأخير ${Number(rTeachers.attendance_late || 0)}</small></article>
          <article class="fc-card"><span>حصص مكتملة</span><strong>${Number(rTeachers.sessions_completed || 0)} / ${Number(rTeachers.sessions_total || 0)}</strong><small>في الفترة</small></article>
        </div>
      </section>
      <section class="content-card fc-section">
        <div class="section-heading"><div><span class="eyebrow">سجل التدقيق</span><h3>عملياتي المسجلة</h3></div></div>
        <div class="dash-list">${(activity?.activity || []).slice(0, 15).map((a) => `<div class="dash-row"><div><strong>${esc(a.action)}</strong><small>${esc(a.entity_type || "")} #${esc(a.entity_id || "")} · ${esc(String(a.created_at || ""))}</small></div></div>`).join("") || `<p class="muted">لا توجد عمليات مسجلة بعد.</p>`}</div>
      </section>
    `;
    const msg = content.querySelector("#sup-msg");
    const run = async (fn) => { try { await fn(); await this.renderSupervisionModule(title); } catch (error) { if (msg) msg.innerHTML = `<div class="aw-notice">${esc(error?.message || "تعذرت العملية")}</div>`; else window.alert(error?.message || "تعذرت العملية"); } };
    content.querySelectorAll("[data-sup-excuse]").forEach((b) => b.addEventListener("click", () => run(() => this.apiPatch("/api/attendance-excuses", { id: Number(b.dataset.supExcuse), status: b.dataset.supDecision }))));
    content.querySelectorAll("[data-sup-escalate]").forEach((b) => b.addEventListener("click", () => run(() => this.apiPost("/api/supervisor", { action: "escalate-excuse", excuse_id: Number(b.dataset.supEscalate) }))));
    content.querySelector("#sup-attendance-form")?.addEventListener("submit", (e) => {
      e.preventDefault();
      run(() => this.apiPost("/api/supervisor", { action: "teacher-attendance", teacher_id: Number(content.querySelector("#sup-att-teacher").value), attendance_date: content.querySelector("#sup-att-date").value || undefined, status: content.querySelector("#sup-att-status").value, note: content.querySelector("#sup-att-note").value }));
    });
    const noticeTypeSel = content.querySelector("#sup-notice-target-type");
    const noticeTargetSel = content.querySelector("#sup-notice-target");
    const refreshNoticeTargets = () => {
      const type = noticeTypeSel?.value;
      if (!noticeTargetSel) return;
      noticeTargetSel.innerHTML = type === "circle"
        ? circles.map((c) => `<option value="c:${c.id}">حلقة: ${esc(c.name)}</option>`).join("")
        : teachers.map((t) => `<option value="t:${t.id}">${esc(t.full_name)}</option>`).join("");
    };
    noticeTypeSel?.addEventListener("change", refreshNoticeTargets);
    refreshNoticeTargets();
    content.querySelector("#sup-notice-form")?.addEventListener("submit", (e) => {
      e.preventDefault();
      const value = String(noticeTargetSel?.value || "");
      const targetType = value.startsWith("c:") ? "circle" : "teacher";
      const targetId = Number(value.slice(2));
      run(() => this.apiPost("/api/supervisor", { action: "notice", target_type: targetType, target_id: targetId, notice_type: content.querySelector("#sup-notice-type").value, title: content.querySelector("#sup-notice-title").value, message: content.querySelector("#sup-notice-message").value }));
    });
    content.querySelectorAll("[data-print-page]").forEach((btn) => btn.addEventListener("click", () => window.print()));
  }

  async renderCertificatesModule(title) {
    const content = this.root.querySelector("#module-live-content");
    if (!content) return;

    let data;

    try {
      data = await this.apiGet("/api/certificates");
    } catch (error) {
      content.innerHTML = `<div class="empty-state"><h3>تعذر تحميل الشهادات</h3><p>${this.escape(error?.message || "")}</p></div>`;
      return;
    }

    let students = [];

    if (this.isStaff() || this.hasRole("teacher")) {
      try {
        const list = await this.apiGet("/api/students");
        students = Array.isArray(list?.students) ? list.students : Array.isArray(list?.data) ? list.data : [];
      } catch { students = []; }
    }

    const academy = data?.academy || {};

    content.innerHTML = `
      ${this.r3PrintStyle()}
      <div class="section-heading no-print"><div><span class="eyebrow">الشهادات</span><h3>${this.escape(title)}</h3><p>شهادة إتمام بهوية الأكاديمية ورقم مرجعي فريد وتاريخ هجري وميلادي.</p></div></div>
      ${this.isStaff() || this.hasRole("teacher") ? `
      <section class="content-card no-print">
        <div class="section-heading"><div><span class="eyebrow">إصدار</span><h3>شهادة جديدة</h3></div></div>
        <div style="display:grid;gap:10px;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));">
          <label>الطالبة<select id="cert-student">${this.r3StudentOptions(students)}</select></label>
          <label>النوع<select id="cert-type"><option value="juz">جزء</option><option value="surah">سورة</option><option value="level">مستوى</option><option value="course">دورة</option></select></label>
          <label>العنوان<input id="cert-title" placeholder="شهادة إتمام حفظ الجزء الأول"></label>
          <label>رقم الجزء<input id="cert-juz" type="number" min="1" max="30"></label>
          <label>اسم المستوى<input id="cert-level"></label>
        </div>
        <button class="primary-button" id="cert-issue" type="button" style="margin-top:12px;">إصدار الشهادة</button>
      </section>` : ""}
      <section class="content-card" style="margin-top:16px;">
        <div class="section-heading"><div><span class="eyebrow">القائمة</span><h3>الشهادات</h3></div></div>
        <div class="dash-list">
          ${(data?.certificates || []).map((row) => `<div class="dash-row"><div><strong>${this.escape(row.title)}</strong><small>${this.escape(row.student_name || "")} · ${this.escape(row.reference)} · ${this.escape(String(row.issued_on || ""))} ${row.hijri_date ? `· ${this.escape(row.hijri_date)}` : ""}</small></div><div style="display:flex;gap:6px;"><button class="secondary-button no-print" type="button" data-cert-print="${row.id}">طباعة / PDF</button></div></div>`).join("") || `<p class="muted">لا توجد شهادات بعد.</p>`}
        </div>
      </section>
      <section class="content-card" style="margin-top:16px;">
        <div class="section-heading"><div><span class="eyebrow">التحقق</span><h3>تحقق من شهادة</h3><p>هذه الصفحة متاحة للجميع من صفحة التحقق العلنية.</p></div></div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;"><input id="cert-verify-ref" placeholder="AW-CERT-XXXXXX" style="max-width:260px;"><button class="secondary-button" id="cert-verify" type="button">تحقق</button></div>
        <div id="cert-verify-result" style="margin-top:12px;"></div>
      </section>
      <div id="cert-print-area"></div>`;

    content.querySelector("#cert-issue")?.addEventListener("click", async () => {
      try {
        await this.apiPost("/api/certificates", {
          student_id: Number(content.querySelector("#cert-student")?.value),
          cert_type: content.querySelector("#cert-type")?.value,
          title: content.querySelector("#cert-title")?.value,
          juz_number: content.querySelector("#cert-juz")?.value || null,
          level_name: content.querySelector("#cert-level")?.value || null,
        });
        await this.renderCertificatesModule(title);
      } catch (error) { window.alert(error?.message || "تعذر إصدار الشهادة."); }
    });

    content.querySelectorAll("[data-cert-print]").forEach((button) => {
      button.addEventListener("click", () => {
        const row = (data?.certificates || []).find((item) => Number(item.id) === Number(button.dataset.certPrint));
        if (!row) return;
        const area = content.querySelector("#cert-print-area");
        if (area) {
          area.innerHTML = `
            <section class="content-card" style="margin-top:16px;text-align:center;padding:40px;border:8px double #14161a;">
              ${academy.logo_url ? `<img src="${this.escape(academy.logo_url)}" alt="logo" style="max-height:80px;">` : ""}
              <h2>${this.escape(academy.name || "أكاديمية الأوَّابين")}</h2>
              <p>تشهد الأكاديمية بأن</p>
              <h2>${this.escape(row.student_name || "")}</h2>
              <p>قد أتمت ${this.escape(row.title)}</p>
              <p>${this.escape(String(row.issued_on || ""))} م — ${this.escape(row.hijri_date || "")}</p>
              <p style="letter-spacing:2px;">رقم مرجعي: ${this.escape(row.reference)}</p>
              <p>${this.escape(academy.signature_name || "")}</p>
              ${academy.stamp_url ? `<img src="${this.escape(academy.stamp_url)}" alt="stamp" style="max-height:90px;">` : ""}
            </section>`;
        }
        window.print();
      });
    });

    content.querySelector("#cert-verify")?.addEventListener("click", async () => {
      const reference = content.querySelector("#cert-verify-ref")?.value?.trim();
      const box = content.querySelector("#cert-verify-result");
      if (!reference || !box) return;
      try {
        const result = await this.apiGet(`/api/certificates?reference=${encodeURIComponent(reference)}`);
        box.innerHTML = result?.valid
          ? `<div class="aw-notice">شهادة صحيحة: ${this.escape(result.certificate?.title || "")} — ${this.escape(result.certificate?.student_name || "")} · ${this.escape(String(result.certificate?.issued_on || ""))}</div>`
          : `<div class="empty-state"><h3>غير صحيحة</h3><p>${this.escape(result?.message || "لا توجد شهادة بهذا الرقم.")}</p></div>`;
      } catch (error) { box.textContent = error?.message || "تعذر التحقق."; }
    });
  }

  async renderStudentReportModule(title) {
    const content = this.root.querySelector("#module-live-content");
    if (!content) return;

    if (this.hasRole("sponsor") && !this.isStaff()) {
      let beneficiaries = [];
      try {
        const dash = await this.apiGet("/api/dashboard");
        beneficiaries = dash?.sponsor?.beneficiaries || [];
      } catch { beneficiaries = []; }

      if (!beneficiaries.length) {
        content.innerHTML = `<div class="empty-state"><h3>لا توجد طالبات مكفولات مرتبطات بحسابك</h3></div>`;
        return;
      }

      content.innerHTML = `
        <div class="section-heading"><div><span class="eyebrow">تقرير المكفولة</span><h3>${this.escape(title)}</h3><p>تقرير المتابعة التعليمية للطالبات المكفولات فقط، دون بيانات التواصل أو المالية الخاصة.</p></div></div>
        <section class="content-card"><label>اختاري الطالبة المكفولة<select id="report-student">${beneficiaries.map((student) => `<option value="${this.escape(String(student.student_id))}">${this.escape(student.full_name || student.student_id)}</option>`).join("")}</select></label><button class="primary-button" id="report-open" type="button" style="margin-top:12px;">عرض التقرير</button></section>`;

      content.querySelector("#report-open")?.addEventListener("click", () =>
        this.renderStudentReportDetail(title, content.querySelector("#report-student")?.value)
      );
      return;
    }

    let students = [];

    try {
      const list = await this.apiGet("/api/wallet");
      students = Array.isArray(list?.students) ? list.students : [];
    } catch { students = []; }

    if (this.isStaff() && students.length) {
      content.innerHTML = `
        <div class="section-heading"><div><span class="eyebrow">التقارير</span><h3>${this.escape(title)}</h3><p>تقرير كامل لكل طالبة في صفحة واحدة مع تصدير PDF.</p></div></div>
        <section class="content-card"><label>اختاري الطالبة<select id="report-student">${this.r3StudentOptions(students)}</select></label><button class="primary-button" id="report-open" type="button" style="margin-top:12px;">عرض التقرير</button></section>`;
      content.querySelector("#report-open")?.addEventListener("click", () =>
        this.renderStudentReportDetail(title, content.querySelector("#report-student")?.value)
      );
      return;
    }

    try {
      const wallet = await this.apiGet("/api/wallet");
      if (wallet?.student?.id) {
        return this.renderStudentReportDetail(title, wallet.student.id);
      }
    } catch {}

    content.innerHTML = `<div class="empty-state"><h3>لا توجد طالبة مرتبطة بحسابك</h3></div>`;
  }

  async renderStudentReportDetail(title, studentId) {
    const content = this.root.querySelector("#module-live-content");
    if (!content) return;

    let report;

    try {
      const data = await this.apiGet(`/api/reports?type=student&student_id=${encodeURIComponent(studentId)}`);
      report = data.report;
    } catch (error) {
      content.innerHTML = `<div class="empty-state"><h3>تعذر تحميل التقرير</h3><p>${this.escape(error?.message || "")}</p></div>`;
      return;
    }

    const student = report.student || {};
    const mem = report.memorization || [];
    const surahs = report.surahs || [];
    const plans = report.weekly_recitation?.plans || [];
    const days = report.weekly_recitation?.days || [];
    const buddy = report.buddy || [];
    const tests = report.tests || [];
    const notes = report.teacher_notes || [];
    const finance = report.finance || {};
    const weak = report.weak_points || [];
    const limited = report.privacy === "sponsor_limited";

    content.innerHTML = `
      ${this.r3PrintStyle()}
      <div class="section-heading no-print"><div><span class="eyebrow">تقرير شامل</span><h3>${this.escape(student.full_name || title)}</h3><p>${this.escape(student.student_code || "")}</p></div><div style="display:flex;gap:8px;"><button class="secondary-button" id="report-back" type="button">رجوع</button><button class="primary-button" id="report-print" type="button">تصدير PDF</button></div></div>

      <div class="reports-grid">
        <article class="report-card"><div class="report-card-body"><span class="report-card-label">العمر</span><strong class="report-card-value">${student.age ?? "—"}</strong></div></article>
        <article class="report-card"><div class="report-card-body"><span class="report-card-label">الحلقة</span><strong class="report-card-value">${this.escape(report.circle?.name || "—")}</strong></div></article>
        <article class="report-card"><div class="report-card-body"><span class="report-card-label">المعلمة</span><strong class="report-card-value">${this.escape(report.circle?.teacher_name || "—")}</strong></div></article>
        <article class="report-card"><div class="report-card-body"><span class="report-card-label">المسار</span><strong class="report-card-value">${this.escape(report.path?.path_name || "—")} ${this.escape(report.path?.level_name || "")}</strong></div></article>
        <article class="report-card"><div class="report-card-body"><span class="report-card-label">تاريخ الالتحاق</span><strong class="report-card-value">${this.escape(report.enrolled_on || "—")}</strong></div></article>
        <article class="report-card"><div class="report-card-body"><span class="report-card-label">الرصيد</span><strong class="report-card-value">${limited ? "—" : Number(finance.balance || 0).toFixed(2)}</strong></div></article>
        <article class="report-card"><div class="report-card-body"><span class="report-card-label">نسبة الحضور</span><strong class="report-card-value">${report.attendance?.rate ?? "—"}%</strong></div></article>
        <article class="report-card"><div class="report-card-body"><span class="report-card-label">السلسلة</span><strong class="report-card-value">${report.streak?.current_streak || 0} يوم</strong></div></article>
      </div>

      <section class="content-card" style="margin-top:16px;"><div class="section-heading"><div><h3>الحفظ والتقدم</h3></div></div>
        <div class="dash-list">${mem.map((row) => `<div class="dash-row"><div><strong>${this.escape(row.activity_type)}</strong><small>${row.entries} سجل · كمية ${Number(row.amount || 0)} · جودة ${Number(row.quality || 0).toFixed(1)}%</small></div></div>`).join("") || `<p class="muted">لا توجد سجلات حفظ.</p>`}</div>
        <h4 style="margin-top:12px;">سرد السور</h4>
        <div class="dash-list">${surahs.map((row) => `<div class="dash-row"><strong>${this.escape(row.surah_name || row.surah_number)}</strong><span class="muted">${row.entries} مرة · ${Number(row.quality || 0).toFixed(0)}%</span></div>`).join("") || `<p class="muted">لا يوجد سرد سور.</p>`}</div>
      </section>

      <section class="content-card" style="margin-top:16px;"><div class="section-heading"><div><h3>السرد الأسبوعي</h3></div></div>
        <div class="dash-list">${plans.map((plan) => `<div class="dash-row"><div><strong>أسبوع ${this.escape(plan.week_start)}</strong><small>${plan.scope === "all" ? "كل المحفوظ" : this.escape(plan.portion_label || "مقدار محدد")} · ${plan.good_days}/${plan.recorded_days} يوم جيد</small></div></div>`).join("") || `<p class="muted">لا سرد أسبوعي.</p>`}</div>
      </section>

      <section class="content-card" style="margin-top:16px;"><div class="section-heading"><div><h3>التسميع مع الرفيقة</h3></div></div>
        <div class="dash-list">${buddy.map((row) => `<div class="dash-row"><div><strong>${this.escape(row.followup_date)} · ${this.escape(row.buddy_name || "")}</strong><small>${this.escape(row.buddy_note || row.student_note || "")}</small></div><span class="status-pill">${row.status === "completed" ? "تم" : row.status === "missed" ? "لم يتم" : "بانتظار"}${row.teacher_approved_at ? " · معتمد" : ""}</span></div>`).join("") || `<p class="muted">لا تسميع مسجل.</p>`}</div>
      </section>

      <section class="content-card" style="margin-top:16px;"><div class="section-heading"><div><h3>الاختبارات والتقييمات</h3></div></div>
        <div class="dash-list">${tests.map((row) => `<div class="dash-row"><div><strong>${this.escape(row.title)}</strong><small>${this.escape(row.test_type)} · ${this.escape(String(row.created_at || ""))}</small></div><span class="status-pill">${Number(row.score || 0)} / ${Number(row.max_score || 0)}</span></div>`).join("") || `<p class="muted">لا اختبارات.</p>`}</div>
      </section>

      <section class="content-card" style="margin-top:16px;"><div class="section-heading"><div><h3>${limited ? "أوجه القصور" : "أوجه القصور والملاحظات والمالية"}</h3></div></div>
        ${weak.length ? `<div class="dash-list">${weak.map((item) => `<div class="dash-row"><strong style="color:#b3261e;">${this.escape(item)}</strong></div>`).join("")}</div>` : `<p class="muted">لا أوجه قصور.</p>`}
        ${limited ? "" : `<div class="dash-list" style="margin-top:10px;">${notes.map((row) => `<div class="dash-row"><div><strong>${this.escape(row.surah_name || row.activity_type)}</strong><small>${this.escape(row.teacher_note)}</small></div><span class="muted">${this.escape(String(row.recorded_at || ""))}</span></div>`).join("") || `<p class="muted">لا ملاحظات.</p>`}</div>
        <p class="muted" style="margin-top:10px;">إجمالي المدفوع: ${Number(finance.paid_total || 0).toFixed(2)} · الرصيد: ${Number(finance.balance || 0).toFixed(2)}</p>`}
      </section>`;

    content.querySelector("#report-back")?.addEventListener("click", () => this.renderModule("student-report"));
    content.querySelector("#report-print")?.addEventListener("click", () => window.print());
  }

  async renderTeacherReportModule(title) {
    const content = this.root.querySelector("#module-live-content");
    if (!content) return;

    let data;

    try {
      data = await this.apiGet("/api/reports?type=teachers");
    } catch (error) {
      content.innerHTML = `<div class="empty-state"><h3>تعذر تحميل التقرير</h3><p>${this.escape(error?.message || "")}</p></div>`;
      return;
    }

    const teachers = data?.teachers || [];
    const maxStudents = Math.max(1, ...teachers.map((row) => row.students || 0));

    content.innerHTML = `
      <div class="section-heading"><div><span class="eyebrow">الإدارة</span><h3>${this.escape(title)}</h3><p>الالتزام وانتظام التقارير وأداء الطالبات والتقييمات والمستحقات.</p></div></div>
      <section class="content-card">
        <div style="overflow-x:auto;"><table style="width:100%;border-collapse:collapse;font-size:13px;">
          <thead><tr style="text-align:right;background:#f3f4f6;"><th style="padding:8px;">المعلمة</th><th>الطالبات</th><th>حلقات</th><th>التزام ٣٠ يوم</th><th>تقارير ٣٠ يوم</th><th>جودة الطالبات</th><th>التقييم</th><th>سردات</th><th>مستحقات</th></tr></thead>
          <tbody>${teachers.map((row) => `<tr style="border-bottom:1px solid #eee;"><td style="padding:8px;"><strong>${this.escape(row.teacher.full_name)}</strong></td><td>${row.students}</td><td>${row.circles}</td><td>${row.commitment ?? "—"}%</td><td>${row.reports_30d}</td><td>${row.student_quality || 0}%</td><td>${row.feedback_rating || "—"} (${row.feedback_count})</td><td>${row.recitations_recorded}</td><td>${Number(row.dues_pending || 0).toFixed(2)}</td></tr>`).join("") || `<tr><td colspan="9" class="muted" style="padding:12px;">لا توجد معلمات.</td></tr>`}</tbody>
        </table></div>
      </section>
      <section class="content-card" style="margin-top:16px;"><div class="section-heading"><div><h3>مقارنة عدد الطالبات</h3></div></div>
        <div class="dash-list">${teachers.map((row) => `<div class="dash-row"><strong style="min-width:120px;">${this.escape(row.teacher.full_name)}</strong><div style="flex:1;background:#eee;border-radius:8px;height:18px;overflow:hidden;"><div style="width:${Math.round(((row.students || 0) / maxStudents) * 100)}%;height:100%;background:#14161a;"></div></div><span>${row.students}</span></div>`).join("")}</div>
      </section>`;
  }

  async renderAdminInsightsModule(title) {
    const content = this.root.querySelector("#module-live-content");
    if (!content) return;

    let data;

    try {
      data = await this.apiGet("/api/reports?type=insights");
    } catch (error) {
      content.innerHTML = `<div class="empty-state"><h3>تعذر تحميل اللوحة</h3><p>${this.escape(error?.message || "")}</p></div>`;
      return;
    }

    const insights = data?.insights || {};
    const weekly = insights.weekly || [];
    const needs = insights.needs_action || {};
    const maxSessions = Math.max(1, ...weekly.map((row) => Number(row.sessions || 0)));

    let programs = null;
    try {
      programs = (await this.apiGet("/api/reports?type=programs"))?.report || null;
    } catch { programs = null; }

    content.innerHTML = `
      <div class="section-heading"><div><span class="eyebrow">اليوم</span><h3>${this.escape(title)}</h3><p>${this.escape(insights.today || "")}</p></div><div style="display:flex;gap:8px;flex-wrap:wrap;"><a class="secondary-button" href="/api/reports?type=programs&format=csv" target="_blank" rel="noopener">تصدير أداء البرامج CSV</a><a class="secondary-button" href="/api/reports?type=teachers&format=csv" target="_blank" rel="noopener">تصدير المعلمات CSV</a><a class="secondary-button" href="/api/students?format=csv" target="_blank" rel="noopener">تصدير الطالبات CSV</a></div></div>
      <div class="reports-grid">
        <article class="report-card"><div class="report-card-icon">📅</div><div class="report-card-body"><span class="report-card-label">حصص اليوم</span><strong class="report-card-value">${insights.today_sessions || 0}</strong></div></article>
        <article class="report-card"><div class="report-card-icon">✅</div><div class="report-card-body"><span class="report-card-label">مكتملة</span><strong class="report-card-value">${insights.today_completed || 0}</strong></div></article>
        <article class="report-card"><div class="report-card-icon">🟢</div><div class="report-card-body"><span class="report-card-label">حضور اليوم</span><strong class="report-card-value">${insights.today_present || 0}</strong></div></article>
        <article class="report-card"><div class="report-card-icon">🔴</div><div class="report-card-body"><span class="report-card-label">غياب اليوم</span><strong class="report-card-value">${insights.today_absent || 0}</strong></div></article>
      </div>
      <section class="content-card chart-card" style="margin-top:16px;"><div class="section-heading"><div><span class="eyebrow">٧ أيام</span><h3>حركة الحصص والحضور</h3></div></div>
        <div class="bar-chart" dir="rtl">${weekly.map((row) => {
          const sessionsPct = Math.round((Number(row.sessions || 0) / maxSessions) * 100);
          const maxPresent = Math.max(1, ...weekly.map((x) => Number(x.present || 0)));
          const presentPct = Math.round((Number(row.present || 0) / maxPresent) * 100);
          return `<div class="bar-chart-col"><div class="bar-chart-bars"><span class="bar-chart-bar sessions" style="height:${Math.max(4, sessionsPct)}%" title="حصص ${row.sessions || 0}"></span><span class="bar-chart-bar present" style="height:${Math.max(3, presentPct)}%" title="حضور ${row.present || 0}"></span></div><strong>${this.escape(String(row.date || "").slice(5))}</strong><small>${row.sessions || 0} حصة · ${row.present || 0} حضور · ${Number(row.deposits || 0).toFixed(0)} ج.م</small></div>`;
        }).join("")}</div>
        <div class="chart-legend"><span><i class="chart-dot sessions"></i> الحصص</span><span><i class="chart-dot present"></i> الحضور</span><span><i class="chart-dot gold"></i> الإيداعات</span></div>
      </section>
      ${programs ? `<section class="content-card" style="margin-top:16px;"><div class="section-heading"><div><span class="eyebrow">البرامج</span><h3>أداء البرامج والحلقات</h3><p>مقارنة الحضور والإنجاز والتسميع والاختبارات بين البرامج.</p></div></div>
        <div class="fc-grid">${(programs.programs || []).map((p) => `<article class="fc-card"><span>${this.escape(p.label || p.type)}</span><strong>${p.students || 0} طالبة · ${p.active_circles || 0} حلقة نشطة</strong><small>حضور ${p.attendance_rate == null ? "—" : `${p.attendance_rate}%`} · إنجاز حصص ${p.completion_rate == null ? "—" : `${p.completion_rate}%`} · تسميع ${p.recitations || 0}</small></article>`).join("") || `<p class="muted">لا توجد حلقات بعد.</p>`}</div>
        <div class="table-wrap" style="margin-top:14px;"><table class="data-table"><thead><tr><th>الحلقة</th><th>البرنامج</th><th>المعلمة</th><th>الطالبات</th><th>الحضور</th><th>الإنجاز</th><th>التسميع</th><th>الاختبارات</th></tr></thead><tbody>${(programs.circles || []).map((c) => `<tr><td>${this.escape(c.name || "—")}</td><td>${this.escape(c.circle_type_label || "—")}</td><td>${this.escape(c.teacher_name || "—")}</td><td>${Number(c.students || 0)}</td><td>${c.attendance_rate == null ? "—" : `${c.attendance_rate}%`}</td><td>${c.completion_rate == null ? "—" : `${c.completion_rate}%`}</td><td>${Number(c.recitations || 0)}</td><td>${Number(c.avg_exam || 0) ? `${Number(c.avg_exam).toFixed(1)}%` : "—"}</td></tr>`).join("") || `<tr><td colspan="8">لا توجد حلقات.</td></tr>`}</tbody></table></div>
      </section>` : ""}
      <section class="content-card" style="margin-top:16px;"><div class="section-heading"><div><span class="eyebrow">يحتاج تصرف</span><h3>خانة المتابعة</h3></div></div>
        <h4>طالبات رصيدهن منخفض أو صفر (${(needs.low_balance || []).length})</h4>
        <div class="dash-list">${(needs.low_balance || []).map((row) => `<div class="dash-row"><strong>${this.escape(row.full_name)}</strong><span class="status-pill">${Number(row.balance || 0).toFixed(2)}</span></div>`).join("") || `<p class="muted">لا شيء.</p>`}</div>
        <h4 style="margin-top:12px;">غياب متكرر (${(needs.frequent_absence || []).length})</h4>
        <div class="dash-list">${(needs.frequent_absence || []).map((row) => `<div class="dash-row"><strong>${this.escape(row.full_name)}</strong><span class="status-pill">${row.absences} غياب</span></div>`).join("") || `<p class="muted">لا شيء.</p>`}</div>
        <h4 style="margin-top:12px;">حلقات بلا معلمة (${(needs.circles_without_teacher || []).length})</h4>
        <div class="dash-list">${(needs.circles_without_teacher || []).map((row) => `<div class="dash-row"><strong>${this.escape(row.name)}</strong></div>`).join("") || `<p class="muted">لا شيء.</p>`}</div>
        <h4 style="margin-top:12px;">طالبات بلا رفيقة (${(needs.students_without_buddy || []).length})</h4>
        <div class="dash-list">${(needs.students_without_buddy || []).map((row) => `<div class="dash-row"><strong>${this.escape(row.full_name)}</strong></div>`).join("") || `<p class="muted">لا شيء.</p>`}</div>
        <h4 style="margin-top:12px;">طلبات تنتظر أكثر من ٤٨ ساعة (${(needs.pending_applications || []).length})</h4>
        <div class="dash-list">${(needs.pending_applications || []).map((row) => `<div class="dash-row"><div><strong>${this.escape(row.full_name)}</strong><small>${this.escape(String(row.created_at || ""))}</small></div><span class="status-pill">${row.hours_waiting} ساعة</span></div>`).join("") || `<p class="muted">لا شيء.</p>`}</div>
        <h4 style="margin-top:12px;">فواتير متأخرة (${(needs.overdue_invoices || []).length})</h4>
        <div class="dash-list">${(needs.overdue_invoices || []).map((row) => `<div class="dash-row"><div><strong>${this.escape(row.student_name || "")} — ${this.escape(row.invoice_number || "")}</strong><small>${this.escape(String(row.due_at || ""))}</small></div><span class="status-pill danger">${Number(row.net_amount || 0).toFixed(2)}</span></div>`).join("") || `<p class="muted">لا شيء.</p>`}</div>
        <h4 style="margin-top:12px;">تنبيهات اشتراكات مقدم (${(needs.prepaid_alerts || []).length})</h4>
        <div class="dash-list">${(needs.prepaid_alerts || []).map((row) => `<div class="dash-row"><div><strong>${this.escape(row.student_name || "")}</strong><small>${this.escape(row.kind === "renewal" ? `تجديد قريب · ${row.ends_on || ""}` : "متبقي منخفض")}</small></div><span class="status-pill danger">${Number(row.remaining_amount || 0).toFixed(2)}</span></div>`).join("") || `<p class="muted">لا شيء.</p>`}</div>
      </section>`;
  }

  async renderBuddyRecitationModule(title) {
    const content = this.root.querySelector("#module-live-content");
    if (!content) return;

    let data;

    try {
      data = await this.apiGet("/api/buddy-recitation");
    } catch (error) {
      content.innerHTML = `<div class="empty-state"><h3>تعذر تحميل التسميع</h3><p>${this.escape(error?.message || "")}</p></div>`;
      return;
    }

    if (!data?.student_id && (Array.isArray(data?.students) || Array.isArray(data?.alerts))) {
      const students = Array.isArray(data?.students) ? data.students : [];
      const alerts = Array.isArray(data?.alerts) ? data.alerts : [];
      const requests = Array.isArray(data?.substitute_requests) ? data.substitute_requests : [];
      content.innerHTML = `
        <div class="section-heading"><div><span class="eyebrow">الرفيقة · ${this.escape(data?.today || "")}</span><h3>${this.escape(title)}</h3><p>تسجيل تم / لم يتم، مراجعة المعلمة واعتمادها، وتنبيهات غياب الرفيقة مع بديلة لليوم.</p></div></div>
        ${alerts.length ? `<section class="content-card" style="border:2px solid #b45309;background:#fffbeb;"><div class="section-heading"><div><h3>تنبيه: رفيقة غائبة اليوم</h3><p>${alerts.map((a) => `<div>${this.escape(a.message || `${a.absent_student_name} غائبة اليوم`)} — الطالبة: ${this.escape(String(a.student_id))} · الحلقة: ${this.escape(a.circle_name || "")}</div>`).join("")}</p></div></div></section>` : ""}
        ${requests.length ? `<section class="content-card" style="margin-top:12px;"><div class="section-heading"><div><h3>طلبات رفيقة بديلة اليوم</h3></div></div><div class="dash-list">${requests.map((r) => `<div class="dash-row"><div><strong>${this.escape(r.requester_name || `طالبة #${r.student_id}`)}</strong><small>${r.status === "matched" ? `البديلة: ${this.escape(r.substitute_name || "—")}` : "بانتظار تعيين بديلة"} · ${this.escape(r.circle_name || "")}</small></div><button class="secondary-button" type="button" data-buddy-open="${r.student_id}">فتح</button></div>`).join("")}</div></section>` : ""}
        <section class="content-card" style="margin-top:12px;"><div class="dash-list">${students.map((row) => `<div class="dash-row"><strong>${this.escape(row.full_name || row)}</strong><button class="secondary-button" type="button" data-buddy-open="${row.id || row}">عرض</button></div>`).join("") || `<p class="muted">لا توجد طالبات.</p>`}</div></section>`;
      content.querySelectorAll("[data-buddy-open]").forEach((button) => {
        button.addEventListener("click", () => this.renderBuddyRecitationDetail(title, button.dataset.buddyOpen));
      });
      return;
    }

    return this.renderBuddyRecitationDetail(title, data?.student_id, data);
  }

  async renderBuddyRecitationDetail(title, studentId, preloaded = null) {
    const content = this.root.querySelector("#module-live-content");
    if (!content) return;

    let data = preloaded;

    if (!data) {
      try {
        data = await this.apiGet(`/api/buddy-recitation?student_id=${encodeURIComponent(studentId)}`);
      } catch (error) {
        content.innerHTML = `<div class="empty-state"><h3>تعذر التحميل</h3><p>${this.escape(error?.message || "")}</p></div>`;
        return;
      }
    }

    const pair = data?.pair;
    const followup = data?.followup;
    const substitute = data?.substitute;
    const alerts = Array.isArray(data?.alerts) ? data.alerts : [];

    content.innerHTML = `
      <div class="section-heading"><div><span class="eyebrow">${this.escape(data?.today || "")}</span><h3>${this.escape(title)}</h3><p>الصفحه الورد لرفيقتها، والرفيقة تسجّل تم أو لم يتم، والمعلمة تعتمد.</p></div></div>
      ${alerts.length ? `<section class="content-card" style="border:2px solid #b45309;background:#fffbeb;"><div class="section-heading"><div><h3>تنبيه: الرفيقة غائبة اليوم</h3><p>${alerts.map((a) => this.escape(a.message || `${a.absent_student_name} غائبة اليوم`)).join("<br>")}</p><p>اضغطي «أطلب رفيقة» لطلب بديلة لهذا اليوم فقط؛ تعود الرفيقة الأصلية تلقائيًا غدًا.</p></div></div></section>` : ""}
      ${pair ? `
      <section class="content-card">
        <div class="dash-list">
          <div class="dash-row"><div><strong>${this.escape(pair.student_name || "")} ↔ ${this.escape(pair.buddy_name || "")}</strong><small>الرفيقة الأساسية</small></div><span class="status-pill">${followup?.status === "completed" ? "تم" : followup?.status === "missed" ? "لم يتم" : "بانتظار"}</span></div>
        </div>
        <div style="display:grid;gap:10px;margin-top:14px;">
          <label>ملاحظة التسميع<input id="buddy-note" value="${this.escape(followup?.buddy_note || followup?.student_note || "")}" placeholder="ملاحظة أو وصف"></label>
          <label>رابط التسجيل الصوتي (اختياري)<input id="buddy-audio" value="${this.escape(followup?.audio_url || "")}" placeholder="https://..."></label>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button class="primary-button" type="button" data-buddy-result="done">تم التسميع</button>
            <button class="secondary-button" type="button" data-buddy-result="not_done">لم يتم</button>
            ${followup?.teacher_approved_at ? `<span class="status-pill gold">معتمد من المعلمة</span>` : data?.can_approve && followup?.status === "completed" ? `<button class="secondary-button" type="button" id="buddy-approve">اعتماد المعلمة</button>` : ""}
          </div>
        </div>
      </section>` : `<div class="empty-state"><h3>لا توجد رفيقة</h3><p>اطلبي من المعلمة ربطك برفيقة.</p></div>`}
      <section class="content-card" style="margin-top:16px;">
        <div class="section-heading"><div><h3>بديلة لليوم</h3><p>${substitute ? `البديلة الحالية: ${this.escape(substitute.substitute_name || "بانتظار التعيين")}` : "إذا غابت رفيقتك اطلبي بديلة من نفس الحلقة لهذا اليوم فقط."}</p></div></div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:end;">
          <label>بديلة متاحة<select id="buddy-substitute"><option value="">اختاري</option>${(data?.available_substitutes || []).map((row) => `<option value="${row.student_id}">${this.escape(row.full_name)}</option>`).join("")}</select></label>
          <button class="secondary-button" id="buddy-request" type="button">أطلب رفيقة</button>
          ${substitute?.id && data?.can_approve ? `<button class="secondary-button" id="buddy-match" type="button">تعيين البديلة</button>` : ""}
        </div>
      </section>`;

    content.querySelectorAll("[data-buddy-result]").forEach((button) => {
      button.addEventListener("click", async () => {
        button.disabled = true;
        try {
          await this.apiPost("/api/buddy-recitation", {
            action: "confirm",
            student_id: Number(data.student_id),
            pair_id: Number(pair.id),
            result: button.dataset.buddyResult,
            note: content.querySelector("#buddy-note")?.value,
            audio_url: content.querySelector("#buddy-audio")?.value,
          });
          await this.renderBuddyRecitationDetail(title, data.student_id);
        } catch (error) {
          window.alert(error?.message || "تعذر التسجيل.");
          button.disabled = false;
        }
      });
    });

    content.querySelector("#buddy-approve")?.addEventListener("click", async () => {
      try {
        await this.apiPost("/api/buddy-recitation", { action: "approve", followup_id: Number(followup.id) });
        await this.renderBuddyRecitationDetail(title, data.student_id);
      } catch (error) { window.alert(error?.message || "تعذر الاعتماد."); }
    });

    content.querySelector("#buddy-request")?.addEventListener("click", async () => {
      try {
        await this.apiPost("/api/buddy-recitation", { action: "request-substitute", student_id: Number(data.student_id) });
        window.alert("تم إرسال طلب رفيقة بديلة لهذا اليوم.");
        await this.renderBuddyRecitationDetail(title, data.student_id);
      } catch (error) { window.alert(error?.message || "تعذر الطلب."); }
    });

    content.querySelector("#buddy-match")?.addEventListener("click", async () => {
      const chosen = content.querySelector("#buddy-substitute")?.value;
      if (!chosen) { window.alert("اختاري البديلة أولًا."); return; }
      try {
        await this.apiPost("/api/buddy-recitation", { action: "match-substitute", request_id: Number(substitute.id), substitute_student_id: Number(chosen) });
        await this.renderBuddyRecitationDetail(title, data.student_id);
      } catch (error) { window.alert(error?.message || "تعذر التعيين."); }
    });
  }

  async renderWeeklyRecitationModule(title) {
    const content = this.root.querySelector("#module-live-content");
    if (!content) return;

    let data;

    try {
      data = await this.apiGet("/api/weekly-recitation");
    } catch (error) {
      content.innerHTML = `<div class="empty-state"><h3>تعذر تحميل السرد</h3><p>${this.escape(error?.message || "")}</p></div>`;
      return;
    }

    let students = [];

    if (this.isStaff() || this.hasRole("teacher")) {
      try {
        const list = await this.apiGet("/api/wallet");
        students = Array.isArray(list?.students) ? list.students : [];
      } catch { students = []; }
    }

    const plans = data?.plans || [];

    content.innerHTML = `
      <div class="section-heading"><div><span class="eyebrow">السرد</span><h3>${this.escape(title)}</h3><p>سرد لكل المحفوظ أو مقدار تحدده المعلمة، موزعًا على أيام الأسبوع.</p></div></div>
      ${students.length ? `
      <section class="content-card">
        <div class="section-heading"><div><h3>إعداد سرد أسبوعي</h3></div></div>
        <div style="display:grid;gap:10px;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));">
          <label>الطالبة<select id="wrec-student">${this.r3StudentOptions(students)}</select></label>
          <label>النطاق<select id="wrec-scope"><option value="all">كل المحفوظ</option><option value="amount">مقدار محدد</option></select></label>
          <label>عدد الأجزاء<input id="wrec-juz" type="number" min="0" step="0.25"></label>
          <label>الوصف<input id="wrec-label" placeholder="من سورة البقرة إلى آل عمران"></label>
        </div>
        <button class="primary-button" id="wrec-create" type="button" style="margin-top:12px;">حفظ السرد</button>
      </section>` : ""}
      ${plans.map((item) => `
      <section class="content-card" style="margin-top:16px;">
        <div class="section-heading"><div><span class="eyebrow">أسبوع ${this.escape(item.plan.week_start)}</span><h3>${this.escape(item.plan.student_name)}</h3><p>${item.plan.scope === "all" ? "كل المحفوظ" : this.escape(item.plan.portion_label || "مقدار محدد")} ${item.plan.total_juz ? `· ${item.plan.total_juz} جزء` : ""} ${item.plan.circle_name ? `· ${this.escape(item.plan.circle_name)}` : ""}</p></div></div>
        <div class="dash-list">
          ${(item.days || []).map((day) => `<div class="dash-row"><div><strong>اليوم ${day.day_index} · ${this.escape(day.day_date)}</strong><small>${this.escape(day.portion_label || "")}${day.teacher_note ? ` · ${this.escape(day.teacher_note)}` : ""}</small></div><div style="display:flex;gap:6px;align-items:center;"><span class="status-pill ${day.result === "excellent" || day.result === "good" ? "gold" : ""}">${day.result === "pending" ? "بانتظار" : day.result === "excellent" ? "ممتاز" : day.result === "good" ? "جيد" : day.result === "weak" ? "ضعيف" : "غائب"}</span>${(this.isStaff() || this.hasRole("teacher")) ? `<button class="secondary-button" type="button" data-wrec-result="${day.id}">تسجيل</button>` : ""}</div></div>`).join("")}
        </div>
      </section>`).join("") || `<section class="content-card" style="margin-top:16px;"><p class="muted">لا يوجد سرد أسبوعي بعد.</p></section>`}`;

    content.querySelector("#wrec-create")?.addEventListener("click", async () => {
      try {
        await this.apiPost("/api/weekly-recitation", {
          student_id: Number(content.querySelector("#wrec-student")?.value),
          scope: content.querySelector("#wrec-scope")?.value,
          total_juz: content.querySelector("#wrec-juz")?.value || null,
          portion_label: content.querySelector("#wrec-label")?.value || null,
        });
        await this.renderWeeklyRecitationModule(title);
      } catch (error) { window.alert(error?.message || "تعذر حفظ السرد."); }
    });

    content.querySelectorAll("[data-wrec-result]").forEach((button) => {
      button.addEventListener("click", async () => {
        const choice = window.prompt("النتيجة: excellent / good / weak / missed", "good");
        if (!choice) return;
        try {
          await this.apiPost("/api/weekly-recitation", { action: "result", day_id: Number(button.dataset.wrecResult), result: choice });
          await this.renderWeeklyRecitationModule(title);
        } catch (error) { window.alert(error?.message || "تعذر التسجيل."); }
      });
    });
  }

  async p3Students() {
    try {
      const result = await this.apiGet("/api/students?limit=300");
      const rows = Array.isArray(result?.data) ? result.data : Array.isArray(result?.students) ? result.students : [];
      return rows.filter((row) => Number(row.id) > 0);
    } catch { return []; }
  }

  async p3Circles() {
    try {
      const result = await this.apiGet("/api/circles");
      return Array.isArray(result?.data) ? result.data : Array.isArray(result?.circles) ? result.circles : [];
    } catch { return []; }
  }

  async renderRecitationsModule(title) {
    const content = this.root.querySelector("#module-live-content");
    if (!content) return;
    const canManage = this.isStaff() || this.hasRole("teacher");
    const students = await this.p3Students();
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" }).format(new Date());
    let selectedStudent = students.length === 1 ? String(students[0].id) : "";
    let filterType = "";
    let fromDate = "";
    let toDate = "";

    const typeLabels = { daily_wird: "ورد يومي", weekly_sanad: "سرد أسبوعي", completed_surah: "سورة مكتملة", review: "مراجعة" };

    content.innerHTML = `
      <div class="section-heading"><div><span class="eyebrow">التسميع</span><h3>${this.escape(title)}</h3><p>المعلمة هي التي تسجل التسميع وتقييمه. لكل تسميع نوع ومقدار وصفحات مصحف المدينة والحفظ والمراجعة والتمكين والأخطاء والدرجة والملاحظة والتاريخ.</p></div></div>
      ${canManage ? `
      <section class="content-card">
        <div class="section-heading"><div><h3>تسجيل تسميع جديد</h3></div></div>
        <form id="rec-form" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:10px;">
          <label>الطالبة<select name="student_id" required>${students.map((s) => `<option value="${s.id}">${this.escape(s.full_name)}</option>`).join("")}</select></label>
          <label>النوع<select name="recitation_type" required><option value="daily_wird">ورد يومي</option><option value="weekly_sanad">سرد أسبوعي</option><option value="completed_surah">سورة مكتملة</option><option value="review">مراجعة</option></select></label>
          <label>التاريخ<input name="recitation_date" type="date" value="${today}" required></label>
          <label>رقم السورة<input name="surah_number" type="number" min="1" max="114"></label>
          <label>اسم السورة<input name="surah_name"></label>
          <label>المقدار من<input name="amount_from" type="number" min="1"></label>
          <label>المقدار إلى<input name="amount_to" type="number" min="1"></label>
          <label>صفحة من<input name="from_page" type="number" min="1" max="604"></label>
          <label>صفحة إلى<input name="to_page" type="number" min="1" max="604"></label>
          <label>درجة الحفظ<input name="memorization_score" type="number" min="0" max="100"></label>
          <label>درجة المراجعة<input name="review_score" type="number" min="0" max="100"></label>
          <label>درجة التمكين<input name="tamkeen_score" type="number" min="0" max="100"></label>
          <label>نوع الخطأ<select name="error_type"><option value="">لا يوجد</option><option value="حفظ">حفظ</option><option value="تجويد">تجويد</option><option value="وقف">وقف</option><option value="تشكيل">تشكيل</option><option value="أخرى">أخرى</option></select></label>
          <label>عدد الأخطاء<input name="error_count" type="number" min="0" value="0"></label>
          <label>موضع الخطأ<input name="error_position" placeholder="مثال: البقرة 25"></label>
          <label>الدرجة النهائية<input name="grade" type="number" min="0" max="100" step="0.01"></label>
          <label style="grid-column:1/-1;">ملاحظة المعلمة<input name="teacher_note"></label>
          <button class="primary-button" type="submit">حفظ التسميع</button>
        </form>
      </section>` : ""}
      <section class="content-card" style="margin-top:16px;">
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:10px;align-items:end;">
          <label>الطالبة<select id="rec-filter-student"><option value="">${canManage || students.length > 1 ? "كل الطالبات" : ""}</option>${students.map((s) => `<option value="${s.id}"${selectedStudent === String(s.id) ? " selected" : ""}>${this.escape(s.full_name)}</option>`).join("")}</select></label>
          <label>النوع<select id="rec-filter-type"><option value="">الكل</option>${Object.entries(typeLabels).map(([v, l]) => `<option value="${v}">${l}</option>`).join("")}</select></label>
          <label>من تاريخ<input id="rec-filter-from" type="date"></label>
          <label>إلى تاريخ<input id="rec-filter-to" type="date"></label>
          <button class="secondary-button" id="rec-filter-btn" type="button">عرض السجل</button>
        </div>
      </section>
      <div id="rec-report" style="margin-top:16px;"></div>
      <div id="rec-list" style="margin-top:16px;"><div class="loading-state">جاري تحميل سجل التسميع...</div></div>`;

    const loadList = async () => {
      const box = content.querySelector("#rec-list");
      if (!box) return;
      const q = new URLSearchParams();
      if (selectedStudent) q.set("student_id", selectedStudent);
      if (filterType) q.set("type", filterType);
      if (fromDate) q.set("from", fromDate);
      if (toDate) q.set("to", toDate);
      try {
        const result = await this.apiGet(`/api/recitations?${q.toString()}`);
        const rows = result?.data || [];
        box.innerHTML = `<section class="content-card"><div class="section-heading"><div><h3>سجل التسميع</h3><p>عدد السجلات: ${rows.length}</p></div></div>
          ${rows.length ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>التاريخ</th><th>الطالبة</th><th>النوع</th><th>المقدار/الصفحات</th><th>الحفظ/المراجعة/التمكين</th><th>الأخطاء</th><th>الدرجة</th><th>ملاحظة المعلمة</th><th>المعلمة</th></tr></thead><tbody>
            ${rows.map((r) => `<tr><td>${this.escape(r.recitation_date)}</td><td>${this.escape(r.student_name || "—")}</td><td>${this.escape(typeLabels[r.recitation_type] || r.recitation_type)}</td><td>${r.amount_from || r.amount_to ? `${this.escape(String(r.amount_from ?? ""))}–${this.escape(String(r.amount_to ?? ""))}` : "—"}${r.from_page ? `<br><small>ص ${this.escape(String(r.from_page))}–${this.escape(String(r.to_page ?? ""))}</small>` : ""}</td><td>${this.escape([r.memorization_score, r.review_score, r.tamkeen_score].map((v) => v ?? "—").join(" / "))}</td><td>${r.error_count ? `${this.escape(r.error_type || "")} (${this.escape(String(r.error_count))}) ${this.escape(r.error_position || "")}` : "لا يوجد"}</td><td><strong>${this.escape(String(r.grade ?? "—"))}</strong></td><td>${this.escape(r.teacher_note || "—")}</td><td>${this.escape(r.teacher_name || r.created_by_name || "—")}</td></tr>`).join("")}
          </tbody></table></div>` : `<div class="empty-state"><h3>لا يوجد تسميع مسجل بعد</h3></div>`}</section>`;
      } catch (error) {
        box.innerHTML = `<div class="empty-state"><h3>تعذر تحميل سجل التسميع</h3><p>${this.escape(error?.message || "")}</p></div>`;
      }
    };

    const loadReport = async () => {
      const box = content.querySelector("#rec-report");
      if (!box) return;
      if (!selectedStudent) {
        box.innerHTML = `<section class="content-card"><p class="muted">اختاري طالبة لعرض تقرير الفترات الست (يومي/أسبوعي/شهري/ربع/نصف/سنوي).</p></section>`;
        return;
      }
      try {
        const result = await this.apiGet(`/api/recitations?action=report&period=all&student_id=${encodeURIComponent(selectedStudent)}`);
        const periods = result?.periods || [];
        box.innerHTML = `<section class="content-card"><div class="section-heading"><div><h3>تقرير الفترات الست</h3><p>بتوقيت Africa/Cairo — ${this.escape(result?.today || "")}</p></div></div><div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:10px;">${periods.map((p) => `<div class="dash-row"><div><strong>${this.escape(p.label)}</strong><small>${this.escape(p.start_date)} → ${this.escape(p.end_date)}</small><small>تسميع: ${p.count} · صفحات: ${p.pages_total} · أخطاء: ${p.errors_total} · متوسط الدرجة: ${this.escape(String(p.avg_grade ?? "—"))}</small></div></div>`).join("")}</div></section>`;
      } catch (error) {
        box.innerHTML = `<div class="empty-state"><h3>تعذر تحميل التقرير</h3><p>${this.escape(error?.message || "")}</p></div>`;
      }
    };

    content.querySelector("#rec-filter-btn")?.addEventListener("click", async () => {
      selectedStudent = content.querySelector("#rec-filter-student")?.value || "";
      filterType = content.querySelector("#rec-filter-type")?.value || "";
      fromDate = content.querySelector("#rec-filter-from")?.value || "";
      toDate = content.querySelector("#rec-filter-to")?.value || "";
      await Promise.all([loadList(), loadReport()]);
    });

    content.querySelector("#rec-form")?.addEventListener("submit", async (event) => {
      event.preventDefault();
      const form = new FormData(event.target);
      const payload = {};
      for (const [key, value] of form.entries()) payload[key] = value === "" ? null : value;
      if (payload.student_id) payload.student_id = Number(payload.student_id);
      for (const key of ["surah_number", "amount_from", "amount_to", "from_page", "to_page", "memorization_score", "review_score", "tamkeen_score", "error_count", "grade"]) {
        if (payload[key] !== null && payload[key] !== undefined) payload[key] = Number(payload[key]);
      }
      if (payload.grade === null) delete payload.grade;
      if (!payload.error_count) payload.error_count = 0;
      try {
        await this.apiPost("/api/recitations", payload);
        event.target.reset();
        selectedStudent = String(payload.student_id);
        const sel = content.querySelector("#rec-filter-student");
        if (sel) sel.value = selectedStudent;
        await Promise.all([loadList(), loadReport()]);
      } catch (error) { window.alert(error?.message || "تعذر حفظ التسميع."); }
    });

    await Promise.all([loadList(), loadReport()]);
  }

  async renderExamsModule(title) {
    const content = this.root.querySelector("#module-live-content");
    if (!content) return;
    const canManage = this.isStaff() || this.hasRole("teacher");
    const students = await this.p3Students();
    const circles = canManage ? await this.p3Circles() : [];
    let curricula = [];
    if (canManage) { try { const c = await this.apiGet("/api/curriculum"); curricula = c?.data || []; } catch { curricula = []; } }

    const loadExams = async () => {
      const box = content.querySelector("#exams-list");
      if (!box) return;
      try {
        const result = await this.apiGet("/api/exams");
        const rows = result?.data || [];
        box.innerHTML = `<section class="content-card"><div class="section-heading"><div><h3>سجل الاختبارات والدرجات</h3><p>عدد الاختبارات: ${rows.length}</p></div></div>
          ${rows.length ? `<div class="table-wrap"><table class="data-table"><thead><tr><th>#</th><th>الطالبة</th><th>الحلقة</th><th>الاختبار</th><th>النوع</th><th>المنهج/الجزء</th><th>الدرجة / العظمى</th><th>النسبة</th><th>النتيجة</th><th>الأسئلة</th><th>التاريخ</th>${canManage ? `<th>رصد الدرجة</th>` : ""}</tr></thead><tbody>
            ${rows.map((r) => `<tr><td>${this.escape(String(r.id))}</td><td>${this.escape(r.student_name || "—")}</td><td>${this.escape(r.circle_name || r.circle_id || "—")}</td><td>${this.escape(r.title)}</td><td>${this.escape(r.test_type || "—")}</td><td>${this.escape([r.curriculum_title, r.part_label].filter(Boolean).join(" · ") || "—")}</td><td>${this.escape(String(r.score ?? 0))} / ${this.escape(String(r.max_score ?? 100))}</td><td>${this.escape(String(r.percentage ?? 0))}%</td><td>${r.result === "pass" ? "<span class=\"status-pill gold\">ناجحة</span>" : r.result === "fail" ? "<span class=\"status-pill\">راسبة</span>" : "<span class=\"status-pill\">بالانتظار</span>"}</td><td>${this.escape(String(r.questions_count ?? 0))}</td><td>${this.escape(r.tested_at || r.created_at || "")}</td>${canManage ? `<td><button class="secondary-button" type="button" data-exam-grade="${r.id}" data-exam-max="${this.escape(String(r.max_score ?? 100))}">رصد الدرجة</button></td>` : ""}</tr>`).join("")}
          </tbody></table></div>` : `<div class="empty-state"><h3>لا توجد اختبارات بعد</h3></div>`}</section>`;
        box.querySelectorAll("[data-exam-grade]").forEach((button) => {
          button.addEventListener("click", async () => {
            const score = window.prompt(`الدرجة من ${button.dataset.examMax}`, "0");
            if (score === null) return;
            try {
              await this.apiPatch("/api/exams", { id: Number(button.dataset.examGrade), score: Number(score) });
              await loadExams();
            } catch (error) { window.alert(error?.message || "تعذر رصد الدرجة."); }
          });
        });
      } catch (error) {
        box.innerHTML = `<div class="empty-state"><h3>تعذر تحميل الاختبارات</h3><p>${this.escape(error?.message || "")}</p></div>`;
      }
    };

    content.innerHTML = `
      <div class="section-heading"><div><span class="eyebrow">الاختبارات</span><h3>${this.escape(title)}</h3><p>إنشاء اختبار لحلقة أو طالبة، بأسئلة من بنك الأسئلة أو أسئلة حرة، ثم رصد الدرجة وحساب النتيجة والنجاح/الرسوب.</p></div></div>
      ${canManage ? `
      <section class="content-card">
        <div class="section-heading"><div><h3>إنشاء اختبار</h3></div></div>
        <form id="exam-form" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:10px;">
          <label>نوع الهدف<select id="exam-target-kind"><option value="student">طالبة واحدة</option><option value="circle">حلقة كاملة</option></select></label>
          <label id="exam-student-wrap">الطالبة<select id="exam-student">${students.map((s) => `<option value="${s.id}">${this.escape(s.full_name)}</option>`).join("")}</select></label>
          <label id="exam-circle-wrap" style="display:none;">الحلقة<select id="exam-circle">${circles.map((c) => `<option value="${c.id}">${this.escape(c.name)}</option>`).join("")}</select></label>
          <label>العنوان<input name="title" required placeholder="مثال: اختبار جزء عم"></label>
          <label>النوع<select name="test_type"><option value="quran">قرآن</option><option value="memorization">حفظ</option><option value="review">مراجعة</option><option value="tajweed">تجويد</option><option value="fiqh">فقه</option><option value="tafsir">تفسير</option><option value="curriculum">منهج</option><option value="other">أخرى</option></select></label>
          <label>المنهج<select name="curriculum_id"><option value="">بدون</option>${curricula.map((c) => `<option value="${c.id}">${this.escape(c.title)}</option>`).join("")}</select></label>
          <label>المنهج/الجزء<input name="part_label" placeholder="مثال: سورة البقرة 1-20"></label>
          <label>الدرجة العظمى<input name="max_score" type="number" min="1" value="100"></label>
          <label>نسبة النجاح %<input name="passing_percentage" type="number" min="0" max="100" value="60"></label>
          <label>المدة بالدقائق<input name="duration_minutes" type="number" min="1"></label>
          <label>أرقام أسئلة من البنك (فاصلة)<input name="question_ids" placeholder="1,2"></label>
          <label style="grid-column:1/-1;">أسئلة حرة (سطر لكل سؤال: النص | النوع | الدرجة)
            <textarea name="free_questions" rows="3" placeholder="اذكري آية كريمة | short_answer | 2"></textarea>
          </label>
          <button class="primary-button" type="submit">حفظ الاختبار وتوزيعه</button>
        </form>
      </section>` : ""}
      <div id="exams-list" style="margin-top:16px;"><div class="loading-state">جاري تحميل الاختبارات...</div></div>`;

    content.querySelector("#exam-target-kind")?.addEventListener("change", (event) => {
      const isCircle = event.target.value === "circle";
      content.querySelector("#exam-student-wrap").style.display = isCircle ? "none" : "";
      content.querySelector("#exam-circle-wrap").style.display = isCircle ? "" : "none";
    });

    content.querySelector("#exam-form")?.addEventListener("submit", async (event) => {
      event.preventDefault();
      const form = new FormData(event.target);
      const kind = content.querySelector("#exam-target-kind")?.value || "student";
      const payload = {
        title: form.get("title"),
        test_type: form.get("test_type"),
        part_label: form.get("part_label") || null,
        max_score: Number(form.get("max_score") || 100),
        passing_percentage: Number(form.get("passing_percentage") || 60),
        duration_minutes: form.get("duration_minutes") ? Number(form.get("duration_minutes")) : null,
        curriculum_id: form.get("curriculum_id") ? Number(form.get("curriculum_id")) : null,
      };
      if (kind === "circle") payload.circle_id = Number(content.querySelector("#exam-circle")?.value);
      else payload.student_id = Number(content.querySelector("#exam-student")?.value);
      const ids = String(form.get("question_ids") || "").split(/[,\s]+/).map((x) => Number(x)).filter((x) => Number.isInteger(x) && x > 0);
      if (ids.length) payload.question_ids = ids;
      const freeLines = String(form.get("free_questions") || "").split(/\n+/).map((line) => line.trim()).filter(Boolean);
      if (freeLines.length) {
        payload.questions = freeLines.map((line) => {
          const parts = line.split("|").map((x) => x.trim());
          return { question_text: parts[0], question_type: parts[1] || "short_answer", points: parts[2] ? Number(parts[2]) : 1 };
        });
      }
      try {
        await this.apiPost("/api/exams", payload);
        event.target.reset();
        await loadExams();
      } catch (error) { window.alert(error?.message || "تعذر إنشاء الاختبار."); }
    });

    await loadExams();
  }

  async renderCurriculumModule(title) {
    const content = this.root.querySelector("#module-live-content");
    if (!content) return;
    const canManage = this.isStaff() || this.hasRole("teacher");
    const students = await this.p3Students();
    const circles = canManage ? await this.p3Circles() : [];
    let itemsDraft = [];
    let selectedStudent = students[0] ? String(students[0].id) : "";

    const loadAll = async () => {
      const curriculaBox = content.querySelector("#curricula-list");
      const libraryBox = content.querySelector("#library-list");
      try {
        if (curriculaBox) {
          const list = await this.apiGet("/api/curriculum");
          const rows = list?.data || [];
          let html = "";
          for (const cur of rows) {
            let detail = null;
            if (selectedStudent) {
              try {
                const p = await this.apiGet(`/api/curriculum?action=progress&curriculum_id=${cur.id}&student_id=${encodeURIComponent(selectedStudent)}`);
                detail = p?.progress || p?.data || null;
              } catch { detail = null; }
            }
            const items = detail?.items || [];
            html += `<section class="content-card" data-cur-id="${cur.id}" style="margin-top:12px;"><div class="section-heading"><div><span class="eyebrow">منهج #${cur.id}${cur.level_name ? ` · ${this.escape(cur.level_name)}` : ""}</span><h3>${this.escape(cur.title)}</h3><p>${this.escape(cur.description || "")} ${cur.circle_name ? `· الحلقة: ${this.escape(cur.circle_name)}` : ""} · البنود: ${cur.items_count ?? 0}</p></div>${detail ? `<span class="status-pill ${detail.percentage === 100 ? "gold" : ""}">الإنجاز ${detail.percentage}%</span>` : ""}</div>
              ${detail ? `<div class="dash-list">${items.map((item) => `<div class="dash-row"><div><strong>${this.escape(item.title)}</strong><small>${this.escape(item.item_type)}${item.surah_number ? ` · سورة ${item.surah_number}` : ""}${item.juz_number ? ` · جزء ${item.juz_number}` : ""}${item.from_page ? ` · صفحات ${item.from_page}-${item.to_page}` : ""}${item.skill_name ? ` · ${this.escape(item.skill_name)}` : ""} · ${item.completed ? "مكتمل" : "غير مكتمل"}</small></div>${canManage ? `<button class="secondary-button" type="button" data-cur-item="${item.id}" data-cur-completed="${item.completed ? "1" : "0"}">${item.completed ? "إلغاء الإتمام" : "تسجيل الإتمام"}</button>` : `<span class="status-pill ${item.completed ? "gold" : ""}">${item.completed ? "تم" : "—"}</span>`}</div>`).join("") || `<p class="muted">لا توجد بنود لهذا المنهج بعد.</p>`}</div>
              ${detail.certificate ? `<p style="margin-top:8px;"><span class="status-pill gold">شهادة انتقال مستوى: ${this.escape(detail.certificate.title || detail.certificate.certificate_number || "")}</span></p>` : ""}` : `<p class="muted">اختاري طالبة لعرض نسبة الإنجاز.</p>`}</section>`;
          }
          curriculaBox.innerHTML = html || `<div class="empty-state"><h3>لا توجد مناهج بعد</h3></div>`;
          curriculaBox.querySelectorAll("[data-cur-item]").forEach((button) => {
            button.addEventListener("click", async () => {
              try {
                await this.apiPost("/api/curriculum?action=progress", {
                  curriculum_id: Number(button.closest("[data-cur-id]")?.dataset.curId || 0),
                  item_id: Number(button.dataset.curItem),
                  student_id: Number(selectedStudent),
                  completed: button.dataset.curCompleted !== "1",
                });
                await loadAll();
              } catch (error) { window.alert(error?.message || "تعذر تحديث التقدم."); }
            });
          });
        }
        if (libraryBox) {
          const lib = await this.apiGet("/api/curriculum?action=library");
          const rows = lib?.data || [];
          libraryBox.innerHTML = rows.length ? `<div class="dash-list">${rows.map((m) => `<div class="dash-row"><div><strong>${this.escape(m.title)}</strong><small>${this.escape(m.material_type)}${m.level_name ? ` · ${this.escape(m.level_name)}` : ""}${m.curriculum_title ? ` · ${this.escape(m.curriculum_title)}` : ""}${m.description ? ` · ${this.escape(m.description)}` : ""}</small></div>${m.material_type === "file" && m.file_url ? `<a class="secondary-button" href="${this.escape(m.file_url)}" target="_blank" rel="noopener">فتح الملف</a>` : m.url ? `<a class="secondary-button" href="${this.escape(m.url)}" target="_blank" rel="noopener">فتح الرابط</a>` : ""}</div>`).join("")}</div>` : `<p class="muted">لا توجد مواد في المكتبة بعد.</p>`;
        }
      } catch (error) {
        if (curriculaBox) curriculaBox.innerHTML = `<div class="empty-state"><h3>تعذر تحميل المناهج</h3><p>${this.escape(error?.message || "")}</p></div>`;
      }
    };

    const renderDraft = () => {
      const box = content.querySelector("#cur-items-draft");
      if (!box) return;
      box.innerHTML = itemsDraft.length ? itemsDraft.map((it, i) => `<div class="dash-row"><div><strong>${this.escape(it.title)}</strong><small>${this.escape(it.item_type)}${it.surah_number ? ` · سورة ${it.surah_number}` : ""}${it.juz_number ? ` · جزء ${it.juz_number}` : ""}${it.from_page ? ` · صفحات ${it.from_page}-${it.to_page}` : ""}${it.skill_name ? ` · ${this.escape(it.skill_name)}` : ""}</small></div><button class="secondary-button" type="button" data-draft-remove="${i}">حذف</button></div>`).join("") : `<p class="muted">لم تُضاف بنود بعد.</p>`;
      box.querySelectorAll("[data-draft-remove]").forEach((b) => b.addEventListener("click", () => { itemsDraft.splice(Number(b.dataset.draftRemove), 1); renderDraft(); }));
    };

    content.innerHTML = `
      <div class="section-heading"><div><span class="eyebrow">المناهج والمكتبة</span><h3>${this.escape(title)}</h3><p>منهج لكل حلقة أو مستوى ببنود مرتبة (سورة / جزء / صفحات / مهارة تجويد)، ونسبة إنجاز، وشهادة انتقال مستوى عند الإتمام، ومكتبة مواد بروابط أو ملفات عبر طبقة الرفع.</p></div></div>
      <section class="content-card"><div style="display:flex;gap:10px;flex-wrap:wrap;align-items:end;"><label>الطالبة لعرض الإنجاز<select id="cur-student">${students.map((s) => `<option value="${s.id}">${this.escape(s.full_name)}</option>`).join("")}</select></label><button class="secondary-button" id="cur-refresh" type="button">تحديث</button></div></section>
      ${canManage ? `
      <section class="content-card" style="margin-top:16px;">
        <div class="section-heading"><div><h3>إنشاء منهج</h3><p>أضيفي بيانات المنهج ثم بنوده بالترتيب.</p></div></div>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:10px;">
          <label>عنوان المنهج<input id="cur-title" placeholder="مثال: منهج المستوى الأول"></label>
          <label>المستوى<input id="cur-level" placeholder="مثال: المستوى الأول"></label>
          <label>الحلقة (اختياري)<select id="cur-circle"><option value="">بدون</option>${circles.map((c) => `<option value="${c.id}">${this.escape(c.name)}</option>`).join("")}</select></label>
          <label>الوصف<input id="cur-desc"></label>
        </div>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:8px;margin-top:10px;align-items:end;">
          <label>نوع البند<select id="cur-item-type"><option value="surah">سورة</option><option value="juz">جزء</option><option value="pages">صفحات</option><option value="tajweed_skill">مهارة تجويد</option></select></label>
          <label>عنوان البند<input id="cur-item-title" placeholder="مثال: سورة البقرة"></label>
          <label>رقم السورة<input id="cur-surah" type="number" min="1" max="114"></label>
          <label>رقم الجزء<input id="cur-juz" type="number" min="1" max="30" step="0.25"></label>
          <label>صفحة من<input id="cur-from" type="number" min="1" max="604"></label>
          <label>صفحة إلى<input id="cur-to" type="number" min="1" max="604"></label>
          <label>مهارة التجويد<input id="cur-skill"></label>
          <button class="secondary-button" id="cur-add-item" type="button">إضافة البند</button>
        </div>
        <div id="cur-items-draft" class="dash-list" style="margin-top:10px;"></div>
        <button class="primary-button" id="cur-save" type="button" style="margin-top:10px;">حفظ المنهج</button>
      </section>
      <section class="content-card" style="margin-top:16px;">
        <div class="section-heading"><div><h3>إضافة مادة للمكتبة</h3></div></div>
        <form id="library-form" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:10px;">
          <label>العنوان<input name="title" required></label>
          <label>النوع<select name="material_type"><option value="link">رابط</option><option value="file">ملف مرفوع</option></select></label>
          <label>الرابط (لرابط)<input name="url" placeholder="https://..."></label>
          <label>الملف (لملف: PDF أو صورة حتى 20MB)<input name="file" type="file" accept="application/pdf,image/png,image/jpeg,image/webp"></label>
          <label>المستوى<input name="level_name"></label>
          <label>الوصف<input name="description"></label>
          <button class="primary-button" type="submit">إضافة للمكتبة</button>
        </form>
      </section>` : ""}
      <div id="curricula-list" style="margin-top:16px;"><div class="loading-state">جاري تحميل المناهج...</div></div>
      <section class="content-card" style="margin-top:16px;"><div class="section-heading"><div><h3>مكتبة المواد</h3></div></div><div id="library-list"><div class="loading-state">جاري تحميل المكتبة...</div></div></section>`;

    content.querySelector("#cur-student")?.addEventListener("change", (event) => { selectedStudent = event.target.value; loadAll(); });
    content.querySelector("#cur-refresh")?.addEventListener("click", () => loadAll());
    content.querySelector("#cur-add-item")?.addEventListener("click", () => {
      const itemType = content.querySelector("#cur-item-type")?.value;
      const item = {
        item_type: itemType,
        title: content.querySelector("#cur-item-title")?.value || "",
        surah_number: content.querySelector("#cur-surah")?.value ? Number(content.querySelector("#cur-surah").value) : null,
        juz_number: content.querySelector("#cur-juz")?.value ? Number(content.querySelector("#cur-juz").value) : null,
        from_page: content.querySelector("#cur-from")?.value ? Number(content.querySelector("#cur-from").value) : null,
        to_page: content.querySelector("#cur-to")?.value ? Number(content.querySelector("#cur-to").value) : null,
        skill_name: content.querySelector("#cur-skill")?.value || null,
      };
      if (!item.title) { window.alert("اكتبي عنوان البند."); return; }
      itemsDraft.push(item);
      renderDraft();
      for (const id of ["#cur-item-title", "#cur-surah", "#cur-juz", "#cur-from", "#cur-to", "#cur-skill"]) { const el = content.querySelector(id); if (el) el.value = ""; }
    });
    content.querySelector("#cur-save")?.addEventListener("click", async () => {
      const payload = {
        title: content.querySelector("#cur-title")?.value,
        level_name: content.querySelector("#cur-level")?.value || null,
        description: content.querySelector("#cur-desc")?.value || null,
        circle_id: content.querySelector("#cur-circle")?.value ? Number(content.querySelector("#cur-circle").value) : null,
        items: itemsDraft,
      };
      try {
        await this.apiPost("/api/curriculum", payload);
        itemsDraft = []; renderDraft();
        for (const id of ["#cur-title", "#cur-level", "#cur-desc"]) { const el = content.querySelector(id); if (el) el.value = ""; }
        await loadAll();
      } catch (error) { window.alert(error?.message || "تعذر حفظ المنهج."); }
    });
    content.querySelector("#library-form")?.addEventListener("submit", async (event) => {
      event.preventDefault();
      const form = new FormData(event.target);
      try {
        const kind = form.get("material_type");
        let documentId = null;
        if (kind === "file") {
          const file = form.get("file");
          if (!file || !file.name) throw new Error("اختاري ملفًا للرفع.");
          const fd = new FormData();
          fd.append("file", file);
          fd.append("document_type", "library_material");
          fd.append("title", String(form.get("title") || file.name));
          const res = await fetch("/api/uploads", { method: "POST", credentials: "include", body: fd });
          const up = await res.json().catch(() => ({}));
          if (!res.ok) throw new Error(up?.message || up?.error || "تعذر رفع الملف.");
          documentId = up?.data?.id;
        }
        await this.apiPost("/api/curriculum?action=library", {
          title: form.get("title"),
          material_type: kind,
          url: kind === "link" ? form.get("url") : null,
          document_id: documentId,
          level_name: form.get("level_name") || null,
          description: form.get("description") || null,
        });
        event.target.reset();
        await loadAll();
      } catch (error) { window.alert(error?.message || "تعذرت إضافة المادة."); }
    });
    renderDraft();
    await loadAll();
  }

  async renderAttendanceWarningsModule(title) {
    const content = this.root.querySelector("#module-live-content");
    if (!content) return;
    const canManage = this.isStaff() || this.hasRole("teacher");
    const load = async () => {
      try {
        const result = await this.apiGet("/api/attendance-warnings?include_resolved=1");
        const rows = result?.data || [];
        content.innerHTML = `
          <div class="section-heading"><div><span class="eyebrow">تنبيهات الغياب</span><h3>${this.escape(title)}</h3><p>تنبيه تلقائي عند تجاوز 3 غيابات غير معذورة في الشهر الميلادي بتوقيت Africa/Cairo. الغياب المعتمد بعذر لا يُحسب.</p></div><button class="secondary-button" id="warn-refresh" type="button">تحديث</button></div>
          ${rows.length ? `<div class="dash-list">${rows.map((w) => `<section class="content-card" style="margin-top:12px;"><div class="section-heading"><div><span class="eyebrow">${this.escape(w.month_key)}</span><h3>${this.escape(w.student_name || `طالبة #${w.student_id}`)}</h3><p>الحلقة: ${this.escape(w.circle_name || "—")} · عدد الغيابات غير المعذورة: <strong>${this.escape(String(w.absence_count))}</strong> · الحالة: ${this.escape(w.status)}${w.action_taken ? ` · الإجراء: ${this.escape(w.action_taken)}` : ""}</p></div><span class="status-pill ${w.status === "open" ? "" : "gold"}">${w.status === "open" ? "مفتوح" : w.status === "resolved" ? "محلول" : "تم الاطلاع"}</span></div><p>${this.escape(w.message || "")}</p>${w.guardian_notified_at ? `<p class="muted">تم تنبيه ولي الأمر: ${this.escape(w.guardian_notified_at)}</p>` : ""}${canManage ? `<div style="display:flex;gap:8px;flex-wrap:wrap;">${w.status !== "resolved" ? `<button class="primary-button" type="button" data-warn-action="notify_guardian" data-warn-id="${w.id}">تنبيه ولي الأمر</button><button class="secondary-button" type="button" data-warn-action="acknowledge" data-warn-id="${w.id}">اطلاع</button><button class="secondary-button" type="button" data-warn-action="resolve" data-warn-id="${w.id}">إنهاء التنبيه</button>${this.isStaff() ? `<button class="secondary-button" type="button" data-warn-action="separate" data-warn-id="${w.id}">فصل</button>` : ""}` : ""}</div>` : ""}</section>`).join("")}</div>` : `<div class="empty-state"><h3>لا توجد تنبيهات غياب</h3><p>لم تتجاوز أي طالبة 3 غيابات غير معذورة في الشهر الحالي.</p></div>`}</section>`;
        content.querySelector("#warn-refresh")?.addEventListener("click", load);
        content.querySelectorAll("[data-warn-action]").forEach((button) => {
          button.addEventListener("click", async () => {
            if (button.dataset.warnAction === "separate" && !window.confirm("تأكيد تسجيل إجراء الفصل/الإيقاف للطالبة؟")) return;
            try {
              await this.apiPatch("/api/attendance-warnings", { id: Number(button.dataset.warnId), action: button.dataset.warnAction });
              await load();
            } catch (error) { window.alert(error?.message || "تعذر تنفيذ الإجراء."); }
          });
        });
      } catch (error) {
        content.innerHTML = `<div class="empty-state"><h3>تعذر تحميل التنبيهات</h3><p>${this.escape(error?.message || "")}</p></div>`;
      }
    };
    await load();
  }

  async renderQuranModule(title) {
    const content = this.root.querySelector("#module-live-content");
    if (!content) return;

    const canManageQuran =
      this.user?.role === "admin" ||
      this.user?.role === "supervisor" ||
      this.user?.role === "teacher";

    content.innerHTML = `
      <div class="section-heading">
        <div>
          <span class="eyebrow">المتابعة القرآنية</span>
          <h3>${this.escape(title)}</h3>
          <p>اختر الطالب لعرض الحفظ والمراجعة والورد والنتيجة التراكمية.</p>
        </div>
        <button class="secondary-button" id="quran-refresh" type="button">تحديث</button>
      </div>

      <section class="content-card">
        <label style="display:block;margin-bottom:16px">
          <span>الطالب</span>
          <select id="quran-student" style="width:100%;padding:12px">
            <option value="">جاري تحميل الطلاب...</option>
          </select>
        </label>

        <div id="quran-student-content">
          <div class="loading-state">
            <div class="loading-spinner"></div>
            <h3>جاري تحميل الطلاب...</h3>
          </div>
        </div>
      </section>
    `;

    const select = content.querySelector("#quran-student");
    const area = content.querySelector("#quran-student-content");

    try {
      const isStudent = this.user?.role === "student";

      let active = [];

      if (isStudent) {
        const ownStudentId = Number(this.user?.student_id || 0);

        if (!ownStudentId) {
          throw new Error("لم يتم العثور على ملف الطالب المرتبط بالحساب.");
        }

        active = [{
          id: ownStudentId,
          full_name: this.user?.full_name || "الطالب",
          status: "active"
        }];

        select.innerHTML = `
          <option value="${this.escape(String(ownStudentId))}">
            ${this.escape(this.user?.full_name || "ملفي التعليمي")}
          </option>
        `;

        select.disabled = true;
      } else {
        const result = await this.apiGet("/api/students");

        const students = Array.isArray(result?.data)
          ? result.data
          : Array.isArray(result?.results)
            ? result.results
            : [];

        active = students.filter(
          (s) => !s?.status || s.status === "active"
        );

        select.innerHTML =
          '<option value="">اختر الطالب</option>' +
          active.map((s) => `
            <option value="${this.escape(String(s.id))}">
              ${this.escape(s.full_name || s.name || `طالب #${s.id}`)}
            </option>
          `).join("");
      }

      const loadStudent = async () => {
        const id = Number(select.value || 0);

        if (!id) {
          area.innerHTML = `
            <div class="empty-state">
              <div class="empty-icon">☾</div>
              <h3>اختر طالبًا</h3>
              <p>سيتم عرض سجل الحفظ والمراجعة والورد.</p>
            </div>
          `;
          return;
        }

        area.innerHTML = `
          <div class="loading-state">
            <div class="loading-spinner"></div>
            <h3>جاري تحميل بيانات الطالب...</h3>
          </div>
        `;

        try {
          const data = await this.apiGet(
            "/api/quran-progress?student_id=" +
            encodeURIComponent(id)
          );

          const rows = Array.isArray(data?.data) ? data.data : [];
          const summary = data?.summary || {};
          const student = active.find((s) => Number(s.id) === id);

          let learningPlanData = null;
          try {
            learningPlanData = await this.apiGet(
              "/api/learning-plan?student_id=" +
              encodeURIComponent(id)
            );
          } catch (_) {
            learningPlanData = null;
          }

          const learningPlan = learningPlanData?.plan || null;
          const learningGoals = Array.isArray(learningPlanData?.goals)
            ? learningPlanData.goals
            : [];
          const learningToday = Array.isArray(learningPlanData?.today)
            ? learningPlanData.today
            : [];
          const learningStats = learningPlanData?.stats || {};

          const planStatus = {
            draft: "مسودة",
            active: "نشطة",
            paused: "متوقفة مؤقتًا",
            completed: "مكتملة",
            cancelled: "ملغاة"
          };

          const goalTypes = {
            memorization: "حفظ جديد",
            review: "مراجعة",
            memorization_review: "حفظ + مراجعة",
            tamkeen: "تمكين وتثبيت",
            cumulative_recitation: "سرد تراكمي",
            tajweed: "تجويد",
            test: "اختبار",
            attendance: "حضور",
            skill: "مهارة",
            custom: "هدف مخصص"
          };

          const goalProgress = (goal) => {
            const target = Number(goal?.target_value);
            const progress = Number(goal?.progress_value || 0);

            if (Number.isFinite(target) && target > 0) {
              return Math.max(
                0,
                Math.min(100, Math.round((progress / target) * 100))
              );
            }

            return goal?.status === "completed" ? 100 : 0;
          };

          const goalTypeLabels = {
            memorization: "حفظ",
            review: "مراجعة",
            memorization_review: "حفظ + مراجعة",
            tamkeen: "تمكين وتثبيت",
            cumulative_recitation: "تسميع تراكمي",
            tajweed: "تجويد",
            test: "اختبار",
            attendance: "حضور",
            skill: "مهارة",
            custom: "هدف مخصص"
          };

          const goalStatusLabels = {
            pending: "لم يبدأ",
            in_progress: "جارٍ",
            completed: "مكتمل",
            skipped: "متجاوز",
            cancelled: "ملغى"
          };

          const learningGoalsHtml = learningGoals.length
            ? `
              <div style="display:grid;gap:12px;margin-top:14px;">
                ${learningGoals.map((goal) => {
                  const progress = Number(goal?.progress_value || 0);
                  const target = Number(goal?.target_value);
                  const percent = goalProgress(goal);

                  const targetText =
                    Number.isFinite(target) && target > 0
                      ? `${progress} / ${target}`
                      : String(progress);

                  const canEdit =
                    this.user?.role === "student"
                      ? Number(this.user?.student_id) === id
                      : true;

                  return `
                    <article
                      class="content-card"
                      style="padding:14px;"
                    >
                      <div style="
                        display:flex;
                        justify-content:space-between;
                        gap:12px;
                        align-items:flex-start;
                        flex-wrap:wrap;
                      ">
                        <div style="min-width:0;flex:1;">
                          <div style="
                            display:flex;
                            gap:7px;
                            align-items:center;
                            flex-wrap:wrap;
                            margin-bottom:6px;
                          ">
                            <strong>
                              ${this.escape(goal?.title || "هدف تعليمي")}
                            </strong>

                            <span style="
                              padding:4px 8px;
                              border-radius:999px;
                              background:rgba(120,90,160,.10);
                              font-size:11px;
                            ">
                              ${this.escape(
                                goalTypeLabels[goal?.goal_type] ||
                                goal?.goal_type ||
                                "هدف"
                              )}
                            </span>

                            <span style="
                              padding:4px 8px;
                              border-radius:999px;
                              background:rgba(0,0,0,.05);
                              font-size:11px;
                            ">
                              ${this.escape(
                                goalStatusLabels[goal?.status] ||
                                goal?.status ||
                                "لم يبدأ"
                              )}
                            </span>
                          </div>

                          ${
                            goal?.description
                              ? `
                                <p style="
                                  margin:0 0 7px;
                                  font-size:13px;
                                  opacity:.78;
                                ">
                                  ${this.escape(goal.description)}
                                </p>
                              `
                              : ""
                          }

                          ${
                            goal?.surah_name
                              ? `
                                <div style="
                                  font-size:12px;
                                  opacity:.75;
                                ">
                                  السورة:
                                  ${this.escape(goal.surah_name)}
                                  ${
                                    goal?.from_ayah || goal?.to_ayah
                                      ? `
                                        — الآيات
                                        ${this.escape(
                                          String(goal.from_ayah || "—")
                                        )}
                                        →
                                        ${this.escape(
                                          String(goal.to_ayah || "—")
                                        )}
                                      `
                                      : ""
                                  }
                                </div>
                              `
                              : ""
                          }
                        </div>

                        <strong style="font-size:18px;">
                          ${percent}%
                        </strong>
                      </div>

                      <div style="
                        height:8px;
                        background:rgba(0,0,0,.08);
                        border-radius:999px;
                        overflow:hidden;
                        margin:12px 0;
                      ">
                        <div style="
                          width:${percent}%;
                          height:100%;
                          background:currentColor;
                          border-radius:999px;
                        "></div>
                      </div>

                      <div style="
                        display:flex;
                        justify-content:space-between;
                        gap:8px;
                        flex-wrap:wrap;
                        align-items:center;
                        margin-bottom:10px;
                        font-size:12px;
                      ">
                        <span>
                          الإنجاز:
                          <strong>${this.escape(targetText)}</strong>
                        </span>

                        ${
                          goal?.due_date
                            ? `
                              <span>
                                الموعد:
                                ${this.escape(goal.due_date)}
                              </span>
                            `
                            : ""
                        }
                      </div>

                      ${
                        canEdit && goal?.status !== "completed"
                          ? `
                            <div style="
                              display:flex;
                              gap:8px;
                              flex-wrap:wrap;
                              align-items:center;
                            ">
                              <input
                                class="form-control"
                                type="number"
                                min="0"
                                step="any"
                                value="${this.escape(String(progress))}"
                                ${
                                  Number.isFinite(target) && target > 0
                                    ? `max="${this.escape(String(target))}"`
                                    : ""
                                }
                                data-learning-goal-progress="${this.escape(
                                  String(goal.id)
                                )}"
                                aria-label="مقدار الإنجاز"
                                style="max-width:130px;"
                              />

                              <button
                                type="button"
                                class="btn btn-primary"
                                data-learning-goal-save="${this.escape(
                                  String(goal.id)
                                )}"
                              >
                                حفظ الإنجاز
                              </button>

                              <button
                                type="button"
                                class="btn btn-secondary"
                                data-learning-goal-complete="${this.escape(
                                  String(goal.id)
                                )}"
                              >
                                تم الإنجاز
                              </button>
                            </div>
                          `
                          : goal?.status === "completed"
                            ? `
                              <div style="
                                padding:9px 12px;
                                border-radius:10px;
                                background:rgba(46,125,50,.08);
                                font-size:13px;
                              ">
                                ✓ تم إنجاز هذا الهدف
                              </div>
                            `
                            : ""
                      }
                    </article>
                  `;
                }).join("")}
              </div>
            `
            : `
              <div style="
                padding:14px;
                border-radius:12px;
                background:rgba(0,0,0,.04);
                margin-top:12px;
                font-size:13px;
              ">
                لا توجد أهداف تعليمية مضافة حاليًا.
              </div>
            `;

          const quranDateShortcutsStyle = `
            <style>
              .quran-date-shortcuts {
                display:flex;
                flex-wrap:wrap;
                gap:6px;
                margin-top:7px;
              }

              .quran-date-shortcuts .secondary-button {
                padding:6px 10px;
                min-height:34px;
                font-size:12px;
              }

              .quran-date-shortcuts button {
                cursor:pointer;
              }
            </style>
          `;

          const quranManagementHtml = canManageQuran
            ? `
              ${quranDateShortcutsStyle}
              <section class="content-card" style="margin-bottom:16px;">
                <div class="section-heading">
                  <div>
                    <span class="eyebrow">إدارة التعلم</span>
                    <h4>إعداد الخطة والمتابعة القرآنية</h4>
                    <p>
                      إنشاء خطة تعليمية أو تسجيل إنجاز قرآني للطالب المحدد.
                    </p>
                  </div>
                </div>

                <div style="
                  display:grid;
                  grid-template-columns:repeat(auto-fit,minmax(280px,1fr));
                  gap:16px;
                ">

                  <form id="quran-create-plan-form" style="
                    padding:16px;
                    border:1px solid rgba(0,0,0,.08);
                    border-radius:16px;
                  ">
                    <strong>خطة تعليمية جديدة</strong>

                    <label style="display:block;margin-top:12px">
                      <span>عنوان الخطة</span>
                      <input
                        name="title"
                        required
                        placeholder="مثال: خطة حفظ ومراجعة سورة البقرة"
                        style="width:100%;padding:11px;margin-top:6px"
                      >
                    </label>

                    <label style="display:block;margin-top:12px">
                      <span>الهدف العام</span>
                      <textarea
                        name="goal"
                        rows="3"
                        placeholder="الهدف من الخطة..."
                        style="width:100%;padding:11px;margin-top:6px;resize:vertical"
                      ></textarea>
                    </label>

                    <div style="
                      display:grid;
                      grid-template-columns:1fr 1fr;
                      gap:10px;
                      margin-top:12px;
                    ">
                      <label>
                        <span>تاريخ البداية</span>
                        <input
                          type="date"
                          name="start_date"
                          id="quran-plan-start-date"
                          required
                          value="${this.escape(new Date().toISOString().slice(0,10))}"
                          style="width:100%;padding:11px;margin-top:6px"
                        >
                        <div class="quran-date-shortcuts">
                          <button type="button" class="secondary-button quran-date-start-today">اليوم</button>
                        </div>
                      </label>

                      <label>
                        <span>النهاية المستهدفة</span>
                        <input
                          type="date"
                          name="target_end_date"
                          id="quran-plan-end-date"
                          style="width:100%;padding:11px;margin-top:6px"
                        >
                        <div class="quran-date-shortcuts">
                          <button type="button" class="secondary-button quran-date-end-30">30 يوم</button>
                          <button type="button" class="secondary-button quran-date-end-90">3 أشهر</button>
                          <button type="button" class="secondary-button quran-date-end-year">نهاية العام</button>
                        </div>
                      </label>
                    </div>

                    <label style="display:block;margin-top:12px">
                      <span>حالة الخطة</span>
                      <select
                        name="status"
                        style="width:100%;padding:11px;margin-top:6px"
                      >
                        <option value="draft">مسودة</option>
                        <option value="active" selected>نشطة</option>
                        <option value="paused">متوقفة مؤقتًا</option>
                      </select>
                    </label>

                    <button
                      type="submit"
                      class="primary-button"
                      style="margin-top:14px;width:100%"
                    >
                      إنشاء الخطة
                    </button>
                  </form>

                  <form id="quran-record-progress-form" style="
                    padding:16px;
                    border:1px solid rgba(0,0,0,.08);
                    border-radius:16px;
                  ">
                    <strong>تسجيل متابعة قرآنية</strong>

                    <label style="display:block;margin-top:12px">
                      <span>نوع النشاط</span>
                      <select
                        name="activity_type"
                        required
                        style="width:100%;padding:11px;margin-top:6px"
                      >
                        <option value="new_memorization">حفظ جديد</option>
                        <option value="review">مراجعة</option>
                        <option value="memorization_review">حفظ + مراجعة</option>
                        <option value="tamkeen">تمكين وتثبيت</option>
                        <option value="cumulative_recitation">تسميع تراكمي</option>
                      </select>
                    </label>

                    <label style="display:block;margin-top:12px">
                      <span>السورة</span>
                      <input
                        name="surah_name"
                        placeholder="مثال: البقرة"
                        style="width:100%;padding:11px;margin-top:6px"
                      >
                    </label>

                    <div style="
                      display:grid;
                      grid-template-columns:1fr 1fr;
                      gap:10px;
                      margin-top:12px;
                    ">
                      <label>
                        <span>رقم السورة</span>
                        <input
                          type="number"
                          name="surah_number"
                          min="1"
                          max="114"
                          required
                          style="width:100%;padding:11px;margin-top:6px"
                        >
                      </label>

                      <label>
                        <span>الكمية / الوصف</span>
                        <input
                          name="amount_label"
                          placeholder="ربع حزب / صفحة..."
                          style="width:100%;padding:11px;margin-top:6px"
                        >
                      </label>
                    </div>

                    <div style="
                      display:grid;
                      grid-template-columns:1fr 1fr;
                      gap:10px;
                      margin-top:12px;
                    ">
                      <label>
                        <span>من آية</span>
                        <input
                          type="number"
                          name="from_ayah"
                          min="1"
                          style="width:100%;padding:11px;margin-top:6px"
                        >
                      </label>

                      <label>
                        <span>إلى آية</span>
                        <input
                          type="number"
                          name="to_ayah"
                          min="1"
                          style="width:100%;padding:11px;margin-top:6px"
                        >
                      </label>
                    </div>

                    <label style="display:block;margin-top:12px">
                      <span>درجة الجودة</span>
                      <input
                        type="number"
                        name="quality_score"
                        min="0"
                        max="100"
                        placeholder="من 100"
                        style="width:100%;padding:11px;margin-top:6px"
                      >
                    </label>

                    <label style="display:block;margin-top:12px">
                      <span>ملاحظة المعلم</span>
                      <textarea
                        name="teacher_note"
                        rows="2"
                        style="width:100%;padding:11px;margin-top:6px;resize:vertical"
                      ></textarea>
                    </label>

                    <button
                      type="submit"
                      class="primary-button"
                      style="margin-top:14px;width:100%"
                    >
                      تسجيل المتابعة
                    </button>
                  </form>

                  <form id="quran-create-goal-form" style="
                    padding:16px;
                    border:1px solid rgba(0,0,0,.08);
                    border-radius:16px;
                  ">
                    <strong>إضافة هدف للخطة</strong>

                    ${
                      learningPlan
                        ? `
                          <label style="display:block;margin-top:12px">
                            <span>نوع الهدف</span>
                            <select
                              name="goal_type"
                              required
                              style="width:100%;padding:11px;margin-top:6px"
                            >
                              <option value="memorization">حفظ</option>
                              <option value="review">مراجعة</option>
                              <option value="memorization_review">حفظ + مراجعة</option>
                              <option value="tamkeen">تمكين وتثبيت</option>
                              <option value="cumulative_recitation">تسميع تراكمي</option>
                              <option value="tajweed">تجويد</option>
                              <option value="test">اختبار</option>
                              <option value="attendance">حضور</option>
                              <option value="skill">مهارة</option>
                              <option value="custom">هدف مخصص</option>
                            </select>
                          </label>

                          <label style="display:block;margin-top:12px">
                            <span>عنوان الهدف</span>
                            <input
                              name="title"
                              required
                              placeholder="مثال: حفظ ربع من سورة البقرة"
                              style="width:100%;padding:11px;margin-top:6px"
                            >
                          </label>

                          <div style="
                            display:grid;
                            grid-template-columns:1fr 1fr;
                            gap:10px;
                            margin-top:12px;
                          ">
                            <label>
                              <span>القيمة المستهدفة</span>
                              <input
                                type="number"
                                name="target_value"
                                min="0"
                                step="0.01"
                                style="width:100%;padding:11px;margin-top:6px"
                              >
                            </label>

                            <label>
                              <span>وحدة القياس</span>
                              <input
                                name="target_unit"
                                placeholder="آية / صفحة / حزب"
                                style="width:100%;padding:11px;margin-top:6px"
                              >
                            </label>
                          </div>

                          <label style="display:block;margin-top:12px">
                            <span>تاريخ الاستحقاق</span>
                            <input
                              type="date"
                              name="due_date"
                              id="quran-goal-due-date"
                              style="width:100%;padding:11px;margin-top:6px"
                            >
                            <div class="quran-date-shortcuts">
                              <button type="button" class="secondary-button quran-goal-due-today">اليوم</button>
                              <button type="button" class="secondary-button quran-goal-due-7">7 أيام</button>
                              <button type="button" class="secondary-button quran-goal-due-30">30 يوم</button>
                            </div>
                          </label>

                          <label style="display:block;margin-top:12px">
                            <span>ملاحظات</span>
                            <textarea
                              name="notes"
                              rows="2"
                              style="width:100%;padding:11px;margin-top:6px;resize:vertical"
                            ></textarea>
                          </label>

                          <button
                            type="submit"
                            class="primary-button"
                            style="margin-top:14px;width:100%"
                          >
                            إضافة الهدف
                          </button>
                        `
                        : `
                          <div style="
                            margin-top:14px;
                            padding:14px;
                            border-radius:12px;
                            background:rgba(0,0,0,.04);
                            font-size:13px;
                          ">
                            أنشئ الخطة التعليمية أولًا، ثم أضف أهدافها.
                          </div>
                        `
                    }
                  </form>

                </div>
              </section>
            `
            : "";

          const learningPlanHtml = `
            <section class="content-card" style="margin-bottom:16px;">
              <div class="section-heading">
                <div>
                  <span class="eyebrow">خطتي التعليمية</span>
                  <h3>
                    ${this.escape(
                      learningPlan?.title || "الخطة التعليمية"
                    )}
                  </h3>
                  <p>
                    ${
                      learningPlan
                        ? this.escape(
                            learningPlan.goal ||
                            "متابعة أهداف الطالب التعليمية."
                          )
                        : "لا توجد خطة تعليمية مضافة لهذا الطالب حاليًا."
                    }
                  </p>
                </div>

                ${
                  learningPlan
                    ? `
                      <span style="
                        padding:6px 10px;
                        border-radius:999px;
                        background:rgba(120,90,160,.10);
                        font-size:12px;
                      ">
                        ${this.escape(
                          planStatus[learningPlan.status] ||
                          learningPlan.status ||
                          "—"
                        )}
                      </span>
                    `
                    : ""
                }
              </div>

              ${
                learningPlan
                  ? `
                    <div class="reports-grid">
                      <article class="report-card">
                        <div class="report-card-icon">🎯</div>
                        <div class="report-card-body">
                          <span class="report-card-label">إنجاز الخطة</span>
                          <strong class="report-card-value">
                            ${Number(learningStats.progress_percent || 0)}%
                          </strong>
                        </div>
                      </article>

                      <article class="report-card">
                        <div class="report-card-icon">✓</div>
                        <div class="report-card-body">
                          <span class="report-card-label">الأهداف المكتملة</span>
                          <strong class="report-card-value">
                            ${Number(learningStats.completed_goals || 0)}
                            /
                            ${Number(learningStats.total_goals || 0)}
                          </strong>
                        </div>
                      </article>

                      <article class="report-card">
                        <div class="report-card-icon">◷</div>
                        <div class="report-card-body">
                          <span class="report-card-label">قيد التنفيذ</span>
                          <strong class="report-card-value">
                            ${Number(learningStats.in_progress_goals || 0)}
                          </strong>
                        </div>
                      </article>

                      <article class="report-card">
                        <div class="report-card-icon">📅</div>
                        <div class="report-card-body">
                          <span class="report-card-label">مدة الخطة</span>
                          <strong class="report-card-value" style="font-size:13px;">
                            ${this.escape(
                              learningPlan.start_date ||
                              "—"
                            )}
                            ${
                              learningPlan.target_end_date
                                ? " → " + this.escape(learningPlan.target_end_date)
                                : ""
                            }
                          </strong>
                        </div>
                      </article>
                    </div>

                    <div style="margin-top:16px;">
                      <div style="
                        display:flex;
                        justify-content:space-between;
                        margin-bottom:7px;
                        font-size:13px;
                      ">
                        <span>التقدم الكلي</span>
                        <strong>
                          ${Number(learningStats.progress_percent || 0)}%
                        </strong>
                      </div>

                      <div style="
                        height:10px;
                        border-radius:999px;
                        background:rgba(0,0,0,.08);
                        overflow:hidden;
                      ">
                        <div style="
                          width:${Math.max(
                            0,
                            Math.min(
                              100,
                              Number(learningStats.progress_percent || 0)
                            )
                          )}%;
                          height:100%;
                          border-radius:999px;
                          background:currentColor;
                          opacity:.75;
                        "></div>
                      </div>
                    </div>

                    ${
                      learningPlan.path_name || learningPlan.level_name
                        ? `
                          <div style="
                            display:flex;
                            flex-wrap:wrap;
                            gap:8px;
                            margin-top:16px;
                          ">
                            ${
                              learningPlan.path_name
                                ? `
                                  <span style="
                                    padding:6px 10px;
                                    border-radius:999px;
                                    background:rgba(0,0,0,.05);
                                    font-size:12px;
                                  ">
                                    المسار:
                                    ${this.escape(learningPlan.path_name)}
                                  </span>
                                `
                                : ""
                            }

                            ${
                              learningPlan.level_name
                                ? `
                                  <span style="
                                    padding:6px 10px;
                                    border-radius:999px;
                                    background:rgba(0,0,0,.05);
                                    font-size:12px;
                                  ">
                                    المستوى:
                                    ${this.escape(learningPlan.level_name)}
                                  </span>
                                `
                                : ""
                            }
                          </div>
                        `
                        : ""
                    }
                  `
                  : `
                    <div class="empty-state" style="margin-top:8px;">
                      <div class="empty-icon">🎯</div>
                      <h4>لا توجد خطة تعليمية بعد</h4>
                      <p>
                        يمكن للإدارة أو المعلم المخول إنشاء خطة تعليمية لهذا الطالب.
                      </p>
                    </div>
                  `
              }

              ${
                learningToday.length
                  ? `
                    <div style="margin-top:18px;">
                      <div class="section-heading">
                        <div>
                          <span class="eyebrow">مطلوب اليوم</span>
                          <h4>أهداف اليوم</h4>
                        </div>
                        <strong>${learningToday.length}</strong>
                      </div>

                      <div style="
                        display:grid;
                        grid-template-columns:repeat(auto-fit,minmax(220px,1fr));
                        gap:12px;
                      ">
                        ${learningToday.map((goal) => `
                          <article style="
                            padding:14px;
                            border-radius:14px;
                            background:rgba(120,90,160,.07);
                          ">
                            <strong>
                              ${this.escape(
                                goal.title ||
                                goalTypes[goal.goal_type] ||
                                "هدف"
                              )}
                            </strong>

                            <div style="
                              margin-top:5px;
                              font-size:12px;
                              opacity:.75;
                            ">
                              ${this.escape(
                                goalTypes[goal.goal_type] ||
                                goal.goal_type ||
                                "هدف"
                              )}
                            </div>

                            <div style="
                              margin-top:10px;
                              font-size:13px;
                            ">
                              الإنجاز ${goalProgress(goal)}%
                            </div>
                          </article>
                        `).join("")}
                      </div>
                    </div>
                  `
                  : ""
              }

              ${
                learningGoals.length
                  ? `
                    <div style="margin-top:18px;">
                      <div class="section-heading">
                        <div>
                          <span class="eyebrow">أهداف الخطة</span>
                          <h4>مسار التعلم</h4>
                        </div>
                      </div>

                      <div style="
                        display:grid;
                        grid-template-columns:repeat(auto-fit,minmax(240px,1fr));
                        gap:12px;
                      ">
                        ${learningGoals.map((goal) => {
                          const p = goalProgress(goal);

                          return `
                            <article style="
                              padding:14px;
                              border:1px solid rgba(0,0,0,.08);
                              border-radius:14px;
                            ">
                              <strong>
                                ${this.escape(
                                  goal.title ||
                                  goalTypes[goal.goal_type] ||
                                  "هدف"
                                )}
                              </strong>

                              <div style="
                                margin-top:5px;
                                font-size:12px;
                                opacity:.75;
                              ">
                                ${this.escape(
                                  goalTypes[goal.goal_type] ||
                                  goal.goal_type ||
                                  "هدف"
                                )}
                              </div>

                              <div style="
                                margin-top:10px;
                                height:8px;
                                border-radius:999px;
                                background:rgba(0,0,0,.08);
                                overflow:hidden;
                              ">
                                <div style="
                                  width:${p}%;
                                  height:100%;
                                  border-radius:999px;
                                  background:currentColor;
                                  opacity:.75;
                                "></div>
                              </div>

                              <div style="
                                margin-top:7px;
                                font-size:12px;
                              ">
                                الإنجاز ${p}%
                              </div>
                            </article>
                          `;
                        }).join("")}
                      </div>
                    </div>
                  `
                  : ""
              }
            </section>
          `;

          let wirdData = null;
          try {
            wirdData = await this.apiGet("/api/wird");
          } catch (_) {
            wirdData = null;
          }

          const weeklyWirds =
            Array.isArray(wirdData?.wirds)
              ? wirdData.wirds
              : [];

          const dailyTasks =
            Array.isArray(wirdData?.tasks)
              ? wirdData.tasks
              : [];

          const wirdHtml = `
            <section class="content-card" style="margin-bottom:16px;">
              <div class="section-heading">
                <div>
                  <span class="eyebrow">الورد</span>
                  <h4>الورد الأسبوعي والمهام اليومية</h4>
                </div>
              </div>

              ${
                weeklyWirds.length
                  ? weeklyWirds.slice(0, 5).map((wird) => `
                      <div style="padding:10px 0;border-bottom:1px solid #ddd;">
                        <strong>
                          ${this.escape(
                            wird.title ||
                            wird.surah_name ||
                            "ورد أسبوعي"
                          )}
                        </strong>

                        ${
                          wird.amount_label
                            ? `<p>${this.escape(wird.amount_label)}</p>`
                            : ""
                        }

                        ${
                          wird.from_ayah &&
                          wird.to_ayah
                            ? `
                              <p>
                                من الآية
                                ${this.escape(String(wird.from_ayah))}
                                إلى
                                ${this.escape(String(wird.to_ayah))}
                              </p>
                            `
                            : ""
                        }
                      </div>
                    `).join("")
                  : `
                    <p>لا يوجد ورد أسبوعي ظاهر لهذا الحساب.</p>
                  `
              }

              ${
                dailyTasks.length
                  ? `
                    <div style="margin-top:16px;">
                      <h5>المهام اليومية</h5>

                      ${dailyTasks.slice(0, 10).map((task) => `
                        <div style="padding:8px 0;">
                          <strong>
                            ${this.escape(task.task_date || "—")}
                          </strong>
                          —
                          ${this.escape(task.task_type || "مهمة")}
                          —
                          ${this.escape(task.status || "pending")}
                        </div>
                      `).join("")}
                    </div>
                  `
                  : ""
              }
            </section>
          `;

          const labels = {
            new_memorization: "حفظ جديد",
            review: "مراجعة",
            memorization_review: "حفظ + مراجعة",
            tamkeen: "تمكين وتثبيت",
            cumulative_recitation: "سرد تراكمي"
          };

          area.innerHTML = `
            ${quranManagementHtml}
            ${learningPlanHtml}

            <section class="content-card" style="margin-top:16px;">
              <div class="section-heading">
                <div>
                  <span class="eyebrow">الأهداف التعليمية</span>
                  <h3>إنجاز أهدافي</h3>
                  <p>
                    سجّل مقدار ما أنجزته، وسيتم تحديث نسبة الإنجاز تلقائيًا.
                  </p>
                </div>

                <strong>
                  ${this.escape(
                    String(learningStats.progress_percent ?? 0)
                  )}%
                </strong>
              </div>

              ${learningGoalsHtml}
            </section>

            ${wirdHtml}

            <div class="reports-grid">
              <article class="report-card">
                <div class="report-card-icon">📖</div>
                <div class="report-card-body">
                  <span class="report-card-label">الطالب</span>
                  <strong class="report-card-value">
                    ${this.escape(student?.full_name || student?.name || `طالب #${id}`)}
                  </strong>
                </div>
              </article>

              <article class="report-card">
                <div class="report-card-icon">📚</div>
                <div class="report-card-body">
                  <span class="report-card-label">الأجزاء المحفوظة</span>
                  <strong class="report-card-value">
                    ${this.escape(String(summary.memorized_juz_count ?? 0))}
                  </strong>
                </div>
              </article>

              <article class="report-card">
                <div class="report-card-icon">⭐</div>
                <div class="report-card-body">
                  <span class="report-card-label">النتيجة التراكمية</span>
                  <strong class="report-card-value">
                    ${this.escape(String(summary.cumulative_score ?? 0))}
                  </strong>
                </div>
              </article>

              <article class="report-card">
                <div class="report-card-icon">📝</div>
                <div class="report-card-body">
                  <span class="report-card-label">سجلات المتابعة</span>
                  <strong class="report-card-value">${rows.length}</strong>
                </div>
              </article>
            </div>

            <div class="section-heading" style="margin-top:24px">
              <div>
                <span class="eyebrow">سجل المتابعة</span>
                <h3>الحفظ والمراجعة والسرد</h3>
              </div>
            </div>

            ${
              rows.length
                ? `
                  <div class="table-wrap">
                    <table class="data-table">
                      <thead>
                        <tr>
                          <th>النشاط</th>
                          <th>السورة</th>
                          <th>الآيات</th>
                          <th>المقدار</th>
                          <th>الجودة</th>
                          <th>التاريخ</th>
                        </tr>
                      </thead>
                      <tbody>
                        ${rows.map((row) => `
                          <tr>
                            <td>${this.escape(labels[row.activity_type] || row.activity_type || "—")}</td>
                            <td>${this.escape(row.surah_name || "—")}</td>
                            <td>${this.escape(
                              row.from_ayah || row.to_ayah
                                ? `${row.from_ayah || "—"} → ${row.to_ayah || "—"}`
                                : "—"
                            )}</td>
                            <td>${this.escape(
                              row.amount_label || String(row.amount_value ?? "—")
                            )}</td>
                            <td>${this.escape(
                              row.quality_score == null ? "—" : `${row.quality_score}%`
                            )}</td>
                            <td>${this.escape(row.recorded_at || "—")}</td>
                          </tr>
                        `).join("")}
                      </tbody>
                    </table>
                  </div>
                `
                : `
                  <div class="empty-state">
                    <div class="empty-icon">✦</div>
                    <h3>لا توجد متابعة مسجلة</h3>
                    <p>لم يُسجل للطالب نشاط قرآني حتى الآن.</p>
                  </div>
                `
            }
          `;
        } catch (error) {
          area.innerHTML = `
            <div class="empty-state premium-empty">
              <div class="empty-icon">!</div>
              <h3>تعذر تحميل بيانات الطالب</h3>
              <p>${this.escape(error?.message || "حدث خطأ غير متوقع")}</p>
              <button class="secondary-button" id="quran-retry" type="button">
                إعادة المحاولة
              </button>
            </div>
          `;
          area.querySelector("#quran-retry")?.addEventListener(
            "click",
            loadStudent
          );
        }

        const bindQuranManagementForms = () => {
          if (!canManageQuran) return;

          const formatQuranDate = (date) => {
            const year = date.getFullYear();
            const month = String(date.getMonth() + 1).padStart(2, "0");
            const day = String(date.getDate()).padStart(2, "0");

            return `${year}-${month}-${day}`;
          };

          const quranAddDays = (date, days) => {
            const result = new Date(date);
            result.setDate(result.getDate() + days);
            return result;
          };

          const quranAddMonths = (date, months) => {
            const result = new Date(date);
            result.setMonth(result.getMonth() + months);
            return result;
          };

          const startDateInput =
            content.querySelector("#quran-plan-start-date");

          const endDateInput =
            content.querySelector("#quran-plan-end-date");

          const goalDueInput =
            content.querySelector("#quran-goal-due-date");

          const syncEndDate = () => {
            if (!startDateInput || !endDateInput) return;

            endDateInput.min = startDateInput.value || "";

            if (
              startDateInput.value &&
              endDateInput.value &&
              endDateInput.value < startDateInput.value
            ) {
              endDateInput.value = startDateInput.value;
            }
          };

          startDateInput?.addEventListener("change", syncEndDate);

          content
            .querySelector(".quran-date-start-today")
            ?.addEventListener("click", () => {
              if (!startDateInput) return;

              startDateInput.value = formatQuranDate(new Date());
              syncEndDate();
            });

          content
            .querySelector(".quran-date-end-30")
            ?.addEventListener("click", () => {
              if (!endDateInput) return;

              const base = startDateInput?.value
                ? new Date(`${startDateInput.value}T12:00:00`)
                : new Date();

              endDateInput.value =
                formatQuranDate(quranAddDays(base, 30));

              syncEndDate();
            });

          content
            .querySelector(".quran-date-end-90")
            ?.addEventListener("click", () => {
              if (!endDateInput) return;

              const base = startDateInput?.value
                ? new Date(`${startDateInput.value}T12:00:00`)
                : new Date();

              endDateInput.value =
                formatQuranDate(quranAddMonths(base, 3));

              syncEndDate();
            });

          content
            .querySelector(".quran-date-end-year")
            ?.addEventListener("click", () => {
              if (!endDateInput) return;

              const base = startDateInput?.value
                ? new Date(`${startDateInput.value}T12:00:00`)
                : new Date();

              endDateInput.value = formatQuranDate(
                new Date(base.getFullYear(), 11, 31)
              );

              syncEndDate();
            });

          content
            .querySelector(".quran-goal-due-today")
            ?.addEventListener("click", () => {
              if (!goalDueInput) return;

              goalDueInput.value =
                formatQuranDate(new Date());
            });

          content
            .querySelector(".quran-goal-due-7")
            ?.addEventListener("click", () => {
              if (!goalDueInput) return;

              goalDueInput.value =
                formatQuranDate(
                  quranAddDays(new Date(), 7)
                );
            });

          content
            .querySelector(".quran-goal-due-30")
            ?.addEventListener("click", () => {
              if (!goalDueInput) return;

              goalDueInput.value =
                formatQuranDate(
                  quranAddDays(new Date(), 30)
                );
            });

          syncEndDate();

          const formNumber = (value) => {
            const text = String(value ?? "").trim();

            if (!text) return null;

            const number = Number(text);

            return Number.isFinite(number)
              ? number
              : null;
          };

          const setBusy = (button, busyText) => {
            if (!button) return () => {};

            const originalText = button.textContent;

            button.disabled = true;
            button.textContent = busyText;

            return () => {
              button.disabled = false;
              button.textContent = originalText;
            };
          };

          // إنشاء خطة تعليمية
          const planForm =
            area.querySelector("#quran-create-plan-form");

          planForm?.addEventListener(
            "submit",
            async (event) => {
              event.preventDefault();

              const form = event.currentTarget;
              const button =
                form.querySelector('button[type="submit"]');

              const fd = new FormData(form);
              const studentId = Number(select.value);

              if (
                !Number.isFinite(studentId) ||
                studentId <= 0
              ) {
                alert("اختر الطالب أولًا.");
                return;
              }

              const title =
                String(fd.get("title") || "").trim();

              const startDate =
                String(fd.get("start_date") || "").trim();

              if (!title || !startDate) {
                alert("أدخل عنوان الخطة وتاريخ البداية.");
                return;
              }

              const restore =
                setBusy(button, "جارٍ إنشاء الخطة...");

              try {
                const result =
                  await this.apiPost(
                    "/api/learning-plan",
                    {
                      action: "create_plan",
                      student_id: studentId,
                      title,
                      goal:
                        String(fd.get("goal") || "").trim(),
                      start_date: startDate,
                      target_end_date:
                        String(
                          fd.get("target_end_date") || ""
                        ).trim() || null,
                      status:
                        String(
                          fd.get("status") || "active"
                        ).trim()
                    }
                  );

                if (!result?.success) {
                  throw new Error(
                    result?.error ||
                    result?.message ||
                    "تعذر إنشاء الخطة."
                  );
                }

                await loadStudent();
              } catch (error) {
                alert(
                  error?.message ||
                  "تعذر إنشاء الخطة."
                );

                restore();
              }
            }
          );

          // إضافة هدف للخطة
          const goalForm =
            area.querySelector("#quran-create-goal-form");

          goalForm?.addEventListener(
            "submit",
            async (event) => {
              event.preventDefault();

              if (!learningPlan?.id) {
                alert("أنشئ الخطة التعليمية أولًا.");
                return;
              }

              const form = event.currentTarget;
              const button =
                form.querySelector('button[type="submit"]');

              const fd = new FormData(form);

              const title =
                String(fd.get("title") || "").trim();

              const goalType =
                String(
                  fd.get("goal_type") || ""
                ).trim();

              if (!title || !goalType) {
                alert("أدخل نوع الهدف وعنوانه.");
                return;
              }

              const restore =
                setBusy(button, "جارٍ إضافة الهدف...");

              try {
                const result =
                  await this.apiPost(
                    "/api/learning-plan",
                    {
                      action: "create_goal",
                      plan_id:
                        Number(learningPlan.id),
                      goal_type: goalType,
                      title,
                      target_value:
                        String(
                          fd.get("target_value") || ""
                        ).trim() || null,
                      target_unit:
                        String(
                          fd.get("target_unit") || ""
                        ).trim(),
                      due_date:
                        String(
                          fd.get("due_date") || ""
                        ).trim() || null,
                      notes:
                        String(
                          fd.get("notes") || ""
                        ).trim()
                    }
                  );

                if (!result?.success) {
                  throw new Error(
                    result?.error ||
                    result?.message ||
                    "تعذر إضافة الهدف."
                  );
                }

                await loadStudent();
              } catch (error) {
                alert(
                  error?.message ||
                  "تعذر إضافة الهدف."
                );

                restore();
              }
            }
          );

          // تسجيل متابعة قرآنية
          const progressForm =
            area.querySelector(
              "#quran-record-progress-form"
            );

          progressForm?.addEventListener(
            "submit",
            async (event) => {
              event.preventDefault();

              const form = event.currentTarget;
              const button =
                form.querySelector('button[type="submit"]');

              const fd = new FormData(form);

              const studentId =
                Number(select.value);

              const activityType =
                String(
                  fd.get("activity_type") || ""
                ).trim();

              const surahNumber =
                formNumber(fd.get("surah_number"));

              if (
                !Number.isFinite(studentId) ||
                studentId <= 0
              ) {
                alert("اختر الطالب أولًا.");
                return;
              }

              if (
                !activityType ||
                !Number.isFinite(surahNumber) ||
                surahNumber < 1 ||
                surahNumber > 114
              ) {
                alert(
                  "أدخل نوع النشاط ورقم السورة بشكل صحيح."
                );
                return;
              }

              const fromAyah =
                formNumber(fd.get("from_ayah"));

              const toAyah =
                formNumber(fd.get("to_ayah"));

              if (
                fromAyah !== null &&
                toAyah !== null &&
                toAyah < fromAyah
              ) {
                alert(
                  "الآية الأخيرة لا يمكن أن تسبق الآية الأولى."
                );
                return;
              }

              const qualityScore =
                formNumber(
                  fd.get("quality_score")
                );

              if (
                qualityScore !== null &&
                (
                  qualityScore < 0 ||
                  qualityScore > 100
                )
              ) {
                alert(
                  "درجة الجودة يجب أن تكون بين 0 و100."
                );
                return;
              }

              const restore =
                setBusy(
                  button,
                  "جارٍ تسجيل المتابعة..."
                );

              try {
                const result =
                  await this.apiPost(
                    "/api/quran-progress",
                    {
                      student_id: studentId,
                      activity_type: activityType,
                      surah_number: surahNumber,
                      surah_name:
                        String(
                          fd.get("surah_name") || ""
                        ).trim() || null,
                      from_ayah: fromAyah,
                      to_ayah: toAyah,
                      amount_label:
                        String(
                          fd.get("amount_label") || ""
                        ).trim() || null,
                      quality_score: qualityScore,
                      teacher_note:
                        String(
                          fd.get("teacher_note") || ""
                        ).trim() || null
                    }
                  );

                if (!result?.success) {
                  throw new Error(
                    result?.error ||
                    result?.message ||
                    "تعذر تسجيل المتابعة."
                  );
                }

                await loadStudent();
              } catch (error) {
                alert(
                  error?.message ||
                  "تعذر تسجيل المتابعة القرآنية."
                );

                restore();
              }
            }
          );
        };

        bindQuranManagementForms();

        area
          .querySelectorAll("[data-learning-goal-save]")
          .forEach((button) => {
            button.addEventListener("click", async () => {
              const goalId = Number(
                button.getAttribute("data-learning-goal-save")
              );

              const input = area.querySelector(
                `[data-learning-goal-progress="${goalId}"]`
              );

              const progressValue = Number(input?.value);

              if (
                !Number.isFinite(progressValue) ||
                progressValue < 0
              ) {
                alert("أدخل قيمة إنجاز صحيحة.");
                return;
              }

              const originalText = button.textContent;

              button.disabled = true;
              button.textContent = "جارٍ الحفظ...";

              try {
                const result = await this.apiPost(
                  "/api/learning-plan",
                  {
                    action: "update_goal_progress",
                    goal_id: goalId,
                    progress_value: progressValue
                  }
                );

                if (!result?.success) {
                  throw new Error(
                    result?.error ||
                    result?.message ||
                    "تعذر حفظ الإنجاز."
                  );
                }

                await loadStudent();
              } catch (error) {
                alert(
                  error?.message ||
                  "تعذر حفظ إنجاز الهدف."
                );

                button.disabled = false;
                button.textContent = originalText;
              }
            });
          });

        area
          .querySelectorAll("[data-learning-goal-complete]")
          .forEach((button) => {
            button.addEventListener("click", async () => {
              const goalId = Number(
                button.getAttribute("data-learning-goal-complete")
              );

              if (!Number.isFinite(goalId) || goalId <= 0) {
                return;
              }

              const originalText = button.textContent;

              button.disabled = true;
              button.textContent = "جارٍ الإكمال...";

              try {
                const result = await this.apiPost(
                  "/api/learning-plan",
                  {
                    action: "complete_goal",
                    goal_id: goalId
                  }
                );

                if (!result?.success) {
                  throw new Error(
                    result?.error ||
                    result?.message ||
                    "تعذر إكمال الهدف."
                  );
                }

                await loadStudent();
              } catch (error) {
                alert(
                  error?.message ||
                  "تعذر إكمال الهدف."
                );

                button.disabled = false;
                button.textContent = originalText;
              }
            });
          });
      };

      select.addEventListener("change", loadStudent);

      if (isStudent) {
        await loadStudent();
      } else if (active.length === 1) {
        select.value = String(active[0].id);
        await loadStudent();
      } else {
        area.innerHTML = `
          <div class="empty-state">
            <div class="empty-icon">☾</div>
            <h3>اختر طالبًا</h3>
            <p>اختر الطالب لعرض الحفظ والمراجعة والورد والخطة التعليمية.</p>
          </div>
        `;
      }

      content.querySelector("#quran-refresh")?.addEventListener(
        "click",
        () => this.renderQuranModule(title)
      );

      if (!active.length) {
        area.innerHTML = `
          <div class="empty-state">
            <div class="empty-icon">☾</div>
            <h3>لا يوجد طلاب نشطون</h3>
            <p>أضف طالبًا أولًا ثم ارجع إلى القرآن والورد.</p>
          </div>
        `;
      }

    } catch (error) {
      area.innerHTML = `
        <div class="empty-state premium-empty">
          <div class="empty-icon">!</div>
          <h3>تعذر تحميل الطلاب</h3>
          <p>${this.escape(error?.message || "حدث خطأ غير متوقع")}</p>
        </div>
      `;
    }
  }

  async renderFinanceModule() {
    const content = this.root.querySelector("#module-live-content");
    if (!content) return;

    let data;

    try {
      data = await this.apiGet("/api/finance");
    } catch (error) {
      content.innerHTML = `<div class="empty-state"><h3>تعذر تحميل البيانات المالية</h3><p>${this.escape(
        error?.message || ""
      )}</p></div>`;
      return;
    }

    const summary = data?.summary || {};
    const expenses = data?.expenses || [];
    const payments = data?.recent_payments || [];
    const today = new Date().toISOString().slice(0, 10);

    const period = this._financePeriod || "month";
    const periodDate = this._financeDate || "";
    const csvUrl = `/api/finance?period=${encodeURIComponent(period)}${
      periodDate ? `&date=${encodeURIComponent(periodDate)}` : ""
    }&format=csv`;
    const report = await this.apiGet(
      `/api/finance?period=${encodeURIComponent(period)}${
        periodDate ? `&date=${encodeURIComponent(periodDate)}` : ""
      }`
    )
      .then((result) => result?.report || null)
      .catch(() => null);

    const money = (value) =>
      new Intl.NumberFormat("ar-EG", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      }).format(Number(value || 0));

    const cards = [
      ["إيرادات الشهر", summary.payments_this_month, "💰"],
      ["إيرادات إجمالية", summary.payments_total, "📈"],
      ["مصروفات الشهر", summary.expenses_this_month, "🧾"],
      ["الصافي هذا الشهر", summary.net_this_month, "📊"],
    ];

    content.innerHTML = `
      <div class="reports-grid">
        ${cards
          .map(
            ([label, value, icon]) => `
          <article class="report-card">
            <div class="report-card-icon">${icon}</div>
            <div class="report-card-body">
              <span class="report-card-label">${this.escape(label)}</span>
              <strong class="report-card-value">${this.escape(money(value))} ج.م</strong>
            </div>
          </article>`
          )
          .join("")}
      </div>

      <section class="content-card" style="margin-top:18px;">
        <div class="section-heading">
          <div>
            <span class="eyebrow">تقرير تفصيلي</span>
            <h3>الإيراد والمصروف حسب الفترة</h3>
            <small>${this.escape(report?.range?.start || "")} — ${this.escape(report?.range?.end || "")}</small>
          </div>
          <a class="secondary-button" href="${this.escape(csvUrl)}" download>تصدير CSV</a>
        </div>

        <div class="section-actions" style="margin-top:12px;">
          <select id="finance-period">
            <option value="day" ${period === "day" ? "selected" : ""}>يومي</option>
            <option value="month" ${period === "month" ? "selected" : ""}>شهري</option>
            <option value="year" ${period === "year" ? "selected" : ""}>سنوي</option>
          </select>
          <input id="finance-date" type="date" value="${this.escape(periodDate || today)}">
          <button class="primary-button" id="finance-apply" type="button">عرض</button>
        </div>

        ${
          report
            ? `
            <div class="reports-grid" style="margin-top:14px;">
              <article class="report-card"><div class="report-card-icon">📥</div><div class="report-card-body"><span class="report-card-label">إجمالي الإيراد</span><strong class="report-card-value">${this.escape(money(report.totals.income))} ج.م</strong></div></article>
              <article class="report-card"><div class="report-card-icon">📤</div><div class="report-card-body"><span class="report-card-label">إجمالي المصروف</span><strong class="report-card-value">${this.escape(money(report.totals.expenses))} ج.م</strong></div></article>
              <article class="report-card"><div class="report-card-icon">📊</div><div class="report-card-body"><span class="report-card-label">الصافي</span><strong class="report-card-value">${this.escape(money(report.totals.net))} ج.م</strong></div></article>
            </div>

            <h4 style="margin-top:16px;">مدفوعات كل طالبة</h4>
            ${report.by_student.length
              ? `<div class="dash-list">${report.by_student.map((row) => `<div class="dash-row"><div><strong>${this.escape(row.student_name)}</strong><small>${row.payments_count} دفعة</small></div><span class="status-pill">${this.escape(money(row.total))} ج.م</span></div>`).join("")}</div>`
              : `<p class="muted">لا توجد مدفوعات في هذه الفترة.</p>`}

            <h4 style="margin-top:16px;">إيراد مقابل مصروف (حسب اليوم)</h4>
            ${report.by_day.length
              ? `<div style="overflow-x:auto;"><table class="data-table" style="width:100%;"><thead><tr><th>اليوم</th><th>الإيراد</th><th>المصروف</th><th>الصافي</th></tr></thead><tbody>${report.by_day.map((row) => `<tr><td>${this.escape(row.day)}</td><td>${this.escape(money(row.income))}</td><td>${this.escape(money(row.expense))}</td><td>${this.escape(money(row.income - row.expense))}</td></tr>`).join("")}</tbody></table></div>`
              : `<p class="muted">لا حركة مالية في هذه الفترة.</p>`}
          `
            : `<div class="empty-state"><h3>تعذر تحميل التقرير</h3></div>`
        }
      </section>

      <section class="content-card" style="margin-top:18px;">
        <div class="section-heading">
          <div>
            <span class="eyebrow">المصروفات</span>
            <h3>تسجيل مصروف</h3>
          </div>
        </div>

        <form id="expense-form" class="stack-form">
          <label>البيان
            <input name="title" type="text" required minlength="3" placeholder="مثال: مواد تعليمية">
          </label>
          <label>التصنيف
            <select name="category">
              <option value="salaries">مرتبات ومكافآت</option>
              <option value="materials">مواد تعليمية</option>
              <option value="operations">تشغيل</option>
              <option value="marketing">تسويق</option>
              <option value="other">أخرى</option>
            </select>
          </label>
          <label>المبلغ (ج.م)
            <input name="amount" type="number" min="0.01" step="0.01" required>
          </label>
          <label>التاريخ
            <input name="expense_date" type="date" value="${today}" required>
          </label>
          <label>ملاحظات
            <input name="notes" type="text">
          </label>
          <button class="primary-button" type="submit">تسجيل المصروف</button>
        </form>

        <div id="expense-message" role="status"></div>
      </section>

      <section class="content-card" style="margin-top:18px;">
        <div class="section-heading">
          <div>
            <span class="eyebrow">السجل</span>
            <h3>المصروفات المسجلة</h3>
          </div>
        </div>

        ${expenses.length
          ? `<div class="dash-list">${expenses
              .map(
                (row) => `
            <div class="dash-row">
              <div>
                <strong>${this.escape(row.title)}</strong>
                <small>${this.escape(row.expense_date || "")} · ${this.escape(
                  row.created_by_name || "—"
                )}</small>
              </div>
              <span class="status-pill">${this.escape(money(row.amount))} ج.م</span>
            </div>`
              )
              .join("")}</div>`
          : `<div class="empty-state"><h3>لا توجد مصروفات مسجلة بعد</h3></div>`}
      </section>

      <section class="content-card" style="margin-top:18px;">
        <div class="section-heading">
          <div>
            <span class="eyebrow">الإيرادات</span>
            <h3>أحدث المدفوعات</h3>
          </div>
        </div>

        ${payments.length
          ? `<div class="dash-list">${payments
              .map(
                (row) => `
            <div class="dash-row">
              <div>
                <strong>${this.escape(row.student_name || "—")}</strong>
                <small>${this.escape(row.paid_at || "")}</small>
              </div>
              <span class="status-pill">${this.escape(money(row.amount))} ج.م</span>
            </div>`
              )
              .join("")}</div>`
          : `<div class="empty-state"><h3>لا توجد مدفوعات بعد</h3></div>`}
      </section>
    `;

    content.querySelector("#finance-apply")?.addEventListener("click", () => {
      this._financePeriod = content.querySelector("#finance-period")?.value || "month";
      this._financeDate = content.querySelector("#finance-date")?.value || "";
      this.renderFinanceModule();
    });

    const form = content.querySelector("#expense-form");
    const message = content.querySelector("#expense-message");

    form?.addEventListener("submit", async (event) => {
      event.preventDefault();

      const payload = Object.fromEntries(
        new FormData(form).entries()
      );

      if (message) message.textContent = "جاري الحفظ...";

      try {
        const response = await fetch("/api/finance", {
          method: "POST",
          credentials: "include",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
          },
          body: JSON.stringify(payload),
        });

        const result = await response.json().catch(() => ({}));

        if (!response.ok) {
          throw new Error(result?.message || result?.error || "تعذر الحفظ");
        }

        await this.renderFinanceModule();
      } catch (error) {
        if (message) {
          message.textContent = error?.message || "تعذر حفظ المصروف.";
        }
      }
    });
  }

  async renderAuditModule() {
    const content = this.root.querySelector("#module-live-content");
    if (!content) return;

    let data;

    try {
      data = await this.apiGet("/api/audit-logs?limit=100");
    } catch (error) {
      content.innerHTML = `<div class="empty-state"><h3>تعذر تحميل سجل العمليات</h3><p>${this.escape(
        error?.message || ""
      )}</p></div>`;
      return;
    }

    const rows = data?.data || [];

    const labels = {
      login: "تسجيل دخول",
      logout: "تسجيل خروج",
      password_changed: "تغيير كلمة مرور",
      admission_accepted: "قبول طلب التحاق",
      admission_decided: "قرار على طلب التحاق",
      expense_created: "تسجيل مصروف",
      "user.roles_updated": "تعديل أدوار مستخدمة",
      "settings.update": "تعديل إعداد",
      "settings.create": "إنشاء إعداد",
      "notifications.jobs_run": "تشغيل التذكيرات",
    };
    const pretty = (value) => {
      if (!value) return "";
      try { return JSON.stringify(typeof value === "string" ? JSON.parse(value) : value, null, 2); }
      catch { return String(value); }
    };

    content.innerHTML = `
      <section class="content-card">
        <div class="section-heading">
          <div>
            <span class="eyebrow">سجل العمليات</span>
            <h3>سجل العمليات الإدارية</h3>
            <p>من نفّذ العملية، البيانات المتأثرة، القيم السابقة والجديدة، وحالة العملية.</p>
          </div>
          <a class="secondary-button" href="/api/audit-logs?format=csv" target="_blank" rel="noopener">تصدير CSV</a>
        </div>
        <form id="audit-filter-form" class="fc-form" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;align-items:end;margin-bottom:14px;">
          <label>الإجراء<input id="audit-filter-action" placeholder="مثال: settings"></label>
          <label>النوع<input id="audit-filter-entity" placeholder="user / settings"></label>
          <label>الحالة<select id="audit-filter-status"><option value="">الكل</option><option value="success">نجحت</option><option value="failed">فشلت</option></select></label>
          <label>بحث<input id="audit-filter-search" placeholder="اسم أو تفاصيل"></label>
          <label>من<input id="audit-filter-from" type="date"></label>
          <label>إلى<input id="audit-filter-to" type="date"></label>
          <button class="primary-button" type="submit">تصفية</button>
        </form>

        ${rows.length
          ? `<div class="dash-list">${rows
              .map(
                (row) => `
            <div class="audit-row">
              <div class="audit-row-head">
                <div>
                  <strong>${this.escape(labels[row.action] || row.action)}</strong>
                  <small>${this.escape(row.user_name || "—")} · ${this.escape(row.created_at || "")}${row.entity_type ? " · " + this.escape(row.entity_type) + (row.entity_id ? " #" + this.escape(String(row.entity_id)) : "") : ""}</small>
                </div>
                <div style="display:flex;gap:6px;flex-wrap:wrap;"><span class="status-pill ${row.status === "failed" ? "danger" : "gold"}">${row.status === "failed" ? "فشلت" : "نجحت"}</span><span class="status-pill">#${this.escape(String(row.id))}</span></div>
              </div>
              ${(row.old_values || row.new_values || row.details) ? `<details class="audit-details"><summary>التفاصيل والقيم</summary>${row.old_values ? `<div><span>القيم السابقة</span><pre>${this.escape(pretty(row.old_values))}</pre></div>` : ""}${row.new_values ? `<div><span>القيم الجديدة</span><pre>${this.escape(pretty(row.new_values))}</pre></div>` : ""}${row.details ? `<div><span>تفاصيل العملية</span><pre>${this.escape(pretty(row.details))}</pre></div>` : ""}</details>` : ""}
            </div>`
              )
              .join("")}</div>`
          : `<div class="empty-state"><h3>لا توجد عمليات مسجلة بعد</h3></div>`}
      </section>
    `;
    content.querySelector("#audit-filter-form")?.addEventListener("submit", async (event) => {
      event.preventDefault();
      const params = new URLSearchParams({ limit: "150" });
      const add = (key, id) => { const value = content.querySelector(id)?.value?.trim(); if (value) params.set(key, value); };
      add("action", "#audit-filter-action");
      add("entity_type", "#audit-filter-entity");
      add("status", "#audit-filter-status");
      add("search", "#audit-filter-search");
      add("from", "#audit-filter-from");
      add("to", "#audit-filter-to");
      try {
        data = await this.apiGet(`/api/audit-logs?${params.toString()}`);
      } catch (error) {
        content.innerHTML = `<div class="empty-state"><h3>تعذر تصفية السجل</h3><p>${this.escape(error?.message || "")}</p></div>`;
        return;
      }
      const filtered = data?.data || [];
      const list = content.querySelector(".dash-list") || content.querySelector("section");
      if (list && filtered.length) {
        list.outerHTML = `<div class="dash-list">${filtered.map((row) => `<div class="audit-row"><div class="audit-row-head"><div><strong>${this.escape(labels[row.action] || row.action)}</strong><small>${this.escape(row.user_name || "—")} · ${this.escape(row.created_at || "")}${row.entity_type ? " · " + this.escape(row.entity_type) : ""}</small></div><div style="display:flex;gap:6px;"><span class="status-pill ${row.status === "failed" ? "danger" : "gold"}">${row.status === "failed" ? "فشلت" : "نجحت"}</span></div></div>${(row.old_values || row.new_values || row.details) ? `<details class="audit-details"><summary>التفاصيل والقيم</summary>${row.old_values ? `<div><span>القيم السابقة</span><pre>${this.escape(pretty(row.old_values))}</pre></div>` : ""}${row.new_values ? `<div><span>القيم الجديدة</span><pre>${this.escape(pretty(row.new_values))}</pre></div>` : ""}${row.details ? `<div><span>تفاصيل العملية</span><pre>${this.escape(pretty(row.details))}</pre></div>` : ""}</details>` : ""}</div>`).join("")}</div>`;
      } else if (list) {
        const empty = document.createElement("div");
        empty.className = "empty-state";
        empty.innerHTML = `<h3>لا توجد نتائج مطابقة</h3>`;
        list.replaceWith(empty);
      }
    });
  }

  async renderReportsModule(title, endpoint) {
    const data = await this.apiGet(endpoint);

    const counts = data?.counts || {};
    const financial = data?.financial || {};

    const content = this.root.querySelector("#module-live-content");
    if (!content) return;

    const cards = [
      ["الطلاب النشطون", counts.students ?? 0, "👨‍🎓"],
      ["المعلمون النشطون", counts.teachers ?? 0, "👩‍🏫"],
      ["الحلقات النشطة", counts.circles ?? 0, "📚"],
      ["جلسات اليوم", counts.today ?? 0, "🗓️"],
      ["طلبات الالتحاق", counts.pending_enrollments ?? 0, "📝"],
      ["قائمة الانتظار", counts.waitlisted ?? 0, "⏳"],
      ["الاشتراكات النشطة", counts.active_subscriptions ?? 0, "✅"],
      ["التجريبية", counts.trial_subscriptions ?? 0, "🧪"],
      ["غياب اليوم", counts.absent_today ?? 0, "❌"],
      ["اعتذارات اليوم", counts.excused_today ?? 0, "📩"],
      ["تأخير اليوم", counts.late_today ?? 0, "⏰"],
      ["الغرامات المعلقة", counts.pending_fines ?? 0, "⚠️"],
      ["الحلقات المكتملة", counts.full_circles ?? 0, "🔒"],
      ["الاشتراكات المنتهية", counts.expired_subscriptions ?? 0, "⌛"]
    ];

    const money = (value) => {
      const amount = Number(value || 0);
      return new Intl.NumberFormat("ar-EG", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2
      }).format(amount);
    };

    content.innerHTML = `
      <div class="reports-grid">
        ${cards.map(([label, value, icon]) => `
          <article class="report-card">
            <div class="report-card-icon">${icon}</div>
            <div class="report-card-body">
              <span class="report-card-label">${this.escape(label)}</span>
              <strong class="report-card-value">${this.escape(String(value))}</strong>
            </div>
          </article>
        `).join("")}
      </div>

      <section class="report-financial-section">
        <div class="section-heading">
          <div>
            <span class="eyebrow">المالية</span>
            <h3>ملخص مالي</h3>
          </div>
        </div>

        <div class="reports-grid reports-financial-grid">
          <article class="report-card">
            <div class="report-card-icon">💳</div>
            <div class="report-card-body">
              <span class="report-card-label">مدفوعات اليوم</span>
              <strong class="report-card-value">${this.escape(money(financial.payments_today))}</strong>
            </div>
          </article>

          <article class="report-card">
            <div class="report-card-icon">📊</div>
            <div class="report-card-body">
              <span class="report-card-label">مدفوعات الشهر</span>
              <strong class="report-card-value">${this.escape(money(financial.payments_this_month))}</strong>
            </div>
          </article>

          <article class="report-card">
            <div class="report-card-icon">⚠️</div>
            <div class="report-card-body">
              <span class="report-card-label">قيمة الغرامات المعلقة</span>
              <strong class="report-card-value">${this.escape(money(financial.pending_fines_amount))}</strong>
            </div>
          </article>
        </div>
      </section>

      <div class="report-footer">
        <span>تاريخ التقرير</span>
        <strong>${this.escape(data?.today || "—")}</strong>
      </div>
    `;
  }

  async apiGet(url) {
    const response = await fetch(url, {
      credentials: "include",
      headers: {
        Accept: "application/json"
      }
    });

    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
      throw new Error(
        data?.error ||
        data?.message ||
        `HTTP ${response.status}`
      );
    }

    return data;
  }

  async apiPost(url, body = {}) {
    const response = await fetch(url, {
      method: "POST",
      credentials: "include",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json"
      },
      body: JSON.stringify(body)
    });

    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
      throw new Error(
        data?.error ||
        data?.message ||
        `HTTP ${response.status}`
      );
    }

    return data;
  }

  async apiPatch(url, body = {}) {
    const response = await fetch(url, {
      method: "PATCH",
      credentials: "include",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json"
      },
      body: JSON.stringify(body)
    });

    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
      throw new Error(
        data?.error ||
        data?.message ||
        `HTTP ${response.status}`
      );
    }

    return data;
  }

  async refreshNotificationCount() {
    const badge = this.root.querySelector("#notification-count-badge");
    if (!badge) return;

    try {
      const data = await this.apiGet("/api/notifications?limit=1&unread=1");
      const count = Number(data?.unread_count || 0);

      if (count > 0) {
        badge.textContent = count > 99 ? "99+" : String(count);
        badge.hidden = false;
      } else {
        badge.textContent = "0";
        badge.hidden = true;
      }
    } catch {
      badge.hidden = true;
    }
  }

  async renderPaymentsModule(title) {
    const content = this.root.querySelector("#module-live-content");
    if (!content) return;

    content.innerHTML = [
      "<div class=\"section-heading\">",
      "<div>",
      "<span class=\"eyebrow\">المركز المالي</span>",
      "<h3>" + this.escape(title) + "</h3>",
      "<p>المدفوعات والاشتراكات وكفالة مقاعد الطلاب داخل أكاديمية الأوَّابين.</p>",
      "</div>",
      "<div class=\"hero-actions\">",
      "<button class=\"secondary-button\" id=\"finance-refresh\" type=\"button\">تحديث</button>",
      "<button class=\"primary-button\" id=\"sponsorship-create\" type=\"button\">إنشاء كفالة</button>",
      "</div>",
      "</div>",

      "<div class=\"reports-grid\">",
      "<article class=\"report-card\"><div class=\"report-card-icon\">🤲</div><div class=\"report-card-body\"><span class=\"report-card-label\">عدد الكفالات</span><strong class=\"report-card-value\" id=\"sp-count\">—</strong></div></article>",
      "<article class=\"report-card\"><div class=\"report-card-icon\">💰</div><div class=\"report-card-body\"><span class=\"report-card-label\">المبلغ المموّل</span><strong class=\"report-card-value\" id=\"sp-funded\">—</strong></div></article>",
      "<article class=\"report-card\"><div class=\"report-card-icon\">📌</div><div class=\"report-card-body\"><span class=\"report-card-label\">المبلغ المخصص</span><strong class=\"report-card-value\" id=\"sp-allocated\">—</strong></div></article>",
      "<article class=\"report-card\"><div class=\"report-card-icon\">🌱</div><div class=\"report-card-body\"><span class=\"report-card-label\">المبلغ المتبقي</span><strong class=\"report-card-value\" id=\"sp-remaining\">—</strong></div></article>",
      "</div>",

      "<div id=\"sponsorship-modal\"></div>",

      "<section class=\"content-card\" style=\"margin-top:18px;\">",
      "<div class=\"section-heading\">",
      "<div>",
      "<span class=\"eyebrow\">كفالة الطلاب</span>",
      "<h3>الكفالات</h3>",
      "<p>عرض الكفالات المسجلة ومتابعة الرصيد والتخصيص.</p>",
      "</div>",
      "</div>",
      "<div id=\"sponsorship-list\"><div class=\"loading-state\"><div class=\"loading-spinner\"></div><h3>جاري تحميل الكفالات...</h3></div></div>",
      "</section>"
    ].join("");

    const money = (value) => new Intl.NumberFormat("ar-EG", {
      style: "currency",
      currency: "EGP",
      maximumFractionDigits: 2
    }).format(Number(value || 0));

    const modal = this.root.querySelector("#sponsorship-modal");

    const closeModal = () => {
      if (modal) modal.innerHTML = "";
    };

    const load = async () => {
      const list = this.root.querySelector("#sponsorship-list");
      if (!list) return;

      list.innerHTML =
        "<div class=\"loading-state\"><div class=\"loading-spinner\"></div><h3>جاري تحميل الكفالات...</h3></div>";

      try {
        const result = await this.apiGet("/api/sponsorships");
        const items = Array.isArray(result?.data) ? result.data : [];

        let funded = 0;
        let allocated = 0;
        let remaining = 0;

        for (const item of items) {
          funded += Number(item.funded_amount || 0);
          allocated += Number(item.allocated_amount || 0);
          remaining += Math.max(
            0,
            Number(
              item.available_amount ??
              (Number(item.funded_amount || 0) -
               Number(item.allocated_amount || 0))
            )
          );
        }

        const count = this.root.querySelector("#sp-count");
        const fundedEl = this.root.querySelector("#sp-funded");
        const allocatedEl = this.root.querySelector("#sp-allocated");
        const remainingEl = this.root.querySelector("#sp-remaining");

        if (count) count.textContent = String(items.length);
        if (fundedEl) fundedEl.textContent = money(funded);
        if (allocatedEl) allocatedEl.textContent = money(allocated);
        if (remainingEl) remainingEl.textContent = money(remaining);

        if (!items.length) {
          list.innerHTML =
            "<div class=\"empty-state premium-empty\"><div class=\"empty-icon\">🤲</div><h3>لا توجد كفالات بعد</h3><p>سيظهر هنا سجل الكفالات التي يتم إنشاؤها وإدارتها.</p></div>";
          return;
        }

        const scopeLabels = {
          student: "طالب محدد",
          seats: "مقاعد",
          months: "أشهر",
          level: "مستوى"
        };

        list.innerHTML =
          "<div style=\"overflow-x:auto;\"><table class=\"data-table\"><thead><tr>" +
          "<th>الكفالة</th>" +
          "<th>النطاق</th>" +
          "<th>المموّل</th>" +
          "<th>المخصص</th>" +
          "<th>المتاح</th>" +
          "<th>الحالة</th>" +
          "<th>إجراء</th>" +
          "</tr></thead><tbody>" +

          items.map((item) => {
            const available = Math.max(
              0,
              Number(item.available_amount ??
                (Number(item.funded_amount || 0) -
                 Number(item.allocated_amount || 0)))
            );

            return (
              "<tr>" +
              "<td><strong>" +
              this.escape(item.title || item.sponsor_name || "كفالة") +
              "</strong></td>" +

              "<td>" +
              this.escape(scopeLabels[item.scope_type] || item.scope_type || "—") +
              "</td>" +

              "<td>" +
              this.escape(money(item.funded_amount)) +
              "</td>" +

              "<td>" +
              this.escape(money(item.allocated_amount)) +
              "</td>" +

              "<td>" +
              this.escape(money(available)) +
              "</td>" +

              "<td><span class=\"status-pill\">" +
              this.escape(item.status || "—") +
              "</span></td>" +

              "<td>" +
              "<button class=\"secondary-button sponsorship-fund-btn\" " +
              "data-id=\"" + Number(item.id) + "\" type=\"button\">" +
              "تمويل</button>" +
              "</td>" +

              "</tr>"
            );
          }).join("") +

          "</tbody></table></div>";

        list.querySelectorAll(".sponsorship-fund-btn").forEach((button) => {
          button.addEventListener("click", () => {
            openFundModal(Number(button.dataset.id));
          });
        });

      } catch (error) {
        list.innerHTML =
          "<div class=\"empty-state premium-empty\"><div class=\"empty-icon\">!</div><h3>تعذر تحميل الكفالات</h3><p>" +
          this.escape(error?.message || "حدث خطأ أثناء تحميل الكفالات.") +
          "</p></div>";
      }
    };

    const openCreateModal = () => {
      if (!modal) return;

      modal.innerHTML = `
        <div class="content-card sponsorship-modal-card" style="margin-top:18px;">
          <div class="section-heading">
            <div>
              <span class="eyebrow">كفالة الطلاب</span>
              <h3>إنشاء كفالة جديدة</h3>
            </div>
            <button class="secondary-button" id="sponsorship-close-modal" type="button">
              إغلاق
            </button>
          </div>

          <form id="sponsorship-create-form">
            <div class="form-grid">

              <label>
                اسم الكافل
                <input name="sponsor_name" required>
              </label>

              <label>
                عنوان الكفالة
                <input name="title" placeholder="مثال: كفالة طالب لمدة شهر">
              </label>

              <label>
                نوع الكفالة
                <select name="scope_type" required>
                  <option value="student">طالب محدد</option>
                  <option value="seats">عدد مقاعد</option>
                  <option value="months">عدد أشهر</option>
                  <option value="level">مستوى كامل</option>
                </select>
              </label>

              <label>
                رقم الطالب
                <input name="target_student_id" type="number" min="1">
              </label>

              <label>
                رقم المستوى
                <input name="target_level_id" type="number" min="1">
              </label>

              <label>
                عدد المقاعد
                <input name="allocated_seats" type="number" min="1">
              </label>

              <label>
                عدد الأشهر
                <input name="allocated_months" type="number" min="1">
              </label>

              <label>
                الهاتف
                <input name="sponsor_phone">
              </label>

              <label>
                البريد الإلكتروني
                <input name="sponsor_email" type="email">
              </label>

              <label>
                تاريخ البداية
                <input name="start_date" type="date">
              </label>

              <label>
                تاريخ النهاية
                <input name="end_date" type="date">
              </label>

              <label class="checkbox-field">
                <input name="is_anonymous" type="checkbox">
                كفالة مجهولة للطلاب
              </label>

            </div>

            <label>
              ملاحظات
              <textarea name="notes" rows="3"></textarea>
            </label>

            <div class="section-heading">
              <span></span>
              <button class="primary-button" type="submit">
                إنشاء الكفالة
              </button>
            </div>

            <div id="sponsorship-create-message"></div>
          </form>
        </div>
      `;

      modal.querySelector("#sponsorship-close-modal")
        ?.addEventListener("click", closeModal);

      modal.querySelector("#sponsorship-create-form")
        ?.addEventListener("submit", async (event) => {
          event.preventDefault();

          const form = event.currentTarget;
          const data = Object.fromEntries(new FormData(form).entries());

          data.is_anonymous =
            form.querySelector("[name=is_anonymous]")?.checked === true;

          [
            "target_student_id",
            "target_level_id",
            "allocated_seats",
            "allocated_months"
          ].forEach((key) => {
            if (data[key] === "") delete data[key];
          });

          const message =
            form.querySelector("#sponsorship-create-message");

          try {
            const response = await fetch("/api/sponsorships", {
              method: "POST",
              credentials: "same-origin",
              headers: {
                "Content-Type": "application/json"
              },
              body: JSON.stringify({
                action: "create",
                ...data
              })
            });

            const result = await response.json();

            if (!response.ok || !result.success) {
              throw new Error(result?.error || "CREATE_FAILED");
            }

            message.innerHTML =
              "<div class=\"quick-strip\">تم إنشاء الكفالة بنجاح.</div>";

            form.reset();

            await load();

          } catch (error) {
            message.innerHTML =
              "<div class=\"quick-strip\">تعذر إنشاء الكفالة: " +
              this.escape(error?.message || "CREATE_FAILED") +
              "</div>";
          }
        });
    };

    const openFundModal = (sponsorshipId) => {
      if (!modal) return;

      modal.innerHTML = `
        <div class="content-card sponsorship-modal-card" style="margin-top:18px;">
          <div class="section-heading">
            <div>
              <span class="eyebrow">كفالة الطلاب</span>
              <h3>تمويل الكفالة #${Number(sponsorshipId)}</h3>
            </div>

            <button class="secondary-button" id="sponsorship-close-fund" type="button">
              إغلاق
            </button>
          </div>

          <form id="sponsorship-fund-form">

            <label>
              مبلغ التمويل
              <input
                name="amount"
                type="number"
                min="0.01"
                step="0.01"
                required
              >
            </label>

            <label>
              رقم عملية الدفع — اختياري
              <input name="payment_id" type="number" min="1">
            </label>

            <label>
              ملاحظات
              <textarea name="notes" rows="3"></textarea>
            </label>

            <button class="primary-button" type="submit">
              تسجيل التمويل
            </button>

            <div id="sponsorship-fund-message"></div>
          </form>
        </div>
      `;

      modal.querySelector("#sponsorship-close-fund")
        ?.addEventListener("click", closeModal);

      modal.querySelector("#sponsorship-fund-form")
        ?.addEventListener("submit", async (event) => {
          event.preventDefault();

          const form = event.currentTarget;
          const data = Object.fromEntries(new FormData(form).entries());

          if (data.payment_id === "") {
            delete data.payment_id;
          }

          const message =
            form.querySelector("#sponsorship-fund-message");

          try {
            const response = await fetch("/api/sponsorships", {
              method: "POST",
              credentials: "same-origin",
              headers: {
                "Content-Type": "application/json"
              },
              body: JSON.stringify({
                action: "fund",
                sponsorship_id: sponsorshipId,
                ...data
              })
            });

            const result = await response.json();

            if (!response.ok || !result.success) {
              throw new Error(result?.error || "FUNDING_FAILED");
            }

            message.innerHTML =
              "<div class=\"quick-strip\">تم تسجيل التمويل بنجاح.</div>";

            form.reset();

            await load();

          } catch (error) {
            message.innerHTML =
              "<div class=\"quick-strip\">تعذر تسجيل التمويل: " +
              this.escape(error?.message || "FUNDING_FAILED") +
              "</div>";
          }
        });
    };

    this.root.querySelector("#finance-refresh")
      ?.addEventListener("click", load);

    this.root.querySelector("#sponsorship-create")
      ?.addEventListener("click", openCreateModal);

    await load();
  }

  async renderNotificationsModule(title) {
    const content = this.root.querySelector("#module-live-content");
    if (!content) return;

    content.innerHTML = `
      <div class="section-heading">
        <div>
          <span class="eyebrow">مركز التنبيهات</span>
          <h3>${this.escape(title)}</h3>
          <p>تنبيهاتك ورسائلك داخل أكاديمية الأوَّابين.</p>
        </div>

        <div class="hero-actions">
          ${this.isStaff() ? `<button class="secondary-button" id="notifications-run-jobs" type="button">تشغيل التذكيرات الآن</button>` : ""}
          <button class="secondary-button" id="notifications-refresh" type="button">
            تحديث
          </button>
          <button class="primary-button" id="notifications-mark-all" type="button">
            تحديد الكل كمقروء
          </button>
        </div>
      </div>

      <div id="notifications-summary" class="quick-strip">
        <div>
          <strong>غير المقروء</strong>
          <span id="notifications-unread-count">—</span>
        </div>
        <div>
          <strong>الإشعارات المعروضة</strong>
          <span id="notifications-total-count">—</span>
        </div>
      </div>

      <div id="notifications-list">
        <div class="loading-state">
          <div class="loading-spinner"></div>
          <h3>جاري تحميل الإشعارات...</h3>
        </div>
      </div>
    `;

    const load = async () => {
      const list = this.root.querySelector("#notifications-list");
      const unreadEl = this.root.querySelector("#notifications-unread-count");
      const totalEl = this.root.querySelector("#notifications-total-count");

      if (!list) return;

      list.innerHTML = `
        <div class="loading-state">
          <div class="loading-spinner"></div>
          <h3>جاري تحميل الإشعارات...</h3>
        </div>
      `;

      try {
        const data = await this.apiGet("/api/notifications?limit=100");
        const notifications = Array.isArray(data?.notifications)
          ? data.notifications
          : [];

        const unreadCount = Number(data?.unread_count || 0);

        if (unreadEl) unreadEl.textContent = String(unreadCount);
        if (totalEl) totalEl.textContent = String(notifications.length);

        if (!notifications.length) {
          list.innerHTML = `
            <div class="empty-state premium-empty">
              <div class="empty-icon">🔔</div>
              <h3>لا توجد إشعارات حاليًا</h3>
              <p>ستظهر هنا التنبيهات والرسائل المهمة الخاصة بحسابك.</p>
            </div>
          `;
          await this.refreshNotificationCount();
          return;
        }

        list.innerHTML = `
          <div class="content-card notification-list-card">
            <div class="notification-list">
              ${notifications.map((notification) => {
                const unread = !notification.read_at;

                const priorityLabels = {
                  urgent: "عاجل",
                  high: "مهم",
                  normal: "عادي",
                  low: "منخفض"
                };

                const priority = priorityLabels[notification.priority] || "عادي";

                return `
                  <article
                    class="notification-item ${unread ? "notification-unread" : ""}"
                    data-notification-id="${this.escape(notification.id)}"
                  >
                    <div class="notification-item-icon">
                      ${notification.priority === "urgent" ? "⚠️" : "🔔"}
                    </div>

                    <div class="notification-item-body">
                      <div class="notification-item-header">
                        <div>
                          <h3>${this.escape(notification.title || "تنبيه")}</h3>
                          <span class="status-pill">${this.escape(priority)}</span>
                        </div>

                        ${
                          unread
                            ? `<button
                                class="secondary-button notification-read-button"
                                type="button"
                                data-notification-id="${this.escape(notification.id)}"
                              >تحديد كمقروء</button>`
                            : `<span class="notification-read-label">مقروء</span>`
                        }
                      </div>

                      <p>${this.escape(notification.message || "")}</p>

                      <div class="notification-meta">
                        <span>${this.escape(notification.created_at || "—")}</span>
                        ${
                          notification.source_type
                            ? `<span>${this.escape(notification.source_type)}</span>`
                            : ""
                        }
                      </div>
                    </div>
                  </article>
                `;
              }).join("")}
            </div>
          </div>
        `;

        this.root.querySelectorAll(".notification-read-button").forEach((button) => {
          button.addEventListener("click", async () => {
            const id = Number(button.dataset.notificationId);
            if (!Number.isFinite(id)) return;

            button.disabled = true;
            button.textContent = "جارٍ التحديث...";

            try {
              await this.apiPatch("/api/notifications", { id });
              await load();
            } catch (error) {
              button.disabled = false;
              button.textContent = "تحديد كمقروء";
              alert(error?.message || "تعذر تحديث الإشعار.");
            }
          });
        });

        await this.refreshNotificationCount();
      } catch (error) {
        if (unreadEl) unreadEl.textContent = "—";
        if (totalEl) totalEl.textContent = "—";

        list.innerHTML = `
          <div class="empty-state premium-empty">
            <div class="empty-icon">!</div>
            <h3>تعذر تحميل الإشعارات</h3>
            <p>${this.escape(error?.message || "حدث خطأ أثناء تحميل الإشعارات.")}</p>
            <button class="secondary-button" id="notifications-retry" type="button">
              إعادة المحاولة
            </button>
          </div>
        `;

        this.root.querySelector("#notifications-retry")?.addEventListener("click", load);
      }
    };

    this.root.querySelector("#notifications-refresh")?.addEventListener("click", load);

    this.root.querySelector("#notifications-run-jobs")?.addEventListener("click", async (event) => {
      const button = event.currentTarget;
      button.disabled = true;
      button.textContent = "جارٍ التشغيل...";
      try {
        const result = await this.apiPost("/api/notifications-cron", {});
        const counts = result?.counts || {};
        const created = Number(counts.session_reminders?.created || 0) + Number(counts.subscription_alerts?.created || 0) + Number(counts.overdue_invoices?.created || 0);
        alert(`تم تشغيل التذكيرات. إشعارات جديدة: ${created}`);
        await load();
      } catch (error) {
        alert(error?.message || "تعذر تشغيل التذكيرات.");
      } finally {
        button.disabled = false;
        button.textContent = "تشغيل التذكيرات الآن";
      }
    });

    this.root.querySelector("#notifications-mark-all")?.addEventListener("click", async (event) => {
      const button = event.currentTarget;
      button.disabled = true;
      button.textContent = "جارٍ التحديث...";

      try {
        await this.apiPatch("/api/notifications", {
          action: "mark_all_read"
        });
        await load();
      } catch (error) {
        alert(error?.message || "تعذر تحديث الإشعارات.");
      } finally {
        button.disabled = false;
        button.textContent = "تحديد الكل كمقروء";
      }
    });

    await load();
  }

  async renderTimetableModule(title) {
    const content = this.root.querySelector("#module-live-content");
    if (!content) return;

    const isAdmin = this.isStaff();
    const isTeacher = this.hasRole("teacher");
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

    const tabs = [];
    if (isAdmin || isTeacher) tabs.push(["teacher-daily", isTeacher && !isAdmin ? "جدولي اليومي" : "جدول المعلمات اليومي"]);
    if (isAdmin) tabs.push(["admin", "جدول الإدارة"]);
    tabs.push(["weekly", "الجدول الأسبوعي للحلقات"]);

    let currentType = tabs[0][0];
    let currentDate = today;

    content.innerHTML = `
      <div class="section-heading">
        <div><span class="eyebrow">الجداول</span><h3>${this.escape(title || "الجداول")}</h3><p>مواعيد حقيقية من الحلقات والجداول المسجلة في النظام.</p></div>
      </div>
      <div class="schedule-toolbar" style="margin-bottom:12px;">
        <div class="schedule-toolbar-group">
          <label><span>التاريخ</span><input id="tt-date" type="date" value="${today}"></label>
          ${isAdmin || isTeacher ? `<button class="secondary-button" id="tt-open-schedule" type="button">إضافة جدول متكرر</button>` : ""}
        </div>
        <div class="schedule-view-buttons" role="tablist">
          ${tabs.map(([type, label], index) => `<button type="button" data-tt-tab="${type}" class="${index === 0 ? "active" : ""}">${this.escape(label)}</button>`).join("")}
        </div>
      </div>
      <div id="tt-summary" class="schedule-summary"></div>
      <div id="tt-body"><div class="loading-state"><div class="loading-spinner"></div><h3>جاري تحميل الجداول...</h3></div></div>
    `;

    const dateInput = content.querySelector("#tt-date");
    const summary = content.querySelector("#tt-summary");
    const body = content.querySelector("#tt-body");

    content.querySelector("#tt-open-schedule")?.addEventListener("click", () => this.renderModule("schedule"));

    const slotRows = (slots) => (slots || []).map((slot) => `
      <div class="dash-row">
        <div>
          <strong>${this.escape(slot.start_time || "—")} — ${this.escape(slot.end_time || "—")}</strong>
          <small>${this.escape(slot.circle_name || slot.student_name || slot.title || "جلسة")}${slot.student_name ? ` · ${this.escape(slot.student_name)}` : ""}${(slot.student_names || []).length ? ` · الطالبات: ${this.escape((slot.student_names || []).join("، "))}` : ""}</small>
        </div>
        <span class="status-pill">${this.escape(slot.status || "scheduled")} · ${this.escape(slot.session_type || "")}</span>
      </div>`).join("");

    const load = async () => {
      body.innerHTML = `<div class="loading-state"><div class="loading-spinner"></div><h3>جاري تحميل البيانات...</h3></div>`;
      summary.innerHTML = "";

      try {
        if (currentType === "teacher-daily") {
          const data = await this.apiGet(`/api/timetable?type=teacher-daily&date=${encodeURIComponent(currentDate)}`);
          const teachers = data?.teachers || [];
          summary.innerHTML = `<div><span>التاريخ</span><strong>${this.escape(data?.weekday || "")} ${this.escape(currentDate)}</strong></div><div><span>المعلمات</span><strong>${teachers.length}</strong></div><div><span>المواعيد</span><strong>${Number(data?.count || 0)}</strong></div>`;
          body.innerHTML = teachers.length ? teachers.map((teacher) => `
            <section class="content-card" style="margin-top:12px;">
              <div class="section-heading"><div><span class="eyebrow">جدول المعلمة</span><h4>${this.escape(teacher.teacher_name)}</h4></div><span class="status-pill">${teacher.slot_count} موعد${teacher.on_leave ? " · إجازة معتمدة" : ""}</span></div>
              <div class="dash-list">${slotRows(teacher.slots) || `<p class="muted">لا توجد مواعيد لهذه المعلمة في هذا اليوم.</p>`}</div>
            </section>`).join("") : `<div class="empty-state"><h3>لا توجد معلمات</h3></div>`;
          return;
        }

        if (currentType === "admin") {
          const data = await this.apiGet(`/api/timetable?type=admin&date=${encodeURIComponent(currentDate)}`);
          const meetings = data?.meetings || [];
          const teachers = data?.teachers || [];
          summary.innerHTML = `<div><span>التاريخ</span><strong>${this.escape(data?.weekday || "")} ${this.escape(currentDate)}</strong></div><div><span>اجتماعات الإدارة</span><strong>${meetings.length}</strong></div><div><span>مواعيد المعلمات</span><strong>${Number(data?.total_day_sessions || 0)}</strong></div>`;
          body.innerHTML = `
            <section class="content-card">
              <div class="section-heading"><div><span class="eyebrow">الإدارة</span><h4>جدول الإدارة والاجتماعات</h4></div><span class="status-pill">${meetings.length}</span></div>
              <div class="dash-list">${slotRows(meetings) || `<p class="muted">لا توجد اجتماعات إدارة في هذا اليوم. يمكن إنشاء جلسة نوعها «اجتماع إدارة» من مركز الجدول.</p>`}</div>
            </section>
            <section class="content-card" style="margin-top:12px;">
              <div class="section-heading"><div><span class="eyebrow">عبء المعلمات</span><h4>مواعيد المعلمات في اليوم</h4></div></div>
              <div class="dash-list">${teachers.map((teacher) => `<div class="dash-row"><div><strong>${this.escape(teacher.teacher_name)}</strong><small>${teacher.first_time ? `أول موعد ${this.escape(teacher.first_time)} — آخر موعد ${this.escape(teacher.last_time || "")}` : "لا مواعيد"}</small></div><span class="status-pill">${teacher.slot_count} موعد</span></div>`).join("") || `<p class="muted">لا توجد معلمات.</p>`}</div>
            </section>`;
          return;
        }

        const data = await this.apiGet(`/api/timetable?type=weekly&start_date=${encodeURIComponent(currentDate)}`);
        const circles = data?.circles || [];
        summary.innerHTML = `<div><span>الأسبوع</span><strong>${this.escape(data?.week_start || "")} → ${this.escape(data?.week_end || "")}</strong></div><div><span>الحلقات</span><strong>${circles.length}</strong></div>`;
        body.innerHTML = circles.length ? circles.map((circle) => {
          const dayMap = {};
          (circle.slots || []).forEach((slot) => {
            (dayMap[slot.weekday] = dayMap[slot.weekday] || []).push(slot);
          });
          const scheduleHtml = (circle.slots || []).length
            ? (data.days || []).filter((day) => dayMap[day.weekday]).map((day) => `<div class="dash-row"><strong style="min-width:85px;">${this.escape(day.weekday_name)}</strong><div style="display:flex;gap:6px;flex-wrap:wrap;">${dayMap[day.weekday].map((slot) => `<span class="status-pill">${this.escape(slot.start_time)} — ${this.escape(slot.end_time)}</span>`).join("")}</div></div>`).join("")
            : `<p class="muted">لم يُحدد موعد لهذه الحلقة بعد. أضيفي جدولًا متكررًا من مركز الجدول.</p>`;
          return `<section class="content-card" style="margin-top:12px;">
            <div class="section-heading"><div><span class="eyebrow">${circle.circle_type === "individual" ? "فردية" : "جماعية"}</span><h4>${this.escape(circle.name)}</h4><p>المعلمة: ${this.escape(circle.teacher_name || "غير مسندة")}${circle.package_name ? ` · الباقة: ${this.escape(circle.package_name)}` : ""}</p></div><span class="status-pill">${circle.student_count} طالبة · ${(circle.slots || []).length} موعد</span></div>
            <div class="dash-list"><div class="dash-row"><strong style="min-width:85px;">الطالبات</strong><span class="muted">${(circle.students || []).map((student) => this.escape(student.full_name)).join("، ") || "لا توجد طالبات مسجلات"}</span></div></div>
            <div class="dash-list" style="margin-top:8px;">${scheduleHtml}</div>
          </section>`;
        }).join("") : `<div class="empty-state"><h3>لا توجد حلقات</h3><p>لا توجد حلقات مسجلة ضمن نطاق حسابك.</p></div>`;
      } catch (error) {
        body.innerHTML = `<div class="empty-state"><h3>تعذر تحميل الجداول</h3><p>${this.escape(error?.message || "")}</p></div>`;
      }
    };

    content.querySelectorAll("[data-tt-tab]").forEach((button) => {
      button.addEventListener("click", () => {
        currentType = button.dataset.ttTab;
        content.querySelectorAll("[data-tt-tab]").forEach((item) => item.classList.toggle("active", item === button));
        load();
      });
    });

    dateInput?.addEventListener("change", () => {
      currentDate = dateInput.value || today;
      load();
    });

    await load();
  }

  async renderTodayModule(title) {
    const content = this.root.querySelector("#module-live-content");
    if (!content) return;

    content.innerHTML = `
      <div class="section-heading">
        <div>
          <span class="eyebrow">جلسات اليوم</span>
          <h3>${this.escape(title)}</h3>
          <p>الجلسات والمواعيد وتسجيل الطلاب وترتيب التسميع.</p>
        </div>
        <button class="secondary-button" id="today-refresh" type="button">
          تحديث
        </button>
      </div>

      <div id="today-sessions">
        <div class="loading-state">
          <div class="loading-spinner"></div>
          <h3>جاري تحميل جلسات اليوم...</h3>
        </div>
      </div>
    `;

    content.querySelector("#today-refresh")?.addEventListener(
      "click",
      () => this.renderTodayModule(title)
    );

    const area = content.querySelector("#today-sessions");

    try {
      const data = await this.apiGet("/api/sessions");

      const sessions =
        Array.isArray(data?.sessions) ? data.sessions :
        Array.isArray(data?.data) ? data.data :
        Array.isArray(data?.results) ? data.results :
        [];

      if (!sessions.length) {
        area.innerHTML = `
          <div class="empty-state">
            <div class="empty-icon">◷</div>
            <h3>لا توجد جلسات</h3>
            <p>لا توجد جلسات ظاهرة حاليًا.</p>
          </div>
        `;
        return;
      }

      area.innerHTML = sessions.map((session) => {
        const id = Number(session.id);

        return `
          <article class="content-card" style="margin-bottom:16px;">
            <div class="section-heading">
              <div>
                <span class="eyebrow">
                  ${this.escape(session.session_type || "جلسة")}
                </span>
                <h3>
                  ${this.escape(
                    session.circle_name ||
                    session.title ||
                    session.student_name ||
                    "جلسة"
                  )}
                </h3>
              </div>

              <span class="status-pill">
                ${this.escape(session.status || "scheduled")}
              </span>
            </div>

            <div class="reports-grid">
              <div>
                <strong>التاريخ</strong>
                <p>${this.escape(session.session_date || "—")}</p>
              </div>

              <div>
                <strong>الوقت</strong>
                <p>
                  ${this.escape(session.start_time || "—")}
                  ${
                    session.end_time
                      ? ` — ${this.escape(session.end_time)}`
                      : ""
                  }
                </p>
              </div>

              ${
                session.teacher_name
                  ? `
                    <div>
                      <strong>المعلم</strong>
                      <p>${this.escape(session.teacher_name)}</p>
                    </div>
                  `
                  : ""
              }
            </div>

            <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px;">
              <button
                type="button"
                class="primary-button"
                data-open-classroom="${id}"
              >
                فتح الفصل الحي
              </button>

              ${
                session.meeting_url
                  ? `
                    <a
                      href="${this.escape(session.meeting_url)}"
                      target="_blank"
                      rel="noopener noreferrer"
                      class="secondary-button"
                    >
                      فتح رابط الجلسة
                    </a>
                  `
                  : ""
              }
            </div>

            <div
              id="today-registration-${id}"
              style="margin-top:16px;"
            >
              <div class="loading-state">
                <h3>جاري تحميل التسجيل...</h3>
              </div>
            </div>
          </article>
        `;
      }).join("");

      for (const session of sessions) {
        const id = Number(session.id);
        if (!Number.isFinite(id)) continue;

        const box = area.querySelector(`#today-registration-${id}`);
        if (!box) continue;

        try {
          const reg = await this.apiGet(
            `/api/session-registration?session_id=${encodeURIComponent(id)}`
          );

          const registrations =
            Array.isArray(reg?.registrations)
              ? reg.registrations
              : [];

          const turns =
            Array.isArray(reg?.turns)
              ? reg.turns
              : [];

          const window = reg?.window || null;
          const isOpen = reg?.registration_open === true;

          const sortedTurns = [...turns].sort(
            (a, b) =>
              Number(a.turn_number || 0) -
              Number(b.turn_number || 0)
          );

          const role = this.user?.role || "";
          const isStudent = role === "student";
          const canManageTurns = ["admin", "supervisor", "teacher"].includes(role);

          const ownRegistration = registrations.find(
            (r) =>
              isStudent &&
              Number(r.student_id) === Number(this.user?.student_id) &&
              r.status === "registered"
          );

          const ownTurn = turns.find(
            (t) =>
              isStudent &&
              Number(t.student_id) === Number(this.user?.student_id)
          );

          box.innerHTML = `
            <div class="content-card">
              <div class="section-heading">
                <div>
                  <span class="eyebrow">تسجيل الجلسة</span>
                  <h4>
                    ${
                      isOpen
                        ? "التسجيل مفتوح"
                        : "التسجيل مغلق"
                    }
                  </h4>
                </div>

                <span class="status-pill">
                  المسجلون: ${registrations.length}
                </span>
              </div>

              ${
                window
                  ? `
                    <p>
                      نافذة التسجيل:
                      ${this.escape(window.opens_at || "—")}
                      —
                      ${this.escape(window.closes_at || "—")}
                    </p>
                  `
                  : ""
              }
              ${
                isStudent
                  ? `
                    <div style="margin-top:14px;">
                      ${
                        ownRegistration
                          ? `
                            <p><strong>حالتك:</strong> مسجل</p>
                            ${
                              ownTurn
                                ? `<p><strong>رقم دورك:</strong> ${this.escape(String(ownTurn.turn_number || "—"))}</p>`
                                : ""
                            }
                            ${
                              isOpen
                                ? `<button type="button" class="secondary-button" data-cancel-registration="${ownRegistration.id}">إلغاء التسجيل</button>`
                                : ""
                            }
                          `
                          : isOpen
                            ? `<button type="button" class="primary-button" data-register-session="${id}">تسجيل اسمي في الجلسة</button>`
                            : `<p>التسجيل مغلق حاليًا.</p>`
                      }
                    </div>
                  `
                  : ""
              }

              ${
                sortedTurns.length
                  ? `
                    <div style="margin-top:16px;">
                      <h4>ترتيب التسميع</h4>
                      <ol>
                        ${sortedTurns.map((turn) => `
                          <li style="margin-bottom:8px;">
                            <strong>
                              ${this.escape(
                                turn.student_name ||
                                `طالب #${turn.student_id || ""}`
                              )}
                            </strong>
                            —
                            ${this.escape(
                              turn.status || "waiting"
                            )}

                            ${
                              canManageTurns
                                ? `
                                  <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px;">
                                    ${
                                      turn.status === "waiting"
                                        ? `<button type="button" class="secondary-button" data-turn-action="call_turn" data-turn-id="${turn.id}">استدعاء</button>`
                                        : ""
                                    }

                                    ${
                                      turn.status === "called"
                                        ? `<button type="button" class="secondary-button" data-turn-action="start_turn" data-turn-id="${turn.id}">بدء التسميع</button>`
                                        : ""
                                    }

                                    ${
                                      turn.status === "reciting"
                                        ? `<button type="button" class="primary-button" data-turn-action="complete_turn" data-turn-id="${turn.id}">إنهاء التسميع</button>`
                                        : ""
                                    }

                                    ${
                                      ["waiting","called"].includes(turn.status)
                                        ? `
                                          <button type="button" class="secondary-button" data-turn-action="skip_turn" data-turn-id="${turn.id}">تخطي</button>
                                          <button type="button" class="secondary-button" data-turn-action="absent_turn" data-turn-id="${turn.id}">غياب</button>
                                        `
                                        : ""
                                    }
                                  </div>
                                `
                                : ""
                            }
                          </li>
                        `).join("")}
                      </ol>
                    </div>
                  `
                  : `
                    <p style="margin-top:12px;">
                      لا يوجد ترتيب تسميع حتى الآن.
                    </p>
                  `
              }
            </div>
          `;
        } catch (error) {
          const message = String(error?.message || "");

          if (message.includes("REGISTRATION_WINDOW_NOT_FOUND")) {
            box.innerHTML = `
              <div class="content-card">
                <p>لم تُفتح نافذة التسجيل لهذه الجلسة بعد.</p>
              </div>
            `;
          } else {
            box.innerHTML = `
              <div class="content-card">
                <p>تعذر تحميل بيانات تسجيل الجلسة.</p>
              </div>
            `;
          }
        }
      }
      await this.wireTodaySessionActions(title);
    } catch (error) {
      area.innerHTML = `
        <div class="empty-state">
          <div class="empty-icon">!</div>
          <h3>تعذر تحميل جلسات اليوم</h3>
          <p>${this.escape(error?.message || "حدث خطأ غير متوقع")}</p>
        </div>
      `;
    }
  }

  async openLiveClassroom(sessionId) {
    const id = Number(sessionId || 0);

    if (!Number.isInteger(id) || id < 1) {
      throw new Error("SESSION_ID_REQUIRED");
    }

    const { Classroom } = await import("./live/classroom.js");

    if (this.classroom) {
      this.classroom.destroy();
      this.classroom = null;
    }

    const content = this.root.querySelector("#app-content");

    if (!content) {
      throw new Error("APP_CONTENT_NOT_FOUND");
    }

    content.innerHTML = `
      <section class="content-card" style="margin-bottom:16px;">
        <button
          type="button"
          class="secondary-button"
          id="close-live-classroom"
        >
          ← العودة إلى جدول اليوم
        </button>
      </section>

      <div id="live-classroom-root"></div>
    `;

    const classroomRoot =
      content.querySelector("#live-classroom-root");

    if (!classroomRoot) {
      throw new Error("CLASSROOM_ROOT_NOT_FOUND");
    }

    this.classroom = new Classroom({
      root: classroomRoot,
      sessionId: id,
      user: this.user
    });

    content
      .querySelector("#close-live-classroom")
      ?.addEventListener("click", async () => {
        if (this.classroom) {
          this.classroom.destroy();
          this.classroom = null;
        }

        this.active = "today";
        await this.renderModule("today");
      });

    await this.classroom.mount();
  }

  async wireTodaySessionActions(title) {
    const content = this.root.querySelector("#module-live-content");
    if (!content) return;

    const postAction = async (body) => {
      const response = await fetch("/api/session-registration", {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json"
        },
        body: JSON.stringify(body)
      });

      const data = await response.json().catch(() => ({}));

      if (!response.ok || data.success === false) {
        throw new Error(
          data.error ||
          data.message ||
          "تعذر تنفيذ العملية"
        );
      }

      return data;
    };

    content.querySelectorAll("[data-open-classroom]").forEach((button) => {
      button.addEventListener("click", async () => {
        const sessionId = Number(button.dataset.openClassroom || 0);

        if (!Number.isInteger(sessionId) || sessionId < 1) {
          return;
        }

        button.disabled = true;

        try {
          await this.openLiveClassroom(sessionId);
        } catch (error) {
          button.disabled = false;
          alert(
            error?.message ||
            "تعذر فتح الفصل الحي"
          );
        }
      });
    });

    content.querySelectorAll("[data-register-session]").forEach((button) => {
      button.addEventListener("click", async () => {
        const sessionId = button.dataset.registerSession;
        if (!sessionId) return;

        button.disabled = true;

        try {
          await postAction({
            action: "register",
            session_id: Number(sessionId)
          });

          await this.renderTodayModule(title);
        } catch (error) {
          button.disabled = false;
          alert(error?.message || "تعذر تسجيل الاسم");
        }
      });
    });

    content.querySelectorAll("[data-cancel-registration]").forEach((button) => {
      button.addEventListener("click", async () => {
        const registrationId = button.dataset.cancelRegistration;
        if (!registrationId) return;

        if (!confirm("هل تريد إلغاء تسجيلك في هذه الجلسة؟")) {
          return;
        }

        button.disabled = true;

        try {
          await postAction({
            action: "cancel_registration",
            registration_id: Number(registrationId)
          });

          await this.renderTodayModule(title);
        } catch (error) {
          button.disabled = false;
          alert(error?.message || "تعذر إلغاء التسجيل");
        }
      });
    });

    content.querySelectorAll("[data-turn-action]").forEach((button) => {
      button.addEventListener("click", async () => {
        const action = button.dataset.turnAction;
        const turnId = button.dataset.turnId;

        if (!action || !turnId) return;

        const labels = {
          call_turn: "استدعاء الطالب",
          start_turn: "بدء التسميع",
          complete_turn: "إنهاء التسميع",
          skip_turn: "تخطي الدور",
          absent_turn: "تسجيل الغياب"
        };

        const label = labels[action] || "تنفيذ العملية";

        if (
          ["skip_turn", "absent_turn"].includes(action) &&
          !confirm(`هل تريد ${label}؟`)
        ) {
          return;
        }

        button.disabled = true;

        try {
          await postAction({
            action,
            turn_id: Number(turnId)
          });

          await this.renderTodayModule(title);
        } catch (error) {
          button.disabled = false;
          alert(error?.message || `تعذر ${label}`);
        }
      });
    });
  }

  async renderScheduleCenter(title) {
    const content = this.root.querySelector("#app-content");

    content.innerHTML = `
      <section class="schedule-center">
        <div class="schedule-toolbar">
          <div class="schedule-toolbar-group">
            <label>
              <span>التاريخ</span>
              <input id="schedule-date" type="date">
            </label>

            <label>
              <span>العرض</span>
              <select id="schedule-view">
                <option value="day">يومي</option>
                <option value="week">أسبوعي</option>
                <option value="month">شهري</option>
              </select>
            </label>

            <label>
              <span>المعلم</span>
              <select id="schedule-teacher">
                <option value="">كل المعلمين</option>
              </select>
            </label>

            <label>
              <span>الحلقة</span>
              <select id="schedule-circle">
                <option value="">كل الحلقات</option>
              </select>
            </label>

            <label>
              <span>نوع الجلسة</span>
              <select id="schedule-type">
                <option value="">كل الأنواع</option>
                <option value="group">جماعية</option>
                <option value="individual">فردية</option>
                <option value="trial">تجريبية</option>
                <option value="test">اختبار</option>
                <option value="independent_recitation">تسميع</option>
                <option value="scientific">مواد علمية</option>
              </select>
            </label>

            <button
              type="button"
              class="button"
              id="schedule-refresh"
            >
              تحديث
            </button>

            <button
              type="button"
              class="primary-button"
              id="schedule-new-session"
            >
              إضافة جلسة
            </button>

            <button
              type="button"
              class="secondary-button"
              id="schedule-new-series"
            >
              إضافة جدول متكرر
            </button>
          </div>

          <div class="schedule-view-buttons" role="tablist">
            <button type="button" class="active" data-view="day">اليوم</button>
            <button type="button" data-view="week">الأسبوع</button>
            <button type="button" data-view="month">الشهر</button>
          </div>
        </div>

        <div id="schedule-summary" class="schedule-summary"></div>

        <div
          id="schedule-loading"
          class="loading-state"
          style="display:none"
        >
          <div class="loading-spinner"></div>
          <h3>جاري تحميل الجدول...</h3>
        </div>

        <div id="schedule-grid" class="schedule-grid"></div>
      </section>
    `;

    const dateInput =
      content.querySelector("#schedule-date");

    const viewSelect =
      content.querySelector("#schedule-view");

    const teacherSelect =
      content.querySelector("#schedule-teacher");

    const circleSelect =
      content.querySelector("#schedule-circle");

    const typeSelect =
      content.querySelector("#schedule-type");

    const refresh =
      content.querySelector("#schedule-refresh");

    const loading =
      content.querySelector("#schedule-loading");

    const grid =
      content.querySelector("#schedule-grid");

    const summary =
      content.querySelector("#schedule-summary");


    const sessionFormContainer = document.createElement("div");
    sessionFormContainer.id = "schedule-session-form-container";
    sessionFormContainer.style.display = "none";
    sessionFormContainer.style.margin = "16px 0";

    content
      .querySelector(".schedule-toolbar")
      ?.insertAdjacentElement(
        "afterend",
        sessionFormContainer
      );

    const closeSessionForm = () => {
      sessionFormContainer.style.display = "none";
      sessionFormContainer.innerHTML = "";
    };

    const openSessionForm = async () => {
      const button =
        content.querySelector("#schedule-new-session");

      if (button) {
        button.disabled = true;
        button.textContent = "جاري التحميل...";
      }

      try {
        const [teachersResult, circlesResult, studentsResult] =
          await Promise.all([
            this.apiGet("/api/teachers"),
            this.apiGet("/api/circles"),
            this.apiGet("/api/students")
          ]);

        const teachers = Array.isArray(teachersResult?.data)
          ? teachersResult.data
          : [];

        const circles = Array.isArray(circlesResult?.data)
          ? circlesResult.data
          : [];

        const students = Array.isArray(studentsResult?.data)
          ? studentsResult.data
          : [];

        const selectedDate =
          dateInput.value ||
          new Date().toLocaleDateString(
            "en-CA",
            { timeZone: "Africa/Cairo" }
          );

        sessionFormContainer.innerHTML = `
          <div class="card">
            <div class="section-heading">
              <div>
                <span class="eyebrow">التشغيل</span>
                <h3>إضافة جلسة جديدة</h3>
              </div>

              <button
                type="button"
                class="secondary-button"
                id="session-form-close"
              >
                إغلاق
              </button>
            </div>

            <form id="schedule-session-form">

              <div style="
                display:grid;
                grid-template-columns:
                  repeat(auto-fit,minmax(220px,1fr));
                gap:12px;
              ">

                <label>
                  <span>الحلقة</span>
                  <select
                    id="new-session-circle"
                    class="form-input"
                  >
                    <option value="">بدون حلقة</option>
                    ${circles.map(c => `
                      <option
                        value="${this.escape(c.id)}"
                        data-teacher-id="${this.escape(c.teacher_id ?? "")}"
                      >
                        ${this.escape(c.name || "حلقة")}
                      </option>
                    `).join("")}
                  </select>
                </label>

                <label>
                  <span>المعلم</span>
                  <select
                    id="new-session-teacher"
                    class="form-input"
                  >
                    <option value="">تلقائي من الحلقة</option>
                    ${teachers.map(t => `
                      <option value="${this.escape(t.id)}">
                        ${this.escape(t.full_name || "معلم")}
                      </option>
                    `).join("")}
                  </select>
                </label>

                <label>
                  <span>الطالب</span>
                  <select
                    id="new-session-student"
                    class="form-input"
                  >
                    <option value="">بدون طالب محدد</option>
                    ${students.map(st => `
                      <option value="${this.escape(st.id)}">
                        ${this.escape(st.full_name || "طالب")}
                      </option>
                    `).join("")}
                  </select>
                </label>

                <label>
                  <span>نوع الجلسة</span>
                  <select
                    id="new-session-type"
                    class="form-input"
                  >
                    <option value="quran">قرآن</option>
                    <option value="noorani">قاعدة نورانية</option>
                    <option value="tafsir">تفسير</option>
                    <option value="fiqh">فقه</option>
                    <option value="hadith">حديث</option>
                    <option value="sirah">سيرة</option>
                    <option value="group">جماعية</option>
                    <option value="individual">فردية</option>
                    <option value="trial">تجريبية</option>
                    <option value="test">اختبار</option>
                    <option value="independent_recitation">
                      تسميع مستقل
                    </option>
                    <option value="scientific">مادة علمية</option>
                  </select>
                </label>

                <label>
                  <span>التاريخ</span>
                  <input
                    id="new-session-date"
                    class="form-input"
                    type="date"
                    value="${this.escape(selectedDate)}"
                    required
                  >
                </label>

                <label>
                  <span>وقت البداية</span>
                  <input
                    id="new-session-start"
                    class="form-input"
                    type="time"
                    required
                  >
                </label>

                <label>
                  <span>وقت النهاية</span>
                  <input
                    id="new-session-end"
                    class="form-input"
                    type="time"
                    required
                  >
                </label>

                <label>
                  <span>منصة الاجتماع</span>
                  <select
                    id="new-session-provider"
                    class="form-input"
                  >
                    <option value="">بدون منصة</option>
                    <option value="zoom">Zoom</option>
                    <option value="teams">
                      Microsoft Teams
                    </option>
                    <option value="other">أخرى</option>
                  </select>
                </label>

                <label>
                  <span>رابط الاجتماع</span>
                  <input
                    id="new-session-url"
                    class="form-input"
                    type="url"
                    placeholder="رابط الاجتماع"
                  >
                </label>

                <label style="grid-column:1/-1;">
                  <span>ملاحظات</span>
                  <textarea
                    id="new-session-notes"
                    class="form-input"
                    rows="2"
                  ></textarea>
                </label>

              </div>

              <div
                id="new-session-error"
                class="error-message"
                style="display:none;margin-top:12px;"
              ></div>

              <div style="
                display:flex;
                gap:10px;
                margin-top:16px;
              ">
                <button
                  type="submit"
                  class="primary-button"
                  id="new-session-submit"
                >
                  إنشاء الجلسة
                </button>

                <button
                  type="button"
                  class="secondary-button"
                  id="new-session-cancel"
                >
                  إلغاء
                </button>
              </div>

            </form>
          </div>
        `;

        sessionFormContainer.style.display = "block";

        const form =
          sessionFormContainer.querySelector(
            "#schedule-session-form"
          );

        const circle =
          sessionFormContainer.querySelector(
            "#new-session-circle"
          );

        const teacher =
          sessionFormContainer.querySelector(
            "#new-session-teacher"
          );

        const provider =
          sessionFormContainer.querySelector(
            "#new-session-provider"
          );

        const url =
          sessionFormContainer.querySelector(
            "#new-session-url"
          );

        const syncTeacher = () => {
          const option =
            circle.options[circle.selectedIndex];

          const teacherId =
            option?.dataset?.teacherId || "";

          teacher.value = teacherId;
        };

        circle.addEventListener(
          "change",
          syncTeacher
        );

        sessionFormContainer
          .querySelector("#session-form-close")
          ?.addEventListener(
            "click",
            closeSessionForm
          );

        sessionFormContainer
          .querySelector("#new-session-cancel")
          ?.addEventListener(
            "click",
            closeSessionForm
          );

        form.addEventListener(
          "submit",
          async event => {
            event.preventDefault();

            const errorBox =
              sessionFormContainer.querySelector(
                "#new-session-error"
              );

            const submit =
              sessionFormContainer.querySelector(
                "#new-session-submit"
              );

            errorBox.style.display = "none";
            submit.disabled = true;
            submit.textContent = "جاري الإنشاء...";

            try {
              const payload = {
                circle_id: circle.value
                  ? Number(circle.value)
                  : null,

                teacher_id: teacher.value
                  ? Number(teacher.value)
                  : null,

                student_id:
                  sessionFormContainer.querySelector(
                    "#new-session-student"
                  )?.value
                    ? Number(
                        sessionFormContainer.querySelector(
                          "#new-session-student"
                        ).value
                      )
                    : null,

                session_type:
                  sessionFormContainer.querySelector(
                    "#new-session-type"
                  ).value,

                session_date:
                  sessionFormContainer.querySelector(
                    "#new-session-date"
                  ).value,

                start_time:
                  sessionFormContainer.querySelector(
                    "#new-session-start"
                  ).value,

                end_time:
                  sessionFormContainer.querySelector(
                    "#new-session-end"
                  ).value,

                meeting_provider:
                  provider.value || null,

                meeting_url:
                  url.value.trim() || null,

                status: "scheduled",

                notes:
                  sessionFormContainer.querySelector(
                    "#new-session-notes"
                  ).value.trim() || null
              };

              if (
                payload.meeting_provider &&
                !payload.meeting_url
              ) {
                throw new Error(
                  "يجب إدخال رابط الاجتماع عند اختيار منصة."
                );
              }

              if (
                !payload.session_date ||
                !payload.start_time ||
                !payload.end_time
              ) {
                throw new Error(
                  "التاريخ ووقت البداية والنهاية مطلوبة."
                );
              }

              await this.apiPost(
                "/api/sessions",
                payload
              );

              alert("تم إنشاء الجلسة بنجاح.");

              closeSessionForm();

              dateInput.value =
                payload.session_date;

              currentView = "day";

              if (viewSelect) {
                viewSelect.value = "day";
              }

              viewButtons.forEach(
                item =>
                  item.classList.toggle(
                    "active",
                    item.dataset.view === "day"
                  )
              );

              await render();

            } catch (errorValue) {
              errorBox.textContent =
                errorValue?.message ||
                "تعذر إنشاء الجلسة.";

              errorBox.style.display = "block";

              submit.disabled = false;
              submit.textContent = "إنشاء الجلسة";
            }
          }
        );

        syncTeacher();

      } catch (errorValue) {
        sessionFormContainer.innerHTML = `
          <div class="error-message">
            ${this.escape(
              errorValue?.message ||
              "تعذر تحميل بيانات نموذج الجلسة."
            )}
          </div>
        `;

        sessionFormContainer.style.display = "block";

      } finally {
        if (button) {
          button.disabled = false;
          button.textContent = "إضافة جلسة";
        }
      }
    };

    content
      .querySelector("#schedule-new-session")
      ?.addEventListener(
        "click",
        openSessionForm
      );

    const openRecurringScheduleForm = async () => {
      const button =
        content.querySelector("#schedule-new-series");

      if (button) {
        button.disabled = true;
        button.textContent = "جاري التحميل...";
      }

      try {
        const [teachersResult, circlesResult, studentsResult] =
          await Promise.all([
            this.apiGet("/api/teachers"),
            this.apiGet("/api/circles"),
            this.apiGet("/api/students")
          ]);

        const teachers =
          Array.isArray(teachersResult?.data)
            ? teachersResult.data
            : [];

        const circles =
          Array.isArray(circlesResult?.data)
            ? circlesResult.data
            : [];

        const students =
          Array.isArray(studentsResult?.data)
            ? studentsResult.data
            : [];

        let box =
          content.querySelector("#schedule-series-form-container");

        if (!box) {
          box = document.createElement("div");
          box.id = "schedule-series-form-container";
          content.appendChild(box);
        }

        const esc = value => this.escape(value);

        box.innerHTML = `
          <div class="card" style="margin-top:16px;">
            <div class="section-heading">
              <div>
                <span class="eyebrow">الجدولة</span>
                <h4>إضافة جدول متكرر</h4>
                <p>
                  إنشاء جدول رسمي وتوليد جلساته تلقائيًا.
                </p>
              </div>
            </div>

            <form id="schedule-series-form">
              <div
                style="
                  display:grid;
                  grid-template-columns:repeat(auto-fit,minmax(220px,1fr));
                  gap:14px;
                "
              >
                <label>
                  <span>عنوان الجدول</span>
                  <input
                    id="series-title"
                    class="form-input"
                    type="text"
                    placeholder="مثال: حلقة نور البيان"
                    required
                  >
                </label>

                <label>
                  <span>الحلقة</span>
                  <select id="series-circle" class="form-input">
                    <option value="">بدون حلقة</option>
                    ${circles.map(row => `
                      <option
                        value="${esc(row.id)}"
                        data-teacher-id="${esc(
                          row.teacher_id ??
                          row.teacherId ??
                          ""
                        )}"
                      >
                        ${esc(
                          row.name ||
                          row.title ||
                          `حلقة #${row.id}`
                        )}
                      </option>
                    `).join("")}
                  </select>
                </label>

                <label>
                  <span>المعلم</span>
                  <select
                    id="series-teacher"
                    class="form-input"
                    required
                  >
                    <option value="">اختر المعلم</option>
                    ${teachers.map(row => `
                      <option value="${esc(row.id)}">
                        ${esc(
                          row.name ||
                          row.full_name ||
                          `معلم #${row.id}`
                        )}
                      </option>
                    `).join("")}
                  </select>
                </label>

                <label>
                  <span>الطالب — اختياري</span>
                  <select
                    id="series-student"
                    class="form-input"
                  >
                    <option value="">بدون طالب محدد</option>
                    ${students.map(row => `
                      <option value="${esc(row.id)}">
                        ${esc(
                          row.name ||
                          row.full_name ||
                          `طالب #${row.id}`
                        )}
                      </option>
                    `).join("")}
                  </select>
                </label>

                <label>
                  <span>نوع الجلسة</span>
                  <select
                    id="series-session-type"
                    class="form-input"
                  >
                    <option value="quran">قرآن</option>
                    <option value="noorani">قاعدة نورانية</option>
                    <option value="tafsir">تفسير</option>
                    <option value="fiqh">فقه</option>
                    <option value="hadith">حديث</option>
                    <option value="sirah">سيرة</option>
                    <option value="group">جماعية</option>
                    <option value="individual">فردية</option>
                    <option value="trial">تجريبية</option>
                    <option value="test">اختبار</option>
                    <option value="independent_recitation">تسميع</option>
                    <option value="scientific">مواد علمية</option>
                  </select>
                </label>

                <label>
                  <span>نوع التكرار</span>
                  <select
                    id="series-recurrence"
                    class="form-input"
                  >
                    <option value="weekly">أسبوعي</option>
                    <option value="biweekly">كل أسبوعين</option>
                    <option value="daily">يومي</option>
                    <option value="monthly">شهري</option>
                    <option value="once">مرة واحدة</option>
                    <option value="custom">مخصص</option>
                  </select>
                </label>

                <label>
                  <span>الفاصل</span>
                  <input
                    id="series-interval"
                    class="form-input"
                    type="number"
                    min="1"
                    value="1"
                    required
                  >
                </label>

                <label>
                  <span>من تاريخ</span>
                  <input
                    id="series-start-date"
                    class="form-input"
                    type="date"
                    required
                  >
                </label>



                <label>
                  <span>وقت البداية</span>
                  <input
                    id="series-start-time"
                    class="form-input"
                    type="time"
                    required
                  >
                </label>

                <label>
                  <span>وقت النهاية</span>
                  <input
                    id="series-end-time"
                    class="form-input"
                    type="time"
                    required
                  >
                </label>

                <div
                  id="series-weekdays"
                  style="grid-column:1/-1;"
                >
                  <span>أيام الأسبوع</span>
                  <div
                    style="
                      display:flex;
                      flex-wrap:wrap;
                      gap:12px;
                      margin-top:8px;
                    "
                  >
                    <label><input type="checkbox" name="series-day" value="0"> الأحد</label>
                    <label><input type="checkbox" name="series-day" value="1"> الإثنين</label>
                    <label><input type="checkbox" name="series-day" value="2"> الثلاثاء</label>
                    <label><input type="checkbox" name="series-day" value="3"> الأربعاء</label>
                    <label><input type="checkbox" name="series-day" value="4"> الخميس</label>
                    <label><input type="checkbox" name="series-day" value="5"> الجمعة</label>
                    <label><input type="checkbox" name="series-day" value="6"> السبت</label>
                  </div>
                </div>

                <label style="grid-column:1/-1;">
                  <span>ملاحظات</span>
                  <textarea
                    id="series-notes"
                    class="form-input"
                    rows="2"
                  ></textarea>
                </label>
              </div>

              <div
                id="series-error"
                style="display:none;margin-top:12px;"
              ></div>

              <div
                id="series-result"
                style="display:none;margin-top:12px;"
              ></div>

              <div
                style="
                  display:flex;
                  gap:10px;
                  margin-top:16px;
                  flex-wrap:wrap;
                "
              >
                <button
                  type="submit"
                  class="primary-button"
                  id="series-submit"
                >
                  إنشاء الجدول وتوليد الجلسات
                </button>

                <button
                  type="button"
                  class="secondary-button"
                  id="series-cancel"
                >
                  إلغاء
                </button>
              </div>
            </form>
          </div>
        `;

        box.style.display = "block";

        const form = box.querySelector("#schedule-series-form");
        const circle = box.querySelector("#series-circle");
        const teacher = box.querySelector("#series-teacher");
        const recurrence = box.querySelector("#series-recurrence");
        const weekdays = box.querySelector("#series-weekdays");
        const startDate = box.querySelector("#series-start-date");

        const errorBox = box.querySelector("#series-error");
        const resultBox = box.querySelector("#series-result");
        const submit = box.querySelector("#series-submit");

        const today =
          new Date().toLocaleDateString(
            "en-CA",
            { timeZone: "Africa/Cairo" }
          );

        startDate.value = today;

        const sync = () => {
          const needsDays =
            ["weekly", "biweekly", "custom"]
              .includes(recurrence.value);

          weekdays.style.display =
            needsDays ? "block" : "none";
        };

        circle.addEventListener("change", () => {
          const option =
            circle.options[circle.selectedIndex];

          const teacherId =
            option?.dataset?.teacherId || "";

          if (teacherId) {
            teacher.value = teacherId;
          }
        });

        recurrence.addEventListener("change", sync);

        box.querySelector("#series-cancel")
          ?.addEventListener("click", () => {
            box.innerHTML = "";
            box.style.display = "none";
          });

        form.addEventListener("submit", async event => {
          event.preventDefault();

          errorBox.style.display = "none";
          resultBox.style.display = "none";
          submit.disabled = true;
          submit.textContent = "جاري الإنشاء...";

          try {
            if (!startDate.value) {
              throw new Error(
                "اختر تاريخ بداية الجدول."
              );
            }

            const selectedDays =
              [...box.querySelectorAll(
                'input[name="series-day"]:checked'
              )].map(item => Number(item.value));

            if (
              ["weekly", "biweekly", "custom"]
                .includes(recurrence.value) &&
              !selectedDays.length
            ) {
              throw new Error(
                "اختر يومًا واحدًا على الأقل."
              );
            }

            const payload = {
              title:
                box.querySelector("#series-title")
                  .value.trim(),

              circle_id:
                circle.value
                  ? Number(circle.value)
                  : null,

              teacher_id:
                teacher.value
                  ? Number(teacher.value)
                  : null,

              student_id:
                box.querySelector("#series-student").value
                  ? Number(
                      box.querySelector("#series-student").value
                    )
                  : null,

              session_type:
                box.querySelector("#series-session-type").value,

              recurrence_type:
                recurrence.value,

              interval_value:
                Math.max(
                  1,
                  Number(
                    box.querySelector("#series-interval").value || 1
                  )
                ),

              start_date:
                startDate.value,

              start_time:
                box.querySelector("#series-start-time").value,

              end_time:
                box.querySelector("#series-end-time").value,

              weekdays:
                selectedDays,

              timezone:
                "Africa/Cairo",

              status:
                "active",

              notes:
                box.querySelector("#series-notes")
                  .value.trim() || null
            };

            const created =
              await this.apiPost(
                "/api/schedule-series",
                payload
              );

            const seriesId =
              created?.data?.id ??
              created?.id ??
              created?.series?.id;

            if (!seriesId) {
              throw new Error(
                "تم إنشاء الجدول لكن لم يتم إرجاع رقم الجدول."
              );
            }

            const generated =
              await this.apiPost(
                "/api/schedule-generate",
                {
                  series_id: Number(seriesId),
                  start_date: startDate.value,
                }
              );

            const count =
              generated?.data?.created?.length ??
              generated?.created?.length ??
              0;

            resultBox.innerHTML = `
              <div class="success-message">
                تم إنشاء الجدول بنجاح.
                تم توليد ${esc(count)} جلسة.
              </div>
            `;

            resultBox.style.display = "block";

            await this.renderScheduleCenter(title);

          } catch (error) {
            errorBox.textContent =
              error?.message ||
              "تعذر إنشاء الجدول.";

            errorBox.style.display = "block";

          } finally {
            submit.disabled = false;
            submit.textContent =
              "إنشاء الجدول وتوليد الجلسات";

            if (button) {
              button.disabled = false;
              button.textContent =
                "إضافة جدول متكرر";
            }
          }
        });

        sync();

      } catch (error) {
        alert(
          error?.message ||
          "تعذر تحميل بيانات الجدولة."
        );

        if (button) {
          button.disabled = false;
          button.textContent =
            "إضافة جدول متكرر";
        }
      }
    };

    content
      .querySelector("#schedule-new-series")
      ?.addEventListener(
        "click",
        openRecurringScheduleForm
      );



    const viewButtons =
      [...content.querySelectorAll("[data-view]")];

    const today =
      new Date().toLocaleDateString(
        "en-CA",
        { timeZone: "Africa/Cairo" }
      );

    dateInput.value = today;

    let currentView = "day";

    const addDays = (value, amount) => {
      const d =
        new Date(`${value}T12:00:00`);

      d.setDate(d.getDate() + amount);

      return d.toISOString().slice(0, 10);
    };

    const getRange = () => {
      const selected =
        dateInput.value || today;

      if (currentView === "day") {
        return {
          start_date: selected,
          end_date: selected
        };
      }

      const d =
        new Date(`${selected}T12:00:00`);

      if (currentView === "week") {
        const day = d.getDay();

        return {
          start_date: addDays(selected, -day),
          end_date: addDays(selected, 6 - day)
        };
      }

      const first =
        new Date(
          d.getFullYear(),
          d.getMonth(),
          1,
          12
        );

      const last =
        new Date(
          d.getFullYear(),
          d.getMonth() + 1,
          0,
          12
        );

      return {
        start_date:
          first.toISOString().slice(0, 10),
        end_date:
          last.toISOString().slice(0, 10)
      };
    };

    const formatDate = (value) => {
      if (!value) return "—";

      try {
        return new Intl.DateTimeFormat(
          "ar-EG",
          {
            weekday: "long",
            year: "numeric",
            month: "long",
            day: "numeric"
          }
        ).format(
          new Date(`${value}T12:00:00`)
        );
      } catch {
        return value;
      }
    };

    const render = async () => {
      loading.style.display = "block";
      grid.innerHTML = "";
      summary.innerHTML = "";

      try {
        const range = getRange();

        const params =
          new URLSearchParams(range);

        if (teacherSelect.value) {
          params.set(
            "teacher_id",
            teacherSelect.value
          );
        }

        if (circleSelect.value) {
          params.set(
            "circle_id",
            circleSelect.value
          );
        }

        if (typeSelect.value) {
          params.set(
            "session_type",
            typeSelect.value
          );
        }

        const response =
          await this.apiGet(
            `/api/schedule-center?${params.toString()}`
          );

        const data =
          response?.data || {};

        const sessions =
          Array.isArray(data.sessions)
            ? data.sessions
            : [];

        const leaves =
          Array.isArray(data.leaves)
            ? data.leaves
            : [];

        if (teacherSelect.options.length === 1) {
          (data.teachers || []).forEach(
            (teacher) => {
              teacherSelect.insertAdjacentHTML(
                "beforeend",
                `<option value="${this.escape(
                  teacher.id
                )}">${this.escape(
                  teacher.full_name
                )}</option>`
              );
            }
          );
        }

        if (circleSelect.options.length === 1) {
          (data.circles || []).forEach(
            (circle) => {
              circleSelect.insertAdjacentHTML(
                "beforeend",
                `<option value="${this.escape(
                  circle.id
                )}">${this.escape(
                  circle.name
                )}</option>`
              );
            }
          );
        }

        const completed =
          sessions.filter(
            (session) =>
              session.status === "completed"
          ).length;

        const cancelled =
          sessions.filter(
            (session) =>
              String(session.status || "")
                .toLowerCase()
                .includes("cancel")
          ).length;

        summary.innerHTML = `
          <div>
            <span>الفترة</span>
            <strong>${this.escape(
              currentView === "day"
                ? formatDate(range.start_date)
                : `${range.start_date} → ${range.end_date}`
            )}</strong>
          </div>

          <div>
            <span>الجلسات</span>
            <strong>${sessions.length}</strong>
          </div>

          <div>
            <span>مكتملة</span>
            <strong>${completed}</strong>
          </div>

          <div>
            <span>ملغاة</span>
            <strong>${cancelled}</strong>
          </div>

          <div>
            <span>إجازات معتمدة</span>
            <strong>${leaves.length}</strong>
          </div>
        `;

        if (!sessions.length && !leaves.length) {
          grid.innerHTML = `
            <div class="empty-state">
              <div class="empty-icon">◷</div>
              <h3>لا توجد جلسات في هذه الفترة</h3>
              <p>يمكنك تغيير التاريخ أو الفلاتر لعرض مواعيد أخرى.</p>
            </div>
          `;
        } else {
          const groups = {};

          sessions.forEach((session) => {
            const key =
              session.session_date || "unknown";

            if (!groups[key]) {
              groups[key] = [];
            }

            groups[key].push(session);
          });

          Object.entries(groups).forEach(
            ([date, daySessions]) => {
              const day =
                document.createElement("section");

              day.className =
                "schedule-day";

              day.innerHTML = `
                <div class="schedule-day-heading">
                  <strong>${this.escape(
                    formatDate(date)
                  )}</strong>
                  <span>${daySessions.length} جلسة</span>
                </div>
              `;

              daySessions.forEach(
                (session) => {
                  const card =
                    document.createElement("article");

                  card.className =
                    "schedule-session";

                  card.innerHTML = `
                    <div class="schedule-time">
                      <strong>${this.escape(
                        session.start_time || "—"
                      )}</strong>
                      <span>${this.escape(
                        session.end_time || "—"
                      )}</span>
                    </div>

                    <div class="schedule-session-main">
                      <strong>${this.escape(
                        session.circle_name ||
                        session.student_name ||
                        "جلسة"
                      )}</strong>

                      <span>
                        ${this.escape(
                          session.teacher_name ||
                          "بدون معلم محدد"
                        )}
                      </span>

                      <small>
                        ${this.escape(
                          session.session_type ||
                          "—"
                        )}
                      </small>
                    </div>

                    <span class="schedule-status status-${this.escape(
                      session.status || "scheduled"
                    )}">
                      ${this.escape(
                        session.status ||
                        "scheduled"
                      )}
                    </span>
                  `;

                  day.appendChild(card);
                }
              );

              grid.appendChild(day);
            }
          );

          leaves.forEach((leave) => {
            const card =
              document.createElement("article");

            card.className =
              "schedule-leave";

            card.innerHTML = `
              <strong>إجازة معتمدة</strong>
              <span>${this.escape(
                leave.teacher_name ||
                "معلم"
              )}</span>
              <small>
                ${this.escape(
                  leave.start_date
                )}
                →
                ${this.escape(
                  leave.end_date
                )}
              </small>
            `;

            grid.appendChild(card);
          });
        }
      } catch (error) {
        grid.innerHTML = `
          <div class="empty-state">
            <h3>تعذر تحميل الجدول</h3>
            <p>${this.escape(
              error.message ||
              "حدث خطأ غير متوقع."
            )}</p>
          </div>
        `;
      } finally {
        loading.style.display = "none";
      }
    };

    viewButtons.forEach((button) => {
      button.addEventListener(
        "click",
        () => {
          viewButtons.forEach(
            (item) =>
              item.classList.remove("active")
          );

          button.classList.add("active");

          currentView =
            button.dataset.view || "day";

          viewSelect.value = currentView;

          render();
        }
      );
    });

    viewSelect.addEventListener(
      "change",
      () => {
        currentView =
          viewSelect.value || "day";

        viewButtons.forEach(
          (button) => {
            button.classList.toggle(
              "active",
              button.dataset.view === currentView
            );
          }
        );

        render();
      }
    );

    [
      dateInput,
      teacherSelect,
      circleSelect,
      typeSelect
    ].forEach((element) => {
      element.addEventListener(
        "change",
        render
      );
    });

    refresh.addEventListener(
      "click",
      render
    );

    await render();
  }

  async renderCirclesModule(title) {
    const content = this.root.querySelector("#module-live-content");
    if (!content) return;

    let circles = [];

    const load = async () => {
      const result = await this.apiGet("/api/circles");
      circles = Array.isArray(result?.data) ? result.data : [];
    };

    const render = () => {
      const typeLabel = {
        individual: "فردية",
        group: "جماعية",
        pair: "زوجية",
        azhari: "أزهرية",
        intensive: "مكثفة"
      };

      const statusLabel = {
        active: "مفتوحة",
        inactive: "مغلقة مؤقتًا",
        full: "مكتملة (السعة)",
        completed: "مكتملة",
        closed: "مغلقة",
        archived: "مؤرشفة"
      };

      content.innerHTML = `
        <div class="section-heading">
          <div>
            <span class="eyebrow">إدارة الحلقات</span>
            <h3>${this.escape(title)}</h3>
            <p>الحلقات الفردية والجماعية — ${circles.length} سجل</p>
          </div>

          <div style="display:flex;gap:10px;flex-wrap:wrap;">
            <button type="button" class="primary-button" id="circle-new">
              إضافة حلقة
            </button>
            <button type="button" class="secondary-button" id="circle-refresh">
              تحديث
            </button>
          </div>
        </div>

        <div id="circle-form-container"
             style="display:none;margin:16px 0;"></div>

        <div class="table-wrap">
          ${
            circles.length
              ? `
                <table class="data-table">
                  <thead>
                    <tr>
                      <th>الحلقة</th>
                      <th>النوع</th>
                      <th>المعلم</th>
                      <th>السعة / الطالبات</th>
                      <th>المستوى</th>
                      <th>المسار</th>
                      <th>الحالة</th>
                      <th>إدارة</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${circles.map(c => `
                      <tr>
                        <td>${this.escape(c.name || "—")}</td>
                        <td>${this.escape(typeLabel[c.circle_type] || c.circle_type || "—")}</td>
                        <td>${this.escape(c.teacher_name || "—")}</td>
                        <td>${this.escape(c.enrolled_count ?? 0)} / ${this.escape(c.capacity ?? "—")}</td>
                        <td>${this.escape(c.level_name || "—")}</td>
                        <td>${this.escape(c.path_name || "—")}</td>
                        <td>${this.escape(statusLabel[c.status] || c.status || "—")}</td>
                        <td><button type="button" class="secondary-button" data-circle-edit="${Number(c.id)}">إدارة</button></td>
                      </tr>
                    `).join("")}
                  </tbody>
                </table>
              `
              : `
                <div class="empty-state">
                  <strong>لا توجد حلقات</strong>
                  <p>ابدئي بإنشاء أول حلقة من زر «إضافة حلقة».</p>
                </div>
              `
          }
        </div>
      `;

      content.querySelector("#circle-refresh")?.addEventListener(
        "click",
        async () => {
          await load();
          render();
        }
      );

      content.querySelector("#circle-new")?.addEventListener(
        "click",
        () => this.openCircleCreationForm(content)
      );

      content.querySelectorAll("[data-circle-edit]").forEach((button) => {
        button.addEventListener("click", () => this.openCircleEditForm(content, Number(button.dataset.circleEdit)));
      });
    };

    await load();
    render();
  }

  async openCircleCreationForm(content) {
    const box = content.querySelector("#circle-form-container");
    if (!box) return;

    box.innerHTML = `
      <div class="card">
        <div class="section-heading">
          <div>
            <span class="eyebrow">تشغيل</span>
            <h3>إضافة حلقة جديدة</h3>
          </div>
          <button type="button"
                  class="secondary-button"
                  id="circle-form-close">
            إغلاق
          </button>
        </div>

        <form id="circle-create-form">
          <div style="
            display:grid;
            grid-template-columns:repeat(auto-fit,minmax(220px,1fr));
            gap:12px;
          ">
            <label>
              <span>اسم الحلقة</span>
              <input id="circle-name" class="form-input" required>
            </label>

            <label>
              <span>نوع الحلقة</span>
              <select id="circle-type" class="form-input">
                <option value="group">جماعية</option>
                <option value="individual">فردية</option>
                <option value="pair">زوجية</option>
                <option value="azhari">أزهرية</option>
                <option value="intensive">مكثفة</option>
              </select>
            </label>

            <label>
              <span>الباقة</span>
              <select id="circle-package" class="form-input" required>
                <option value="">جاري التحميل...</option>
              </select>
            </label>

            <label>
              <span>المعلم</span>
              <select id="circle-teacher" class="form-input">
                <option value="">بدون تحديد</option>
              </select>
            </label>

            <label>
              <span>السعة</span>
              <input id="circle-capacity"
                     class="form-input"
                     type="number"
                     min="1"
                     value="10">
            </label>

            <label>
              <span>المستوى</span>
              <input id="circle-level" class="form-input">
            </label>

            <label>
              <span>المسار</span>
              <input id="circle-path" class="form-input">
            </label>

            <label style="grid-column:1/-1;">
              <span>ملاحظة الجدول</span>
              <textarea id="circle-schedule-note"
                        class="form-input"
                        rows="2"></textarea>
            </label>
          </div>

          <div id="circle-create-error"
               class="error-message"
               style="display:none;margin-top:12px;"></div>

          <div style="
            display:flex;
            gap:10px;
            margin-top:16px;
          ">
            <button type="submit"
                    class="primary-button"
                    id="circle-create-submit">
              إنشاء الحلقة
            </button>
            <button type="button"
                    class="secondary-button"
                    id="circle-create-cancel">
              إلغاء
            </button>
          </div>
        </form>
      </div>
    `;

    box.style.display = "block";

    const [packagesResult, teachersResult] = await Promise.all([
      this.apiGet("/api/packages"),
      this.apiGet("/api/teachers")
    ]);

    const packages = Array.isArray(packagesResult?.packages)
      ? packagesResult.packages
      : [];

    const teachers = Array.isArray(teachersResult?.data)
      ? teachersResult.data
      : [];

    const packageSelect = box.querySelector("#circle-package");
    const teacherSelect = box.querySelector("#circle-teacher");
    const typeSelect = box.querySelector("#circle-type");
    const capacityInput = box.querySelector("#circle-capacity");
    typeSelect?.addEventListener("change", () => {
      if (!capacityInput) return;
      if (typeSelect.value === "individual") capacityInput.value = "1";
      else if (typeSelect.value === "pair") capacityInput.value = "2";
    });

    packageSelect.innerHTML = `
      <option value="">اختر الباقة</option>
      ${packages
        .filter(p => p.status === "active")
        .map(p => `
          <option value="${this.escape(p.id)}">
            ${this.escape(p.name)} — ${this.escape(p.price)} ${this.escape(p.currency || "EGP")}
          </option>
        `).join("")}
    `;

    teacherSelect.innerHTML += teachers.map(t => `
      <option value="${this.escape(t.id)}">
        ${this.escape(t.full_name || "معلم")}
      </option>
    `).join("");

    box.querySelector("#circle-form-close")?.addEventListener(
      "click",
      () => {
        box.style.display = "none";
        box.innerHTML = "";
      }
    );

    box.querySelector("#circle-create-cancel")?.addEventListener(
      "click",
      () => {
        box.style.display = "none";
        box.innerHTML = "";
      }
    );

    box.querySelector("#circle-create-form")?.addEventListener(
      "submit",
      async event => {
        event.preventDefault();

        const error = box.querySelector("#circle-create-error");
        const submit = box.querySelector("#circle-create-submit");

        error.style.display = "none";
        submit.disabled = true;
        submit.textContent = "جاري الإنشاء...";

        try {
          const type = box.querySelector("#circle-type").value;

          await this.apiPost("/api/circles", {
            name: box.querySelector("#circle-name").value.trim(),
            circle_type: type,
            package_id: Number(packageSelect.value),
            teacher_id: teacherSelect.value
              ? Number(teacherSelect.value)
              : null,
            capacity: type === "individual"
              ? 1
              : Number(box.querySelector("#circle-capacity").value),
            level_name: box.querySelector("#circle-level").value.trim() || null,
            path_name: box.querySelector("#circle-path").value.trim() || null,
            schedule_note:
              box.querySelector("#circle-schedule-note").value.trim() || null,
            status: "active"
          });

          alert("تم إنشاء الحلقة بنجاح.");

          const refresh = content.querySelector("#circle-refresh");
          refresh?.click();
        } catch (errorValue) {
          error.textContent =
            errorValue?.message || "تعذر إنشاء الحلقة.";
          error.style.display = "block";
          submit.disabled = false;
          submit.textContent = "إنشاء الحلقة";
        }
      }
    );
  }

  async openCircleEditForm(content, circleId) {
    const box = content.querySelector("#circle-form-container");
    if (!box) return;

    box.style.display = "block";
    box.innerHTML = `<div class="card"><div class="empty-state">جارٍ تحميل الحلقة...</div></div>`;

    try {
      const [circleResult, packagesResult, teachersResult] = await Promise.all([
        this.apiGet(`/api/circles?id=${encodeURIComponent(circleId)}`),
        this.apiGet("/api/packages"),
        this.apiGet("/api/teachers")
      ]);
      const circle = circleResult?.data;
      if (!circle) throw new Error("الحلقة غير موجودة");
      const packages = Array.isArray(packagesResult?.packages) ? packagesResult.packages : [];
      const teachers = Array.isArray(teachersResult?.data) ? teachersResult.data : [];

      const typeLabels = { individual: "فردية", group: "جماعية", pair: "زوجية", azhari: "أزهرية", intensive: "مكثفة" };
      const statusOptions = [
        ["active", "مفتوحة"], ["completed", "مكتملة"], ["closed", "مغلقة"],
        ["inactive", "مغلقة مؤقتًا"], ["full", "مكتملة (السعة)"], ["archived", "مؤرشفة"]
      ];
      const dayNames = ["الأحد","الاثنين","الثلاثاء","الأربعاء","الخميس","الجمعة","السبت"];

      box.innerHTML = `
        <div class="card">
          <div class="section-heading">
            <div><span class="eyebrow">إدارة الحلقة #${circle.id}</span><h3>${this.escape(circle.name)}</h3><p>${this.escape(typeLabels[circle.circle_type] || circle.circle_type || "")} · ${(circle.students || []).length} / ${this.escape(circle.capacity ?? "—")} طالبة</p></div>
            <button type="button" class="secondary-button" id="circle-edit-close">إغلاق</button>
          </div>
          <form id="circle-edit-form">
            <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px;">
              <label><span>اسم الحلقة</span><input id="circle-edit-name" class="form-input" required value="${this.escape(circle.name || "")}"></label>
              <label><span>النوع</span><select id="circle-edit-type" class="form-input">${Object.entries(typeLabels).map(([v,l]) => `<option value="${v}" ${circle.circle_type === v ? "selected" : ""}>${l}</option>`).join("")}</select></label>
              <label><span>الباقة</span><select id="circle-edit-package" class="form-input" required>
                <option value="">اختر الباقة</option>
                ${packages.filter((p) => p.status === "active" || Number(p.id) === Number(circle.package_id)).map((p) => `<option value="${p.id}" ${Number(circle.package_id) === Number(p.id) ? "selected" : ""}>${this.escape(p.name)}</option>`).join("")}
              </select></label>
              <label><span>المعلمة</span><select id="circle-edit-teacher" class="form-input"><option value="">بدون تحديد</option>${teachers.map((t) => `<option value="${t.id}" ${Number(circle.teacher_id) === Number(t.id) ? "selected" : ""}>${this.escape(t.full_name)}</option>`).join("")}</select></label>
              <label><span>السعة</span><input id="circle-edit-capacity" class="form-input" type="number" min="1" value="${this.escape(circle.capacity ?? "")}"></label>
              <label><span>الحالة</span><select id="circle-edit-status" class="form-input">${statusOptions.map(([v,l]) => `<option value="${v}" ${circle.status === v ? "selected" : ""}>${l}</option>`).join("")}</select></label>
              <label><span>المستوى</span><input id="circle-edit-level" class="form-input" value="${this.escape(circle.level_name || "")}"></label>
              <label><span>المسار</span><input id="circle-edit-path" class="form-input" value="${this.escape(circle.path_name || "")}"></label>
              <label style="grid-column:1/-1;"><span>ملاحظة الجدول</span><textarea id="circle-edit-schedule-note" class="form-input" rows="2">${this.escape(circle.schedule_note || "")}</textarea></label>
            </div>
            <div id="circle-edit-error" class="error-message" style="display:none;margin-top:12px;"></div>
            <div style="display:flex;gap:10px;margin-top:14px;flex-wrap:wrap;">
              <button type="submit" class="primary-button" id="circle-edit-submit">حفظ التعديلات</button>
              <button type="button" class="secondary-button" id="circle-edit-cancel">إلغاء</button>
            </div>
          </form>
          <div style="margin-top:16px;">
            <h4>الطالبات (${(circle.students || []).length})</h4>
            <div class="dash-list">
              ${(circle.students || []).length ? circle.students.map((st) => `<div class="dash-row"><div><strong>${this.escape(st.full_name)}</strong><small>${this.escape(st.student_code || "")} · ${this.escape(st.enrollment_status || "")}</small></div></div>`).join("") : `<p class="muted">لا توجد طالبات في الحلقة.</p>`}
            </div>
            <h4 style="margin-top:14px;">جدول الحلقة</h4>
            <div class="dash-list">
              ${(circle.slots || []).length ? circle.slots.map((slot) => `<div class="dash-row"><div><strong>${dayNames[Number(slot.weekday)] || slot.weekday}</strong><small>${this.escape(slot.start_time || "")} - ${this.escape(slot.end_time || "")}${slot.title ? ` · ${this.escape(slot.title)}` : ""}</small></div></div>`).join("") : `<p class="muted">لا توجد مواعيد مسجلة.</p>`}
            </div>
          </div>
        </div>`;

      const hide = () => { box.style.display = "none"; box.innerHTML = ""; };
      box.querySelector("#circle-edit-close")?.addEventListener("click", hide);
      box.querySelector("#circle-edit-cancel")?.addEventListener("click", hide);

      const typeSel = box.querySelector("#circle-edit-type");
      const capInput = box.querySelector("#circle-edit-capacity");
      typeSel?.addEventListener("change", () => {
        if (!capInput) return;
        if (typeSel.value === "individual") capInput.value = "1";
        else if (typeSel.value === "pair") capInput.value = "2";
      });

      box.querySelector("#circle-edit-form")?.addEventListener("submit", async (event) => {
        event.preventDefault();
        const error = box.querySelector("#circle-edit-error");
        const submit = box.querySelector("#circle-edit-submit");
        const type = typeSel.value;
        const pkgValue = box.querySelector("#circle-edit-package").value;
        error.style.display = "none";
        submit.disabled = true;
        submit.textContent = "جارٍ الحفظ...";
        try {
          await this.apiPatch("/api/circles", {
            id: Number(circle.id),
            name: box.querySelector("#circle-edit-name").value.trim(),
            circle_type: type,
            package_id: pkgValue ? Number(pkgValue) : null,
            teacher_id: box.querySelector("#circle-edit-teacher").value ? Number(box.querySelector("#circle-edit-teacher").value) : null,
            capacity: type === "individual" ? 1 : Number(capInput.value),
            level_name: box.querySelector("#circle-edit-level").value.trim() || null,
            path_name: box.querySelector("#circle-edit-path").value.trim() || null,
            schedule_note: box.querySelector("#circle-edit-schedule-note").value.trim() || null,
            status: box.querySelector("#circle-edit-status").value,
          });
          alert("تم حفظ تعديلات الحلقة");
          hide();
          content.querySelector("#circle-refresh")?.click();
        } catch (errorValue) {
          error.textContent = errorValue?.message || "تعذر حفظ التعديلات.";
          error.style.display = "block";
          submit.disabled = false;
          submit.textContent = "حفظ التعديلات";
        }
      });
    } catch (error) {
      box.innerHTML = `<div class="card"><div class="empty-state"><h3>تعذر تحميل الحلقة</h3><p>${this.escape(error?.message || "")}</p></div></div>`;
    }
  }

  async renderTrialSessionsModule(title) {
    const content = this.root.querySelector("#module-live-content");
    if (!content) return;

    const isStaff = this.isStaff();
    let teachers = [];

    if (isStaff) {
      try {
        const result = await this.apiGet("/api/teachers");
        teachers = Array.isArray(result?.data) ? result.data : [];
      } catch { teachers = []; }
    }

    const message = { html: "" };

    const load = async () => {
      content.innerHTML = `
        <div class="section-heading">
          <div><span class="eyebrow">القبول والتجريب</span><h3>${this.escape(title)}</h3><p>الحلقة التجريبية للمسار الفردي فقط: الإدارة تحدد الموعد، والمعلمة تسجل النتيجة وتوصية المستوى، ثم تبني الإدارة القبول عليها.</p></div>
          <button class="secondary-button" id="trial-refresh" type="button">تحديث</button>
        </div>
        <div id="trial-message">${message.html}</div>
        <div id="trial-list"><div class="empty-state">جارٍ التحميل...</div></div>
      `;
      content.querySelector("#trial-refresh")?.addEventListener("click", () => load());

      const list = content.querySelector("#trial-list");
      const msg = content.querySelector("#trial-message");

      try {
        const result = await this.apiGet("/api/admissions?scope=trial");
        const rows = Array.isArray(result?.data) ? result.data : [];

        if (!rows.length) {
          list.innerHTML = `<div class="empty-state"><h3>لا توجد طلبات فردية</h3><p>طلبات الحلقة التجريبية تظهر هنا بعد تقديم طلب مسار فردي.</p></div>`;
          return;
        }

        list.innerHTML = rows.map((row) => {
          const scheduled = Boolean(row.trial_session_id);
          const completed = row.admission_test_status === "completed";
          const isAssignedTeacher = this.hasRole("teacher") && Number(this.user?.teacher_id) === Number(row.trial_teacher_id || row.trial_session_teacher_id);
          const canRecord = isStaff || isAssignedTeacher;
          return `
            <section class="content-card" style="margin-top:12px;" data-trial-id="${row.id}">
              <div class="section-heading">
                <div>
                  <span class="eyebrow">طلب فردي · ${this.escape(row.reference_code || "")}</span>
                  <h4>${this.escape(row.full_name)}</h4>
                  <p>${this.escape(row.phone || "—")} · العمر: ${this.escape(String(row.age ?? "—"))} · المحفوظ: ${this.escape(String(row.memorized_juz ?? "—"))} جزء · مستوى القرآن: ${this.escape(row.reading_level || "—")} · التجويد: ${this.escape(row.tajweed_level || "—")}</p>
                </div>
                <span class="status-pill">${this.escape(row.decision_status || "pending")} · ${this.escape(completed ? "اكتملت التجريبية" : scheduled ? "مجدولة" : "بانتظار موعد")}</span>
              </div>
              ${scheduled ? `<p><strong>موعد التجريبية:</strong> ${this.escape(row.trial_scheduled_for || [row.trial_date, row.trial_start_time, row.trial_end_time].filter(Boolean).join(" "))} · <strong>المعلمة:</strong> ${this.escape(row.trial_teacher_name || "—")}</p>` : `<p class="muted">لم يُحدد موعد الحلقة التجريبية بعد.</p>`}
              ${completed ? `<p><strong>النتيجة:</strong> ${this.escape(row.trial_result || "—")} · <strong>التوصية:</strong> ${this.escape(row.trial_recommendation || "—")}${row.proposed_level_id ? ` · <strong>المستوى المقترح:</strong> ${this.escape(String(row.proposed_level_id))}` : ""}</p>` : ""}

              ${isStaff && !completed ? `
                <form class="trial-schedule-form" data-id="${row.id}" style="margin-top:12px;border-top:1px solid #e5e7eb;padding-top:12px;">
                  <strong>تحديد موعد الحلقة التجريبية</strong>
                  <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px;margin-top:8px;">
                    <select name="teacher_id" class="form-input" required>${teachers.map((t) => `<option value="${t.id}" ${Number(row.trial_teacher_id) === Number(t.id) ? "selected" : ""}>${this.escape(t.full_name)}</option>`).join("")}</select>
                    <input name="session_date" type="date" class="form-input" required value="${this.escape(row.trial_date || "")}">
                    <input name="start_time" type="time" class="form-input" required value="${this.escape(row.trial_start_time || "")}">
                    <input name="end_time" type="time" class="form-input" required value="${this.escape(row.trial_end_time || "")}">
                    <button type="submit" class="primary-button">${scheduled ? "تحديث الموعد" : "جدولة التجريبية"}</button>
                  </div>
                </form>` : ""}

              ${canRecord && !completed ? `
                <form class="trial-result-form" data-id="${row.id}" style="margin-top:12px;border-top:1px solid #e5e7eb;padding-top:12px;">
                  <strong>نتيجة الحلقة التجريبية وتوصية المستوى</strong>
                  <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px;margin-top:8px;">
                    <input name="result" class="form-input" placeholder="النتيجة (مثال: جيدة جدًا)" required>
                    <input name="recommendation" class="form-input" placeholder="التوصية (مثال: الحلقة المتوسطة)" required>
                    <input name="proposed_level_id" class="form-input" type="number" min="1" placeholder="رقم المستوى المقترح">
                    <input name="notes" class="form-input" placeholder="ملاحظات">
                    <button type="submit" class="primary-button">تسجيل النتيجة</button>
                  </div>
                </form>` : ""}

              ${isStaff && completed && row.status !== "converted" && !["accepted", "rejected"].includes(row.decision_status) ? `<button type="button" class="primary-button" style="margin-top:10px;" data-trial-accept="${row.id}">قبول الطلب وتحويله لطالبة</button>` : ""}
            </section>`;
        }).join("");

        list.querySelectorAll(".trial-schedule-form").forEach((form) => {
          form.addEventListener("submit", async (event) => {
            event.preventDefault();
            const data = new FormData(form);
            try {
              await this.apiPatch(`/api/admissions?id=${form.dataset.id}`, {
                action: "schedule-trial",
                teacher_id: Number(data.get("teacher_id")),
                session_date: data.get("session_date"),
                start_time: data.get("start_time"),
                end_time: data.get("end_time"),
              });
              message.html = `<div class="quick-strip">تم تحديد موعد الحلقة التجريبية.</div>`;
              await load();
            } catch (error) {
              msg.innerHTML = `<div class="quick-strip">${this.escape(error?.message || "تعذر تحديد الموعد.")}</div>`;
            }
          });
        });

        list.querySelectorAll(".trial-result-form").forEach((form) => {
          form.addEventListener("submit", async (event) => {
            event.preventDefault();
            const data = new FormData(form);
            try {
              await this.apiPatch(`/api/admissions?id=${form.dataset.id}`, {
                action: "trial-result",
                result: data.get("result"),
                recommendation: data.get("recommendation"),
                proposed_level_id: data.get("proposed_level_id") || null,
                notes: data.get("notes") || null,
              });
              message.html = `<div class="quick-strip">تم تسجيل نتيجة الحلقة التجريبية.</div>`;
              await load();
            } catch (error) {
              msg.innerHTML = `<div class="quick-strip">${this.escape(error?.message || "تعذر تسجيل النتيجة.")}</div>`;
            }
          });
        });

        list.querySelectorAll("[data-trial-accept]").forEach((button) => {
          button.addEventListener("click", async () => {
            if (!confirm("قبول الطلب وتحويله إلى حساب وطالبة؟")) return;
            button.disabled = true;
            try {
              const result = await this.apiPatch(`/api/admissions?id=${button.dataset.trialAccept}`, { action: "convert" });
              const password = result?.data?.temporary_password;
              message.html = `<div class="quick-strip">تم القبول.${password ? ` كلمة المرور المؤقتة: <strong>${this.escape(password)}</strong>` : ""}</div>`;
              await load();
            } catch (error) {
              msg.innerHTML = `<div class="quick-strip">${this.escape(error?.message || "تعذر القبول.")}</div>`;
            }
          });
        });
      } catch (error) {
        list.innerHTML = `<div class="empty-state"><h3>تعذر تحميل الطلبات التجريبية</h3><p>${this.escape(error?.message || "")}</p></div>`;
      }
    };

    await load();
  }

  async renderGuardiansModule(title) {
    const content = this.root.querySelector("#module-live-content");
    if (!content) return;

    const isStaff = this.isStaff();
    const isGuardian = this.hasRole("guardian");
    let students = [];

    if (isStaff) {
      try {
        const result = await this.apiGet("/api/students");
        students = Array.isArray(result?.data) ? result.data : [];
      } catch { students = []; }
    }

    const message = { html: "" };

    const load = async () => {
      content.innerHTML = `
        <div class="section-heading">
          <div><span class="eyebrow">ملفات أولياء الأمور</span><h3>${this.escape(isGuardian ? "ملفي وأبنائي" : title)}</h3><p>حساب ولي أمر واحد يجمع كل الأبناء في مكان واحد.</p></div>
          <button class="secondary-button" id="guardians-refresh" type="button">تحديث</button>
        </div>
        <div id="guardian-message">${message.html}</div>
        ${isStaff ? `
          <div class="content-card" style="margin-top:12px;">
            <div class="section-heading"><div><span class="eyebrow">ربط حساب</span><h4>إنشاء/ربط ولي أمر بطالبة</h4></div></div>
            <form id="guardian-create-form" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:10px;">
              <input name="full_name" class="form-input" placeholder="اسم ولي الأمر" required>
              <input name="phone" class="form-input" placeholder="هاتف ولي الأمر" required>
              <input name="email" class="form-input" type="email" placeholder="البريد (اختياري)">
              <input name="relationship" class="form-input" placeholder="صلة القرابة (الأم/الأب)">
              <select name="student_id" class="form-input" required>
                <option value="">اختاري الطالبة</option>
                ${students.map((s) => `<option value="${s.id}">${this.escape(s.full_name)} — ${this.escape(s.student_code || "")}</option>`).join("")}
              </select>
              <label style="display:flex;align-items:center;gap:6px;"><input type="checkbox" name="is_primary"> ولي أمر رئيسي</label>
              <button type="submit" class="primary-button">حفظ وربط</button>
            </form>
          </div>` : ""}
        <div id="guardian-list"><div class="empty-state">جارٍ التحميل...</div></div>
      `;

      content.querySelector("#guardians-refresh")?.addEventListener("click", () => load());
      const list = content.querySelector("#guardian-list");
      const msg = content.querySelector("#guardian-message");

      content.querySelector("#guardian-create-form")?.addEventListener("submit", async (event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        try {
          const result = await this.apiPost("/api/guardians?action=create", {
            full_name: data.get("full_name"),
            phone: data.get("phone"),
            email: data.get("email") || null,
            relationship: data.get("relationship") || null,
            student_id: Number(data.get("student_id")),
            is_primary: data.get("is_primary") === "on",
          });
          const pwd = result?.data?.temporary_password;
          message.html = `<div class="quick-strip">تم حفظ ولي الأمر وربطه بالطالبة.${pwd ? ` كلمة المرور المؤقتة: <strong>${this.escape(pwd)}</strong>` : ""}</div>`;
          await load();
        } catch (error) {
          msg.innerHTML = `<div class="quick-strip">${this.escape(error?.message || "تعذر حفظ ولي الأمر.")}</div>`;
        }
      });

      try {
        const result = await this.apiGet("/api/guardians");
        const rows = Array.isArray(result?.data) ? result.data : [];

        if (!rows.length) {
          list.innerHTML = `<div class="empty-state"><h3>لا توجد ملفات أولياء أمور</h3></div>`;
          return;
        }

        list.innerHTML = rows.map((guardian) => `
          <section class="content-card" style="margin-top:12px;">
            <div class="section-heading">
              <div><span class="eyebrow">ولي أمر #${guardian.id}</span><h4>${this.escape(guardian.full_name)}</h4><p>${this.escape(guardian.phone || "—")}${guardian.email ? ` · ${this.escape(guardian.email)}` : ""}${guardian.relationship ? ` · ${this.escape(guardian.relationship)}` : ""}</p></div>
              <span class="status-pill">${Number(guardian.children_count || 0)} أبناء</span>
            </div>
            <div class="dash-list">
              ${(guardian.children || []).length ? (guardian.children || []).map((child) => `<div class="dash-row"><div><strong>${this.escape(child.full_name)}</strong><small>${this.escape(child.student_code || "")} · ${this.escape((child.circles || []).map((c) => c.name).join("، ") || "لا حلقات")}</small></div><span class="status-pill">${child.is_primary ? "رئيسي" : "مرتبط"}</span></div>`).join("") : `<p class="muted">لا يوجد أبناء مرتبطون بعد.</p>`}
            </div>
          </section>`).join("");
      } catch (error) {
        list.innerHTML = `<div class="empty-state"><h3>تعذر تحميل أولياء الأمور</h3><p>${this.escape(error?.message || "")}</p></div>`;
      }
    };

    await load();
  }

  async renderStudentsModule(title) {
    const content = this.root.querySelector("#module-live-content");
    if (!content) return;

    const isStaff = this.isStaff();
    const isStudent = this.hasRole("student") && !isStaff;
    const isGuardian = this.hasRole("guardian") && !isStaff;
    const canProfile = isStaff || isStudent || isGuardian;
    const canManage = isStaff;

    if (isStudent) title = "ملفي";
    else if (isGuardian) title = "أبنائي";

    let students = [];

    const loadStudents = async (search = "", status = "") => {
      const params = new URLSearchParams();

      if (search.trim()) {
        params.set("search", search.trim());
      }

      if (status) {
        params.set("status", status);
      }

      const query = params.toString();
      const result = await this.apiGet(
        `/api/students${query ? `?${query}` : ""}`
      );

      return Array.isArray(result?.data)
        ? result.data
        : [];
    };

    const statusLabels = {
      active: "نشط",
      inactive: "غير نشط",
      suspended: "موقوف",
      graduated: "متخرج",
      deleted: "محذوف"
    };

    const render = () => {
      content.innerHTML = `
        <div class="students-page">

          <div class="students-page-header">
            <div class="students-page-title">
              <span class="eyebrow">إدارة الطلاب</span>
              <h3>${this.escape(title)}</h3>
              <p>
                إدارة ملفات الطلاب والبيانات الأساسية والحالة.
              </p>
            </div>

            <div class="students-page-actions">
              <div class="students-count">
                عدد السجلات:
                <strong>${students.length}</strong>
              </div>

              <button class="secondary-button" type="button" id="student-export">
                تصدير CSV
              </button>

              ${canManage ? `<button
                class="primary-button students-add-button"
                type="button"
                id="student-new"
              >
                ＋ إضافة طالبة
              </button>` : ""}
            </div>
          </div>

          <div class="card students-filters-card">
            <div class="students-filters">

              <div class="students-filter-field students-search-field">
                <label for="student-search">بحث عن طالب</label>
                <input
                  id="student-search"
                  class="form-input"
                  type="search"
                  placeholder="الاسم أو الكود أو الهاتف..."
                  autocomplete="off"
                >
              </div>

              <div class="students-filter-field">
                <label for="student-status-filter">حالة الطالب</label>
                <select
                  id="student-status-filter"
                  class="form-input"
                >
                  <option value="">كل الحالات</option>
                  <option value="active">نشط</option>
                  <option value="inactive">غير نشط</option>
                  <option value="suspended">موقوف</option>
                  <option value="graduated">متخرج</option>
                  <option value="deleted">محذوف</option>
                </select>
              </div>

              <button
                class="secondary-button students-search-button"
                type="button"
                id="student-search-button"
              >
                بحث
              </button>

            </div>
          </div>

          <div id="student-form-container" style="display:none;"></div>

          <div class="card students-table-card">

            <div class="students-table-heading">
              <div>
                <span class="eyebrow">قائمة الطلاب</span>
                <h4>الطلاب المسجلون</h4>
              </div>

              <span class="students-table-count">
                ${students.length} طالب
              </span>
            </div>

            ${
              students.length
                ? `
                  <div class="table-wrap students-desktop-table">
                    <table class="data-table students-table">
                      <thead>
                        <tr>
                          <th>الاسم</th>
                          <th>الكود</th>
                          <th>الهاتف</th>
                          <th>ولي الأمر</th>
                          <th>المستوى</th>
                          <th>الحالة</th>
                          <th>إجراء</th>
                        </tr>
                      </thead>

                      <tbody>
                        ${students.map((student) => `
                          <tr>
                            <td class="student-name-cell">
                              ${this.escape(student.full_name || "—")}
                            </td>

                            <td class="student-code-cell">
                              ${this.escape(student.student_code || "—")}
                            </td>

                            <td>
                              ${this.escape(student.phone || "—")}
                            </td>

                            <td>
                              ${this.escape(student.guardian_name || "—")}
                            </td>

                            <td>
                              ${this.escape(student.educational_level || "—")}
                            </td>

                            <td>
                              <span class="status-pill student-status-pill">
                                ${this.escape(
                                  statusLabels[student.status] ||
                                  student.status ||
                                  "—"
                                )}
                              </span>
                            </td>

                            <td class="student-action-cell">
                              <div style="display:flex;gap:6px;flex-wrap:wrap;">
                                ${canProfile ? `<button class="secondary-button" type="button" data-student-profile="${Number(student.id)}">الملف الكامل</button>` : ""}
                                ${canManage ? `<button
                                  class="secondary-button student-edit-button"
                                  type="button"
                                  data-student-edit="${Number(student.id)}"
                                >
                                  تعديل
                                </button>` : ""}
                              </div>
                            </td>
                          </tr>
                        `).join("")}
                      </tbody>
                    </table>
                  </div>

                  <div class="students-mobile-list">
                    ${students.map((student) => `
                      <article class="student-mobile-card">

                        <div class="student-mobile-card-header">
                          <div class="student-mobile-identity">
                            <div class="student-mobile-avatar">
                              ${this.escape(
                                String(student.full_name || "ط").trim().charAt(0) || "ط"
                              )}
                            </div>

                            <div class="student-mobile-name">
                              <h4>
                                ${this.escape(student.full_name || "—")}
                              </h4>

                              <span>
                                ${this.escape(student.student_code || "—")}
                              </span>
                            </div>
                          </div>

                          <span class="status-pill student-status-pill">
                            ${this.escape(
                              statusLabels[student.status] ||
                              student.status ||
                              "—"
                            )}
                          </span>
                        </div>

                        <div class="student-mobile-details">

                          <div class="student-mobile-detail">
                            <span>الهاتف</span>
                            <strong>
                              ${this.escape(student.phone || "—")}
                            </strong>
                          </div>

                          <div class="student-mobile-detail">
                            <span>ولي الأمر</span>
                            <strong>
                              ${this.escape(student.guardian_name || "—")}
                            </strong>
                          </div>

                          <div class="student-mobile-detail">
                            <span>المستوى</span>
                            <strong>
                              ${this.escape(student.educational_level || "—")}
                            </strong>
                          </div>

                        </div>

                        ${canProfile ? `<button class="primary-button" type="button" data-student-profile="${Number(student.id)}">عرض الملف الكامل</button>` : ""}
                        ${canManage ? `<button
                          class="primary-button student-mobile-edit"
                          type="button"
                          data-student-edit="${Number(student.id)}"
                        >
                          تعديل بيانات الطالب
                        </button>` : ""}

                      </article>
                    `).join("")}
                  </div>
                `
                : `
                  <div class="empty-state students-empty-state">
                    <div class="empty-icon">✦</div>
                    <h3>لا توجد بيانات</h3>
                    <p>لا توجد سجلات طلاب مطابقة للبحث الحالي.</p>
                  </div>
                `
            }

          </div>
        </div>
      `;

      const searchInput =
        this.root.querySelector("#student-search");

      const statusFilter =
        this.root.querySelector("#student-status-filter");

      const searchButton =
        this.root.querySelector("#student-search-button");

      const newButton =
        this.root.querySelector("#student-new");

      searchButton?.addEventListener("click", async () => {
        try {
          searchButton.disabled = true;
          searchButton.textContent = "جارٍ البحث...";

          students = await loadStudents(
            searchInput?.value || "",
            statusFilter?.value || ""
          );

          render();
        } catch (error) {
          content.innerHTML = `
            <div class="error-message">
              ${this.escape(
                error?.message || "تعذر تحميل الطلاب."
              )}
            </div>
          `;
        }
      });

      searchInput?.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          searchButton?.click();
        }
      });

      newButton?.addEventListener("click", () => {
        this.renderStudentForm();
      });

      content.querySelector("#student-export")?.addEventListener("click", () => {
        const params = new URLSearchParams({ format: "csv" });
        const searchValue = searchInput?.value?.trim();
        const statusValue = statusFilter?.value;
        if (searchValue) params.set("search", searchValue);
        if (statusValue) params.set("status", statusValue);
        const link = document.createElement("a");
        link.href = `/api/students?${params.toString()}`;
        link.download = "";
        document.body.appendChild(link);
        link.click();
        link.remove();
      });

      this.root
        .querySelectorAll("[data-student-profile]")
        .forEach((button) => {
          button.addEventListener("click", () => {
            this.renderStudentProfile(Number(button.dataset.studentProfile));
          });
        });

      this.root
        .querySelectorAll("[data-student-edit]")
        .forEach((button) => {
          button.addEventListener("click", () => {
            this.renderStudentForm(
              Number(button.dataset.studentEdit)
            );
          });
        });
    };

    try {
      students = await loadStudents();
      render();
    } catch (error) {
      content.innerHTML = `
        <div class="empty-state">
          <div class="empty-icon">!</div>
          <h3>تعذر تحميل الطلاب</h3>
          <p>${this.escape(
            error?.message || "حدث خطأ أثناء تحميل بيانات الطلاب."
          )}</p>
          <button
            class="secondary-button"
            type="button"
            id="students-retry"
          >
            إعادة المحاولة
          </button>
        </div>
      `;

      this.root
        .querySelector("#students-retry")
        ?.addEventListener(
          "click",
          () => this.renderStudentsModule(title)
        );
    }
  }

  async renderStudentProfile(studentId) {
    const container = this.root.querySelector("#student-form-container");
    if (!container) return;

    const isStaff = this.isStaff();
    container.style.display = "block";
    container.innerHTML = `<div class="card" style="margin:16px 0;"><div class="empty-state">جارٍ تحميل الملف الكامل...</div></div>`;

    try {
      const result = await this.apiGet(`/api/students?id=${encodeURIComponent(studentId)}`);
      const student = result?.data;
      if (!student || Array.isArray(student)) throw new Error("الطالبة غير متاحة");

      let allCircles = [];
      if (isStaff) {
        try {
          const circlesResult = await this.apiGet("/api/circles");
          allCircles = Array.isArray(circlesResult?.data) ? circlesResult.data : [];
        } catch { allCircles = []; }
      }

      const circleRows = (student.circles || []).map((circle) => {
        const slots = (circle.slots || []).map((slot) => `${["الأحد","الاثنين","الثلاثاء","الأربعاء","الخميس","الجمعة","السبت"][Number(slot.weekday)] || slot.weekday} ${slot.start_time || ""}-${slot.end_time || ""}`).join(" · ");
        return `<div class="dash-row"><div><strong>${this.escape(circle.name)}</strong><small>${this.escape(circle.circle_type || "")} · المعلمة: ${this.escape(circle.teacher_name || "—")} · الحالة: ${this.escape(circle.status || "—")}${slots ? ` · المواعيد: ${this.escape(slots)}` : ""}</small></div><span class="status-pill">${this.escape(circle.start_date || "")}</span></div>`;
      }).join("") || `<p class="muted">لا توجد حلقات مرتبطة.</p>`;

      const guardianRows = (student.guardians || []).map((g) => `<div class="dash-row"><div><strong>${this.escape(g.full_name)}</strong><small>${this.escape(g.relationship || "—")} · ${this.escape(g.phone || "—")}${g.email ? ` · ${this.escape(g.email)}` : ""}</small></div><span class="status-pill">${g.is_primary ? "رئيسي" : "مرتبط"}</span></div>`).join("") || `<p class="muted">${this.escape(student.guardian_name || "لا يوجد ولي أمر مسجل")} ${this.escape(student.guardian_phone || "")}</p>`;

      const transferRows = (student.transfers || []).map((t) => `<div class="dash-row"><div><strong>${this.escape(t.from_circle_name || "—")} ← ${this.escape(t.to_circle_name || "—")}</strong><small>${this.escape(t.effective_date || t.transfer_date || "")} · السبب: ${this.escape(t.reason || "—")}</small></div></div>`).join("") || `<p class="muted">لا يوجد سجل نقل.</p>`;

      const warningRows = (student.attendance_warnings || []).map((w) => `<div class="dash-row"><div><strong>تنبيه غياب — شهر ${this.escape(w.month_key || "")}${w.circle_name ? ` · ${this.escape(w.circle_name)}` : ""}</strong><small>عدد الغيابات غير المعذورة: ${this.escape(String(w.absence_count ?? 0))} · الحالة: ${this.escape(w.status || "")}${w.action_taken ? ` · الإجراء: ${this.escape(w.action_taken)}` : ""} · ${this.escape(w.message || "")}</small></div><span class="status-pill ${w.status === "open" ? "" : "gold"}">${w.status === "resolved" ? "محلول" : w.status === "open" ? "مفتوح" : "اطلاع"}</span></div>`).join("") || `<p class="muted">لا توجد تنبيهات غياب.</p>`;

      const docRows = (student.documents || []).map((d) => `<div class="dash-row"><div><strong>${this.escape(d.title || d.document_type || "مستند")}</strong><small>${this.escape(d.document_type || "")} · ${this.escape(d.status || "")} · ${this.escape(d.created_at || "")}</small></div>${d.url ? `<a class="secondary-button" href="${this.escape(d.url)}" target="_blank" rel="noopener">فتح</a>` : ""}</div>`).join("") || `<p class="muted">لا توجد مستندات مرفوعة.</p>`;

      const sponsorship = student.sponsorship || null;
      const subscription = student.subscription || null;
      const activeCircleIds = new Set((student.circles || []).map((c) => Number(c.id)));
      const targetOptions = allCircles.filter((c) => !activeCircleIds.has(Number(c.id)) && ["active","full"].includes(String(c.status || "active")));

      container.innerHTML = `
        <div class="card" style="margin:16px 0;padding:18px;">
          <div class="section-heading">
            <div>
              <span class="eyebrow">ملف الطالبة · ${this.escape(student.student_code || "")}</span>
              <h3>${this.escape(student.full_name)}</h3>
              <p>${this.escape(student.phone || "—")}${student.email ? ` · ${this.escape(student.email)}` : ""} · الحالة: ${this.escape(student.status || "—")}</p>
            </div>
            <div style="display:flex;gap:8px;flex-wrap:wrap;">
              ${isStaff ? `<button class="primary-button" id="profile-edit" type="button">تعديل البيانات</button>` : ""}
              <button class="secondary-button" id="profile-close" type="button">إغلاق</button>
            </div>
          </div>

          <div class="dash-list" style="margin-top:12px;">
            <div class="dash-row"><div><strong>البيانات الأساسية</strong><small>النوع: ${this.escape(student.gender || "—")} · الميلاد: ${this.escape(student.birth_date || "—")} · صفة ولي الأمر: ${this.escape(student.guardian_relationship || "—")} · المستوى التعليمي: ${this.escape(student.educational_level || "—")}</small></div></div>
            <div class="dash-row"><div><strong>المستوى والحفظ</strong><small>مستوى القرآن: ${this.escape(student.quran_level || "—")} · التجويد: ${this.escape(student.tajweed_level || "—")} · محفوظ: ${this.escape(String(student.memorized_juz ?? "—"))} جزء / ${this.escape(String(student.memorized_surahs_count ?? "—"))} سورة · مراجَع: ${this.escape(String(student.reviewed_juz ?? "—"))} جزء</small></div></div>
          </div>

          <h4 style="margin-top:16px;">الحلقات والجدول</h4>
          <div class="dash-list">${circleRows}</div>

          <h4 style="margin-top:16px;">ولي الأمر</h4>
          <div class="dash-list">${guardianRows}</div>

          <h4 style="margin-top:16px;">الكفالة والاشتراك</h4>
          <div class="dash-list">
            <div class="dash-row"><div><strong>الكفالة</strong><small>${sponsorship ? `${this.escape(sponsorship.sponsor_name || sponsorship.full_name || "كفيل")} · ${this.escape(sponsorship.status || "")} · ${this.escape(sponsorship.start_date || "")}` : "لا توجد كفالة"}</small></div></div>
            <div class="dash-row"><div><strong>الاشتراك</strong><small>${subscription ? `${this.escape(subscription.package_name || "باقة")} · ${this.escape(subscription.status || "")} · ${this.escape(String(subscription.amount ?? subscription.price ?? ""))} ${this.escape(subscription.currency || "")}` : "لا يوجد اشتراك"}</small></div></div>
          </div>

          <h4 style="margin-top:16px;">تنبيهات الغياب</h4>
          <div class="dash-list">${warningRows}</div>

          <h4 style="margin-top:16px;">سجل النقل الموحد</h4>
          <div class="dash-list">${transferRows}</div>
          ${isStaff ? `
            <form id="profile-transfer-form" style="margin-top:10px;display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:8px;">
              <select name="to_circle_id" class="form-input" required><option value="">الحلقة الجديدة</option>${targetOptions.map((c) => `<option value="${c.id}">${this.escape(c.name)} (${this.escape(c.status || "")})</option>`).join("")}</select>
              <input name="effective_date" type="date" class="form-input" required value="${new Date().toISOString().slice(0,10)}">
              <input name="reason" class="form-input" placeholder="سبب النقل (مطلوب)" required>
              <button type="submit" class="primary-button">نقل الطالبة</button>
            </form>` : ""}

          <h4 style="margin-top:16px;">المستندات</h4>
          <div class="dash-list">${docRows}</div>
          <form id="profile-upload-form" style="margin-top:10px;display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:8px;">
            <input name="file" type="file" class="form-input" accept="application/pdf,image/png,image/jpeg,image/webp" required>
            <select name="document_type" class="form-input">
              <option value="student_document">مستند الطالبة</option>
              <option value="guardian_photo">صورة ولي الأمر</option>
              <option value="acceptance_proof">إثبات القبول</option>
              <option value="other">أخرى</option>
            </select>
            <input name="title" class="form-input" placeholder="عنوان المستند" required>
            <button type="submit" class="primary-button">رفع المستند</button>
          </form>
          <p class="muted" style="margin-top:6px;">المسموح: PDF أو PNG/JPG/WebP، بحد أقصى 20 ميجابايت.</p>
        </div>`;

      container.querySelector("#profile-close")?.addEventListener("click", () => {
        container.style.display = "none";
        container.innerHTML = "";
      });
      container.querySelector("#profile-edit")?.addEventListener("click", () => {
        this.renderStudentForm(studentId);
      });

      container.querySelector("#profile-upload-form")?.addEventListener("submit", async (event) => {
        event.preventDefault();
        const form = event.currentTarget;
        const data = new FormData(form);
        data.append("student_id", String(studentId));
        if (!data.get("title")) data.set("title", data.get("document_type") || "مستند");
        const button = form.querySelector("button[type=submit]");
        if (button) button.disabled = true;
        try {
          const response = await fetch("/api/uploads", { method: "POST", credentials: "include", body: data });
          const payload = await response.json().catch(() => ({}));
          if (!response.ok || payload.success === false) {
            throw new Error(payload?.error?.message || payload?.message || payload?.error || "تعذر رفع المستند");
          }
          alert("تم رفع المستند بنجاح");
          await this.renderStudentProfile(studentId);
        } catch (error) {
          alert(error?.message || "تعذر رفع المستند");
          if (button) button.disabled = false;
        }
      });

      container.querySelector("#profile-transfer-form")?.addEventListener("submit", async (event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        try {
          const fromCircleId = Number((student.circles || [])[0]?.id || 0);
          if (!fromCircleId) throw new Error("الطالبة غير مرتبطة بحلقة حالية");
          await this.apiPost("/api/transfers", {
            student_id: Number(studentId),
            from_circle_id: fromCircleId,
            to_circle_id: Number(data.get("to_circle_id")),
            effective_date: data.get("effective_date"),
            reason: data.get("reason"),
          });
          alert("تم نقل الطالبة وتسجيل العملية في السجل");
          await this.renderStudentProfile(studentId);
        } catch (error) {
          alert(error?.message || "تعذر نقل الطالبة");
        }
      });
    } catch (error) {
      container.innerHTML = `<div class="card" style="margin:16px 0;"><div class="empty-state"><h3>تعذر تحميل ملف الطالبة</h3><p>${this.escape(error?.message || "")}</p></div></div>`;
    }
  }

  async renderStudentForm(studentId = null) {
    const container =
      this.root.querySelector("#student-form-container");

    if (!container) return;

    let student = null;

    if (studentId) {
      try {
        const result = await this.apiGet(
          `/api/students?id=${encodeURIComponent(studentId)}`
        );

        student = Array.isArray(result?.data)
          ? result.data[0] || null
          : result?.data || null;

        if (!student) {
          throw new Error("لم يتم العثور على الطالب.");
        }
      } catch (error) {
        alert(error?.message || "تعذر تحميل بيانات الطالب.");
        return;
      }
    }

    const value = (key) =>
      this.escape(
        student?.[key] ??
        ""
      );

    container.style.display = "block";

    container.innerHTML = `
      <div class="card" style="margin:16px 0;">
        <div class="section-heading">
          <div>
            <span class="eyebrow">
              ${studentId ? "تعديل بيانات الطالب" : "طالب جديد"}
            </span>
            <h3>
              ${studentId ? "تعديل ملف الطالب" : "إضافة طالب"}
            </h3>
            <p>
              أدخل البيانات الأساسية للطالب وبيانات ولي الأمر.
            </p>
          </div>
        </div>

        <form id="student-form" class="student-form">
          <div class="student-form-fields">
            <div>
              <label for="student-full-name">اسم الطالب *</label>
              <input
                id="student-full-name"
                class="form-input"
                type="text"
                name="full_name"
                required
                value="${value("full_name")}"
              >
            </div>

            <div>
              <label for="student-code">كود الطالب</label>
              <input
                id="student-code"
                class="form-input"
                type="text"
                name="student_code"
                value="${value("student_code")}"
                placeholder="يُنشأ تلقائيًا إذا تُرك فارغًا"
              >
            </div>

            <div>
              <label for="student-phone">هاتف الطالب</label>
              <input
                id="student-phone"
                class="form-input"
                type="tel"
                name="phone"
                value="${value("phone")}"
              >
            </div>

            <div>
              <label for="student-email">البريد الإلكتروني</label>
              <input
                id="student-email"
                class="form-input"
                type="email"
                name="email"
                value="${value("email")}"
              >
            </div>

            <div>
              <label for="student-gender">النوع</label>
              <select
                id="student-gender"
                class="form-input"
                name="gender"
              >
                <option value="">غير محدد</option>
                <option value="male" ${student?.gender === "male" ? "selected" : ""}>
                  ذكر
                </option>
                <option value="female" ${student?.gender === "female" ? "selected" : ""}>
                  أنثى
                </option>
              </select>
            </div>

            <div>
              <label for="student-birth-date">تاريخ الميلاد</label>
              <input
                id="student-birth-date"
                class="form-input"
                type="date"
                name="birth_date"
                value="${value("birth_date")}"
              >
            </div>

            <div>
              <label for="student-guardian-name">اسم ولي الأمر</label>
              <input
                id="student-guardian-name"
                class="form-input"
                type="text"
                name="guardian_name"
                value="${value("guardian_name")}"
              >
            </div>

            <div>
              <label for="student-guardian-phone">هاتف ولي الأمر</label>
              <input
                id="student-guardian-phone"
                class="form-input"
                type="tel"
                name="guardian_phone"
                value="${value("guardian_phone")}"
              >
            </div>

            <div>
              <label for="student-guardian-email">بريد ولي الأمر</label>
              <input
                id="student-guardian-email"
                class="form-input"
                type="email"
                name="guardian_email"
                value="${value("guardian_email")}"
              >
            </div>

            <div>
              <label for="student-country">الدولة</label>
              <input
                id="student-country"
                class="form-input"
                type="text"
                name="country"
                value="${value("country") || "مصر"}"
              >
            </div>

            <div>
              <label for="student-educational-level">المستوى التعليمي</label>
              <input
                id="student-educational-level"
                class="form-input"
                type="text"
                name="educational_level"
                value="${value("educational_level")}"
              >
            </div>

            <div>
              <label for="student-guardian-relationship">صفة ولي الأمر</label>
              <input id="student-guardian-relationship" class="form-input" type="text" name="guardian_relationship" value="${value("guardian_relationship")}" placeholder="الأم / الأب / الأخ">
            </div>

            <div>
              <label for="student-quran-level">مستوى القرآن</label>
              <input id="student-quran-level" class="form-input" type="text" name="quran_level" value="${value("quran_level")}" placeholder="مبتدئة / متوسطة / متقدمة">
            </div>

            <div>
              <label for="student-tajweed-level">مستوى التجويد</label>
              <input id="student-tajweed-level" class="form-input" type="text" name="tajweed_level" value="${value("tajweed_level")}" placeholder="أساسيات / متقدم">
            </div>

            <div>
              <label for="student-memorized-juz">عدد الأجزاء المحفوظة</label>
              <input id="student-memorized-juz" class="form-input" type="number" min="0" max="30" name="memorized_juz" value="${student?.memorized_juz ?? ""}">
            </div>

            <div>
              <label for="student-memorized-surahs">عدد السور المحفوظة</label>
              <input id="student-memorized-surahs" class="form-input" type="number" min="0" max="114" name="memorized_surahs_count" value="${student?.memorized_surahs_count ?? ""}">
            </div>

            <div>
              <label for="student-reviewed-juz">عدد الأجزاء المراجَعة</label>
              <input id="student-reviewed-juz" class="form-input" type="number" min="0" max="30" name="reviewed_juz" value="${student?.reviewed_juz ?? ""}">
            </div>

            <div>
              <label for="student-status">الحالة</label>
              <select
                id="student-status"
                class="form-input"
                name="status"
              >
                <option value="active" ${(!student?.status || student?.status === "active") ? "selected" : ""}>
                  نشط
                </option>
                <option value="inactive" ${student?.status === "inactive" ? "selected" : ""}>
                  غير نشط
                </option>
                <option value="suspended" ${student?.status === "suspended" ? "selected" : ""}>
                  موقوف
                </option>
                <option value="graduated" ${student?.status === "graduated" ? "selected" : ""}>
                  متخرج
                </option>
                <option value="deleted" ${student?.status === "deleted" ? "selected" : ""}>
                  محذوف
                </option>
              </select>
            </div>

            <div class="student-form-full">
              <label for="student-address">العنوان</label>
              <input
                id="student-address"
                class="form-input"
                type="text"
                name="address"
                value="${value("address")}"
              >
            </div>

            <div class="student-form-full">
              <label for="student-notes">ملاحظات</label>
              <textarea
                id="student-notes"
                class="form-input"
                name="notes"
                rows="4"
              >${value("notes")}</textarea>
            </div>
          </div>

          <div
            id="student-form-message"
            class="student-form-message"
          ></div>

          <div class="student-form-actions">
            <button
              class="primary-button"
              type="submit"
              id="student-save"
            >
              ${studentId ? "حفظ التعديلات" : "إضافة الطالب"}
            </button>

            <button
              class="secondary-button"
              type="button"
              id="student-cancel"
            >
              إلغاء
            </button>
          </div>
        </form>
      </div>
    `;

    const form =
      this.root.querySelector("#student-form");

    const saveButton =
      this.root.querySelector("#student-save");

    const cancelButton =
      this.root.querySelector("#student-cancel");

    const message =
      this.root.querySelector("#student-form-message");

    cancelButton?.addEventListener("click", () => {
      container.innerHTML = "";
      container.style.display = "none";
    });

    form?.addEventListener("submit", async (event) => {
      event.preventDefault();

      const formData =
        new FormData(form);

      const body = {
        full_name:
          String(formData.get("full_name") || "").trim(),

        student_code:
          String(formData.get("student_code") || "").trim() || null,

        gender:
          String(formData.get("gender") || "").trim() || null,

        birth_date:
          String(formData.get("birth_date") || "").trim() || null,

        phone:
          String(formData.get("phone") || "").trim() || null,

        email:
          String(formData.get("email") || "").trim() || null,

        guardian_name:
          String(formData.get("guardian_name") || "").trim() || null,

        guardian_phone:
          String(formData.get("guardian_phone") || "").trim() || null,

        guardian_email:
          String(formData.get("guardian_email") || "").trim() || null,

        address:
          String(formData.get("address") || "").trim() || null,

        country:
          String(formData.get("country") || "").trim() || "مصر",

        educational_level:
          String(formData.get("educational_level") || "").trim() || null,

        guardian_relationship:
          String(formData.get("guardian_relationship") || "").trim() || null,

        quran_level:
          String(formData.get("quran_level") || "").trim() || null,

        tajweed_level:
          String(formData.get("tajweed_level") || "").trim() || null,

        memorized_juz:
          formData.get("memorized_juz") === "" ? null : Number(formData.get("memorized_juz")),

        memorized_surahs_count:
          formData.get("memorized_surahs_count") === "" ? null : Number(formData.get("memorized_surahs_count")),

        reviewed_juz:
          formData.get("reviewed_juz") === "" ? null : Number(formData.get("reviewed_juz")),

        notes:
          String(formData.get("notes") || "").trim() || null,

        status:
          String(formData.get("status") || "active")
      };

      if (!body.full_name) {
        message.innerHTML = `
          <div class="error-message">
            اسم الطالب مطلوب.
          </div>
        `;
        return;
      }

      saveButton.disabled = true;
      saveButton.textContent = "جارٍ الحفظ...";

      try {
        let response;

        if (studentId) {
          response = await fetch(
            "/api/students",
            {
              method: "PATCH",
              credentials: "include",
              headers: {
                "Content-Type": "application/json",
                Accept: "application/json"
              },
              body: JSON.stringify({
                id: Number(studentId),
                ...body
              })
            }
          );
        } else {
          response = await fetch(
            "/api/students",
            {
              method: "POST",
              credentials: "include",
              headers: {
                "Content-Type": "application/json",
                Accept: "application/json"
              },
              body: JSON.stringify(body)
            }
          );
        }

        const data =
          await response.json().catch(() => ({}));

        if (!response.ok) {
          throw new Error(
            data?.error ||
            data?.message ||
            "تعذر حفظ بيانات الطالب."
          );
        }

        container.innerHTML = "";
        container.style.display = "none";

        await this.renderStudentsModule(title);
      } catch (error) {
        message.innerHTML = `
          <div class="error-message">
            ${this.escape(
              error?.message ||
              "حدث خطأ أثناء حفظ بيانات الطالب."
            )}
          </div>
        `;

        saveButton.disabled = false;
        saveButton.textContent =
          studentId
            ? "حفظ التعديلات"
            : "إضافة الطالب";
      }
    });
  }

  async renderTeachersModule(title) {
    const content =
      this.root.querySelector("#module-live-content");

    if (!content) return;

    let rows = [];

    const load = async () => {
      const search =
        this.root.querySelector("#teacher-search")?.value?.trim() || "";

      const status =
        this.root.querySelector("#teacher-status-filter")?.value || "";

      const params = new URLSearchParams();

      if (search) params.set("search", search);
      if (status) params.set("status", status);

      const endpoint =
        params.toString()
          ? `/api/teachers?${params.toString()}`
          : "/api/teachers";

      const data = await this.apiGet(endpoint);

      rows = Array.isArray(data?.data)
        ? data.data
        : Array.isArray(data?.results)
          ? data.results
          : [];

      render();
    };

    const statusLabel = (status) => ({
      active: "نشط",
      inactive: "غير نشط",
      suspended: "موقوف"
    }[status] || status || "—");

    const render = () => {
      content.innerHTML = `
        <div class="section-heading">
          <div>
            <span class="eyebrow">إدارة فريق الأكاديمية</span>
            <h3>${this.escape(title)}</h3>
            <p>
              إضافة المعلمين وتعديل بياناتهم وحالاتهم.
              عدد السجلات: <strong>${rows.length}</strong>
            </p>
          </div>

          <div style="display:flex;gap:10px;flex-wrap:wrap;">
            <button
              class="primary-button"
              id="teacher-new"
              type="button"
            >
              إضافة معلم
            </button>

            <button
              class="secondary-button"
              id="teacher-refresh"
              type="button"
            >
              تحديث
            </button>
          </div>
        </div>

        <div
          style="
            display:grid;
            grid-template-columns:minmax(220px,1fr) 220px;
            gap:12px;
            margin:16px 0;
          "
        >
          <input
            id="teacher-search"
            class="form-input"
            type="search"
            placeholder="بحث بالاسم أو الكود أو الهاتف أو البريد"
            value="${this.escape(
              this.root.querySelector("#teacher-search")?.value || ""
            )}"
          >

          <select
            id="teacher-status-filter"
            class="form-input"
          >
            <option value="">كل الحالات</option>
            <option value="active">نشط</option>
            <option value="inactive">غير نشط</option>
            <option value="suspended">موقوف</option>
          </select>
        </div>

        <div id="teacher-form-container" style="display:none;"></div>

        <div class="table-wrap">
          ${
            rows.length
              ? `
                <table class="data-table">
                  <thead>
                    <tr>
                      <th>الاسم</th>
                      <th>الكود</th>
                      <th>الهاتف</th>
                      <th>البريد</th>
                      <th>التخصص</th>
                      <th>الخبرة</th>
                      <th>الحالة</th>
                      <th>إجراء</th>
                    </tr>
                  </thead>

                  <tbody>
                    ${rows.map((row) => `
                      <tr>
                        <td>${this.escape(row?.full_name || "—")}</td>
                        <td>${this.escape(row?.teacher_code || "—")}</td>
                        <td>${this.escape(row?.phone || "—")}</td>
                        <td>${this.escape(row?.email || "—")}</td>
                        <td>${this.escape(row?.specialization || "—")}</td>
                        <td>
                          ${this.escape(
                            row?.experience_years === null ||
                            row?.experience_years === undefined
                              ? "0"
                              : String(row.experience_years)
                          )}
                        </td>
                        <td>${this.escape(statusLabel(row?.status))}</td>
                        <td>
                          <div style="display:flex;gap:6px;flex-wrap:wrap;">
                            <button
                              type="button"
                              class="secondary-button teacher-profile"
                              data-id="${this.escape(String(row?.id ?? ""))}"
                            >
                              الملف
                            </button>
                            <button
                              type="button"
                              class="secondary-button teacher-edit"
                              data-id="${this.escape(String(row?.id ?? ""))}"
                            >
                              تعديل
                            </button>
                          </div>
                        </td>
                      </tr>
                    `).join("")}
                  </tbody>
                </table>
              `
              : `
                <div class="empty-state">
                  <div class="empty-icon">✦</div>
                  <h3>لا يوجد معلمون</h3>
                  <p>
                    لا توجد سجلات مطابقة حاليًا.
                    يمكنك إضافة أول معلم من زر «إضافة معلم».
                  </p>
                </div>
              `
          }
        </div>
      `;

      const statusFilter =
        content.querySelector("#teacher-status-filter");

      statusFilter.value = "";

      const currentStatus =
        new URLSearchParams(window.location.search).get(
          "teacher_status"
        );

      if (currentStatus) {
        statusFilter.value = currentStatus;
      }

      content.querySelector("#teacher-new")?.addEventListener(
        "click",
        () => this.renderTeacherForm()
      );

      content.querySelector("#teacher-refresh")?.addEventListener(
        "click",
        () => load()
      );

      content.querySelectorAll(".teacher-profile").forEach((button) => {
        button.addEventListener("click", () => {
          this.renderTeacherProfile(
            Number(button.dataset.id)
          );
        });
      });

      content.querySelectorAll(".teacher-edit").forEach((button) => {
        button.addEventListener("click", () => {
          this.renderTeacherForm(
            Number(button.dataset.id)
          );
        });
      });

      content.querySelector("#teacher-search")?.addEventListener(
        "keydown",
        (event) => {
          if (event.key === "Enter") {
            load();
          }
        }
      );

      statusFilter?.addEventListener(
        "change",
        () => load()
      );
    };

    try {
      await load();
    } catch (error) {
      content.innerHTML = `
        <div class="error-message">
          ${this.escape(
            error?.message ||
            "تعذر تحميل بيانات المعلمين."
          )}
        </div>
      `;
    }
  }

  async renderTeacherProfile(teacherId) {
    const container =
      this.root.querySelector("#teacher-form-container");

    if (!container || !teacherId) return;

    container.style.display = "block";
    container.innerHTML = `
      <div class="card" style="margin:16px 0;">
        <div class="section-heading">
          <div>
            <span class="eyebrow">ملف المعلم</span>
            <h3>جاري تحميل الملف...</h3>
            <p>ملف المعلم 360° — البيانات المهنية والأكاديمية والتشغيلية.</p>
          </div>
        </div>
      </div>
    `;

    try {
      const result = await this.apiGet(
        `/api/teachers?id=${encodeURIComponent(teacherId)}`
      );

      const teacher = Array.isArray(result?.data)
        ? result.data[0] || null
        : result?.data || null;

      if (!teacher) {
        throw new Error("لم يتم العثور على المعلم.");
      }

      const esc = (value) =>
        this.escape(value ?? "—");

      const statusLabels = {
        active: "نشط",
        inactive: "غير نشط",
        suspended: "موقوف"
      };

      container.innerHTML = `
        <div class="card" style="margin:16px 0;">
          <div class="section-heading">
            <div>
              <span class="eyebrow">Teacher 360°</span>
              <h3>${esc(teacher.full_name)}</h3>
              <p>
                ${esc(teacher.teacher_code || "بدون كود")}
                · ${esc(statusLabels[teacher.status] || teacher.status)}
              </p>
            </div>

            <div style="display:flex;gap:8px;flex-wrap:wrap;">
              <button
                type="button"
                class="secondary-button"
                id="teacher-profile-edit"
              >
                تعديل الملف
              </button>

              <button
                type="button"
                class="secondary-button"
                id="teacher-profile-close"
              >
                إغلاق
              </button>
            </div>
          </div>

          <div
            style="
              display:grid;
              grid-template-columns:repeat(auto-fit,minmax(180px,1fr));
              gap:12px;
              margin-top:16px;
            "
          >
            <div class="card">
              <strong>الهاتف</strong>
              <div>${esc(teacher.phone)}</div>
            </div>

            <div class="card">
              <strong>البريد الإلكتروني</strong>
              <div>${esc(teacher.email)}</div>
            </div>

            <div class="card">
              <strong>التخصص</strong>
              <div>${esc(teacher.specialization)}</div>
            </div>

            <div class="card">
              <strong>سنوات الخبرة</strong>
              <div>${esc(teacher.experience_years ?? 0)}</div>
            </div>
          </div>

          <div style="margin-top:16px;">
            <h4>البيانات المهنية</h4>
            <p><strong>المؤهلات:</strong> ${esc(teacher.qualifications)}</p>
            <p><strong>الرواية:</strong> ${esc(teacher.riwaya)}</p>
            <p><strong>الإجازة:</strong> ${esc(teacher.ijaza)}</p>
            <p><strong>نبذة:</strong> ${esc(teacher.bio)}</p>
            <p><strong>ملاحظات إدارية:</strong> ${esc(teacher.notes)}</p>
          </div>

          <div style="margin-top:16px;">
            <h4>الحلقات والجدول</h4>
            <div class="dash-list">
              ${(teacher.circles || []).length ? (teacher.circles || []).map((circle) => {
                const slotText = (circle.slots || []).map((slot) => `${["الأحد","الاثنين","الثلاثاء","الأربعاء","الخميس","الجمعة","السبت"][Number(slot.weekday)] || slot.weekday} ${slot.start_time || ""}-${slot.end_time || ""}`).join(" · ");
                return `<div class="dash-row"><div><strong>${esc(circle.name)}</strong><small>${esc(circle.circle_type || "")} · ${esc(circle.status || "")}${slotText ? ` · ${esc(slotText)}` : ""}</small></div></div>`;
              }).join("") : `<p class="muted">لا توجد حلقات مسندة.</p>`}
            </div>
            <h4 style="margin-top:12px;">الإجازات</h4>
            <div class="dash-list">
              ${(teacher.leaves || []).length ? (teacher.leaves || []).map((leave) => `<div class="dash-row"><div><strong>${esc(leave.leave_type || "إجازة")}</strong><small>${esc(leave.start_date || "")} ← ${esc(leave.end_date || "")}</small></div><span class="status-pill">${esc(leave.status || "")}</span></div>`).join("") : `<p class="muted">لا توجد إجازات مسجلة.</p>`}
            </div>
          </div>

          <div
            style="
              display:grid;
              grid-template-columns:repeat(auto-fit,minmax(180px,1fr));
              gap:12px;
              margin-top:20px;
            "
          >
            <button
              type="button"
              class="secondary-button teacher-profile-section"
              data-section="circles"
            >
              الحلقات
            </button>

            <button
              type="button"
              class="secondary-button teacher-profile-section"
              data-section="students"
            >
              الطلاب
            </button>

            <button
              type="button"
              class="secondary-button teacher-profile-section"
              data-section="sessions"
            >
              الجلسات
            </button>

            <button
              type="button"
              class="secondary-button teacher-profile-section"
              data-section="schedule"
            >
              الجدول
            </button>

            <button
              type="button"
              class="secondary-button teacher-profile-section"
              data-section="leaves"
            >
              الإجازات
            </button>

            <button
              type="button"
              class="secondary-button teacher-profile-section"
              data-section="documents"
            >
              المستندات
            </button>
          </div>

          <div
            id="teacher-profile-live"
            style="margin-top:20px;"
          >
            <div class="empty-state">
              <h3>مركز ملف المعلم</h3>
              <p>
                اختر أحد الأقسام لعرض بياناته من الأنظمة الحالية.
              </p>
            </div>
          </div>
        </div>
      `;

      container.querySelector("#teacher-profile-close")?.addEventListener(
        "click",
        () => {
          container.innerHTML = "";
          container.style.display = "none";
        }
      );

      container.querySelector("#teacher-profile-edit")?.addEventListener(
        "click",
        () => this.renderTeacherForm(Number(teacherId))
      );

      container.querySelectorAll(".teacher-profile-section").forEach(
        (button) => {
          button.addEventListener("click", async () => {
            const target =
              container.querySelector("#teacher-profile-live");

            if (!target) return;

            const section = button.dataset.section;

            target.innerHTML = `
              <div class="card">
                <h4>جارٍ تحميل ${esc(button.textContent)}...</h4>
              </div>
            `;

            try {
              if (section === "circles") {
                const result = await this.apiGet(
                  `/api/circles?teacher_id=${encodeURIComponent(teacherId)}`
                );

                const rows = Array.isArray(result?.data)
                  ? result.data
                  : [];

                const typeLabels = {
                  individual: "فردية",
                  group: "جماعية"
                };

                const statusLabels = {
                  active: "نشطة",
                  inactive: "غير نشطة",
                  full: "مكتملة",
                  archived: "مؤرشفة"
                };

                target.innerHTML = `
                  <div class="card">
                    <div class="section-heading">
                      <div>
                        <span class="eyebrow">التكليف الأكاديمي</span>
                        <h4>حلقات المعلم</h4>
                        <p>الحلقات المرتبطة بهذا المعلم من النظام الحالي.</p>
                      </div>
                      <strong>${rows.length}</strong>
                    </div>

                    ${
                      rows.length
                        ? `
                          <div class="table-wrap">
                            <table class="data-table">
                              <thead>
                                <tr>
                                  <th>الحلقة</th>
                                  <th>النوع</th>
                                  <th>المستوى</th>
                                  <th>المسار</th>
                                  <th>السعة</th>
                                  <th>الحالة</th>
                                </tr>
                              </thead>
                              <tbody>
                                ${rows.map((row) => `
                                  <tr>
                                    <td>${esc(row.name)}</td>
                                    <td>${esc(typeLabels[row.circle_type] || row.circle_type)}</td>
                                    <td>${esc(row.level_name)}</td>
                                    <td>${esc(row.path_name)}</td>
                                    <td>${esc(row.capacity ?? "—")}</td>
                                    <td>${esc(statusLabels[row.status] || row.status)}</td>
                                  </tr>
                                `).join("")}
                              </tbody>
                            </table>
                          </div>
                        `
                        : `
                          <div class="empty-state">
                            <h3>لا توجد حلقات</h3>
                            <p>لا توجد حلقات مرتبطة بهذا المعلم حاليًا.</p>
                          </div>
                        `
                    }
                  </div>
                `;

                return;
              }

              if (section === "sessions") {
                const result = await this.apiGet(
                  `/api/sessions?teacher_id=${encodeURIComponent(teacherId)}`
                );

                const rows = Array.isArray(result?.data)
                  ? result.data
                  : [];

                const typeLabels = {
                  quran: "قرآن",
                  noorani: "قاعدة نورانية",
                  tafsir: "تفسير",
                  fiqh: "فقه",
                  hadith: "حديث",
                  sirah: "سيرة",
                  group: "جماعية",
                  individual: "فردية",
                  trial: "تجريبية",
                  test: "اختبار",
                  independent_recitation: "تسميع مستقل",
                  scientific: "مادة علمية",
                  admin_meeting: "اجتماع إداري",
                  teacher_leave: "إجازة معلم",
                  closed_slot: "فترة مغلقة"
                };

                const statusLabels = {
                  scheduled: "مجدولة",
                  started: "بدأت",
                  completed: "مكتملة",
                  cancelled: "ملغاة",
                  postponed: "مؤجلة",
                  no_show: "لم يحضر",
                  substitute: "بديل",
                  rescheduled: "معاد جدولتها"
                };

                target.innerHTML = `
                  <div class="card">
                    <div class="section-heading">
                      <div>
                        <span class="eyebrow">السجل التشغيلي</span>
                        <h4>جلسات المعلم</h4>
                        <p>الجلسات المسجلة للمعلم في النظام الحالي.</p>
                      </div>
                      <strong>${rows.length}</strong>
                    </div>

                    ${
                      rows.length
                        ? `
                          <div class="table-wrap">
                            <table class="data-table">
                              <thead>
                                <tr>
                                  <th>التاريخ</th>
                                  <th>الوقت</th>
                                  <th>النوع</th>
                                  <th>الحلقة</th>
                                  <th>الحالة</th>
                                </tr>
                              </thead>
                              <tbody>
                                ${rows.map((row) => `
                                  <tr>
                                    <td>${esc(row.session_date)}</td>
                                    <td>${esc(row.start_time)} — ${esc(row.end_time)}</td>
                                    <td>${esc(typeLabels[row.session_type] || row.session_type)}</td>
                                    <td>${esc(row.circle_name)}</td>
                                    <td>${esc(statusLabels[row.status] || row.status)}</td>
                                  </tr>
                                `).join("")}
                              </tbody>
                            </table>
                          </div>
                        `
                        : `
                          <div class="empty-state">
                            <h3>لا توجد جلسات</h3>
                            <p>لا توجد جلسات مسجلة لهذا المعلم حاليًا.</p>
                          </div>
                        `
                    }
                  </div>
                `;

                return;
              }

              if (section === "schedule") {
                const today =
                  new Date().toLocaleDateString(
                    "en-CA",
                    { timeZone: "Africa/Cairo" }
                  );

                const response = await this.apiGet(
                  `/api/schedule-center?teacher_id=${encodeURIComponent(
                    teacherId
                  )}&start_date=${encodeURIComponent(
                    today
                  )}&end_date=${encodeURIComponent(
                    today
                  )}`
                );

                const data =
                  response?.data || {};

                const sessions =
                  Array.isArray(data.sessions)
                    ? data.sessions
                    : [];

                const series =
                  Array.isArray(data.series)
                    ? data.series
                    : [];

                const leaves =
                  Array.isArray(data.leaves)
                    ? data.leaves
                    : [];

                const typeLabels = {
                  quran: "قرآن",
                  noorani: "قاعدة نورانية",
                  tafsir: "تفسير",
                  fiqh: "فقه",
                  hadith: "حديث",
                  sirah: "سيرة",
                  group: "جماعية",
                  individual: "فردية",
                  trial: "تجريبية",
                  test: "اختبار",
                  independent_recitation: "تسميع مستقل",
                  scientific: "مادة علمية",
                  admin_meeting: "اجتماع إداري",
                  teacher_leave: "إجازة معلم",
                  closed_slot: "فترة مغلقة"
                };

                const statusLabels = {
                  scheduled: "مجدولة",
                  started: "بدأت",
                  completed: "مكتملة",
                  cancelled: "ملغاة",
                  postponed: "مؤجلة",
                  no_show: "لم يحضر",
                  substitute: "بديل",
                  rescheduled: "معاد جدولتها"
                };

                const recurrenceLabels = {
                  once: "مرة واحدة",
                  daily: "يومي",
                  weekly: "أسبوعي",
                  biweekly: "كل أسبوعين",
                  monthly: "شهري",
                  custom: "مخصص"
                };

                const formatDate = (value) => {
                  if (!value) return "—";

                  try {
                    return new Intl.DateTimeFormat(
                      "ar-EG",
                      {
                        year: "numeric",
                        month: "long",
                        day: "numeric"
                      }
                    ).format(
                      new Date(`${value}T12:00:00`)
                    );
                  } catch {
                    return value;
                  }
                };

                const sessionRows = sessions
                  .map((row) => `
                    <tr>
                      <td>${esc(formatDate(row.session_date))}</td>
                      <td>
                        ${esc(row.start_time || "—")}
                        —
                        ${esc(row.end_time || "—")}
                      </td>
                      <td>
                        ${esc(
                          typeLabels[row.session_type] ||
                          row.session_type ||
                          "—"
                        )}
                      </td>
                      <td>
                        ${esc(
                          row.circle_name ||
                          row.student_name ||
                          "—"
                        )}
                      </td>
                      <td>
                        ${esc(
                          statusLabels[row.status] ||
                          row.status ||
                          "—"
                        )}
                      </td>
                    </tr>
                  `)
                  .join("");

                const seriesRows = series
                  .map((row) => `
                    <tr>
                      <td>${esc(row.title || "جدول متكرر")}</td>
                      <td>
                        ${esc(
                          typeLabels[row.session_type] ||
                          row.session_type ||
                          "—"
                        )}
                      </td>
                      <td>
                        ${esc(
                          row.circle_name ||
                          row.student_name ||
                          "—"
                        )}
                      </td>
                      <td>
                        ${esc(
                          recurrenceLabels[row.recurrence_type] ||
                          row.recurrence_type ||
                          "—"
                        )}
                      </td>
                      <td>
                        ${esc(formatDate(row.start_date))}
                        ${
                          row.end_date
                            ? ` — ${esc(formatDate(row.end_date))}`
                            : ""
                        }
                      </td>
                      <td>
                        ${esc(row.start_time || "—")}
                        —
                        ${esc(row.end_time || "—")}
                      </td>
                      <td>
                        ${esc(row.status || "—")}
                      </td>
                    </tr>
                  `)
                  .join("");

                const leaveRows = leaves
                  .map((leave) => `
                    <tr>
                      <td>${esc(leave.leave_type || "إجازة")}</td>
                      <td>${esc(formatDate(leave.start_date))}</td>
                      <td>${esc(formatDate(leave.end_date))}</td>
                      <td>${esc(leave.reason || "—")}</td>
                      <td>معتمدة</td>
                    </tr>
                  `)
                  .join("");

                target.innerHTML = `
                  <div class="card">
                    <div class="section-heading">
                      <div>
                        <span class="eyebrow">الجدولة التشغيلية</span>
                        <h4>جدول المعلم</h4>
                        <p>
                          بيانات الجدول من مركز الجدولة الرسمي في النظام،
                          مع عدم إنشاء مصدر بيانات موازٍ.
                        </p>
                      </div>

                      <strong>
                        ${sessions.length + series.length}
                      </strong>
                    </div>

                    <div class="schedule-summary">
                      <div>
                        <span>جلسات اليوم</span>
                        <strong>${sessions.length}</strong>
                      </div>

                      <div>
                        <span>جداول متكررة</span>
                        <strong>${series.length}</strong>
                      </div>

                      <div>
                        <span>إجازات معتمدة</span>
                        <strong>${leaves.length}</strong>
                      </div>
                    </div>

                    <div class="card" style="margin-top:16px;">
                      <div class="section-heading">
                        <div>
                          <span class="eyebrow">الجلسات</span>
                          <h4>جلسات اليوم</h4>
                        </div>
                        <strong>${sessions.length}</strong>
                      </div>

                      ${
                        sessions.length
                          ? `
                            <div class="table-wrap">
                              <table class="data-table">
                                <thead>
                                  <tr>
                                    <th>التاريخ</th>
                                    <th>الوقت</th>
                                    <th>النوع</th>
                                    <th>الحلقة / الطالب</th>
                                    <th>الحالة</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  ${sessionRows}
                                </tbody>
                              </table>
                            </div>
                          `
                          : `
                            <div class="empty-state">
                              <h3>لا توجد جلسات اليوم</h3>
                              <p>
                                لا توجد جلسات مسجلة لهذا المعلم في تاريخ اليوم.
                              </p>
                            </div>
                          `
                      }
                    </div>

                    <div class="card" style="margin-top:16px;">
                      <div class="section-heading">
                        <div>
                          <span class="eyebrow">التكرار</span>
                          <h4>الجداول المتكررة</h4>
                        </div>
                        <strong>${series.length}</strong>
                      </div>

                      ${
                        series.length
                          ? `
                            <div class="table-wrap">
                              <table class="data-table">
                                <thead>
                                  <tr>
                                    <th>العنوان</th>
                                    <th>النوع</th>
                                    <th>الحلقة / الطالب</th>
                                    <th>التكرار</th>
                                    <th>الفترة</th>
                                    <th>الوقت</th>
                                    <th>الحالة</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  ${seriesRows}
                                </tbody>
                              </table>
                            </div>
                          `
                          : `
                            <div class="empty-state">
                              <h3>لا توجد جداول متكررة</h3>
                              <p>
                                لا توجد سلسلة مواعيد مرتبطة بهذا المعلم حاليًا.
                              </p>
                            </div>
                          `
                      }
                    </div>

                    <div class="card" style="margin-top:16px;">
                      <div class="section-heading">
                        <div>
                          <span class="eyebrow">الإجازات</span>
                          <h4>الإجازات المعتمدة</h4>
                        </div>
                        <strong>${leaves.length}</strong>
                      </div>

                      ${
                        leaves.length
                          ? `
                            <div class="table-wrap">
                              <table class="data-table">
                                <thead>
                                  <tr>
                                    <th>النوع</th>
                                    <th>من</th>
                                    <th>إلى</th>
                                    <th>السبب</th>
                                    <th>الحالة</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  ${leaveRows}
                                </tbody>
                              </table>
                            </div>
                          `
                          : `
                            <div class="empty-state">
                              <h3>لا توجد إجازات معتمدة</h3>
                              <p>
                                لا توجد إجازات معتمدة ظاهرة لهذا المعلم حاليًا.
                              </p>
                            </div>
                          `
                      }
                    </div>
                  </div>
                `;

                return;
              }

              if (section === "leaves") {
                const result = await this.apiGet(
                  `/api/teacher-leaves?teacher_id=${encodeURIComponent(
                    teacherId
                  )}`
                );

                const rows = Array.isArray(result?.data)
                  ? result.data
                  : [];

                const typeLabels = {
                  annual: "سنوية",
                  sick: "مرضية",
                  personal: "شخصية",
                  emergency: "طارئة",
                  academic: "دراسية",
                  other: "أخرى"
                };

                const statusLabels = {
                  pending: "قيد المراجعة",
                  approved: "معتمدة",
                  rejected: "مرفوضة",
                  cancelled: "ملغاة"
                };

                const formatDate = (value) => {
                  if (!value) return "—";

                  try {
                    return new Intl.DateTimeFormat(
                      "ar-EG",
                      {
                        year: "numeric",
                        month: "short",
                        day: "numeric"
                      }
                    ).format(
                      new Date(`${value}T12:00:00`)
                    );
                  } catch {
                    return value;
                  }
                };

                const statusClass = (status) => {
                  const allowed = [
                    "pending",
                    "approved",
                    "rejected",
                    "cancelled"
                  ];

                  return allowed.includes(status)
                    ? status
                    : "pending";
                };

                const leaveRows = rows
                  .map((row) => `
                    <tr>
                      <td>
                        ${esc(
                          typeLabels[row.leave_type] ||
                          row.leave_type ||
                          "—"
                        )}
                      </td>

                      <td>
                        ${esc(
                          formatDate(row.start_date)
                        )}
                      </td>

                      <td>
                        ${esc(
                          formatDate(row.end_date)
                        )}
                      </td>

                      <td>
                        ${esc(row.reason || "—")}
                      </td>

                      <td>
                        <span class="schedule-status status-${esc(
                          statusClass(row.status)
                        )}">
                          ${esc(
                            statusLabels[row.status] ||
                            row.status ||
                            "—"
                          )}
                        </span>
                      </td>
                    </tr>
                  `)
                  .join("");

                const pending =
                  rows.filter(
                    (row) => row.status === "pending"
                  ).length;

                const approved =
                  rows.filter(
                    (row) => row.status === "approved"
                  ).length;

                const rejected =
                  rows.filter(
                    (row) => row.status === "rejected"
                  ).length;

                target.innerHTML = `
                  <div class="card">
                    <div class="section-heading">
                      <div>
                        <span class="eyebrow">إدارة الإجازات</span>
                        <h4>سجل إجازات المعلم</h4>
                        <p>
                          البيانات مأخوذة مباشرة من نظام إجازات المعلمين
                          الرسمي.
                        </p>
                      </div>

                      <strong>${rows.length}</strong>
                    </div>

                    <div class="schedule-summary">
                      <div>
                        <span>إجمالي الطلبات</span>
                        <strong>${rows.length}</strong>
                      </div>

                      <div>
                        <span>قيد المراجعة</span>
                        <strong>${pending}</strong>
                      </div>

                      <div>
                        <span>معتمدة</span>
                        <strong>${approved}</strong>
                      </div>

                      <div>
                        <span>مرفوضة</span>
                        <strong>${rejected}</strong>
                      </div>
                    </div>

                    ${
                      rows.length
                        ? `
                          <div class="table-wrap" style="margin-top:16px;">
                            <table class="data-table">
                              <thead>
                                <tr>
                                  <th>النوع</th>
                                  <th>من</th>
                                  <th>إلى</th>
                                  <th>السبب</th>
                                  <th>الحالة</th>
                                </tr>
                              </thead>

                              <tbody>
                                ${leaveRows}
                              </tbody>
                            </table>
                          </div>
                        `
                        : `
                          <div class="empty-state" style="margin-top:16px;">
                            <h3>لا توجد طلبات إجازة</h3>
                            <p>
                              لا توجد طلبات إجازة مسجلة لهذا المعلم حاليًا.
                            </p>
                          </div>
                        `
                    }
                  </div>
                `;

                return;
              }

              if (section === "students") {
                /*
                 * مصدر الطلاب الرسمي:
                 * teacher -> circles -> circle_enrollments -> students
                 *
                 * لا نعتمد على سجل الجلسات لإثبات علاقة الطالب بالمعلم،
                 * ولا نكرر منطق الصلاحيات في الواجهة.
                 */
                const circlesResult = await this.apiGet(
                  `/api/circles?teacher_id=${encodeURIComponent(teacherId)}`
                );

                const circles = Array.isArray(circlesResult?.data)
                  ? circlesResult.data
                  : [];

                if (!circles.length) {
                  target.innerHTML = `
                    <div class="card">
                      <div class="section-heading">
                        <div>
                          <span class="eyebrow">التكليف الأكاديمي</span>
                          <h4>طلاب المعلم</h4>
                          <p>الطلاب المرتبطون بالحلقات الحالية لهذا المعلم.</p>
                        </div>
                        <strong>0</strong>
                      </div>

                      <div class="empty-state">
                        <h3>لا يوجد طلاب مرتبطون</h3>
                        <p>لا توجد حلقات مرتبطة بهذا المعلم حاليًا.</p>
                      </div>
                    </div>
                  `;

                  return;
                }

                const enrollmentResults =
                  await Promise.all(
                    circles.map(async (circle) => {
                      try {
                        const result = await this.apiGet(
                          `/api/enrollments?circle_id=${encodeURIComponent(circle.id)}`
                        );

                        return {
                          circle,
                          rows: Array.isArray(result?.data)
                            ? result.data
                            : []
                        };
                      } catch {
                        return {
                          circle,
                          rows: []
                        };
                      }
                    })
                  );

                const enrollmentMap = new Map();

                enrollmentResults.forEach(({ circle, rows }) => {
                  rows.forEach((row) => {
                    const studentId = Number(row.student_id);

                    if (!Number.isInteger(studentId) || studentId <= 0) {
                      return;
                    }

                    const key = `${studentId}`;

                    if (!enrollmentMap.has(key)) {
                      enrollmentMap.set(key, {
                        student_id: studentId,
                        student_name: row.student_name,
                        student_code: row.student_code || "",
                        status: row.status,
                        circles: []
                      });
                    }

                    const student = enrollmentMap.get(key);

                    student.circles.push({
                      circle_name:
                        row.circle_name ||
                        circle.name ||
                        "—",
                      circle_type:
                        row.circle_type ||
                        circle.circle_type ||
                        "",
                      status: row.status || "",
                      start_date: row.start_date || "",
                      end_date: row.end_date || ""
                    });
                  });
                });

                const students = Array.from(
                  enrollmentMap.values()
                ).sort((a, b) =>
                  String(a.student_name || "").localeCompare(
                    String(b.student_name || ""),
                    "ar"
                  )
                );

                const statusLabels = {
                  pending: "قيد الانتظار",
                  active: "نشط",
                  paused: "موقوف مؤقتًا",
                  completed: "مكتمل",
                  cancelled: "ملغى"
                };

                const typeLabels = {
                  individual: "فردية",
                  group: "جماعية"
                };

                target.innerHTML = `
                  <div class="card">
                    <div class="section-heading">
                      <div>
                        <span class="eyebrow">التكليف الأكاديمي</span>
                        <h4>طلاب المعلم</h4>
                        <p>
                          الطلاب المرتبطون فعليًا بحلقات هذا المعلم
                          من سجل التسجيلات الرسمي.
                        </p>
                      </div>
                      <strong>${students.length}</strong>
                    </div>

                    ${
                      students.length
                        ? `
                          <div class="table-wrap">
                            <table class="data-table">
                              <thead>
                                <tr>
                                  <th>الطالب</th>
                                  <th>الحلقات</th>
                                  <th>نوع الحلقة</th>
                                  <th>حالة التسجيل</th>
                                  <th>بداية التسجيل</th>
                                </tr>
                              </thead>
                              <tbody>
                                ${students.map((student) => {
                                  const firstCircle =
                                    student.circles[0] || {};

                                  const circleNames =
                                    student.circles
                                      .map((circle) => circle.circle_name)
                                      .filter(Boolean)
                                      .join("، ");

                                  const circleTypes =
                                    [...new Set(
                                      student.circles
                                        .map((circle) =>
                                          typeLabels[circle.circle_type] ||
                                          circle.circle_type
                                        )
                                        .filter(Boolean)
                                    )].join("، ");

                                  const statuses =
                                    [...new Set(
                                      student.circles
                                        .map((circle) =>
                                          statusLabels[circle.status] ||
                                          circle.status
                                        )
                                        .filter(Boolean)
                                    )].join("، ");

                                  const startDates =
                                    [...new Set(
                                      student.circles
                                        .map((circle) => circle.start_date)
                                        .filter(Boolean)
                                    )].join("، ");

                                  return `
                                    <tr>
                                      <td>
                                        <strong>${esc(student.student_name)}</strong>
                                        ${
                                          student.student_code
                                            ? `<div class="muted">${esc(student.student_code)}</div>`
                                            : ""
                                        }
                                      </td>
                                      <td>${esc(circleNames || "—")}</td>
                                      <td>${esc(circleTypes || "—")}</td>
                                      <td>${esc(statuses || "—")}</td>
                                      <td>${esc(startDates || firstCircle.start_date || "—")}</td>
                                    </tr>
                                  `;
                                }).join("")}
                              </tbody>
                            </table>
                          </div>
                        `
                        : `
                          <div class="empty-state">
                            <h3>لا يوجد طلاب مسجلون</h3>
                            <p>
                              لا توجد تسجيلات طلاب مرتبطة بحلقات هذا المعلم حاليًا.
                            </p>
                          </div>
                        `
                    }
                  </div>
                `;

                return;
              }

              target.innerHTML = `
                <div class="card">
                  <h4>${esc(button.textContent)}</h4>
                  <p>
                    هذا القسم موجود في بنية الملف وسيتم ربطه بالـAPI الأصلي
                    دون إنشاء نظام مكرر.
                  </p>
                </div>
              `;
            } catch (error) {
              target.innerHTML = `
                <div class="error-message">
                  ${this.escape(
                    error?.message ||
                    "تعذر تحميل بيانات القسم."
                  )}
                </div>
              `;
            }
          });
        }
      )
    } catch (error) {
      container.innerHTML = `
        <div class="error-message">
          ${this.escape(
            error?.message ||
            "تعذر تحميل ملف المعلم."
          )}
        </div>
      `;
    }
  }

  async renderTeacherForm(teacherId = null) {
    const container =
      this.root.querySelector("#teacher-form-container");

    if (!container) return;

    let teacher = null;

    if (teacherId) {
      try {
        const result = await this.apiGet(
          `/api/teachers?id=${encodeURIComponent(teacherId)}`
        );

        teacher = Array.isArray(result?.data)
          ? result.data[0] || null
          : result?.data || null;

        if (!teacher) {
          throw new Error("لم يتم العثور على المعلم.");
        }
      } catch (error) {
        alert(
          error?.message ||
          "تعذر تحميل بيانات المعلم."
        );
        return;
      }
    }

    const value = (key) =>
      this.escape(
        teacher?.[key] ??
        ""
      );

    container.style.display = "block";

    container.innerHTML = `
      <div class="card" style="margin:16px 0;">
        <div class="section-heading">
          <div>
            <span class="eyebrow">
              ${teacherId ? "تعديل بيانات المعلم" : "معلم جديد"}
            </span>
            <h3>
              ${teacherId ? "تعديل ملف المعلم" : "إضافة معلم"}
            </h3>
            <p>
              البيانات الأساسية والمهنية للمعلم.
            </p>
          </div>
        </div>

        <form id="teacher-form">
          <div
            style="
              display:grid;
              grid-template-columns:repeat(auto-fit,minmax(220px,1fr));
              gap:12px;
            "
          >
            <div>
              <label for="teacher-full-name">اسم المعلم *</label>
              <input
                id="teacher-full-name"
                class="form-input"
                type="text"
                name="full_name"
                required
                value="${value("full_name")}"
              >
            </div>

            <div>
              <label for="teacher-code">كود المعلم</label>
              <input
                id="teacher-code"
                class="form-input"
                type="text"
                name="teacher_code"
                value="${value("teacher_code")}"
                placeholder="يُنشأ تلقائيًا عند الإضافة"
              >
            </div>

            <div>
              <label for="teacher-phone">الهاتف</label>
              <input
                id="teacher-phone"
                class="form-input"
                type="tel"
                name="phone"
                value="${value("phone")}"
              >
            </div>

            <div>
              <label for="teacher-email">البريد الإلكتروني</label>
              <input
                id="teacher-email"
                class="form-input"
                type="email"
                name="email"
                value="${value("email")}"
              >
            </div>

            <div>
              <label for="teacher-specialization">التخصص</label>
              <input
                id="teacher-specialization"
                class="form-input"
                type="text"
                name="specialization"
                value="${value("specialization")}"
              >
            </div>

            <div>
              <label for="teacher-experience">سنوات الخبرة</label>
              <input
                id="teacher-experience"
                class="form-input"
                type="number"
                name="experience_years"
                min="0"
                step="1"
                value="${value("experience_years") || "0"}"
              >
            </div>

            <div>
              <label for="teacher-status">الحالة</label>
              <select
                id="teacher-status"
                class="form-input"
                name="status"
              >
                <option
                  value="active"
                  ${(!teacher?.status || teacher?.status === "active") ? "selected" : ""}
                >
                  نشط
                </option>

                <option
                  value="inactive"
                  ${teacher?.status === "inactive" ? "selected" : ""}
                >
                  غير نشط
                </option>

                <option
                  value="suspended"
                  ${teacher?.status === "suspended" ? "selected" : ""}
                >
                  موقوف
                </option>
              </select>
            </div>

            <div style="grid-column:1/-1;">
              <label for="teacher-qualifications">المؤهلات</label>
              <textarea
                id="teacher-qualifications"
                class="form-input"
                name="qualifications"
                rows="3"
              >${value("qualifications")}</textarea>
            </div>

            <div>
              <label for="teacher-riwaya">الرواية</label>
              <input id="teacher-riwaya" class="form-input" type="text" name="riwaya" value="${value("riwaya")}" placeholder="مثال: حفص عن عاصم">
            </div>

            <div>
              <label for="teacher-ijaza">الإجازة</label>
              <input id="teacher-ijaza" class="form-input" type="text" name="ijaza" value="${value("ijaza")}" placeholder="جهة الإجازة أو نصها">
            </div>

            <div style="grid-column:1/-1;">
              <label for="teacher-bio">نبذة</label>
              <textarea
                id="teacher-bio"
                class="form-input"
                name="bio"
                rows="3"
              >${value("bio")}</textarea>
            </div>

            <div style="grid-column:1/-1;">
              <label for="teacher-notes">ملاحظات</label>
              <textarea
                id="teacher-notes"
                class="form-input"
                name="notes"
                rows="3"
              >${value("notes")}</textarea>
            </div>
          </div>

          <div
            id="teacher-form-message"
            style="margin-top:12px;"
          ></div>

          <div
            style="
              display:flex;
              gap:10px;
              margin-top:16px;
              flex-wrap:wrap;
            "
          >
            <button
              class="primary-button"
              type="submit"
              id="teacher-save"
            >
              ${teacherId ? "حفظ التعديلات" : "إضافة المعلم"}
            </button>

            <button
              class="secondary-button"
              type="button"
              id="teacher-cancel"
            >
              إلغاء
            </button>
          </div>
        </form>
      </div>
    `;

    const form =
      this.root.querySelector("#teacher-form");

    const saveButton =
      this.root.querySelector("#teacher-save");

    const cancelButton =
      this.root.querySelector("#teacher-cancel");

    const message =
      this.root.querySelector("#teacher-form-message");

    cancelButton?.addEventListener(
      "click",
      () => {
        container.innerHTML = "";
        container.style.display = "none";
      }
    );

    form?.addEventListener(
      "submit",
      async (event) => {
        event.preventDefault();

        const formData =
          new FormData(form);

        const experienceRaw =
          String(
            formData.get("experience_years") || "0"
          ).trim();

        const body = {
          full_name:
            String(
              formData.get("full_name") || ""
            ).trim(),

          teacher_code:
            String(
              formData.get("teacher_code") || ""
            ).trim() || null,

          phone:
            String(
              formData.get("phone") || ""
            ).trim() || null,

          email:
            String(
              formData.get("email") || ""
            ).trim() || null,

          specialization:
            String(
              formData.get("specialization") || ""
            ).trim() || null,

          qualifications:
            String(
              formData.get("qualifications") || ""
            ).trim() || null,

          riwaya:
            String(
              formData.get("riwaya") || ""
            ).trim() || null,

          ijaza:
            String(
              formData.get("ijaza") || ""
            ).trim() || null,

          experience_years:
            experienceRaw === ""
              ? 0
              : Number(experienceRaw),

          bio:
            String(
              formData.get("bio") || ""
            ).trim() || null,

          notes:
            String(
              formData.get("notes") || ""
            ).trim() || null,

          status:
            String(
              formData.get("status") || "active"
            )
        };

        if (!body.full_name) {
          message.innerHTML = `
            <div class="error-message">
              اسم المعلم مطلوب.
            </div>
          `;
          return;
        }

        if (
          !Number.isFinite(body.experience_years) ||
          body.experience_years < 0
        ) {
          message.innerHTML = `
            <div class="error-message">
              سنوات الخبرة يجب أن تكون رقمًا صحيحًا غير سالب.
            </div>
          `;
          return;
        }

        saveButton.disabled = true;
        saveButton.textContent = "جارٍ الحفظ...";

        try {
          let response;

          if (teacherId) {
            response = await fetch(
              "/api/teachers",
              {
                method: "PATCH",
                credentials: "include",
                headers: {
                  "Content-Type": "application/json",
                  Accept: "application/json"
                },
                body: JSON.stringify({
                  id: Number(teacherId),
                  ...body
                })
              }
            );
          } else {
            response = await fetch(
              "/api/teachers",
              {
                method: "POST",
                credentials: "include",
                headers: {
                  "Content-Type": "application/json",
                  Accept: "application/json"
                },
                body: JSON.stringify(body)
              }
            );
          }

          const data =
            await response.json().catch(() => ({}));

          if (!response.ok) {
            throw new Error(
              data?.error ||
              data?.message ||
              "تعذر حفظ بيانات المعلم."
            );
          }

          container.innerHTML = "";
          container.style.display = "none";

          await this.renderTeachersModule(title);
        } catch (error) {
          message.innerHTML = `
            <div class="error-message">
              ${this.escape(
                error?.message ||
                "حدث خطأ أثناء حفظ بيانات المعلم."
              )}
            </div>
          `;

          saveButton.disabled = false;
          saveButton.textContent =
            teacherId
              ? "حفظ التعديلات"
              : "إضافة المعلم";
        }
      }
    );
  }

  async renderAttendanceModule(title) {
    const root = document.querySelector("#app");
    if (!root) return;

    root.innerHTML = `
      <section class="attendance-module">
        <div class="attendance-header">
          <div>
            <div class="attendance-eyebrow">أكاديمية الأوَّابين</div>
            <h1>${title || "الحضور"}</h1>
            <p class="attendance-subtitle">
              تسجيل ومراجعة حضور الطلاب للجلسات
            </p>
          </div>
        </div>

        <div class="attendance-toolbar">
          <label>
            <span>التاريخ</span>
            <input type="date" data-attendance-date>
          </label>
        </div>

        <div class="attendance-empty">
          <h2>وحدة الحضور</h2>
          <p>تم فتح شاشة الحضور بنجاح.</p>
        </div>
      </section>
    `;

    const dateInput = root.querySelector("[data-attendance-date]");

    const loadSessions = async () => {
      const response = await fetch(
        `/api/sessions?session_date=${encodeURIComponent(dateInput.value)}`,
        {
          credentials: "include",
          headers: {
            Accept: "application/json",
          },
        }
      );

      let data = null;

      try {
        data = await response.json();
      } catch {
        data = null;
      }

      if (!response.ok) {
        throw new Error(
          data?.error ||
          data?.message ||
          `HTTP ${response.status}`
        );
      }

      if (Array.isArray(data)) return data;
      if (Array.isArray(data?.sessions)) return data.sessions;
      if (Array.isArray(data?.data)) return data.data;
      if (Array.isArray(data?.items)) return data.items;

      return [];
    };

    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Africa/Cairo",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(new Date());

    const get = (type) =>
      parts.find((part) => part.type === type)?.value || "";

    dateInput.value =
      `${get("year")}-${get("month")}-${get("day")}`;

    const sessionBox = document.createElement("div");
    sessionBox.className = "attendance-session-select";

    sessionBox.innerHTML = `
      <label>
        <span>الجلسة</span>
        <select data-attendance-session>
          <option value="">اختاري الجلسة</option>
        </select>
      </label>
    `;

    dateInput.parentElement.parentElement.appendChild(sessionBox);

    let selectedSessionId = 0;
    let attendanceRows = [];
    let roster = [];

    const normalizeArray = (data, keys = []) => {
      if (Array.isArray(data)) return data;

      for (const key of keys) {
        if (Array.isArray(data?.[key])) {
          return data[key];
        }
      }

      return [];
    };

    const getStudentId = (student) =>
      Number(
        student?.student_id ||
        student?.id ||
        0
      );

    const getStudentName = (student) =>
      student?.student_name ||
      student?.name ||
      student?.full_name ||
      `طالب #${getStudentId(student)}`;

    const loadSelectedAttendance = async () => {
      attendanceRows = [];

      if (!selectedSessionId) return;

      const data = await loadJson(
        `/api/attendance?session_id=${encodeURIComponent(
          selectedSessionId
        )}`
      );

      attendanceRows = normalizeArray(data, [
        "attendance",
        "data",
        "items",
      ]).filter(Boolean);
    };

    const loadSelectedRoster = async (sessions) => {
      roster = [];

      const session = sessions.find(
        (item) =>
          Number(
            item?.id ||
            item?.session_id ||
            0
          ) === selectedSessionId
      );

      if (!session) return;

      const circleId = Number(
        session?.circle_id || 0
      );

      if (circleId) {
        const data = await loadJson(
          `/api/enrollments?circle_id=${encodeURIComponent(
            circleId
          )}`
        );

        roster = normalizeArray(data, [
          "enrollments",
          "students",
          "data",
          "items",
        ])
          .filter(Boolean)
          .filter((row) => {
            const status = String(
              row.status || "active"
            ).toLowerCase();

            return [
              "active",
              "pending",
              "paused",
            ].includes(status);
          });

        return;
      }

      const studentId = Number(
        session?.student_id || 0
      );

      if (studentId) {
        roster = [
          {
            student_id: studentId,
            student_name:
              session?.student_name ||
              session?.name ||
              `طالب #${studentId}`,
          },
        ];
      }
    };

    const renderAttendancePreview = () => {
      const box = root.querySelector(
        ".attendance-empty"
      );

      if (!box) return;

      const session = window.__alawabinAttendanceSessions?.find(
        (item) =>
          Number(
            item?.id ||
            item?.session_id ||
            0
          ) === selectedSessionId
      );

      if (!selectedSessionId || !session) {
        box.innerHTML = `
          <h2>اختاري جلسة</h2>
          <p>
            اختاري جلسة لبدء عرض كشف الحضور.
          </p>
        `;
        return;
      }

      const recorded = new Map(
        attendanceRows.map((row) => [
          Number(row.student_id),
          row,
        ])
      );

      const statusLabels = {
        present: "حاضر",
        late: "متأخر",
        absent: "غائب",
        excused: "بعذر",
      };

      const rows = roster
        .map((student) => {
          const id = getStudentId(student);
          const existing = recorded.get(id);
          const currentStatus =
            existing?.status || "";

          return `
            <tr
              data-attendance-row
              data-student-id="${id}"
            >
              <td>
                <strong>
                  ${String(
                    getStudentName(student)
                  )}
                </strong>
              </td>

              <td>
                <div class="attendance-statuses">
                  ${Object.entries(statusLabels)
                    .map(
                      ([status, label]) => `
                        <button
                          type="button"
                          class="attendance-status-btn ${
                            currentStatus === status
                              ? "is-selected"
                              : ""
                          }"
                          data-attendance-status="${status}"
                        >
                          ${label}
                        </button>
                      `
                    )
                    .join("")}
                </div>
              </td>

              <td>
                <input
                  type="number"
                  min="0"
                  max="600"
                  class="attendance-late-minutes"
                  data-attendance-late-minutes
                  value="${
                    existing?.late_minutes ??
                    ""
                  }"
                  placeholder="0"
                />
              </td>

              <td>
                <input
                  type="text"
                  maxlength="500"
                  class="attendance-note"
                  data-attendance-note
                  value="${
                    existing?.note || ""
                  }"
                  placeholder="ملاحظة اختيارية"
                />
              </td>

              <td>
                <span
                  class="attendance-record-state ${
                    existing
                      ? "is-recorded"
                      : ""
                  }"
                  data-attendance-record-state
                >
                  ${
                    existing
                      ? "مسجل"
                      : "غير مسجل"
                  }
                </span>
              </td>
            </tr>
          `;
        })
        .join("");

      box.innerHTML = `
        <div class="attendance-preview">
          <h2>
            ${String(
              session?.title ||
              session?.name ||
              session?.circle_name ||
              session?.session_type ||
              `جلسة #${selectedSessionId}`
            )}
          </h2>

          <p>
            عدد الطلاب:
            <strong>${roster.length}</strong>
          </p>

          ${
            roster.length
              ? `
                <div class="attendance-actions">
                  <button
                    type="button"
                    class="btn primary"
                    data-attendance-save-all
                  >
                    حفظ الحضور
                  </button>

                  <button
                    type="button"
                    class="btn secondary"
                    data-attendance-mark-unmarked
                  >
                    تعليم غير المسجلين غائبًا
                  </button>

                  <span
                    class="attendance-save-message"
                    data-attendance-save-message
                  ></span>
                </div>

                <div class="attendance-table-wrap">
                  <table class="attendance-table">
                    <thead>
                      <tr>
                        <th>الطالب</th>
                        <th>الحالة</th>
                        <th>دقائق التأخير</th>
                        <th>ملاحظة</th>
                        <th>حالة التسجيل</th>
                      </tr>
                    </thead>
                    <tbody>
                      ${rows}
                    </tbody>
                  </table>
                </div>
              `
              : `
                <p>
                  لا يوجد كشف طلاب مرتبط بهذه الجلسة.
                </p>
              `
          }
        </div>
      `;
    };

    const renderSessions = (sessions) => {
      window.__alawabinAttendanceSessions = sessions;

      const select = root.querySelector(
        "[data-attendance-session]"
      );

      if (!select) return;

      if (!sessions.length) {
        select.innerHTML = `
          <option value="">لا توجد جلسات لهذا التاريخ</option>
        `;
        return;
      }

      select.innerHTML = `
        <option value="">اختاري الجلسة</option>
        ${sessions
          .map((session) => {
            const id =
              session?.id ||
              session?.session_id ||
              "";

            const title =
              session?.title ||
              session?.name ||
              session?.circle_name ||
              session?.session_type ||
              `جلسة #${id}`;

            return `
              <option value="${String(id)}">
                ${String(title)}
              </option>
            `;
          })
          .join("")}
      `;
    };

    const loadAndRenderSessions = async () => {
      const box = root.querySelector(".attendance-empty");

      try {
        if (box) {
          box.innerHTML = `
            <h2>جارٍ تحميل الجلسات...</h2>
            <p>يتم جلب جلسات التاريخ المحدد.</p>
          `;
        }

        const sessions = await loadSessions();

        renderSessions(sessions);

        if (box) {
          box.innerHTML = sessions.length
            ? `
              <h2>اختاري جلسة</h2>
              <p>
                تم العثور على
                <strong>${sessions.length}</strong>
                جلسة لهذا التاريخ.
              </p>
            `
            : `
              <h2>لا توجد جلسات</h2>
              <p>لا توجد جلسات مسجلة لهذا التاريخ.</p>
            `;
        }
      } catch (error) {
        const box = root.querySelector(".attendance-empty");

        if (box) {
          box.innerHTML = `
            <h2>تعذر تحميل الجلسات</h2>
            <p>${String(error.message || error)}</p>
          `;
        }
      }
    };

    const saveAttendanceRow = async (row) => {
      const studentId = Number(
        row.dataset.studentId || 0
      );

      if (!selectedSessionId || !studentId) {
        throw new Error(
          "بيانات الطالب أو الجلسة غير صحيحة."
        );
      }

      const selectedButton = row.querySelector(
        "[data-attendance-status].is-selected"
      );

      if (!selectedButton) {
        throw new Error(
          "اختاري حالة الحضور أولًا."
        );
      }

      const status =
        selectedButton.dataset.attendanceStatus;

      const lateInput = row.querySelector(
        "[data-attendance-late-minutes]"
      );

      const noteInput = row.querySelector(
        "[data-attendance-note]"
      );

      const lateMinutes =
        status === "late"
          ? Number(lateInput?.value || 0)
          : 0;

      const note =
        noteInput?.value?.trim() || null;

      const recorded = attendanceRows.find(
        (item) =>
          Number(item.student_id) === studentId
      );

      const method = recorded ? "PATCH" : "POST";

      const body = recorded
        ? {
            id: Number(recorded.id),
            status,
            late_minutes: lateMinutes,
            note,
          }
        : {
            session_id: selectedSessionId,
            student_id: studentId,
            status,
            late_minutes: lateMinutes,
            note,
          };

      const response = await fetch(
        "/api/attendance",
        {
          method,
          credentials: "include",
          headers: {
            "Content-Type":
              "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify(body),
        }
      );

      let data = null;

      try {
        data = await response.json();
      } catch {
        data = null;
      }

      if (!response.ok) {
        throw new Error(
          data?.error ||
          data?.message ||
          `HTTP ${response.status}`
        );
      }

      return data;
    };

    const saveAllAttendance = async () => {
      if (!selectedSessionId) {
        throw new Error(
          "اختاري جلسة أولًا."
        );
      }

      const rows = Array.from(
        root.querySelectorAll(
          "[data-attendance-row]"
        )
      );

      const selectedRows = rows.filter(
        (row) =>
          row.querySelector(
            "[data-attendance-status].is-selected"
          )
      );

      if (!selectedRows.length) {
        throw new Error(
          "لم يتم اختيار حالة لأي طالب."
        );
      }

      const results = [];

      for (const row of selectedRows) {
        const state = row.querySelector(
          "[data-attendance-record-state]"
        );

        if (state) {
          state.textContent =
            "جارٍ الحفظ...";
        }

        try {
          const result =
            await saveAttendanceRow(row);

          results.push({
            ok: true,
            row,
            result,
          });

          if (state) {
            state.textContent = "تم الحفظ";
          }
        } catch (error) {
          results.push({
            ok: false,
            row,
            error,
          });

          if (state) {
            state.textContent =
              "تعذر الحفظ";
          }
        }
      }

      const failed =
        results.filter(
          (item) => !item.ok
        );

      if (failed.length) {
        throw new Error(
          `تم حفظ ${
            results.length - failed.length
          } سجل، وتعذر حفظ ${
            failed.length
          } سجل.`
        );
      }

      await loadSelectedAttendance();
      renderAttendancePreview();
    };

    root.addEventListener("click", async (event) => {
      const saveButton = event.target.closest(
        "[data-attendance-save-all]"
      );

      if (saveButton) {
        const message = root.querySelector(
          "[data-attendance-save-message]"
        );

        saveButton.disabled = true;
        saveButton.textContent =
          "جارٍ الحفظ...";

        if (message) {
          message.textContent = "";
        }

        try {
          await saveAllAttendance();

          if (message) {
            message.textContent =
              "تم حفظ الحضور بنجاح.";
          }
        } catch (error) {
          if (message) {
            message.textContent =
              error.message || String(error);
          }
        } finally {
          saveButton.disabled = false;
          saveButton.textContent =
            "حفظ الحضور";
        }

        return;
      }

      const markButton = event.target.closest(
        "[data-attendance-mark-unmarked]"
      );

      if (markButton) {
        root
          .querySelectorAll(
            "[data-attendance-row]"
          )
          .forEach((row) => {
            const alreadyRecorded =
              row.querySelector(
                "[data-attendance-record-state]"
              )?.textContent ===
              "مسجل";

            if (alreadyRecorded) return;

            const absentButton =
              row.querySelector(
                '[data-attendance-status="absent"]'
              );

            absentButton?.click();
          });

        return;
      }

      const button = event.target.closest(
        "[data-attendance-status]"
      );

      if (!button) return;

      const row = button.closest(
        "[data-attendance-row]"
      );

      if (!row) return;

      row
        .querySelectorAll(
          "[data-attendance-status]"
        )
        .forEach((item) => {
          item.classList.remove(
            "is-selected"
          );
        });

      button.classList.add("is-selected");

      const state = row.querySelector(
        "[data-attendance-record-state]"
      );

      if (state) {
        state.textContent = "جاهز للحفظ";
        state.classList.add(
          "is-recorded"
        );
      }

      const lateInput = row.querySelector(
        "[data-attendance-late-minutes]"
      );

      if (
        lateInput &&
        button.dataset.attendanceStatus !== "late"
      ) {
        lateInput.value = "";
      }
    });

    root
      .querySelector("[data-attendance-session]")
      ?.addEventListener("change", async (event) => {
        selectedSessionId = Number(
          event.target.value || 0
        );

        const box = root.querySelector(
          ".attendance-empty"
        );

        if (!selectedSessionId) {
          renderAttendancePreview();
          return;
        }

        try {
          if (box) {
            box.innerHTML = `
              <h2>جارٍ تحميل كشف الحضور...</h2>
              <p>
                يتم تحميل الطلاب والحضور المسجل.
              </p>
            `;
          }

          const sessions =
            window.__alawabinAttendanceSessions || [];

          await loadSelectedAttendance();
          await loadSelectedRoster(sessions);

          renderAttendancePreview();
        } catch (error) {
          if (box) {
            box.innerHTML = `
              <h2>تعذر تحميل كشف الحضور</h2>
              <p>
                ${String(
                  error.message || error
                )}
              </p>
            `;
          }
        }
      });

    dateInput.addEventListener("change", loadAndRenderSessions);

    loadAndRenderSessions();
  }

  async renderSimpleListModule(title, endpoint, fields, page) {
    const data = await this.apiGet(endpoint);

    let rows = Array.isArray(data?.data)
      ? data.data
      : Array.isArray(data?.results)
        ? data.results
        : [];

    const content = this.root.querySelector("#module-live-content");
    if (!content) return;

    const labels = {
      full_name: "الاسم",
      student_code: "كود الطالب",
      phone: "الهاتف",
      email: "البريد",
      gender: "النوع",
      status: "الحالة",
      student_name: "الطالب",
      teacher_name: "المعلم",
      session_type: "نوع الجلسة",
      start_time: "وقت البداية",
      payment_date: "تاريخ الدفع",
      amount: "المبلغ",
      package_name: "الباقة",
      start_date: "تاريخ البداية",
      surah_name: "السورة",
      progress_type: "نوع المتابعة",
      session_id: "الجلسة",
      created_at: "تاريخ الإنشاء",
      type: "النوع",
      name: "الاسم"
    };

    content.innerHTML = `
      <div class="section-heading">
        <div>
          <span class="eyebrow">بيانات فعلية</span>
          <h3>${this.escape(title)}</h3>
          <p>عدد السجلات: <strong>${rows.length}</strong></p>
        </div>

        <button class="secondary-button" id="refresh-module" type="button">
          تحديث
        </button>
      </div>

      <div class="table-wrap">
        ${
          rows.length
            ? `
              <table class="data-table">
                <thead>
                  <tr>
                    ${fields.map((field) => `
                      <th>${this.escape(labels[field] || field)}</th>
                    `).join("")}
                  </tr>
                </thead>

                <tbody>
                  ${rows.map((row) => `
                    <tr>
                      ${fields.map((field) => `
                        <td>${this.escape(
                          row?.[field] === null ||
                          row?.[field] === undefined ||
                          row?.[field] === ""
                            ? "—"
                            : String(row[field])
                        )}</td>
                      `).join("")}
                    </tr>
                  `).join("")}
                </tbody>
              </table>
            `
            : `
              <div class="empty-state">
                <div class="empty-icon">✦</div>
                <h3>لا توجد بيانات</h3>
                <p>تم الاتصال بالـ API بنجاح، ولا توجد سجلات لعرضها حاليًا.</p>
              </div>
            `
        }
      </div>
    `;

    content.querySelector("#refresh-module")?.addEventListener(
      "click",
      () => this.renderModule(page)
    );
  }


  async renderAttendanceExcusesModule(title) {
    const content = this.root.querySelector("#module-live-content");
    if (!content) return;

    const result = await this.apiGet("/api/attendance-excuses");
    const rows = result?.data || [];
    const activeRole = this.user?.active_role || this.user?.role;
    const canSubmit = activeRole === "student" || activeRole === "guardian";
    const canReview = this.isStaff() || this.hasRole("teacher");
    let absentRows = [];
    if (canSubmit) {
      try {
        const att = await this.apiGet("/api/attendance");
        absentRows = (att?.data || []).filter((row) => row.status === "absent");
      } catch { absentRows = []; }
    }

    const statusLabel = {
      pending: "قيد المراجعة",
      approved: "مقبول",
      rejected: "مرفوض"
    };

    content.innerHTML = `
      <div class="section-heading">
        <div>
          <span class="eyebrow">المتابعة</span>
          <h3>${this.escape(title)}</h3>
          <p>طلبات الاعتذار المسجلة: <strong>${rows.length}</strong></p>
        </div>
        <button class="secondary-button" id="refresh-module" type="button">
          تحديث
        </button>
      </div>

      ${canSubmit ? `<section class="content-card" style="margin-bottom:16px;">
        <div class="section-heading"><div><h3>تقديم عذر غياب</h3><p>يمكن تقديم العذر خلال 24 ساعة فقط من بداية الغياب بتوقيت Africa/Cairo، وبعده يرفض النظام مع ذكر السبب.</p></div></div>
        <form id="excuse-submit-form" style="display:grid;gap:10px;">
          <label>الغياب<select id="excuse-attendance" required><option value="">اختاري الغياب</option>${absentRows.map((row) => `<option value="${row.id}" data-session="${row.session_id}" data-student="${row.student_id}">${this.escape(row.student_name || "")} — جلسة ${this.escape(String(row.session_id))} · ${this.escape(row.session_date || row.date || "")} ${this.escape(row.start_time || "")}${row.note ? ` · ${this.escape(row.note)}` : ""}</option>`).join("")}</select></label>
          <label>سبب الاعتذار<textarea id="excuse-reason" rows="2" required placeholder="اذكري سبب الغياب"></textarea></label>
          <button class="primary-button" type="submit">إرسال العذر</button>
          <p id="excuse-error" class="muted"></p>
        </form>
        ${absentRows.length ? "" : `<p class="muted">لا توجد غيابات مسجلة يمكن تقديم عذر لها.</p>`}
      </section>` : ""}

      <div class="table-wrap">
        ${
          rows.length
            ? `
              <table class="data-table">
                <thead>
                  <tr>
                    <th>الطالب</th>
                    <th>الجلسة</th>
                    <th>الاعتذار</th>
                    <th>الحالة</th>
                    <th>تاريخ الإرسال</th>
                    <th>الإجراء</th>
                  </tr>
                </thead>
                <tbody>
                  ${rows.map(row => `
                    <tr>
                      <td>${this.escape(row.student_name || "—")}</td>
                      <td>${this.escape(row.session_id ?? "—")}</td>
                      <td>${this.escape(row.excuse_text || "—")}</td>
                      <td>
                        <span class="status-pill">
                          ${this.escape(statusLabel[row.status] || row.status || "—")}
                        </span>
                      </td>
                      <td>${this.escape(row.submitted_at || "—")}</td>
                      <td>
                        ${
                          row.status === "pending" && canReview
                            ? `
                              <button
                                class="secondary-button excuse-review"
                                data-id="${this.escape(row.id)}"
                                data-status="approved"
                                type="button"
                              >قبول</button>
                              <button
                                class="secondary-button excuse-review"
                                data-id="${this.escape(row.id)}"
                                data-status="rejected"
                                type="button"
                              >رفض</button>
                            `
                            : "—"
                        }
                      </td>
                    </tr>
                  `).join("")}
                </tbody>
              </table>
            `
            : `
              <div class="empty-state">
                <div class="empty-icon">✦</div>
                <h3>لا توجد اعتذارات</h3>
                <p>لا توجد طلبات اعتذار مسجلة حاليًا.</p>
              </div>
            `
        }
      </div>
    `;

    content.querySelector("#refresh-module")?.addEventListener(
      "click",
      () => this.renderModule("attendance-excuses")
    );

    content.querySelector("#excuse-submit-form")?.addEventListener("submit", async (event) => {
      event.preventDefault();
      const select = content.querySelector("#excuse-attendance");
      const option = select?.selectedOptions?.[0];
      const errorBox = content.querySelector("#excuse-error");
      if (!option || !option.value) return;
      try {
        await this.apiPost("/api/attendance-excuses", {
          attendance_id: Number(option.value),
          session_id: Number(option.dataset.session),
          student_id: Number(option.dataset.student),
          excuse_text: content.querySelector("#excuse-reason")?.value || ""
        });
        window.alert("تم إرسال العذر وهو بانتظار المراجعة.");
        await this.renderModule("attendance-excuses");
      } catch (error) {
        const message = error?.message || "تعذر إرسال العذر.";
        if (errorBox) errorBox.textContent = message;
        window.alert(message);
      }
    });

    content.querySelectorAll(".excuse-review").forEach(button => {
      button.addEventListener("click", async () => {
        button.disabled = true;

        try {
          const response = await fetch(
            "/api/attendance-excuses",
            {
              method: "PATCH",
              credentials: "include",
              headers: {
                "Content-Type": "application/json",
                Accept: "application/json"
              },
              body: JSON.stringify({
                id: Number(button.dataset.id),
                status: button.dataset.status
              })
            }
          );

          const data = await response.json().catch(() => ({}));

          if (!response.ok) {
            throw new Error(
              data.message ||
              data.error ||
              "تعذر تحديث الاعتذار."
            );
          }

          await this.renderModule("attendance-excuses");
        } catch (error) {
          alert(error?.message || "حدث خطأ.");
          button.disabled = false;
        }
      });
    });
  }

  async renderTeacherLeavesModule(title) {
    const content = this.root.querySelector("#module-live-content");
    if (!content) return;

    const result = await this.apiGet("/api/teacher-leaves");
    const rows = result?.data || [];

    const statusLabel = {
      pending: "قيد المراجعة",
      approved: "مقبول",
      rejected: "مرفوض",
      cancelled: "ملغي"
    };

    const canReview =
      ["admin", "supervisor"].includes(this.user?.role);

    content.innerHTML = `
      <div class="section-heading">
        <div>
          <span class="eyebrow">الجدولة</span>
          <h3>${this.escape(title)}</h3>
          <p>طلبات الإجازات: <strong>${rows.length}</strong></p>
        </div>
        <button class="secondary-button" id="refresh-module" type="button">
          تحديث
        </button>
      </div>

      <div class="table-wrap">
        ${
          rows.length
            ? `
              <table class="data-table">
                <thead>
                  <tr>
                    <th>المعلم</th>
                    <th>النوع</th>
                    <th>من</th>
                    <th>إلى</th>
                    <th>الحالة</th>
                    <th>الإجراء</th>
                  </tr>
                </thead>
                <tbody>
                  ${rows.map(row => `
                    <tr>
                      <td>${this.escape(row.teacher_name || row.teacher_id || "—")}</td>
                      <td>${this.escape(row.leave_type || "—")}</td>
                      <td>${this.escape(row.start_date || "—")}</td>
                      <td>${this.escape(row.end_date || "—")}</td>
                      <td>
                        <span class="status-pill">
                          ${this.escape(statusLabel[row.status] || row.status || "—")}
                        </span>
                      </td>
                      <td>
                        ${
                          canReview && row.status === "pending"
                            ? `
                              <button
                                class="secondary-button leave-review"
                                data-id="${this.escape(row.id)}"
                                data-status="approved"
                                type="button"
                              >اعتماد</button>
                              <button
                                class="secondary-button leave-review"
                                data-id="${this.escape(row.id)}"
                                data-status="rejected"
                                type="button"
                              >رفض</button>
                            `
                            : "—"
                        }
                      </td>
                    </tr>
                  `).join("")}
                </tbody>
              </table>
            `
            : `
              <div class="empty-state">
                <div class="empty-icon">✦</div>
                <h3>لا توجد طلبات إجازة</h3>
                <p>لا توجد طلبات مسجلة حاليًا.</p>
              </div>
            `
        }
      </div>
    `;

    content.querySelector("#refresh-module")?.addEventListener(
      "click",
      () => this.renderModule("teacher-leaves")
    );

    content.querySelectorAll(".leave-review").forEach(button => {
      button.addEventListener("click", async () => {
        button.disabled = true;

        try {
          const response = await fetch(
            "/api/teacher-leaves",
            {
              method: "PATCH",
              credentials: "include",
              headers: {
                "Content-Type": "application/json",
                Accept: "application/json"
              },
              body: JSON.stringify({
                id: Number(button.dataset.id),
                status: button.dataset.status
              })
            }
          );

          const data = await response.json().catch(() => ({}));

          if (!response.ok) {
            throw new Error(
              data.error ||
              data.message ||
              "تعذر تحديث طلب الإجازة."
            );
          }

          await this.renderModule("teacher-leaves");
        } catch (error) {
          alert(error?.message || "حدث خطأ.");
          button.disabled = false;
        }
      });
    });
  }

  async renderDocumentsModule(title) {
    const content = this.root.querySelector("#module-live-content");
    if (!content) return;

    const isSponsorOnly = this.hasRole("sponsor") && !this.isStaff() && !this.hasRole("teacher") && !this.hasRole("student") && !this.hasRole("guardian");
    const canSelectStudent = this.isStaff() || this.hasRole("teacher") || this.hasRole("guardian");

    let rows = [];
    let uploadsMode = false;
    let students = [];
    let storageInfo = null;

    try {
      if (isSponsorOnly) {
        const result = await this.apiGet("/api/documents");
        rows = result?.documents || result?.data || [];
      } else {
        uploadsMode = true;
        const result = await this.apiGet("/api/uploads?action=list");
        rows = result?.data || [];
      }
    } catch (error) {
      rows = [];
    }

    if (uploadsMode) {
      try {
        const info = await this.apiGet("/api/uploads?action=info");
        storageInfo = info?.data || null;
      } catch { storageInfo = null; }
      if (canSelectStudent) {
        try {
          const studentsResult = await this.apiGet("/api/students");
          students = Array.isArray(studentsResult?.data) ? studentsResult.data : [];
        } catch { students = []; }
      }
    }

    content.innerHTML = `
      <div class="section-heading">
        <div>
          <span class="eyebrow">المستندات</span>
          <h3>${this.escape(title)}</h3>
          <p>المستندات المتاحة لحسابك: <strong>${rows.length}</strong>${storageInfo ? ` · التخزين الحالي: ${this.escape(storageInfo.provider === "r2" ? "R2" : "محلي")} · الحد الأقصى: ${this.escape(String(Math.round((storageInfo.max_bytes || 20971520) / 1048576)))} ميجابايت` : ""}</p>
        </div>
        <button class="secondary-button" id="refresh-module" type="button">
          تحديث
        </button>
      </div>

      ${uploadsMode ? `
        <div class="content-card" style="margin-bottom:14px;">
          <div class="section-heading"><div><span class="eyebrow">رفع آمن</span><h4>رفع مستند جديد</h4><p>المسموح: PDF أو PNG/JPG/WebP، بحد أقصى 20 ميجابايت.</p></div></div>
          <form id="documents-upload-form" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:10px;">
            <input name="file" type="file" class="form-input" accept="application/pdf,image/png,image/jpeg,image/webp" required>
            <select name="document_type" class="form-input">
              <option value="student_document">مستند الطالبة</option>
              <option value="guardian_photo">صورة ولي الأمر</option>
              <option value="acceptance_proof">إثبات القبول</option>
              ${this.isStaff() ? `<option value="teacher_document">مستند معلمة</option><option value="certificate">شهادة</option>` : ""}
              <option value="other">أخرى</option>
            </select>
            <input name="title" class="form-input" placeholder="عنوان المستند" required>
            ${canSelectStudent ? `<select name="student_id" class="form-input"><option value="">بدون ربط بطالبة</option>${students.map((s) => `<option value="${s.id}">${this.escape(s.full_name)} — ${this.escape(s.student_code || "")}</option>`).join("")}</select>` : ""}
            <button type="submit" class="primary-button">رفع المستند</button>
          </form>
          <div id="documents-upload-message" style="margin-top:8px;"></div>
        </div>` : ""}

      <div class="table-wrap">
        ${
          rows.length
            ? `
              <table class="data-table">
                <thead>
                  <tr>
                    <th>العنوان</th>
                    <th>النوع</th>
                    <th>التخزين</th>
                    <th>الحالة</th>
                    <th>التاريخ</th>
                    <th>فتح</th>
                  </tr>
                </thead>
                <tbody>
                  ${rows.map(row => `
                    <tr>
                      <td>${this.escape(row.title || row.file_name || "—")}</td>
                      <td>${this.escape(row.document_type || "—")}</td>
                      <td>${this.escape(row.storage_type || row.storage_provider || "—")}</td>
                      <td>
                        <span class="status-pill">
                          ${this.escape(row.status || "—")}
                        </span>
                      </td>
                      <td>${this.escape(row.created_at || "—")}</td>
                      <td>${uploadsMode ? `<a class="secondary-button" href="${this.escape(row.url || `/api/uploads?action=file&id=${row.id}`)}" target="_blank" rel="noopener">فتح</a>` : "—"}</td>
                    </tr>
                  `).join("")}
                </tbody>
              </table>
            `
            : `
              <div class="empty-state">
                <div class="empty-icon">✦</div>
                <h3>لا توجد مستندات</h3>
                <p>لا توجد مستندات متاحة لهذا الحساب حاليًا.</p>
              </div>
            `
        }
      </div>
    `;

    content.querySelector("#refresh-module")?.addEventListener(
      "click",
      () => this.renderModule("documents")
    );

    content.querySelector("#documents-upload-form")?.addEventListener("submit", async (event) => {
      event.preventDefault();
      const form = event.currentTarget;
      const data = new FormData(form);
      if (!data.get("student_id")) data.delete("student_id");
      const button = form.querySelector("button[type=submit]");
      if (button) button.disabled = true;
      const msg = content.querySelector("#documents-upload-message");
      try {
        const response = await fetch("/api/uploads", { method: "POST", credentials: "include", body: data });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok || payload.success === false) {
          throw new Error(payload?.error?.message || payload?.message || payload?.error || "تعذر رفع المستند");
        }
        await this.renderDocumentsModule(title);
      } catch (error) {
        if (msg) msg.innerHTML = `<div class="error-message">${this.escape(error?.message || "تعذر رفع المستند")}</div>`;
        if (button) button.disabled = false;
      }
    });
  }

  async renderTestsModule(title) {
    const content = this.root.querySelector("#module-live-content");
    if (!content) return;

    const canWrite =
      ["admin", "supervisor", "teacher"].includes(this.user?.role);

    content.innerHTML = `
      <div class="section-heading">
        <div>
          <span class="eyebrow">التقييم والمتابعة</span>
          <h3>${this.escape(title)}</h3>
          <p>سجل اختبارات الطلاب والنتائج التراكمية.</p>
        </div>
        <div>
          <button class="secondary-button" id="refresh-module" type="button">
            تحديث
          </button>
          ${
            canWrite
              ? `
                <button class="primary-button" id="new-smart-test" type="button">
                  اختبار ذكي
                </button>
                <button class="secondary-button" id="new-test" type="button">
                  إضافة اختبار يدوي
                </button>
              `
              : ""
          }
        </div>
      </div>

      <div id="test-form-container"></div>

      <div id="tests-module-state">
        <div class="empty-state">
          <div class="empty-icon">…</div>
          <h3>جاري تحميل الاختبارات</h3>
          <p>يرجى الانتظار.</p>
        </div>
      </div>
    `;

    const state = content.querySelector("#tests-module-state");
    const formContainer = content.querySelector("#test-form-container");

    content.querySelector("#new-smart-test")?.addEventListener("click", () => {
      formContainer.innerHTML = `
        <div class="card">
          <form id="smart-test-form">
            <h3>إنشاء اختبار ذكي</h3>
            <p class="muted">الأسئلة تُسحب من بنك الأسئلة حسب المادة والسورة ومدى تقدم الطالبة.</p>
            <p>
              سيتم اختيار الأسئلة تلقائيًا وفق مادة الاختبار وتقدم الطالب.
            </p>

            <div class="form-grid">
              <label>
                رقم الطالب
                <input name="student_id" type="number" min="1" required>
              </label>

              <label>
                المادة
                <select name="subject_type" required>
                  <option value="quran">القرآن الكريم</option>
                  <option value="tajweed">التجويد</option>
                  <option value="tafsir">التفسير</option>
                  <option value="fiqh">الفقه</option>
                  <option value="hadith">الحديث</option>
                  <option value="sirah">السيرة</option>
                  <option value="noorani_qaida">القاعدة النورانية</option>
                </select>
              </label>

              <label>
                نوع الاختبار
                <select name="test_type" id="smart-test-type" required>
                  <option value="daily_quick">اختبار يومي سريع</option>
                  <option value="weekly">اختبار أسبوعي</option>
                  <option value="new_memorization">اختبار الحفظ الجديد</option>
                  <option value="near_revision">اختبار المراجعة القريبة</option>
                  <option value="old_review">اختبار المراجعة القديمة</option>
                  <option value="consolidation">اختبار التثبيت</option>
                  <option value="surah">اختبار سورة</option>
                  <option value="juz">اختبار جزء</option>
                  <option value="khatma">اختبار ختمة</option>
                  <option value="tajweed">اختبار التجويد</option>
                  <option value="noorani_qaida">اختبار القاعدة النورانية</option>
                  <option value="tafsir">اختبار التفسير</option>
                  <option value="fiqh">اختبار الفقه</option>
                  <option value="hadith">اختبار الحديث</option>
                  <option value="sirah">اختبار السيرة</option>
                </select>
              </label>

              <label id="smart-quran-scope-field">
                نطاق اختبار القرآن
                <select name="quran_scope" id="smart-quran-scope">
                  <option value="progress">حسب تقدم الطالب</option>
                  <option value="surah">اختبار سورة محددة</option>
                  <option value="juz">اختبار جزء محدد</option>
                  <option value="khatma">اختبار شامل في المحفوظ</option>
                </select>
              </label>

              <label id="smart-quran-surah-field" hidden>
                السورة
                <select
                  name="quran_surah_number"
                  id="smart-quran-surah"
                >
                  <option value="">اختاري السورة</option>
                  <option value="1">1 - الفاتحة</option>
                  <option value="2">2 - البقرة</option>
                  <option value="3">3 - آل عمران</option>
                  <option value="4">4 - النساء</option>
                  <option value="5">5 - المائدة</option>
                  <option value="6">6 - الأنعام</option>
                  <option value="7">7 - الأعراف</option>
                  <option value="8">8 - الأنفال</option>
                  <option value="9">9 - التوبة</option>
                  <option value="10">10 - يونس</option>
                  <option value="11">11 - هود</option>
                  <option value="12">12 - يوسف</option>
                  <option value="13">13 - الرعد</option>
                  <option value="14">14 - إبراهيم</option>
                  <option value="15">15 - الحجر</option>
                  <option value="16">16 - النحل</option>
                  <option value="17">17 - الإسراء</option>
                  <option value="18">18 - الكهف</option>
                  <option value="19">19 - مريم</option>
                  <option value="20">20 - طه</option>
                  <option value="21">21 - الأنبياء</option>
                  <option value="22">22 - الحج</option>
                  <option value="23">23 - المؤمنون</option>
                  <option value="24">24 - النور</option>
                  <option value="25">25 - الفرقان</option>
                  <option value="26">26 - الشعراء</option>
                  <option value="27">27 - النمل</option>
                  <option value="28">28 - القصص</option>
                  <option value="29">29 - العنكبوت</option>
                  <option value="30">30 - الروم</option>
                  <option value="31">31 - لقمان</option>
                  <option value="32">32 - السجدة</option>
                  <option value="33">33 - الأحزاب</option>
                  <option value="34">34 - سبأ</option>
                  <option value="35">35 - فاطر</option>
                  <option value="36">36 - يس</option>
                  <option value="37">37 - الصافات</option>
                  <option value="38">38 - ص</option>
                  <option value="39">39 - الزمر</option>
                  <option value="40">40 - غافر</option>
                  <option value="41">41 - فصلت</option>
                  <option value="42">42 - الشورى</option>
                  <option value="43">43 - الزخرف</option>
                  <option value="44">44 - الدخان</option>
                  <option value="45">45 - الجاثية</option>
                  <option value="46">46 - الأحقاف</option>
                  <option value="47">47 - محمد</option>
                  <option value="48">48 - الفتح</option>
                  <option value="49">49 - الحجرات</option>
                  <option value="50">50 - ق</option>
                  <option value="51">51 - الذاريات</option>
                  <option value="52">52 - الطور</option>
                  <option value="53">53 - النجم</option>
                  <option value="54">54 - القمر</option>
                  <option value="55">55 - الرحمن</option>
                  <option value="56">56 - الواقعة</option>
                  <option value="57">57 - الحديد</option>
                  <option value="58">58 - المجادلة</option>
                  <option value="59">59 - الحشر</option>
                  <option value="60">60 - الممتحنة</option>
                  <option value="61">61 - الصف</option>
                  <option value="62">62 - الجمعة</option>
                  <option value="63">63 - المنافقون</option>
                  <option value="64">64 - التغابن</option>
                  <option value="65">65 - الطلاق</option>
                  <option value="66">66 - التحريم</option>
                  <option value="67">67 - الملك</option>
                  <option value="68">68 - القلم</option>
                  <option value="69">69 - الحاقة</option>
                  <option value="70">70 - المعارج</option>
                  <option value="71">71 - نوح</option>
                  <option value="72">72 - الجن</option>
                  <option value="73">73 - المزمل</option>
                  <option value="74">74 - المدثر</option>
                  <option value="75">75 - القيامة</option>
                  <option value="76">76 - الإنسان</option>
                  <option value="77">77 - المرسلات</option>
                  <option value="78">78 - النبأ</option>
                  <option value="79">79 - النازعات</option>
                  <option value="80">80 - عبس</option>
                  <option value="81">81 - التكوير</option>
                  <option value="82">82 - الانفطار</option>
                  <option value="83">83 - المطففين</option>
                  <option value="84">84 - الانشقاق</option>
                  <option value="85">85 - البروج</option>
                  <option value="86">86 - الطارق</option>
                  <option value="87">87 - الأعلى</option>
                  <option value="88">88 - الغاشية</option>
                  <option value="89">89 - الفجر</option>
                  <option value="90">90 - البلد</option>
                  <option value="91">91 - الشمس</option>
                  <option value="92">92 - الليل</option>
                  <option value="93">93 - الضحى</option>
                  <option value="94">94 - الشرح</option>
                  <option value="95">95 - التين</option>
                  <option value="96">96 - العلق</option>
                  <option value="97">97 - القدر</option>
                  <option value="98">98 - البينة</option>
                  <option value="99">99 - الزلزلة</option>
                  <option value="100">100 - العاديات</option>
                  <option value="101">101 - القارعة</option>
                  <option value="102">102 - التكاثر</option>
                  <option value="103">103 - العصر</option>
                  <option value="104">104 - الهمزة</option>
                  <option value="105">105 - الفيل</option>
                  <option value="106">106 - قريش</option>
                  <option value="107">107 - الماعون</option>
                  <option value="108">108 - الكوثر</option>
                  <option value="109">109 - الكافرون</option>
                  <option value="110">110 - النصر</option>
                  <option value="111">111 - المسد</option>
                  <option value="112">112 - الإخلاص</option>
                  <option value="113">113 - الفلق</option>
                  <option value="114">114 - الناس</option>
                </select>
              </label>

              <label id="smart-quran-juz-field" hidden>
                الجزء
                <select
                  name="quran_juz_number"
                  id="smart-quran-juz"
                >
                  <option value="">اختاري الجزء</option>
                  <option value="1">الجزء 1</option>
                  <option value="2">الجزء 2</option>
                  <option value="3">الجزء 3</option>
                  <option value="4">الجزء 4</option>
                  <option value="5">الجزء 5</option>
                  <option value="6">الجزء 6</option>
                  <option value="7">الجزء 7</option>
                  <option value="8">الجزء 8</option>
                  <option value="9">الجزء 9</option>
                  <option value="10">الجزء 10</option>
                  <option value="11">الجزء 11</option>
                  <option value="12">الجزء 12</option>
                  <option value="13">الجزء 13</option>
                  <option value="14">الجزء 14</option>
                  <option value="15">الجزء 15</option>
                  <option value="16">الجزء 16</option>
                  <option value="17">الجزء 17</option>
                  <option value="18">الجزء 18</option>
                  <option value="19">الجزء 19</option>
                  <option value="20">الجزء 20</option>
                  <option value="21">الجزء 21</option>
                  <option value="22">الجزء 22</option>
                  <option value="23">الجزء 23</option>
                  <option value="24">الجزء 24</option>
                  <option value="25">الجزء 25</option>
                  <option value="26">الجزء 26</option>
                  <option value="27">الجزء 27</option>
                  <option value="28">الجزء 28</option>
                  <option value="29">الجزء 29</option>
                  <option value="30">الجزء 30</option>
                </select>
              </label>

              <label>
                عدد الأسئلة
                <input
                  name="question_count"
                  type="number"
                  min="1"
                  max="50"
                  value="10"
                  required
                >
              </label>

              <label>
                عنوان الاختبار
                <input
                  name="title"
                  type="text"
                  placeholder="اختبار ذكي"
                >
              </label>
            </div>

            <div>
              <button class="primary-button" type="submit">
                إنشاء الاختبار
              </button>
              <button class="secondary-button" id="cancel-smart-test" type="button">
                إلغاء
              </button>
            </div>

            <div id="smart-test-form-message"></div>
          </form>
        </div>
      `;

      formContainer.querySelector("#cancel-smart-test")?.addEventListener(
        "click",
        () => {
          formContainer.innerHTML = "";
        }
      );

      const smartSubjectSelect =
        formContainer.querySelector('[name="subject_type"]');

      const smartScopeField =
        formContainer.querySelector("#smart-quran-scope-field");

      const smartScopeSelect =
        formContainer.querySelector("#smart-quran-scope");

      const smartSurahField =
        formContainer.querySelector("#smart-quran-surah-field");

      const smartSurahSelect =
        formContainer.querySelector("#smart-quran-surah");

      const smartTestTypeSelect =
        formContainer.querySelector("#smart-test-type");

      const smartJuzField =
        formContainer.querySelector("#smart-quran-juz-field");

      const smartJuzSelect =
        formContainer.querySelector("#smart-quran-juz");

      const updateSmartQuranScope = () => {
        const isQuran =
          smartSubjectSelect?.value === "quran";

        const testType =
          smartTestTypeSelect?.value || "";

        const isSurahTest =
          isQuran && testType === "surah";

        const isJuzTest =
          isQuran && testType === "juz";

        const isKhatmaTest =
          isQuran && testType === "khatma";

        if (smartScopeField) {
          smartScopeField.hidden = !isQuran;
        }

        if (isSurahTest && smartScopeSelect) {
          smartScopeSelect.value = "surah";
        }

        if (isJuzTest && smartScopeSelect) {
          smartScopeSelect.value = "juz";
        }

        if (isKhatmaTest && smartScopeSelect) {
          smartScopeSelect.value = "khatma";
        }

        if (smartSurahField) {
          smartSurahField.hidden =
            !isQuran ||
            smartScopeSelect?.value !== "surah";
        }

        if (smartJuzField) {
          smartJuzField.hidden =
            !isQuran ||
            smartScopeSelect?.value !== "juz";
        }

        if (
          !isQuran ||
          smartScopeSelect?.value !== "surah"
        ) {
          if (smartSurahSelect) {
            smartSurahSelect.value = "";
          }
        }

        if (
          !isQuran ||
          smartScopeSelect?.value !== "juz"
        ) {
          if (smartJuzSelect) {
            smartJuzSelect.value = "";
          }
        }
      };

      smartSubjectSelect?.addEventListener(
        "change",
        updateSmartQuranScope
      );

      smartTestTypeSelect?.addEventListener(
        "change",
        updateSmartQuranScope
      );

      smartScopeSelect?.addEventListener(
        "change",
        updateSmartQuranScope
      );

      updateSmartQuranScope();

      formContainer.querySelector("#smart-test-form")?.addEventListener(
        "submit",
        async event => {
          event.preventDefault();

          const form = event.currentTarget;
          const message = form.querySelector("#smart-test-form-message");
          const data = Object.fromEntries(new FormData(form).entries());

          const studentId = Number(data.student_id);
          const questionCount = Number(data.question_count);

          if (
            !Number.isInteger(studentId) ||
            studentId < 1 ||
            !Number.isInteger(questionCount) ||
            questionCount < 1 ||
            questionCount > 50
          ) {
            message.innerHTML =
              `<div class="status-pill">تحقق من رقم الطالب وعدد الأسئلة.</div>`;
            return;
          }

          message.innerHTML =
            `<div class="status-pill">جاري إنشاء الاختبار...</div>`;

          try {
            const response = await fetch("/api/test-engine", {
              method: "POST",
              credentials: "include",
              headers: {
                "Content-Type": "application/json",
                "Accept": "application/json"
              },
              body: JSON.stringify({
                  student_id: studentId,
                  subject_type: data.subject_type,
                  test_type: data.test_type,
                  quran_scope:
                    data.subject_type === "quran"
                      ? (data.quran_scope || "progress")
                      : "progress",
                  quran_surah_number:
                    data.subject_type === "quran" &&
                    data.quran_scope === "surah"
                      ? (data.quran_surah_number || null)
                      : null,
                  quran_juz_number:
                    data.subject_type === "quran" &&
                    data.quran_scope === "juz"
                      ? (data.quran_juz_number || null)
                      : null,
                  question_count: questionCount,
                  title: data.title || null,
                  source: "smart"
                })
            });

            const payload = await response.json().catch(() => ({}));

            if (!response.ok) {
              throw new Error(
                payload?.error ||
                payload?.message ||
                `HTTP ${response.status}`
              );
            }

            const attempt = payload?.data || {};
            const attemptId = Number(
              attempt.id ?? attempt.attempt_id
            );

            if (!Number.isInteger(attemptId) || attemptId < 1) {
              throw new Error(
                "تم إنشاء الاختبار ولكن لم يتم استلام رقم المحاولة."
              );
            }

            message.innerHTML =
              `<div class="status-pill">جاري تحميل أسئلة الاختبار...</div>`;

            const detailResponse = await fetch(
              `/api/test-engine?student_id=${encodeURIComponent(studentId)}&attempt_id=${encodeURIComponent(attemptId)}`,
              {
                method: "GET",
                credentials: "include",
                headers: {
                  "Accept": "application/json"
                }
              }
            );

            const detailPayload =
              await detailResponse.json().catch(() => ({}));

            if (!detailResponse.ok) {
              throw new Error(
                detailPayload?.error ||
                detailPayload?.message ||
                `HTTP ${detailResponse.status}`
              );
            }

            const detail = detailPayload?.data || {};
            const questions = Array.isArray(detail.questions)
              ? detail.questions
              : [];

            if (!questions.length) {
              throw new Error(
                "تم إنشاء الاختبار ولكن لا توجد أسئلة متاحة."
              );
            }

            renderSmartAttempt(
              formContainer,
              detail.attempt || attempt,
              questions
            );

            form.reset();
            form.querySelector('[name="question_count"]').value = "10";
          } catch (error) {
            message.innerHTML =
              `<div class="status-pill">${this.escape(
                error?.message || "تعذر إنشاء الاختبار الذكي."
              )}</div>`;
          }
        }
      );
    });

    content.querySelector("#new-test")?.addEventListener("click", () => {
      formContainer.innerHTML = `
        <div class="card">
          <form id="test-form">
            <h3>إضافة اختبار</h3>
            <div class="form-grid">
              <label>
                الطالب
                <input name="student_id" type="number" min="1" required>
              </label>
              <label>
                عنوان الاختبار
                <input name="title" type="text" required>
              </label>
              <label>
                نوع الاختبار
                <select name="test_type">
                  <option value="quran">القرآن الكريم</option>
                  <option value="tajweed">التجويد</option>
                  <option value="tafsir">التفسير</option>
                  <option value="fiqh">الفقه</option>
                  <option value="hadith">الحديث</option>
                  <option value="sirah">السيرة</option>
                  <option value="noorani_qaida">القاعدة النورانية</option>
                </select>
              </label>
              <label>
                الدرجة
                <input name="score" type="number" min="0" step="0.01" required>
              </label>
              <label>
                الدرجة النهائية
                <input name="max_score" type="number" min="0.01" step="0.01" value="100" required>
              </label>
              <label>
                النتيجة
                <input name="result" type="text">
              </label>
              <label>
                ملاحظات
                <textarea name="notes"></textarea>
              </label>
            </div>
            <div>
              <button class="primary-button" type="submit">حفظ الاختبار</button>
              <button class="secondary-button" id="cancel-test" type="button">إلغاء</button>
            </div>
            <div id="test-form-message"></div>
          </form>
        </div>
      `;

      formContainer.querySelector("#cancel-test")?.addEventListener("click", () => {
        formContainer.innerHTML = "";
      });

      formContainer.querySelector("#test-form")?.addEventListener("submit", async event => {
        event.preventDefault();

        const form = event.currentTarget;
        const message = form.querySelector("#test-form-message");
        const data = Object.fromEntries(new FormData(form).entries());

        const score = Number(data.score);
        const maxScore = Number(data.max_score);

        if (!Number.isFinite(score) || !Number.isFinite(maxScore) ||
            maxScore <= 0 || score < 0 || score > maxScore) {
          message.innerHTML = `<div class="status-pill">تحقق من الدرجة والدرجة النهائية.</div>`;
          return;
        }

        try {
          const response = await fetch("/api/tests", {
            method: "POST",
            credentials: "include",
            headers: {
              "Content-Type": "application/json",
              "Accept": "application/json"
            },
            body: JSON.stringify({
              student_id: Number(data.student_id),
              title: data.title,
              test_type: data.test_type,
              score,
              max_score: maxScore,
              result: data.result || null,
              notes: data.notes || null
            })
          });

          const payload = await response.json().catch(() => ({}));

          if (!response.ok) {
            throw new Error(payload?.error || payload?.message || `HTTP ${response.status}`);
          }

          message.innerHTML = `<div class="status-pill">تم حفظ الاختبار بنجاح.</div>`;
          form.reset();
          await this.renderModule("tests");
        } catch (error) {
          message.innerHTML = `<div class="status-pill">${this.escape(error?.message || "تعذر حفظ الاختبار.")}</div>`;
        }
      });
    });

    try {
      const result = await this.apiGet("/api/tests?limit=200");
      const rows = Array.isArray(result?.data)
        ? result.data
        : Array.isArray(result?.tests)
          ? result.tests
          : [];

      const total = rows.length;

      const percentages = rows
        .map(row => Number(row.percentage))
        .filter(value => Number.isFinite(value));

      const average = percentages.length
        ? percentages.reduce((sum, value) => sum + value, 0) / percentages.length
        : 0;

      const passed = rows.filter(row => {
        const value = Number(row.percentage);
        return Number.isFinite(value) && value >= 50;
      }).length;

      state.innerHTML = `
        <div class="report-cards">
          <article class="report-card">
            <div class="report-card-icon">✓</div>
            <div class="report-card-body">
              <span class="report-card-label">إجمالي الاختبارات</span>
              <strong class="report-card-value">${total}</strong>
            </div>
          </article>

          <article class="report-card">
            <div class="report-card-icon">%</div>
            <div class="report-card-body">
              <span class="report-card-label">متوسط النتيجة</span>
              <strong class="report-card-value">
                ${this.escape(average.toFixed(1))}%
              </strong>
            </div>
          </article>

          <article class="report-card">
            <div class="report-card-icon">★</div>
            <div class="report-card-body">
              <span class="report-card-label">اختبارات ناجحة</span>
              <strong class="report-card-value">${passed}</strong>
            </div>
          </article>
        </div>

        ${
          rows.length
            ? `
              <div class="table-wrap">
                <table class="data-table">
                  <thead>
                    <tr>
                      <th>الطالب</th>
                      <th>المعلم</th>
                      <th>الاختبار</th>
                      <th>النوع</th>
                      <th>الدرجة</th>
                      <th>النسبة</th>
                      <th>النتيجة</th>
                      <th>التاريخ</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${rows.map(row => `
                      <tr>
                        <td>${this.escape(row.student_name || "—")}</td>
                        <td>${this.escape(row.teacher_name || "—")}</td>
                        <td>${this.escape(row.title || "—")}</td>
                        <td>${this.escape(row.test_type || "—")}</td>
                        <td>
                          ${this.escape(row.score ?? "—")}
                          /
                          ${this.escape(row.max_score ?? "—")}
                        </td>
                        <td>
                          <span class="status-pill">
                            ${this.escape(
                              Number.isFinite(Number(row.percentage))
                                ? `${Number(row.percentage).toFixed(1)}%`
                                : "—"
                            )}
                          </span>
                        </td>
                        <td>${this.escape(row.result || "—")}</td>
                        <td>${this.escape(row.tested_at || "—")}</td>
                      </tr>
                    `).join("")}
                  </tbody>
                </table>
              </div>
            `
            : `
              <div class="empty-state">
                <div class="empty-icon">✦</div>
                <h3>لا توجد اختبارات</h3>
                <p>
                  لا توجد نتائج اختبارات متاحة لهذا الحساب حاليًا.
                </p>
                ${
                  canWrite
                    ? `<p>يمكن لاحقًا إضافة نموذج تسجيل الاختبارات من هذه الصفحة.</p>`
                    : ""
                }
              </div>
            `
        }
      `;
    } catch (error) {
      state.innerHTML = `
        <div class="empty-state premium-empty">
          <div class="empty-icon">!</div>
          <h3>تعذر تحميل الاختبارات</h3>
          <p>${this.escape(error?.message || "حدث خطأ غير متوقع.")}</p>
          <button class="secondary-button" id="retry-tests" type="button">
            إعادة المحاولة
          </button>
        </div>
      `;

      content.querySelector("#retry-tests")?.addEventListener(
        "click",
        () => this.renderModule("tests")
      );
    }

    content.querySelector("#refresh-module")?.addEventListener(
      "click",
      () => this.renderModule("tests")
    );
  }

  async renderQuestionBankModule(title) {
    const content = this.root.querySelector("#module-live-content");
    if (!content) return;

    const canManage =
      ["admin", "supervisor", "teacher"].includes(this.user?.role);

    const subjectLabels = {
      quran: "القرآن الكريم",
      tajweed: "التجويد",
      tafsir: "التفسير",
      fiqh: "الفقه",
      hadith: "الحديث",
      sirah: "السيرة",
      noorani_qaida: "القاعدة النورانية"
    };

    const typeLabels = {
      multiple_choice: "اختيار من متعدد",
      true_false: "صح أو خطأ",
      short_answer: "إجابة قصيرة",
      essay: "مقالي",
      oral: "شفهي",
      memorization: "حفظ"
    };

    const difficultyLabels = {
      easy: "سهل",
      medium: "متوسط",
      hard: "صعب"
    };

    content.innerHTML = `
      <div class="section-heading">
        <div>
          <span class="eyebrow">المواد التعليمية</span>
          <h3>${this.escape(title)}</h3>
          <p>بنك موحد لأسئلة القرآن والمواد العلمية المعتمدة.</p>
        </div>

        <div class="section-actions">
          ${
            canManage
              ? `<button class="primary-button" id="add-question-bank-question" type="button">
                   ➕ إضافة سؤال
                 </button>`
              : ""
          }
          <button class="secondary-button" id="refresh-module" type="button">
            تحديث
          </button>
        </div>
      </div>

      ${
        canManage
          ? `
            <section class="content-card" id="question-bank-form-card" hidden>
              <div class="section-heading">
                <div>
                  <span class="eyebrow">بنك الأسئلة</span>
                  <h3>إضافة سؤال جديد</h3>
                </div>
                <button class="secondary-button" id="cancel-question-bank-form" type="button">
                  إلغاء
                </button>
              </div>

              <form id="question-bank-create-form">
                <div class="form-grid">

                  <label>
                    <span>المادة</span>
                    <select name="subject_type" required>
                      ${Object.entries(subjectLabels).map(
                        ([value, label]) =>
                          `<option value="${value}">${label}</option>`
                      ).join("")}
                    </select>
                  </label>

                  <label>
                    <span>نوع السؤال</span>
                    <select name="question_type" required>
                      ${Object.entries(typeLabels).map(
                        ([value, label]) =>
                          `<option value="${value}">${label}</option>`
                      ).join("")}
                    </select>
                  </label>

                  <label>
                    <span>الصعوبة</span>
                    <select name="difficulty" required>
                      ${Object.entries(difficultyLabels).map(
                        ([value, label]) =>
                          `<option value="${value}" ${
                            value === "medium" ? "selected" : ""
                          }>${label}</option>`
                      ).join("")}
                    </select>
                  </label>

                  <label id="academic-lesson-field" class="form-grid-full" hidden>
                    <span>الدرس الأكاديمي المرتبط</span>
                    <select name="academic_material_lesson_id" id="academic-material-lesson-select">
                      <option value="">اختاري الدرس</option>
                    </select>
                    <small class="muted">
                      تظهر فقط دروس المواد المعتمدة والمؤهلة للاختبارات.
                    </small>
                  </label>

                  <label id="quran-location-fields" class="form-grid-full">
                    <span>الموضع القرآني</span>
                    <div class="form-grid">
                      <label>
                        <span>اسم السورة</span>
                        <select name="surah_number" id="question-surah-select">
                          <option value="">اختاري السورة</option>
                          <option value="1">1 - الفاتحة</option>
                          <option value="2">2 - البقرة</option>
                          <option value="3">3 - آل عمران</option>
                          <option value="4">4 - النساء</option>
                          <option value="5">5 - المائدة</option>
                          <option value="6">6 - الأنعام</option>
                          <option value="7">7 - الأعراف</option>
                          <option value="8">8 - الأنفال</option>
                          <option value="9">9 - التوبة</option>
                          <option value="10">10 - يونس</option>
                          <option value="11">11 - هود</option>
                          <option value="12">12 - يوسف</option>
                          <option value="13">13 - الرعد</option>
                          <option value="14">14 - إبراهيم</option>
                          <option value="15">15 - الحجر</option>
                          <option value="16">16 - النحل</option>
                          <option value="17">17 - الإسراء</option>
                          <option value="18">18 - الكهف</option>
                          <option value="19">19 - مريم</option>
                          <option value="20">20 - طه</option>
                          <option value="21">21 - الأنبياء</option>
                          <option value="22">22 - الحج</option>
                          <option value="23">23 - المؤمنون</option>
                          <option value="24">24 - النور</option>
                          <option value="25">25 - الفرقان</option>
                          <option value="26">26 - الشعراء</option>
                          <option value="27">27 - النمل</option>
                          <option value="28">28 - القصص</option>
                          <option value="29">29 - العنكبوت</option>
                          <option value="30">30 - الروم</option>
                          <option value="31">31 - لقمان</option>
                          <option value="32">32 - السجدة</option>
                          <option value="33">33 - الأحزاب</option>
                          <option value="34">34 - سبأ</option>
                          <option value="35">35 - فاطر</option>
                          <option value="36">36 - يس</option>
                          <option value="37">37 - الصافات</option>
                          <option value="38">38 - ص</option>
                          <option value="39">39 - الزمر</option>
                          <option value="40">40 - غافر</option>
                          <option value="41">41 - فصلت</option>
                          <option value="42">42 - الشورى</option>
                          <option value="43">43 - الزخرف</option>
                          <option value="44">44 - الدخان</option>
                          <option value="45">45 - الجاثية</option>
                          <option value="46">46 - الأحقاف</option>
                          <option value="47">47 - محمد</option>
                          <option value="48">48 - الفتح</option>
                          <option value="49">49 - الحجرات</option>
                          <option value="50">50 - ق</option>
                          <option value="51">51 - الذاريات</option>
                          <option value="52">52 - الطور</option>
                          <option value="53">53 - النجم</option>
                          <option value="54">54 - القمر</option>
                          <option value="55">55 - الرحمن</option>
                          <option value="56">56 - الواقعة</option>
                          <option value="57">57 - الحديد</option>
                          <option value="58">58 - المجادلة</option>
                          <option value="59">59 - الحشر</option>
                          <option value="60">60 - الممتحنة</option>
                          <option value="61">61 - الصف</option>
                          <option value="62">62 - الجمعة</option>
                          <option value="63">63 - المنافقون</option>
                          <option value="64">64 - التغابن</option>
                          <option value="65">65 - الطلاق</option>
                          <option value="66">66 - التحريم</option>
                          <option value="67">67 - الملك</option>
                          <option value="68">68 - القلم</option>
                          <option value="69">69 - الحاقة</option>
                          <option value="70">70 - المعارج</option>
                          <option value="71">71 - نوح</option>
                          <option value="72">72 - الجن</option>
                          <option value="73">73 - المزمل</option>
                          <option value="74">74 - المدثر</option>
                          <option value="75">75 - القيامة</option>
                          <option value="76">76 - الإنسان</option>
                          <option value="77">77 - المرسلات</option>
                          <option value="78">78 - النبأ</option>
                          <option value="79">79 - النازعات</option>
                          <option value="80">80 - عبس</option>
                          <option value="81">81 - التكوير</option>
                          <option value="82">82 - الانفطار</option>
                          <option value="83">83 - المطففين</option>
                          <option value="84">84 - الانشقاق</option>
                          <option value="85">85 - البروج</option>
                          <option value="86">86 - الطارق</option>
                          <option value="87">87 - الأعلى</option>
                          <option value="88">88 - الغاشية</option>
                          <option value="89">89 - الفجر</option>
                          <option value="90">90 - البلد</option>
                          <option value="91">91 - الشمس</option>
                          <option value="92">92 - الليل</option>
                          <option value="93">93 - الضحى</option>
                          <option value="94">94 - الشرح</option>
                          <option value="95">95 - التين</option>
                          <option value="96">96 - العلق</option>
                          <option value="97">97 - القدر</option>
                          <option value="98">98 - البينة</option>
                          <option value="99">99 - الزلزلة</option>
                          <option value="100">100 - العاديات</option>
                          <option value="101">101 - القارعة</option>
                          <option value="102">102 - التكاثر</option>
                          <option value="103">103 - العصر</option>
                          <option value="104">104 - الهمزة</option>
                          <option value="105">105 - الفيل</option>
                          <option value="106">106 - قريش</option>
                          <option value="107">107 - الماعون</option>
                          <option value="108">108 - الكوثر</option>
                          <option value="109">109 - الكافرون</option>
                          <option value="110">110 - النصر</option>
                          <option value="111">111 - المسد</option>
                          <option value="112">112 - الإخلاص</option>
                          <option value="113">113 - الفلق</option>
                          <option value="114">114 - الناس</option>
                        </select>
                      </label>
                      <label>
                        <span>من الآية</span>
                        <input name="ayah_start" type="number" min="1">
                      </label>
                      <label>
                        <span>إلى الآية</span>
                        <input name="ayah_end" type="number" min="1">
                      </label>
                    </div>
                  </label>

                  <label class="form-grid-full">
                    <span>نص السؤال</span>
                    <textarea name="question_text" rows="4" required></textarea>
                  </label>

                  <div
                    id="question-options-editor"
                    class="form-grid-full question-options-editor"
                    hidden
                  >
                    <div class="question-options-header">
                      <div>
                        <strong>الاختيارات</strong>
                        <small class="muted">
                          أضيفي الاختيارات وحددي الإجابة الصحيحة مباشرة.
                        </small>
                      </div>

                      <button
                        type="button"
                        class="secondary-button"
                        id="add-question-option"
                      >
                        ＋ إضافة خيار
                      </button>
                    </div>

                    <div
                      id="question-options-list"
                      class="question-options-list"
                    ></div>

                    <input
                      type="hidden"
                      name="options_json"
                      id="question-options-json"
                    />

                    <input
                      type="hidden"
                      name="correct_answer"
                      id="question-correct-answer"
                    />

                    <small class="muted question-options-hint">
                      اختاري الدائرة بجوار الخيار الذي يمثل الإجابة الصحيحة.
                    </small>
                  </div>

                  <label class="form-grid-full">
                    <span>الشرح</span>
                    <textarea name="explanation" rows="3"></textarea>
                  </label>

                </div>

                <div class="section-actions">
                  <button class="primary-button" type="submit">
                    حفظ السؤال
                  </button>
                  <button
                    class="secondary-button"
                    id="cancel-question-bank-form-bottom"
                    type="button"
                  >
                    إلغاء
                  </button>
                </div>

                <div id="question-bank-form-message"></div>
              </form>
            </section>
          `
          : ""
      }

      <section id="question-bank-list">
        <div class="loading-state">
          <h3>جاري تحميل بنك الأسئلة...</h3>
        </div>
      </section>
    `;

    const formCard = content.querySelector("#question-bank-form-card");
    const form = content.querySelector("#question-bank-create-form");
    const lessonField = content.querySelector("#academic-lesson-field");
    const lessonSelect =
      content.querySelector("#academic-material-lesson-select");
    const quranFields =
      content.querySelector("#quran-location-fields");
    const message =
      content.querySelector("#question-bank-form-message");

    const optionsEditor =
      content.querySelector("#question-options-editor");

    const optionsList =
      content.querySelector("#question-options-list");

    const optionsJsonInput =
      content.querySelector("#question-options-json");

    const correctAnswerInput =
      content.querySelector("#question-correct-answer");

    const addOptionButton =
      content.querySelector("#add-question-option");

    let questionOptions = [];
    let correctOptionIndex = null;

    const questionTypeSelect =
      form?.querySelector('[name="question_type"]');

    const isChoiceQuestion = () =>
      String(questionTypeSelect?.value || "").trim() ===
      "multiple_choice";

    const syncQuestionOptions = () => {
      const cleanOptions = questionOptions
        .map(item => String(item || "").trim());

      optionsJsonInput.value =
        cleanOptions.length
          ? JSON.stringify(cleanOptions)
          : "";

      if (
        Number.isInteger(correctOptionIndex) &&
        cleanOptions[correctOptionIndex]
      ) {
        correctAnswerInput.value =
          cleanOptions[correctOptionIndex];
      } else {
        correctAnswerInput.value = "";
      }
    };

    const renderQuestionOptions = () => {
      if (!optionsList) return;

      optionsList.innerHTML = questionOptions.length
        ? questionOptions.map((option, index) => `
            <div
              class="question-option-row ${
                index === correctOptionIndex
                  ? "is-correct"
                  : ""
              }"
              data-option-index="${index}"
            >
              <span class="question-option-number">
                ${index + 1}
              </span>

              <input
                type="radio"
                class="question-option-correct"
                name="question-correct-option"
                value="${index}"
                ${
                  index === correctOptionIndex
                    ? "checked"
                    : ""
                }
                aria-label="تحديد الخيار ${index + 1} كإجابة صحيحة"
              />

              <input
                type="text"
                class="question-option-input"
                value="${this.escape(option)}"
                placeholder="اكتبي نص الخيار ${index + 1}"
                autocomplete="off"
              />

              <button
                type="button"
                class="question-option-delete secondary-button"
                data-delete-option="${index}"
                aria-label="حذف الخيار ${index + 1}"
                ${
                  questionOptions.length <= 2
                    ? "disabled"
                    : ""
                }
              >
                ×
              </button>
            </div>
          `).join("")
        : `
            <div class="empty-state">
              <p>لم تتم إضافة أي خيارات بعد.</p>
              <small class="muted">
                أضيفي خيارين على الأقل لهذا النوع من الأسئلة.
              </small>
            </div>
          `;

      syncQuestionOptions();
    };

    const addQuestionOption = value => {
      const text = String(value || "").trim();

      questionOptions.push(text);

      if (
        correctOptionIndex === null &&
        questionOptions.length === 1
      ) {
        correctOptionIndex = 0;
      }

      renderQuestionOptions();
    };

    const updateOptionsVisibility = () => {
      if (!optionsEditor) return;

      const shouldShow = isChoiceQuestion();

      optionsEditor.hidden = !shouldShow;

      if (!shouldShow) {
        questionOptions = [];
        correctOptionIndex = null;

        if (optionsList) {
          optionsList.innerHTML = "";
        }

        if (optionsJsonInput) {
          optionsJsonInput.value = "";
        }

        if (correctAnswerInput) {
          correctAnswerInput.value = "";
        }

        return;
      }

      if (!questionOptions.length) {
        questionOptions = [
          "",
          ""
        ];

        correctOptionIndex = 0;
      }

      renderQuestionOptions();
    };

    addOptionButton?.addEventListener("click", () => {
      addQuestionOption("");
    });

    optionsList?.addEventListener("input", event => {
      const input =
        event.target.closest(".question-option-input");

      if (!input) return;

      const row =
        input.closest(".question-option-row");

      const index =
        Number(row?.dataset.optionIndex);

      if (!Number.isInteger(index)) return;

      questionOptions[index] = input.value;

      syncQuestionOptions();
    });

    optionsList?.addEventListener("change", event => {
      const radio =
        event.target.closest(".question-option-correct");

      if (!radio) return;

      const index = Number(radio.value);

      if (!Number.isInteger(index)) return;

      correctOptionIndex = index;

      renderQuestionOptions();
    });

    optionsList?.addEventListener("click", event => {
      const button =
        event.target.closest("[data-delete-option]");

      if (!button) return;

      if (questionOptions.length <= 2) {
        return;
      }

      const index =
        Number(button.dataset.deleteOption);

      if (!Number.isInteger(index)) return;

      questionOptions.splice(index, 1);

      if (correctOptionIndex === index) {
        correctOptionIndex = null;
      } else if (
        Number.isInteger(correctOptionIndex) &&
        correctOptionIndex > index
      ) {
        correctOptionIndex -= 1;
      }

      if (
        correctOptionIndex === null &&
        questionOptions.length
      ) {
        correctOptionIndex = 0;
      }

      renderQuestionOptions();
    });

    questionTypeSelect?.addEventListener(
      "change",
      updateOptionsVisibility
    );

    updateOptionsVisibility();


    const loadLessons = async subjectType => {
      if (!lessonField || !lessonSelect) return;

      if (subjectType === "quran") {
        lessonField.hidden = true;
        lessonSelect.required = false;
        quranFields.hidden = false;
        return;
      }

      lessonField.hidden = false;
      lessonSelect.required = true;
      quranFields.hidden = true;
      lessonSelect.innerHTML =
        `<option value="">جاري تحميل الدروس...</option>`;

      const materialsResult =
        await this.apiGet("/api/academic-materials");

      const materials = Array.isArray(materialsResult?.data)
        ? materialsResult.data
        : [];

      const approved = materials.filter(material =>
        String(material.subject_type) === subjectType &&
        String(material.status).toLowerCase() === "approved" &&
        Number(material.test_eligible) === 1
      );

      const lessons = [];

      for (const material of approved) {
        const unitsResult = await this.apiGet(
          `/api/academic-materials?action=units&material_id=${encodeURIComponent(material.id)}`
        );

        const units = Array.isArray(unitsResult?.data)
          ? unitsResult.data
          : [];

        for (const unit of units) {
          if (String(unit.status || "active").toLowerCase() !== "active") {
            continue;
          }

          const lessonsResult = await this.apiGet(
            `/api/academic-materials?action=lessons&unit_id=${encodeURIComponent(unit.id)}`
          );

          const unitLessons = Array.isArray(lessonsResult?.data)
            ? lessonsResult.data
            : [];

          for (const lesson of unitLessons) {
            if (String(lesson.status || "active").toLowerCase() === "active") {
              lessons.push({ material, unit, lesson });
            }
          }
        }
      }

      if (!lessons.length) {
        lessonSelect.innerHTML =
          `<option value="">لا توجد دروس معتمدة لهذه المادة</option>`;
        return;
      }

      lessonSelect.innerHTML = `
        <option value="">اختاري الدرس</option>
        ${lessons.map(({ material, unit, lesson }) => `
          <option value="${this.escape(lesson.id)}">
            ${this.escape(material.title || "مادة")} —
            ${this.escape(unit.title || "وحدة")} —
            ${this.escape(lesson.title || "درس")}
          </option>
        `).join("")}
      `;
    };

    const closeForm = () => {
      if (!formCard) return;
      formCard.hidden = true;
      form?.reset();
      if (lessonField) lessonField.hidden = true;
      if (quranFields) quranFields.hidden = false;
      if (message) message.innerHTML = "";
    };

    content
      .querySelector("#add-question-bank-question")
      ?.addEventListener("click", async () => {
        formCard.hidden = false;
        form.reset();

        const subjectSelect =
          form.querySelector('[name="subject_type"]');

        subjectSelect.value = "quran";

        questionOptions = [];
        correctOptionIndex = null;

        if (optionsJsonInput) {
          optionsJsonInput.value = "";
        }

        if (correctAnswerInput) {
          correctAnswerInput.value = "";
        }

        await loadLessons("quran");
        updateOptionsVisibility();

        formCard.scrollIntoView({
          behavior: "smooth",
          block: "start"
        });
      });

    content
      .querySelector("#cancel-question-bank-form")
      ?.addEventListener("click", closeForm);

    content
      .querySelector("#cancel-question-bank-form-bottom")
      ?.addEventListener("click", closeForm);

    form
      ?.querySelector('[name="subject_type"]')
      ?.addEventListener("change", async event => {
        try {
          await loadLessons(String(event.target.value || "quran"));
        } catch (error) {
          if (message) {
            message.innerHTML = `
              <div class="error-state">
                ${this.escape(error?.message || "تعذر تحميل الدروس.")}
              </div>
            `;
          }
        }
      });

    form?.addEventListener("submit", async event => {
      event.preventDefault();
      if (!message) return;

      const data =
        Object.fromEntries(new FormData(form).entries());

      const subjectType = String(data.subject_type || "").trim();
      const lessonId =
        String(data.academic_material_lesson_id || "").trim();

      if (subjectType !== "quran" && !lessonId) {
        message.innerHTML = `
          <div class="error-state">
            يجب اختيار الدرس الأكاديمي المرتبط بالسؤال العلمي.
          </div>
        `;
        return;
      }

      let optionsJson = null;

      if (isChoiceQuestion()) {
        const cleanOptions = questionOptions
          .map(item => String(item || "").trim());

        if (cleanOptions.length < 2) {
          message.innerHTML = `
            <div class="error-state">
              يجب إضافة خيارين على الأقل.
            </div>
          `;
          return;
        }

        if (cleanOptions.some(item => !item)) {
          message.innerHTML = `
            <div class="error-state">
              يرجى كتابة نص جميع الاختيارات قبل الحفظ.
            </div>
          `;
          return;
        }

        if (!Number.isInteger(correctOptionIndex)) {
          message.innerHTML = `
            <div class="error-state">
              يرجى تحديد الإجابة الصحيحة.
            </div>
          `;
          return;
        }

        if (!cleanOptions[correctOptionIndex]) {
          message.innerHTML = `
            <div class="error-state">
              الإجابة الصحيحة المحددة غير صالحة.
            </div>
          `;
          return;
        }

        questionOptions = cleanOptions;

        syncQuestionOptions();

        optionsJson =
          JSON.stringify(cleanOptions);
      }

      message.innerHTML =
        `<div class="loading-state">جاري حفظ السؤال...</div>`;

      try {
        const response = await fetch("/api/question-bank", {
          method: "POST",
          credentials: "include",
          headers: {
            "Content-Type": "application/json"
          },
          body: JSON.stringify({
            subject_type: subjectType,
            question_type: String(data.question_type || ""),
            difficulty: String(data.difficulty || "medium"),
            question_text: String(data.question_text || "").trim(),
            options_json: optionsJson,
            correct_answer:
              String(data.correct_answer || "").trim() || null,
            explanation:
              String(data.explanation || "").trim() || null,
            surah_number:
              subjectType === "quran" && data.surah_number
                ? Number(data.surah_number)
                : null,
            ayah_start:
              subjectType === "quran" && data.ayah_start
                ? Number(data.ayah_start)
                : null,
            ayah_end:
              subjectType === "quran" && data.ayah_end
                ? Number(data.ayah_end)
                : null,
            academic_material_lesson_id:
              subjectType === "quran"
                ? null
                : Number(lessonId)
          })
        });

        const result =
          await response.json().catch(() => null);

        if (!response.ok || result?.success === false) {
          throw new Error(
            result?.message ||
            result?.error ||
            "تعذر حفظ السؤال."
          );
        }

        await this.renderQuestionBankModule(title);
      } catch (error) {
        message.innerHTML = `
          <div class="error-state">
            ${this.escape(
              error?.message || "تعذر حفظ السؤال."
            )}
          </div>
        `;
      }
    });

    const list =
      content.querySelector("#question-bank-list");

    try {
      const result = await this.apiGet(
        "/api/question-bank?is_active=1&limit=200"
      );

      const rows = Array.isArray(result?.data)
        ? result.data
        : Array.isArray(result?.questions)
          ? result.questions
          : [];

      list.innerHTML = rows.length
        ? `
          <div class="table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>المادة</th>
                  <th>نوع السؤال</th>
                  <th>الصعوبة</th>
                  <th>السؤال</th>
                  <th>الدرس</th>
                  <th>الموضع القرآني</th>
                  <th>المنشئ</th>
                </tr>
              </thead>
              <tbody>
                ${rows.map(row => `
                  <tr>
                    <td>${this.escape(row.id)}</td>
                    <td>${this.escape(
                      subjectLabels[row.subject_type] ||
                      row.subject_type ||
                      "—"
                    )}</td>
                    <td>${this.escape(
                      typeLabels[row.question_type] ||
                      row.question_type ||
                      "—"
                    )}</td>
                    <td>${this.escape(
                      difficultyLabels[row.difficulty] ||
                      row.difficulty ||
                      "—"
                    )}</td>
                    <td>${this.escape(row.question_text || "—")}</td>
                    <td>${this.escape(
                      row.academic_material_lesson_title ||
                      row.lesson_title ||
                      "—"
                    )}</td>
                    <td>${row.surah_number
                      ? `سورة ${this.escape(row.surah_number)}${
                          row.ayah_start
                            ? ` — ${this.escape(row.ayah_start)}${
                                row.ayah_end &&
                                row.ayah_end !== row.ayah_start
                                  ? `–${this.escape(row.ayah_end)}`
                                  : ""
                              }`
                            : ""
                        }`
                      : "—"}</td>
                    <td>${this.escape(row.creator_name || "—")}</td>
                  </tr>
                `).join("")}
              </tbody>
            </table>
          </div>
        `
        : `
          <div class="empty-state">
            <div class="empty-icon">✦</div>
            <h3>بنك الأسئلة فارغ حاليًا</h3>
            <p>لم تتم إضافة أسئلة نشطة بعد.</p>
          </div>
        `;
    } catch (error) {
      list.innerHTML = `
        <div class="empty-state premium-empty">
          <div class="empty-icon">!</div>
          <h3>تعذر تحميل بنك الأسئلة</h3>
          <p>${this.escape(
            error?.message || "حدث خطأ غير متوقع."
          )}</p>
        </div>
      `;
    }

    content.querySelector("#refresh-module")?.addEventListener(
      "click",
      () => this.renderModule("question-bank")
    );
  }
  async renderAcademicMaterialsModule(title) {
    const content = this.root.querySelector("#module-live-content");
    if (!content) return;

    const canManage =
      ["admin", "supervisor", "teacher"].includes(this.user?.role);

    content.innerHTML = `
      <div class="section-heading">
        <div>
          <span class="eyebrow">📚 المنهج الأكاديمي</span>
          <h3>${this.escape(title)}</h3>
          <p>المواد العلمية والوحدات والدروس المعتمدة التي يمكن بناء الاختبارات منها.</p>
        </div>

        <div class="section-actions">
          ${
            canManage
              ? `<button class="primary-button" id="add-academic-material" type="button">
                  ➕ إضافة مادة
                </button>`
              : ""
          }

          <button class="secondary-button" id="refresh-academic-materials" type="button">
            تحديث
          </button>
        </div>
      </div>

      <div id="academic-materials-list">
        <div class="loading-state">
          <div class="loading-spinner"></div>
          <h3>جاري تحميل المواد الأكاديمية...</h3>
        </div>
      </div>
    `;

    const subjectLabels = {
      tajweed: "التجويد",
      tafsir: "التفسير",
      fiqh: "الفقه",
      hadith: "الحديث",
      sirah: "السيرة",
      noorani_qaida: "القاعدة النورانية",
      other: "مواد أخرى"
    };

    const loadMaterials = async () => {
      const list = content.querySelector("#academic-materials-list");
      if (!list) return;

      try {
        const result = await this.apiGet("/api/academic-materials");
        const rows = Array.isArray(result?.data)
          ? result.data
          : Array.isArray(result?.materials)
            ? result.materials
            : [];

        if (!rows.length) {
          list.innerHTML = `
            <div class="empty-state">
              <div class="empty-icon">📚</div>
              <h3>لا توجد مواد أكاديمية بعد</h3>
              <p>ابدئي بإضافة مادة علمية، ثم أضيفي وحداتها ودروسها.</p>
            </div>
          `;
          return;
        }

        list.innerHTML = `
          <div class="table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>المادة</th>
                  <th>التخصص</th>
                  <th>الحالة</th>
                  <th>الاختبارات</th>
                  <th>المنشئ</th>
                </tr>
              </thead>
              <tbody>
                ${rows.map(row => `
                  <tr
                    class="academic-material-row"
                    data-material-id="${this.escape(row.id)}"
                    style="cursor:pointer;"
                    title="فتح المادة"
                  >
                    <td>${this.escape(row.id)}</td>
                    <td>
                      <strong>${this.escape(row.title || "—")}</strong>
                      ${
                        row.description
                          ? `<div class="muted">${this.escape(row.description)}</div>`
                          : ""
                      }
                    </td>
                    <td>
                      ${this.escape(
                        subjectLabels[row.subject_type] ||
                        row.subject_type ||
                        "—"
                      )}
                    </td>
                    <td>
                      ${
                        row.status === "approved"
                          ? "✅ معتمدة"
                          : row.status === "archived"
                            ? "📦 مؤرشفة"
                            : "📝 مسودة"
                      }
                    </td>
                    <td>
                      ${
                        Number(row.test_eligible)
                          ? "✅ مؤهلة"
                          : "—"
                      }
                    </td>
                    <td>${this.escape(row.creator_name || "—")}</td>
                  </tr>
                `).join("")}
              </tbody>
            </table>
          </div>
        `;

        list
          .querySelectorAll(".academic-material-row")
          .forEach(row => {
            row.addEventListener("click", () => {
              const materialId = Number(row.dataset.materialId);

              if (!Number.isInteger(materialId) || materialId <= 0) {
                return;
              }

              this.openAcademicMaterialEditor(
                materialId,
                subjectLabels
              );
            });
          });
      } catch (error) {
        list.innerHTML = `
          <div class="empty-state premium-empty">
            <div class="empty-icon">!</div>
            <h3>تعذر تحميل المواد الأكاديمية</h3>
            <p>${this.escape(error?.message || "حدث خطأ غير متوقع.")}</p>
            <button class="secondary-button" id="retry-academic-materials" type="button">
              إعادة المحاولة
            </button>
          </div>
        `;

        list.querySelector("#retry-academic-materials")?.addEventListener(
          "click",
          loadMaterials
        );
      }
    };

    content.querySelector("#refresh-academic-materials")?.addEventListener(
      "click",
      loadMaterials
    );

    content.querySelector("#add-academic-material")?.addEventListener(
      "click",
      () => this.openAcademicMaterialEditor(null, subjectLabels)
    );

    await loadMaterials();
  }

  async openAcademicMaterialEditor(materialId, subjectLabels) {
    const content = this.root.querySelector("#module-live-content");
    if (!content) return;

    const isNew = !materialId;
    let material = null;

    if (materialId) {
      try {
        const result = await this.apiGet("/api/academic-materials");
        const rows = Array.isArray(result?.data) ? result.data : [];
        material =
          rows.find(row => Number(row.id) === Number(materialId)) || null;
      } catch (error) {
        content.innerHTML = `
          <div class="empty-state premium-empty">
            <h3>تعذر فتح المادة</h3>
            <p>${this.escape(error?.message || "حدث خطأ غير متوقع.")}</p>
            <button class="secondary-button" id="back-academic-materials" type="button">
              العودة
            </button>
          </div>
        `;
        content.querySelector("#back-academic-materials")?.addEventListener(
          "click",
          () => this.renderModule("academic-materials")
        );
        return;
      }
    }

    const subjectOptions = Object.entries(subjectLabels)
      .map(([value, label]) => `
        <option value="${value}" ${
          material?.subject_type === value ? "selected" : ""
        }>${label}</option>
      `)
      .join("");

    content.innerHTML = `
      <div class="section-heading">
        <div>
          <span class="eyebrow">📚 المادة الأكاديمية</span>
          <h3>${isNew ? "إضافة مادة جديدة" : this.escape(material?.title || "تعديل المادة")}</h3>
          <p>المادة تُنشأ كمسودة، ولا تدخل الاختبارات إلا بعد اعتمادها من الإدارة.</p>
        </div>

        <button class="secondary-button" id="back-academic-materials" type="button">
          ← العودة
        </button>
      </div>

      <form class="content-card" id="academic-material-form">
        <div class="form-grid">

          <label>
            <span>عنوان المادة</span>
            <input
              name="title"
              required
              value="${this.escape(material?.title || "")}"
              placeholder="مثال: أحكام النون الساكنة والتنوين"
            />
          </label>

          <label>
            <span>نوع المادة</span>
            <select name="subject_type" required>
              ${subjectOptions}
            </select>
          </label>

          <label class="form-grid-full">
            <span>وصف المادة</span>
            <textarea
              name="description"
              rows="3"
              placeholder="وصف مختصر للمادة وأهدافها"
            >${this.escape(material?.description || "")}</textarea>
          </label>

          <label class="form-grid-full">
            <span>المحتوى العام</span>
            <textarea
              name="content"
              rows="7"
              placeholder="المحتوى العلمي العام للمادة..."
            >${this.escape(material?.content || "")}</textarea>
          </label>

          <label class="form-grid-full">
            <span>رابط خارجي اختياري</span>
            <input
              name="external_url"
              type="url"
              value="${this.escape(material?.external_url || "")}"
              placeholder="https://..."
            />
          </label>

        </div>

        <div class="section-actions">
          <button class="primary-button" type="submit">
            ${isNew ? "حفظ المادة كمسودة" : "حفظ التعديلات"}
          </button>

          ${
            materialId && ["admin", "supervisor"].includes(this.user?.role) &&
            String(material?.status || "draft").toLowerCase() !== "approved"
              ? `
                <button
                  class="primary-button"
                  id="approve-academic-material"
                  type="button"
                >
                  ✅ اعتماد المادة
                </button>
              `
              : ""
          }

          <button class="secondary-button" id="cancel-academic-material" type="button">
            إلغاء
          </button>
        </div>

        <div id="academic-material-form-message"></div>

        ${
          materialId
            ? `
              <div class="content-card" style="margin-top:12px;">
                <strong>حالة المادة:</strong>
                ${
                  String(material?.status || "draft").toLowerCase() === "approved"
                    ? "🟢 معتمدة — ✅ مؤهلة للاختبارات"
                    : "📝 مسودة — تنتظر اعتماد الإدارة"
                }
              </div>
            `
            : ""
        }
      </form>

      ${
        materialId
          ? `
            <section class="content-card" id="academic-material-structure">
              <div class="loading-state">
                <div class="loading-spinner"></div>
                <h3>جاري تحميل الوحدات...</h3>
              </div>
            </section>
          `
          : ""
      }
    `;

    content.querySelector("#back-academic-materials")?.addEventListener(
      "click",
      () => this.renderModule("academic-materials")
    );

    content.querySelector("#cancel-academic-material")?.addEventListener(
      "click",
      () => this.renderModule("academic-materials")
    );

    content.querySelector("#approve-academic-material")?.addEventListener(
      "click",
      async () => {
        const button = content.querySelector("#approve-academic-material");
        const message = content.querySelector(
          "#academic-material-form-message"
        );

        if (!button || !materialId) return;

        if (!["admin", "supervisor"].includes(this.user?.role)) {
          return;
        }

        button.disabled = true;
        button.textContent = "جاري اعتماد المادة...";

        try {
          const response = await fetch(
            `/api/academic-materials?id=${encodeURIComponent(materialId)}`,
            {
              method: "PATCH",
              headers: {
                "Content-Type": "application/json"
              },
              credentials: "include",
              body: JSON.stringify({
                id: materialId,
                status: "approved"
              })
            }
          );

          const data = await response.json().catch(() => null);

          if (!response.ok || data?.success === false) {
            throw new Error(
              data?.message ||
              data?.error ||
              "تعذر اعتماد المادة."
            );
          }

          if (message) {
            message.innerHTML = `
              <div class="success-state">
                تم اعتماد المادة بنجاح، وأصبحت مؤهلة للاختبارات.
              </div>
            `;
          }

          setTimeout(() => {
            this.openAcademicMaterialEditor(
              Number(materialId),
              subjectLabels
            );
          }, 400);
        } catch (error) {
          button.disabled = false;
          button.textContent = "✅ اعتماد المادة";

          if (message) {
            message.innerHTML = `
              <div class="error-state">
                ${this.escape(
                  error?.message || "تعذر اعتماد المادة."
                )}
              </div>
            `;
          }
        }
      }
    );

    content.querySelector("#academic-material-form")?.addEventListener(
      "submit",
      async event => {
        event.preventDefault();

        const form = event.currentTarget;
        const message = form.querySelector(
          "#academic-material-form-message"
        );

        const formData = new FormData(form);

        const body = {
          title: String(formData.get("title") || "").trim(),
          subject_type: String(formData.get("subject_type") || ""),
          description: String(formData.get("description") || "").trim(),
          content: String(formData.get("content") || "").trim(),
          external_url: String(formData.get("external_url") || "").trim()
        };

        try {
          const response = await fetch(
            isNew
              ? "/api/academic-materials"
              : `/api/academic-materials?id=${encodeURIComponent(materialId)}`,
            {
              method: isNew ? "POST" : "PATCH",
              headers: {
                "Content-Type": "application/json"
              },
              credentials: "include",
              body: JSON.stringify(
                isNew ? body : { id: materialId, ...body }
              )
            }
          );

          const data = await response.json().catch(() => null);

          if (!response.ok || data?.success === false) {
            throw new Error(
              data?.message ||
              data?.error ||
              "تعذر حفظ المادة."
            );
          }

          message.innerHTML = `
            <div class="success-state">
              تم حفظ المادة بنجاح كمسودة.
            </div>
          `;

          if (isNew && data?.data?.id) {
            setTimeout(() => {
              this.openAcademicMaterialEditor(
                Number(data.data.id),
                subjectLabels
              );
            }, 250);
          }
        } catch (error) {
          message.innerHTML = `
            <div class="error-state">
              ${this.escape(error?.message || "تعذر حفظ المادة.")}
            </div>
          `;
        }
      }
    );

    if (materialId) {
      await this.loadAcademicMaterialStructure(
        Number(materialId),
        subjectLabels
      );
    }
  }

  async loadAcademicMaterialStructure(materialId, subjectLabels) {
    const structure =
      this.root.querySelector("#academic-material-structure");

    if (!structure) return;

    try {
      const result = await this.apiGet(
        `/api/academic-materials?action=units&material_id=${encodeURIComponent(materialId)}`
      );

      const units = Array.isArray(result?.data)
        ? result.data
        : [];

      structure.innerHTML = `
        <div class="section-heading">
          <div>
            <span class="eyebrow">هيكل المادة</span>
            <h3>الوحدات والدروس</h3>
            <p>أضيفي الوحدات ثم الدروس التابعة لكل وحدة.</p>
          </div>

          <button class="primary-button" id="add-academic-unit" type="button">
            ➕ إضافة وحدة
          </button>
        </div>

        ${
          units.length
            ? units.map(unit => `
                <div class="content-card academic-unit-card">
                  <div class="section-heading">
                    <div>
                      <h3>${this.escape(unit.title || "وحدة")}</h3>
                      <p>${this.escape(unit.description || "بدون وصف")}</p>
                    </div>

                    <button
                      class="secondary-button academic-add-lesson"
                      type="button"
                      data-unit-id="${this.escape(unit.id)}"
                    >
                      ➕ إضافة درس
                    </button>
                  </div>

                  <div
                    class="academic-lessons"
                    data-unit-id="${this.escape(unit.id)}"
                  >
                    جاري تحميل الدروس...
                  </div>
                </div>
              `).join("")
            : `
              <div class="empty-state">
                <div class="empty-icon">📘</div>
                <h3>لا توجد وحدات بعد</h3>
                <p>أضيفي أول وحدة للمادة.</p>
              </div>
            `
        }
      `;

      structure.querySelector("#add-academic-unit")?.addEventListener(
        "click",
        () => this.addAcademicUnit(materialId, subjectLabels)
      );

      structure.querySelectorAll(".academic-add-lesson").forEach(button => {
        button.addEventListener("click", () => {
          this.addAcademicLesson(
            Number(button.dataset.unitId),
            materialId,
            subjectLabels
          );
        });
      });

      for (const container of structure.querySelectorAll(
        ".academic-lessons"
      )) {
        await this.loadAcademicLessons(
          Number(container.dataset.unitId),
          container
        );
      }
    } catch (error) {
      structure.innerHTML = `
        <div class="empty-state premium-empty">
          <h3>تعذر تحميل هيكل المادة</h3>
          <p>${this.escape(error?.message || "حدث خطأ غير متوقع.")}</p>
        </div>
      `;
    }
  }

  async loadAcademicLessons(unitId, container) {
    try {
      const result = await this.apiGet(
        `/api/academic-materials?action=lessons&unit_id=${encodeURIComponent(unitId)}`
      );

      const lessons = Array.isArray(result?.data)
        ? result.data
        : [];

      container.innerHTML = lessons.length
        ? `
          <div class="table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>الدرس</th>
                  <th>المحتوى</th>
                  <th>الرابط</th>
                </tr>
              </thead>

              <tbody>
                ${lessons.map(lesson => `
                  <tr
                    class="academic-material-lesson-row"
                    data-lesson-id="${this.escape(lesson.id)}"
                    style="cursor:pointer;"
                    title="فتح الدرس"
                  >
                    <td>${this.escape(lesson.id)}</td>
                    <td><strong>${this.escape(lesson.title || "—")}</strong></td>
                    <td>
                      ${this.escape(
                        lesson.content
                          ? String(lesson.content).slice(0, 140)
                          : "—"
                      )}
                    </td>
                    <td>${lesson.external_url ? "🔗 متاح" : "—"}</td>
                  </tr>
                `).join("")}
              </tbody>
            </table>
          </div>
        `
        : `<div class="muted">لا توجد دروس بعد.</div>`;

      container
        .querySelectorAll(".academic-material-lesson-row")
        .forEach(row => {
          row.addEventListener("click", () => {
            const lessonId = Number(row.dataset.lessonId);

            if (!Number.isInteger(lessonId) || lessonId <= 0) {
              return;
            }

            this.openAcademicLessonEditor(lessonId);
          });
        });
    } catch (error) {
      container.innerHTML = `
        <div class="error-state">
          ${this.escape(error?.message || "تعذر تحميل الدروس.")}
        </div>
      `;
    }
  }

  async openAcademicLessonEditor(lessonId) {
    const content = this.root.querySelector("#module-live-content");

    if (!content) return;

    if (!Number.isInteger(Number(lessonId)) || Number(lessonId) <= 0) {
      return;
    }

    content.innerHTML = `
      <div class="loading-state">
        <div class="loading-spinner"></div>
        <h3>جاري تحميل الدرس...</h3>
      </div>
    `;

    try {
      const result = await this.apiGet(
        `/api/academic-materials?action=lesson&id=${encodeURIComponent(lessonId)}`
      );

      const lesson = result?.data;

      if (!lesson) {
        throw new Error("تعذر العثور على الدرس.");
      }

      content.innerHTML = `
        <div class="section-heading">
          <div>
            <span class="eyebrow">المواد التعليمية</span>
            <h3>تعديل الدرس</h3>
            <p>
              تعديل محتوى الدرس وروابطه وترتيبه دون حذف بياناته.
            </p>
          </div>

          <button
            class="secondary-button"
            id="back-academic-lesson"
            type="button"
          >
            ← العودة للمادة
          </button>
        </div>

        <form id="academic-lesson-form" class="content-card">
          <div class="form-grid">

            <label class="field">
              <span>عنوان الدرس</span>
              <input
                type="text"
                name="title"
                value="${this.escape(lesson.title || "")}"
                required
              />
            </label>

            <label class="field">
              <span>ترتيب الدرس</span>
              <input
                type="number"
                name="sort_order"
                min="0"
                step="1"
                value="${this.escape(
                  Number.isInteger(Number(lesson.sort_order))
                    ? Number(lesson.sort_order)
                    : 0
                )}"
              />
            </label>

          </div>

          <label class="field">
            <span>محتوى الدرس</span>
            <textarea
              name="content"
              rows="12"
              placeholder="اكتبي محتوى الدرس هنا..."
            >${this.escape(lesson.content || "")}</textarea>
          </label>

          <label class="field">
            <span>الرابط الخارجي</span>
            <input
              type="url"
              name="external_url"
              value="${this.escape(lesson.external_url || "")}"
              placeholder="https://..."
            />
          </label>

          <label class="field">
            <span>معرّف المستند</span>
            <input
              type="number"
              name="document_id"
              min="1"
              step="1"
              value="${lesson.document_id ? this.escape(lesson.document_id) : ""}"
              placeholder="اختياري"
            />
          </label>

          <div id="academic-lesson-form-message"></div>

          <div class="section-heading" style="margin-top:16px;">
            <div>
              <strong>حالة الدرس</strong>
              <p>
                ${
                  lesson.status === "active"
                    ? "🟢 الدرس نشط ويظهر ضمن المادة."
                    : "🟠 الدرس مؤرشف."
                }
              </p>
            </div>

            <div style="display:flex;gap:8px;flex-wrap:wrap;">
              <button
                class="secondary-button"
                id="archive-academic-lesson"
                type="button"
              >
                ${
                  lesson.status === "active"
                    ? "📦 أرشفة الدرس"
                    : "♻️ إعادة تفعيل الدرس"
                }
              </button>

              <button
                class="primary-button"
                type="submit"
              >
                💾 حفظ التعديلات
              </button>
            </div>
          </div>
        </form>
      `;

      content.querySelector("#back-academic-lesson")?.addEventListener(
        "click",
        () => this.renderModule("academic-materials")
      );

      const form = content.querySelector("#academic-lesson-form");
      const message = content.querySelector(
        "#academic-lesson-form-message"
      );

      form?.addEventListener("submit", async event => {
        event.preventDefault();

        const formData = new FormData(form);

        const title = String(
          formData.get("title") || ""
        ).trim();

        if (!title) {
          if (message) {
            message.innerHTML = `
              <div class="error-state">
                عنوان الدرس مطلوب.
              </div>
            `;
          }
          return;
        }

        const sortOrder = Number(
          formData.get("sort_order") || 0
        );

        if (!Number.isInteger(sortOrder) || sortOrder < 0) {
          if (message) {
            message.innerHTML = `
              <div class="error-state">
                ترتيب الدرس غير صالح.
              </div>
            `;
          }
          return;
        }

        const documentValue = String(
          formData.get("document_id") || ""
        ).trim();

        const body = {
          id: Number(lessonId),
          title,
          content: String(
            formData.get("content") || ""
          ).trim(),
          external_url: String(
            formData.get("external_url") || ""
          ).trim(),
          sort_order: sortOrder,
          document_id: documentValue
            ? Number(documentValue)
            : null
        };

        try {
          const response = await fetch(
            `/api/academic-materials?action=lesson&id=${encodeURIComponent(lessonId)}`,
            {
              method: "PATCH",
              headers: {
                "Content-Type": "application/json"
              },
              credentials: "include",
              body: JSON.stringify(body)
            }
          );

          const data = await response.json().catch(() => null);

          if (!response.ok || data?.success === false) {
            throw new Error(
              data?.message ||
              data?.error ||
              "تعذر حفظ الدرس."
            );
          }

          if (message) {
            message.innerHTML = `
              <div class="success-state">
                تم حفظ الدرس بنجاح.
              </div>
            `;
          }

          if (data?.data) {
            lesson.title = data.data.title;
            lesson.content = data.data.content;
            lesson.external_url = data.data.external_url;
            lesson.document_id = data.data.document_id;
            lesson.sort_order = data.data.sort_order;
          }
        } catch (error) {
          if (message) {
            message.innerHTML = `
              <div class="error-state">
                ${this.escape(
                  error?.message || "تعذر حفظ الدرس."
                )}
              </div>
            `;
          }
        }
      });

      content.querySelector("#archive-academic-lesson")?.addEventListener(
        "click",
        async () => {
          const button = content.querySelector(
            "#archive-academic-lesson"
          );

          if (!button) return;

          const nextStatus =
            lesson.status === "active"
              ? "archived"
              : "active";

          button.disabled = true;

          try {
            const response = await fetch(
              `/api/academic-materials?action=lesson&id=${encodeURIComponent(lessonId)}`,
              {
                method: "PATCH",
                headers: {
                  "Content-Type": "application/json"
                },
                credentials: "include",
                body: JSON.stringify({
                  id: Number(lessonId),
                  status: nextStatus
                })
              }
            );

            const data = await response.json().catch(() => null);

            if (!response.ok || data?.success === false) {
              throw new Error(
                data?.message ||
                data?.error ||
                "تعذر تغيير حالة الدرس."
              );
            }

            lesson.status = nextStatus;

            await this.openAcademicLessonEditor(
              Number(lessonId)
            );
          } catch (error) {
            button.disabled = false;

            if (message) {
              message.innerHTML = `
                <div class="error-state">
                  ${this.escape(
                    error?.message ||
                    "تعذر تغيير حالة الدرس."
                  )}
                </div>
              `;
            }
          }
        }
      );
    } catch (error) {
      content.innerHTML = `
        <div class="empty-state premium-empty">
          <h3>تعذر فتح الدرس</h3>
          <p>
            ${this.escape(
              error?.message ||
              "حدث خطأ غير متوقع."
            )}
          </p>
          <button
            class="secondary-button"
            id="back-academic-lesson-error"
            type="button"
          >
            العودة
          </button>
        </div>
      `;

      content.querySelector(
        "#back-academic-lesson-error"
      )?.addEventListener(
        "click",
        () => this.renderModule("academic-materials")
      );
    }
  }

  async addAcademicUnit(materialId, subjectLabels) {
    const title = window.prompt("عنوان الوحدة:");
    if (!title?.trim()) return;

    const description =
      window.prompt("وصف الوحدة (اختياري):") || "";

    try {
      const response = await fetch(
        "/api/academic-materials?action=unit",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json"
          },
          credentials: "include",
          body: JSON.stringify({
            material_id: materialId,
            title: title.trim(),
            description: description.trim()
          })
        }
      );

      const data = await response.json().catch(() => null);

      if (!response.ok || data?.success === false) {
        throw new Error(
          data?.message ||
          data?.error ||
          "تعذر إضافة الوحدة."
        );
      }

      await this.loadAcademicMaterialStructure(
        materialId,
        subjectLabels
      );
    } catch (error) {
      window.alert(
        error?.message || "تعذر إضافة الوحدة."
      );
    }
  }

  async addAcademicLesson(unitId, materialId, subjectLabels) {
    const title = window.prompt("عنوان الدرس:");
    if (!title?.trim()) return;

    const content = window.prompt(
      "المحتوى المختصر للدرس (اختياري):"
    ) || "";

    const externalUrl = window.prompt(
      "رابط خارجي للدرس (اختياري):"
    ) || "";

    try {
      const response = await fetch(
        "/api/academic-materials?action=lesson",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json"
          },
          credentials: "include",
          body: JSON.stringify({
            unit_id: unitId,
            title: title.trim(),
            content: content.trim(),
            external_url: externalUrl.trim()
          })
        }
      );

      const data = await response.json().catch(() => null);

      if (!response.ok || data?.success === false) {
        throw new Error(
          data?.message ||
          data?.error ||
          "تعذر إضافة الدرس."
        );
      }

      await this.loadAcademicMaterialStructure(
        materialId,
        subjectLabels
      );
    } catch (error) {
      window.alert(
        error?.message || "تعذر إضافة الدرس."
      );
    }
  }

  async renderSettingsModule(title) {
    const content = this.root.querySelector("#module-live-content");
    if (!content) return;

    if (this.user?.role !== "admin") {
      content.innerHTML = `
        <div class="empty-state premium-empty">
          <div class="empty-icon">!</div>
          <h3>الإعدادات الإدارية</h3>
          <p>هذا القسم متاح لمدير الأكاديمية فقط.</p>
        </div>
      `;
      return;
    }

    const result = await this.apiGet("/api/settings");
    const rows = result?.data || [];
    let rolesData = { roles: [], users: [] };
    try {
      rolesData = await this.apiGet("/api/roles");
    } catch { /* keep the settings page usable */ }

    const sponsorshipSetting = rows.find(
      row => row.setting_key === "academy.sponsorship_seats_open"
    );

    const individualSetting = rows.find(
      row => row.setting_key === "academy.individual_booking_open"
    );

    const isSettingOpen = (value) =>
      value === true ||
      value === 1 ||
      String(value).toLowerCase() === "true" ||
      String(value) === "1";

    const sponsorshipOpen =
      isSettingOpen(sponsorshipSetting?.setting_value);

    const individualOpen =
      isSettingOpen(individualSetting?.setting_value);

    content.innerHTML = `
      <div class="section-heading">
        <div>
          <span class="eyebrow">إدارة الأكاديمية</span>
          <h3>${this.escape(title)}</h3>
          <p>التحكم في الخدمات المتاحة للطلاب وإعدادات الأكاديمية.</p>
        </div>
        <button class="secondary-button" id="refresh-module" type="button">
          تحديث
        </button>
      </div>

      <section class="premium-card" style="margin-bottom:20px;">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:16px;flex-wrap:wrap;">
          <div>
            <span class="eyebrow">إتاحة الخدمات للطلاب</span>
            <h3 style="margin:6px 0;">فتح وإغلاق الخدمات</h3>
            <p style="margin:0;">
              يتحكم هذا القسم في إمكانية الطلاب استخدام الكفالة والحجز الفردي.
            </p>
          </div>
        </div>

        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:16px;margin-top:18px;">

          <div class="premium-card" style="margin:0;">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;">
              <div>
                <strong>كفالة مقاعد الطلاب</strong>
                <p style="margin:6px 0 0;">
                  ${sponsorshipOpen
                    ? "الطلاب يستطيعون التقديم والاستفادة من الكفالات المتاحة."
                    : "التقديم والاستفادة من كفالة المقاعد مغلقان حاليًا."}
                </p>
              </div>

              <button
                type="button"
                class="${sponsorshipOpen ? "primary-button" : "secondary-button"} availability-toggle"
                data-setting-id="${sponsorshipSetting?.id ?? ""}"
                data-setting-key="academy.sponsorship_seats_open"
                data-next-value="${sponsorshipOpen ? "0" : "1"}"
                ${sponsorshipSetting?.id ? "" : "disabled"}
              >
                ${sponsorshipOpen ? "إغلاق الكفالة" : "فتح الكفالة"}
              </button>
            </div>

            <div style="margin-top:12px;">
              <span class="status-badge">
                ${sponsorshipOpen ? "مفتوحة للطلاب" : "مغلقة للطلاب"}
              </span>
            </div>
          </div>

          <div class="premium-card" style="margin:0;">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;">
              <div>
                <strong>الحجز الفردي</strong>
                <p style="margin:6px 0 0;">
                  ${individualOpen
                    ? "الطلاب يستطيعون إرسال طلبات الحجز الفردي."
                    : "إرسال طلبات الحجز الفردي مغلق حاليًا."}
                </p>
              </div>

              <button
                type="button"
                class="${individualOpen ? "primary-button" : "secondary-button"} availability-toggle"
                data-setting-id="${individualSetting?.id ?? ""}"
                data-setting-key="academy.individual_booking_open"
                data-next-value="${individualOpen ? "0" : "1"}"
                ${individualSetting?.id ? "" : "disabled"}
              >
                ${individualOpen ? "إغلاق الحجز" : "فتح الحجز"}
              </button>
            </div>

            <div style="margin-top:12px;">
              <span class="status-badge">
                ${individualOpen ? "مفتوح للطلاب" : "مغلق للطلاب"}
              </span>
            </div>
          </div>

        </div>
      </section>

      <div class="table-wrap">
        ${
          rows.length
            ? `
              <table class="data-table">
                <thead>
                  <tr>
                    <th>المفتاح</th>
                    <th>القيمة</th>
                    <th>النوع</th>
                    <th>النطاق</th>
                    <th>قابل للتعديل</th>
                  </tr>
                </thead>
                <tbody>
                  ${rows.map(row => `
                    <tr>
                      <td>${this.escape(row.setting_key || "—")}</td>
                      <td>${this.escape(row.setting_value ?? "—")}</td>
                      <td>${this.escape(row.value_type || "—")}</td>
                      <td>${this.escape(row.scope_type || "—")}</td>
                      <td>${Number(row.is_editable) === 1 ? "نعم" : "لا"}</td>
                    </tr>
                  `).join("")}
                </tbody>
              </table>
            `
            : `
              <div class="empty-state">
                <div class="empty-icon">✦</div>
                <h3>لا توجد إعدادات</h3>
                <p>لم يتم العثور على إعدادات قابلة للعرض.</p>
              </div>
            `
        }
      </div>


      <section class="premium-card" style="margin-top:20px;">
        <div class="section-heading" style="margin-bottom:10px;">
          <div>
            <span class="eyebrow">الأدوار والصلاحيات</span>
            <h3>إدارة أدوار المستخدمات</h3>
            <p>حددي الأدوار المسموحة لكل حساب. دور المالكة يُدار من حساب المالكة فقط، ولا يمكن إزالة آخر إدارة.</p>
          </div>
        </div>
        ${(rolesData?.users || []).length ? `
          <div class="role-manage-list">
            ${rolesData.users.map((user) => `
              <form class="role-manage-row" data-user-id="${user.id}">
                <div class="role-manage-user">
                  <strong>${this.escape(user.full_name || "—")}</strong>
                  <small>${this.escape(user.phone || user.email || "")} · ${this.escape(user.status || "")}</small>
                </div>
                <div class="role-checks">
                  ${(rolesData.roles || []).map((role) => `
                    <label class="role-check">
                      <input type="checkbox" value="${this.escape(role.role)}" ${(user.roles || []).includes(role.role) ? "checked" : ""}>
                      <span>${this.escape(role.label || role.role)}</span>
                    </label>
                  `).join("")}
                </div>
                <button class="secondary-button" type="submit">حفظ الأدوار</button>
              </form>
            `).join("")}
          </div>
        ` : `<p class="muted">لا توجد حسابات لعرضها.</p>`}
        <div id="roles-message" class="form-message" role="status"></div>
      </section>    `;



    content.querySelectorAll(".role-manage-row").forEach((form) => {
      form.addEventListener("submit", async (event) => {
        event.preventDefault();
        const message = content.querySelector("#roles-message");
        const userId = Number(form.dataset.userId);
        const roles = [...form.querySelectorAll('input[type="checkbox"]:checked')].map((input) => input.value);
        if (!roles.length) {
          if (message) message.textContent = "اختاري دورًا واحدًا على الأقل.";
          return;
        }
        try {
          await this.apiPost("/api/roles", { user_id: userId, roles });
          if (message) message.textContent = "تم حفظ الأدوار.";
          await this.renderModule("settings");
        } catch (error) {
          if (message) message.textContent = error?.message || "تعذر حفظ الأدوار.";
        }
      });
    });

    content.querySelector("#refresh-module")?.addEventListener(
      "click",
      () => this.renderModule("settings")
    );

    content.querySelectorAll(".availability-toggle").forEach(button => {
      button.addEventListener("click", async () => {
        const settingId = Number(button.dataset.settingId);
        const settingKey = button.dataset.settingKey;
        const nextValue = button.dataset.nextValue;

        if (!Number.isFinite(settingId) || !settingKey) {
          return;
        }

        const originalText = button.textContent;
        button.disabled = true;
        button.textContent = "جارٍ الحفظ...";

        try {
          const response = await fetch("/api/settings", {
            method: "PATCH",
            credentials: "include",
            headers: {
              "Content-Type": "application/json",
              Accept: "application/json"
            },
            body: JSON.stringify({
              id: settingId,
              setting_key: settingKey,
              setting_value: nextValue
            })
          });

          const data = await response.json().catch(() => ({}));

          if (!response.ok || !data.success) {
            throw new Error(
              data.message ||
              data.error ||
              "تعذر حفظ إعداد الخدمة."
            );
          }

          await this.renderModule("settings");
        } catch (error) {
          button.disabled = false;
          button.textContent = originalText;
          alert(error.message || "حدث خطأ أثناء تحديث الإعداد.");
        }
      });
    });
  }

  setHeading(title, subtitle) {
    const titleEl = this.root.querySelector("#page-title");
    const subtitleEl = this.root.querySelector("#page-subtitle");
    if (titleEl) titleEl.textContent = title;
    if (subtitleEl) subtitleEl.textContent = subtitle;
  }

  renderLogin(message = "") {
    this.root.innerHTML = `
      <main class="aw-login-page" dir="rtl">
        <div class="aw-login-glow aw-login-glow-one"></div>
        <div class="aw-login-glow aw-login-glow-two"></div>

        <section class="aw-login-shell">

          <div class="aw-login-brand">
            <div class="aw-login-mark" aria-hidden="true">
              <span>أ</span>
            </div>

            <div class="aw-login-brand-text">
              <div class="aw-login-brand-name">الأوَّابين</div>
              <div class="aw-login-brand-subtitle">أكاديمية القرآن الكريم</div>
            </div>
          </div>

          <section class="aw-login-card">

            <div class="aw-login-intro">
              <span class="aw-login-eyebrow">مرحبًا بكِ</span>
              <h1>تسجيل الدخول</h1>
              <p>دخولك إلى مساحتك التعليمية في أكاديمية الأوَّابين</p>
            </div>

            <div class="aw-login-divider">
              <span></span>
              <b>✦</b>
              <span></span>
            </div>

            <form id="login-form" class="aw-login-form">

              <div class="aw-login-field">
                <label for="identifier">اسم المستخدم أو البريد الإلكتروني</label>
                <div class="aw-login-input-wrap">
                  <span class="aw-login-input-icon" aria-hidden="true">◉</span>
                  <input
                    id="identifier"
                    name="identifier"
                    type="text"
                    autocomplete="username"
                    placeholder="اكتبي اسم المستخدم أو البريد الإلكتروني"
                    required
                  >
                </div>
              </div>

              <div class="aw-login-field">
                <label for="password">كلمة المرور</label>
                <div class="aw-login-input-wrap">
                  <span class="aw-login-input-icon" aria-hidden="true">◆</span>
                  <input
                    id="password"
                    name="password"
                    type="password"
                    autocomplete="current-password"
                    placeholder="اكتبي كلمة المرور"
                    required
                  >
                </div>
              </div>

              <button class="aw-login-submit primary-login" type="submit">
                <span>دخول إلى الأكاديمية</span>
                <span class="aw-login-arrow" aria-hidden="true">←</span>
              </button>

              <p id="login-error" class="error-message aw-login-error" hidden></p>
            </form>

            <div class="aw-public-links aw-login-links">
              <button class="link-button" id="login-to-admission" type="button">
                ليس لديك حساب؟ قدّمي طلب الالتحاق
              </button>
              <button class="link-button" id="login-forgot" type="button">
                نسيت كلمة المرور؟
              </button>
            </div>

            <div class="aw-login-note">
              <span aria-hidden="true">✦</span>
              <span>نسأل الله أن يجعل القرآن ربيع قلوبنا</span>
              <span aria-hidden="true">✦</span>
            </div>

          </section>

          <footer class="aw-login-footer">
            <span>الأوَّابين</span>
            <span class="aw-login-footer-dot">•</span>
            <span>رفقة في طريق القرآن</span>
          </footer>

        </section>
      </main>
    `;

    this.root.querySelector("#login-form")?.addEventListener("submit", (event) => this.login(event));

    this.root
      .querySelector("#login-to-admission")
      ?.addEventListener("click", () => this.renderPublicAdmission());

    this.root
      .querySelector("#login-forgot")
      ?.addEventListener("click", () => this.renderForgotPassword());
  }

  async login(event) {
    event.preventDefault();

    const form = event.currentTarget;
    const button = form.querySelector("button");
    const error = form.querySelector("#login-error");

    button.disabled = true;
    button.textContent = "جارٍ الدخول...";
    error.hidden = true;

    try {
      const response = await fetch("/api/auth?action=login", {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json"
        },
        body: JSON.stringify({
          identifier: form.identifier.value.trim(),
          password: form.password.value
        })
      });

      const data = await response.json().catch(() => ({}));

      if (!response.ok || !data.authenticated) {
        throw new Error(data.message || "بيانات تسجيل الدخول غير صحيحة.");
      }

      this.user = data.user;
      this.active = "dashboard";
      this.render();
    } catch (err) {
      error.textContent = err.message || "حدث خطأ أثناء تسجيل الدخول.";
      error.hidden = false;
      button.disabled = false;
      button.textContent = "دخول إلى الأكاديمية";
    }
  }

  async logout() {
    try {
      await fetch("/api/auth?action=logout", {
        method: "POST",
        credentials: "include",
        headers: { Accept: "application/json" }
      });
    } finally {
      this.user = null;
      this.active = "dashboard";
      this.renderLogin();
    }
  }

  /* =======================================================
     Roles, navigation and public pages
  ======================================================= */

  allRoles() {
    const roles = Array.isArray(this.user?.roles)
      ? this.user.roles
      : this.user?.role
        ? [this.user.role]
        : [];

    return [...new Set(roles.filter(Boolean))];
  }

  myRoles() {
    const active = this.user?.active_role;
    if (active) return [active];
    return this.allRoles();
  }

  isStaff() {
    return this.myRoles().some((role) =>
      ["admin", "owner"].includes(role)
    );
  }

  hasRole(role) {
    return this.myRoles().includes(role);
  }

  stageLabel(value) {
    return (
      {
        primary_1: "أولى ابتدائي",
        primary_2: "ثانية ابتدائي",
        primary_3: "ثالثة ابتدائي",
        primary_4: "رابعة ابتدائي",
        primary_5: "خامسة ابتدائي",
        primary_6: "سادسة ابتدائي",
        preparatory_1: "أولى إعدادي",
        preparatory_2: "ثانية إعدادي",
        preparatory_3: "ثالثة إعدادي",
        secondary_1: "أولى ثانوي",
        secondary_2: "ثانية ثانوي",
        secondary_3: "ثالثة ثانوي",
        university_1: "أولى جامعي",
        university_2: "ثانية جامعي",
        university_3: "ثالثة جامعي",
        university_4: "رابعة جامعي",
      }[value] || value || "—"
    );
  }

  statusLabel(value) {
    return (
      {
        active: "نشط",
        inactive: "غير نشط",
        pending: "قيد المراجعة",
        paused: "متوقف مؤقتًا",
        completed: "مكتمل",
        cancelled: "ملغى",
        scheduled: "مجدول",
        confirmed: "مؤكد",
        present: "حاضر",
        absent: "غائب",
        excused: "بعذر",
        late: "متأخر",
        trial: "تجريبي",
        expired: "منتهي",
        suspended: "موقوف",
        mem: "حفظ",
        review: "مراجعة",
        revision: "مراجعة",
        tamkeen: "تمكين",
      }[value] || value || "—"
    );
  }

  roleLabel(role = this.user?.role) {
    return (
      {
        student: "طالبة",
        guardian: "ولي أمر",
        teacher: "معلمة",
        admin: "إدارة",
        supervisor: "مشرفة",
        owner: "مالكة الأكاديمية",
        sponsor: "كافلة",
      }[role] || "عضوة"
    );
  }

  navigationItems() {
    const staff = this.isStaff();

    const items = [
      ["dashboard", "لوحة التحكم", "نظرة عامة", true],
      ["today", "جدول اليوم", "الجلسات والمواعيد", true],
      ["schedule", "الجدول", "مركز الجدول والمواعيد", true],
      ["timetable", "الجداول", "اليومي والأسبوعي وجدول الإدارة", this.isStaff() || this.hasRole("teacher") || this.hasRole("student") || this.hasRole("guardian")],
      ["individual-booking", "الحجز الفردي", "احجز جلسة فردية", this.hasRole("student")],
      ["admissions", "طلبات الالتحاق", "مراجعة وقبول الطلبات وقائمة الانتظار", staff],
      ["trial-sessions", "الحلقات التجريبية", "جدولة التجريبية ونتيجتها", staff || this.hasRole("teacher")],
      ["students", "الطالبات", "ملفات الطالبات والمتابعة", staff || this.hasRole("teacher") || this.hasRole("student") || this.hasRole("guardian")],
      ["guardians", "أولياء الأمور", "ملف ولي الأمر وربط الأبناء", staff || this.hasRole("guardian")],
      ["teachers", "المعلمات", "فريق الأكاديمية", staff],
      ["circles", "الحلقات", "الفردية والجماعية", staff || this.hasRole("teacher")],
      ["quran", "القرآن والورد", "الحفظ والمراجعة", true],
      ["recitations", "سجل التسميع", "التسميع والتقييم وتقارير الفترات", true],
      ["attendance-warnings", "تنبيهات الغياب", "تنبيه 3 غيابات غير معذورة", true],
      ["exams", "الاختبارات والدرجات", "إنشاء الاختبارات ورصد النتائج", true],
      ["curriculum", "المناهج والمكتبة", "المناهج والإنجاز وشهادات الانتقال والمواد", true],
      ["attendance", "الحضور", "الحضور والمتابعة", true],
      ["attendance-excuses", "الاعتذارات", "مراجعة الاعتذارات", true],
      ["tests", "اختبارات المحفوظ", "اختبارات الطالبات السريعة", true],
      ["question-bank", "بنك الأسئلة", "إدارة الأسئلة", staff || this.hasRole("teacher")],
      ["academic-materials", "المواد الأكاديمية", "المناهج والدروس", true],
      ["achievements", "الإنجازات", "النقاط والتحفيز", true],
      ["competitions", "المسابقات", "الألعاب والتحديات", true],
      ["community", "المجتمع", "الرفقاء والتواصل", true],
      ["board", "السبورة", "التعليم التفاعلي", true],
      ["circle-room", "غرفة الحلقة", "الحصة المباشرة", true],
      ["teacher-assistant", "مساعد المعلمة", "تحضير وتقارير", staff || this.hasRole("teacher")],
      ["streak", "سلسلة الإنجاز", "الورد والتسميع", true],
      ["wallet", "المحفظة والرسوم", "الرصيد والأسعار", staff || this.hasRole("student") || this.hasRole("guardian")],
      ["finance-center", "المركز المالي", "الفواتير والخصومات والكفالات والتقارير", staff || this.hasRole("student") || this.hasRole("guardian")],
      ["sponsor-impact", "أثر الكفالة", "تقدم المكفولة فقط", staff || this.hasRole("sponsor")],
      ["supervision", "الإشراف", "متابعة الحلقات والمعلمات المسندة", staff || this.hasRole("supervisor")],
      ["referrals", "الإحالات", "كود الخصم والمكافأة", staff || this.hasRole("student") || this.hasRole("guardian")],
      ["certificates", "الشهادات", "شهادات الإتمام والتحقق", true],
      ["student-report", "تقرير طالبة", "ملف شامل وPDF", staff || this.hasRole("student") || this.hasRole("guardian") || this.hasRole("sponsor")],
      ["teacher-report", "تقرير المعلمات", "الالتزام والمستحقات", staff],
      ["admin-insights", "لوحة الإدارة", "اليوم ويحتاج تصرفًا", staff],
      ["buddy-recitation", "التسميع مع الرفيقة", "تم أو لم يتم", true],
      ["weekly-recitation", "السرد الأسبوعي", "سرد المحفوظ", true],
      ["payments", "المالية", "المدفوعات والاشتراكات", staff],
      ["finance", "الإيرادات والمصروفات", "الملخص المالي والمصروفات", staff],
      ["audit", "سجل العمليات", "العمليات الإدارية الحساسة", staff],
      ["packages", "الباقات", "إدارة الباقات والأسعار", staff],
      ["reports", "التقارير", "الإحصائيات والتحليلات", staff],
      ["notifications", "الإشعارات", "التنبيهات والرسائل", true],
      ["teacher-leaves", "إجازات المعلمات", "طلبات الإجازات", staff || this.hasRole("teacher")],
      ["documents", "المستندات", "المستندات والملفات", true],
      ["settings", "الإعدادات", "إدارة الأكاديمية", staff],
    ];

    const sponsorOnly =
      this.hasRole("sponsor") &&
      !staff &&
      !this.hasRole("teacher") &&
      !this.hasRole("student") &&
      !this.hasRole("guardian");

    const sponsorPages = new Set([
      "dashboard",
      "student-report",
      "sponsor-impact",
      "notifications",
      "documents",
      "certificates",
    ]);

    const activeRole = this.user?.active_role || this.user?.role;
    const supervisorOnly = activeRole === "supervisor" && !staff;
    const supervisorPages = new Set([
      "dashboard",
      "supervision",
      "students",
      "teachers",
      "circles",
      "timetable",
      "attendance",
      "attendance-excuses",
      "quran",
      "weekly-recitation",
      "recitations",
      "exams",
      "curriculum",
      "student-report",
      "notifications",
      "documents",
    ]);

    return items
      .filter((item) => item[3] && (!sponsorOnly || sponsorPages.has(item[0])) && (!supervisorOnly || supervisorPages.has(item[0])))
      .map((item) => this.nav(item[0], item[1], item[2]))
      .join("");
  }

  publicShell(inner) {
    return `
      <main class="aw-public" dir="rtl">
        <header class="aw-public-header">
          <button class="aw-public-brand" type="button" data-public="landing">
            <span class="aw-public-mark">أ</span>
            <span>
              <strong>الأوَّابين</strong>
              <small>أكاديمية القرآن الكريم</small>
            </span>
          </button>
          <nav class="aw-public-nav">
            <button type="button" data-public="landing">الرئيسية</button>
            <button type="button" data-public="admission">طلب الالتحاق</button>
            <button type="button" data-public="status">متابعة الطلب</button>
            <button type="button" data-public="certificate">تحقق من شهادة</button>
            <button type="button" class="aw-public-login" data-public="login">تسجيل الدخول</button>
          </nav>
        </header>
        ${inner}
        <footer class="aw-public-footer">
          <div>
            <strong>أكاديمية الأوَّابين</strong>
            <p>رفقة في طريق القرآن — حفظ، تجويد، ومتابعة.</p>
          </div>
          <small>© ${new Date().getFullYear()} الأوَّابين</small>
        </footer>
      </main>
    `;
  }

  bindPublicNavigation() {
    this.root.querySelectorAll("[data-public]").forEach((button) => {
      button.addEventListener("click", () => {
        const target = button.dataset.public;

        if (target === "landing") this.renderPublicLanding();
        if (target === "admission") this.renderPublicAdmission();
        if (target === "status") this.renderApplicationStatus();
        if (target === "certificate") this.renderPublicCertificateVerify();
        if (target === "login") this.renderLogin();
      });
    });
  }

  renderPublicCertificateVerify(message = "") {
    this.root.innerHTML = this.publicShell(`
      <section class="aw-hero" style="min-height:auto;">
        <div class="aw-hero-copy">
          <span class="aw-eyebrow">التحقق من الشهادات</span>
          <h1>تحقّقي من صحة الشهادة</h1>
          <p>أدخلي الرقم المرجعي المطبوع على الشهادة. يبدأ بـ AW-CERT.</p>
          <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px;">
            <input id="public-cert-ref" placeholder="AW-CERT-XXXXXX" style="padding:12px;border-radius:10px;border:1px solid #d1d5db;min-width:240px;">
            <button class="aw-cta" type="button" id="public-cert-check">تحقق</button>
          </div>
          <div id="public-cert-result" style="margin-top:16px;"></div>
          ${message ? `<div class="aw-notice">${this.escape(message)}</div>` : ""}
        </div>
      </section>
    `);

    this.bindPublicNavigation();

    this.root.querySelector("#public-cert-check")?.addEventListener("click", async () => {
      const reference = this.root.querySelector("#public-cert-ref")?.value?.trim();
      const box = this.root.querySelector("#public-cert-result");
      if (!reference || !box) return;
      box.textContent = "جاري التحقق...";
      try {
        const result = await this.apiGet(`/api/certificates?reference=${encodeURIComponent(reference)}`);
        if (result?.valid) {
          const cert = result.certificate || {};
          const academy = result.academy || {};
          box.innerHTML = `<div class="aw-notice"><strong>شهادة صحيحة ✓</strong><br>${this.escape(cert.title || "")}<br>${this.escape(cert.student_name || "")}<br>${this.escape(academy.name || "أكاديمية الأوَّابين")} · ${this.escape(String(cert.issued_on || ""))} م ${cert.hijri_date ? `· ${this.escape(cert.hijri_date)}` : ""}<br>الرقم: ${this.escape(cert.reference || "")}</div>`;
        } else {
          box.innerHTML = `<div class="aw-notice">${this.escape(result?.message || "لا توجد شهادة بهذا الرقم.")}</div>`;
        }
      } catch (error) {
        box.textContent = error?.message || "تعذر التحقق.";
      }
    });
  }

  renderPublicLanding(message = "") {
    this.root.innerHTML = this.publicShell(`
      <section class="aw-hero">
        <div class="aw-hero-copy">
          <span class="aw-eyebrow">أكاديمية الأوَّابين</span>
          <h1>رفقة قرآنية تُبنى بالعلم والثبات</h1>
          <p>
            أكاديمية متكاملة لتحفيظ القرآن وتعلم التجويد، بحلقات جماعية
            ومسارات فردية وزوجية، ومتابعة دقيقة لكل طالبة.
          </p>
          <div class="aw-hero-actions">
            <button class="aw-cta" type="button" data-public="admission">
              قدّمي طلب الالتحاق
            </button>
            <button class="aw-cta ghost" type="button" data-public="status">
              متابعة طلب قائم
            </button>
          </div>
          ${message ? `<div class="aw-notice">${this.escape(message)}</div>` : ""}
        </div>
        <div class="aw-hero-card">
          <span class="aw-hero-card-eyebrow">مسارات الدراسة</span>
          <div class="aw-track-card">
            <strong>الحلقة الجماعية</strong>
            <small>حلقة منتظمة مع معلمة ورفيقات</small>
          </div>
          <div class="aw-track-card">
            <strong>النظام الحر — فردي</strong>
            <small>جلسات فردية بمواعيد مرنة</small>
          </div>
          <div class="aw-track-card">
            <strong>النظام الحر — زوجي</strong>
            <small>جلسة مشتركة بين طالبتين</small>
          </div>
        </div>
      </section>

      <section class="aw-features">
        <article>
          <span>١</span>
          <h3>اختيار المسار</h3>
          <p>حلقة جماعية أو نظام حر فردي أو زوجي، حسب ما يناسبك.</p>
        </article>
        <article>
          <span>٢</span>
          <h3>تقديم الطلب</h3>
          <p>نموذج من خطوات قليلة، ثم رقم طلب لمتابعة الحالة.</p>
        </article>
        <article>
          <span>٣</span>
          <h3>المراجعة والقبول</h3>
          <p>تراجع الإدارة الطلب، وتُحوّله إلى حساب وملف طالبة.</p>
        </article>
      </section>

      <section class="aw-stages">
        <h2>المراحل الدراسية</h2>
        <p>للطالبات الأزهريات: من الصف الأول الابتدائي حتى الفرقة الرابعة الجامعية.</p>
        <div class="aw-stage-chips">
          <span>ابتدائي</span>
          <span>إعدادي</span>
          <span>ثانوي</span>
          <span>جامعي</span>
        </div>
      </section>
    `);

    this.bindPublicNavigation();
  }

  async renderPublicAdmission() {
    this.root.innerHTML = this.publicShell(`
      <section class="aw-form-page">
        <div class="aw-form-heading">
          <span class="aw-eyebrow">طلب الالتحاق</span>
          <h1>انضمي إلى أكاديمية الأوَّابين</h1>
          <p>أكملي الخطوات التالية، وسيصلك رقم طلب لمتابعة الحالة.</p>
        </div>

        <div class="aw-stepper" id="admission-stepper">
          <span class="active">١ · بيانات الطالبة</span>
          <span>٢ · المسار والمرحلة</span>
          <span>٣ · المستوى القرآني</span>
          <span>٤ · ولي الأمر</span>
        </div>

        <form class="aw-form-card" id="admission-form" novalidate>
          <div id="admission-message"></div>

          <section class="aw-step active" data-step="1">
            <div class="aw-grid">
              <label>الاسم الكامل
                <input name="full_name" required minlength="3" autocomplete="name">
              </label>
              <label>تاريخ الميلاد
                <input name="birth_date" type="date">
              </label>
              <label>الجنس
                <select name="gender">
                  <option value="female">أنثى</option>
                  <option value="male">ذكر</option>
                </select>
              </label>
              <label>رقم الهاتف
                <input name="phone" required inputmode="tel" placeholder="01xxxxxxxxx">
              </label>
              <label>البريد الإلكتروني
                <input name="email" type="email" placeholder="اختياري">
              </label>
              <label>الدولة
                <input name="country" placeholder="مصر">
              </label>
              <label>المدينة
                <input name="city">
              </label>
            </div>
          </section>

          <section class="aw-step" data-step="2">
            <fieldset class="aw-fieldset">
              <legend>هل أنتِ أزهرية؟</legend>
              <label class="aw-radio">
                <input type="radio" name="is_azhari" value="yes" required>
                <span>نعم، أدرس في الأزهر</span>
              </label>
              <label class="aw-radio">
                <input type="radio" name="is_azhari" value="no">
                <span>لا، لست من طالبات الأزهر</span>
              </label>
            </fieldset>

            <div id="admission-stage-wrap" hidden>
              <label>المرحلة الدراسية
                <select name="education_stage">
                  <option value="">اختاري المرحلة</option>
                </select>
              </label>
            </div>

            <fieldset class="aw-fieldset">
              <legend>المسار المطلوب</legend>
              <div class="aw-track-options">
                <label class="aw-track-option">
                  <input type="radio" name="track_type" value="group" required>
                  <span>
                    <strong>الحلقة الجماعية</strong>
                    <small>حلقة منتظمة مع معلمة ورفيقات</small>
                  </span>
                </label>
                <label class="aw-track-option">
                  <input type="radio" name="track_type" value="individual">
                  <span>
                    <strong>النظام الحر — فردي</strong>
                    <small>جلسات فردية بمواعيد مرنة</small>
                  </span>
                </label>
                <label class="aw-track-option">
                  <input type="radio" name="track_type" value="pair">
                  <span>
                    <strong>النظام الحر — زوجي</strong>
                    <small>جلسة مشتركة بين طالبتين</small>
                  </span>
                </label>
                <label class="aw-track-option">
                  <input type="radio" name="track_type" value="azhari">
                  <span>
                    <strong>نظام أزهر</strong>
                    <small>مرحلة دراسية ورسوم وجدول خاص به</small>
                  </span>
                </label>
              </div>
            </fieldset>

            <div id="admission-package-wrap" style="margin-top:16px;">
              <label>الباقة والرسوم
                <select name="requested_package_id" id="admission-package">
                  <option value="">تحددها الإدارة بعد المقابلة</option>
                </select>
              </label>

              <p id="admission-fee" class="aw-notice" hidden></p>

              <input type="hidden" name="requested_fee" id="admission-fee-value">
            </div>
          </section>

          <section class="aw-step" data-step="3">
            <div class="aw-grid">
              <label>العمر
                <input name="age" type="number" min="4" max="100" placeholder="مثال: 14">
              </label>
              <label>مقدار الحفظ الحالي
                <input name="quran_memorized_amount" placeholder="مثال: 5 أجزاء">
              </label>
              <label>عدد الأجزاء المحفوظة
                <input name="memorized_juz" type="number" min="0" max="30" step="0.25" placeholder="مثال: 5">
              </label>
              <label>عدد السور المحفوظة
                <input name="memorized_surahs_count" type="number" min="0" max="114" placeholder="مثال: 20">
              </label>
              <label>عدد الأجزاء المراجعة
                <input name="reviewed_juz" type="number" min="0" max="30" step="0.25" placeholder="مثال: 3">
              </label>
              <label>السور المحفوظة
                <input name="memorized_surahs" placeholder="مثال: البقرة، آل عمران">
              </label>
              <label>آخر موضع حفظ
                <input name="last_memorized_position">
              </label>
              <label>مقدار المراجعة
                <input name="revision_amount">
              </label>
              <label>مستوى القراءة
                <select name="reading_level">
                  <option value="">اختاري</option>
                  <option value="beginner">مبتدئة</option>
                  <option value="intermediate">متوسطة</option>
                  <option value="advanced">متقدمة</option>
                </select>
              </label>
              <label>مستوى التجويد
                <select name="tajweed_level">
                  <option value="">اختاري</option>
                  <option value="none">لم أدرس التجويد</option>
                  <option value="beginner">مبتدئة</option>
                  <option value="intermediate">متوسطة</option>
                  <option value="advanced">متقدمة</option>
                </select>
              </label>
              <label>الأيام المفضلة
                <input name="preferred_days" placeholder="مثال: السبت والثلاثاء">
              </label>
              <label>الأوقات المفضلة
                <input name="preferred_times" placeholder="مثال: بعد العصر">
              </label>
            </div>
            <label>هدفك من الالتحاق
              <textarea name="learning_goal" rows="3" placeholder="اكتبي هدفك باختصار"></textarea>
            </label>
          </section>

          <section class="aw-step" data-step="4">
            <div class="aw-grid">
              <label>اسم ولي الأمر
                <input name="guardian_full_name" required>
              </label>
              <label>هاتف ولي الأمر
                <input name="guardian_phone" required inputmode="tel">
              </label>
              <label>بريد ولي الأمر
                <input name="guardian_email" type="email">
              </label>
              <label>صلة القرابة
                <input name="guardian_relationship" placeholder="مثال: الأم">
              </label>
            </div>
            <label>كود الإحالة (اختياري)
              <input name="referral_code" placeholder="AWXXXXX" style="text-transform:uppercase;">
            </label>
            <label>كيف عرفتِ عن الأكاديمية؟
              <select name="referral_source" id="admission-source">
                <option value="">اختاري المصدر</option>
                <option value="website">الموقع الإلكتروني</option>
                <option value="whatsapp">واتساب</option>
                <option value="referral">إحالة من صديقة</option>
                <option value="social">وسائل التواصل الاجتماعي</option>
                <option value="other">مصدر آخر</option>
              </select>
            </label>
            <label id="admission-source-other-wrap" hidden>اكتبي المصدر
              <input name="referral_source_other" placeholder="مثال: مسجد الحي">
            </label>
            <label>ملاحظات إضافية
              <textarea name="notes" rows="3"></textarea>
            </label>
            <div class="aw-consent">
              <input id="admission-consent" type="checkbox" required>
              <label for="admission-consent">
                أتعهد بصحة البيانات، وأوافق على مراجعة الطلب من إدارة الأكاديمية.
              </label>
            </div>
          </section>

          <div class="aw-form-actions">
            <button class="aw-cta ghost" id="admission-prev" type="button" hidden>السابق</button>
            <button class="aw-cta" id="admission-next" type="button">التالي</button>
            <button class="aw-cta" id="admission-submit" type="submit" hidden>إرسال الطلب</button>
          </div>
        </form>
      </section>
    `);

    this.bindPublicNavigation();

    const form = this.root.querySelector("#admission-form");
    if (!form) return;

    const meta = await fetch("/api/admissions?meta=1", {
      headers: { Accept: "application/json" },
    })
      .then((response) => response.json())
      .catch(() => null);

    const stageSelect = form.querySelector("[name=education_stage]");

    const fallbackStages = [
      ["primary_1", "الصف الأول الابتدائي"],
      ["primary_2", "الصف الثاني الابتدائي"],
      ["primary_3", "الصف الثالث الابتدائي"],
      ["primary_4", "الصف الرابع الابتدائي"],
      ["primary_5", "الصف الخامس الابتدائي"],
      ["primary_6", "الصف السادس الابتدائي"],
      ["preparatory_1", "الصف الأول الإعدادي"],
      ["preparatory_2", "الصف الثاني الإعدادي"],
      ["preparatory_3", "الصف الثالث الإعدادي"],
      ["secondary_1", "الصف الأول الثانوي"],
      ["secondary_2", "الصف الثاني الثانوي"],
      ["secondary_3", "الصف الثالث الثانوي"],
      ["university_1", "الفرقة الأولى الجامعية"],
      ["university_2", "الفرقة الثانية الجامعية"],
      ["university_3", "الفرقة الثالثة الجامعية"],
      ["university_4", "الفرقة الرابعة الجامعية"],
    ].map(([value, label]) => ({ value, label }));

    const stages =
      Array.isArray(meta?.education_stages) && meta.education_stages.length
        ? meta.education_stages
        : fallbackStages;

    for (const stage of stages) {
      const option = document.createElement("option");
      option.value = stage.value;
      option.textContent = stage.label;
      stageSelect?.appendChild(option);
    }

    const packages = Array.isArray(meta?.packages) ? meta.packages : [];
    const packageSelect = form.querySelector("#admission-package");
    const feeBox = form.querySelector("#admission-fee");
    const feeValue = form.querySelector("#admission-fee-value");

    const trackPackageType = (track) => {
      if (track === "group" || track === "azhari") return "group";
      if (track === "individual" || track === "pair") return "individual";
      return null;
    };

    const refreshPackages = () => {
      const track = form.querySelector("[name=track_type]:checked")?.value || "";
      const type = trackPackageType(track);
      const visible = packages.filter(
        (item) => !type || item.package_type === type
      );

      if (!packageSelect) return;

      packageSelect.innerHTML = `
        <option value="">تحددها الإدارة بعد المقابلة</option>
        ${visible
          .map(
            (item) => `
          <option value="${this.escape(String(item.id))}" data-price="${this.escape(
            String(item.price)
          )}">
            ${this.escape(item.name)} — ${this.escape(String(item.price))} ${this.escape(
              item.currency || "ج.م"
            )} (${this.escape(String(item.sessions_per_month || 0))} حصة/شهر)
          </option>`
          )
          .join("")}
      `;

      if (feeBox) feeBox.hidden = true;
      if (feeValue) feeValue.value = "";
    };

    packageSelect?.addEventListener("change", () => {
      const selected = packageSelect.selectedOptions[0];
      const price = selected?.dataset?.price || "";

      if (!price) {
        if (feeBox) feeBox.hidden = true;
        if (feeValue) feeValue.value = "";
        return;
      }

      if (feeBox) {
        feeBox.hidden = false;
        feeBox.textContent = `الرسوم المختارة: ${price} ج.م شهريًا. المرحلة: ${
          stageSelect?.selectedOptions[0]?.textContent || "تحدد لاحقًا"
        }.`;
      }

      if (feeValue) feeValue.value = price;
    });

    form.querySelectorAll("[name=track_type]").forEach((radio) => {
      radio.addEventListener("change", refreshPackages);
    });

    refreshPackages();

    const sourceSelect = form.querySelector("#admission-source");
    const sourceOtherWrap = form.querySelector("#admission-source-other-wrap");
    const refreshSourceOther = () => {
      if (!sourceOtherWrap) return;
      sourceOtherWrap.hidden = sourceSelect?.value !== "other";
    };
    sourceSelect?.addEventListener("change", refreshSourceOther);
    refreshSourceOther();

    let step = 1;

    const stepEls = Array.from(form.querySelectorAll(".aw-step"));
    const chips = Array.from(
      this.root.querySelectorAll("#admission-stepper span")
    );

    const showStep = (value) => {
      step = Math.min(4, Math.max(1, value));

      stepEls.forEach((element) => {
        element.classList.toggle(
          "active",
          Number(element.dataset.step) === step
        );
      });

      chips.forEach((chip, index) => {
        chip.classList.toggle("active", index === step - 1);
      });

      form.querySelector("#admission-prev").hidden = step === 1;
      form.querySelector("#admission-next").hidden = step === 4;
      form.querySelector("#admission-submit").hidden = step !== 4;
    };

    form.querySelector("#admission-prev").addEventListener("click", () => {
      showStep(step - 1);
    });

    form.querySelector("#admission-next").addEventListener("click", () => {
      const current = form.querySelector(
        `.aw-step[data-step="${step}"]`
      );

      const invalid = Array.from(
        current.querySelectorAll("input, select, textarea")
      ).find(
        (field) =>
          field.required &&
          !field.disabled &&
          !field.value.trim()
      );

      if (invalid) {
        invalid.focus();
        return;
      }

      showStep(step + 1);
    });

    form
      .querySelectorAll("[name=is_azhari]")
      .forEach((radio) => {
        radio.addEventListener("change", () => {
          const wrap = form.querySelector("#admission-stage-wrap");
          const azhariTrack = form.querySelector("[name=track_type][value=azhari]");

          if (azhariTrack?.checked) return;

          wrap.hidden = radio.value !== "yes" || !radio.checked;
        });
      });

    form.querySelectorAll("[name=track_type]").forEach((radio) => {
      radio.addEventListener("change", () => {
        const isAzhariTrack = form.querySelector("[name=track_type]:checked")?.value === "azhari";
        const wrap = form.querySelector("#admission-stage-wrap");

        if (!isAzhariTrack) return;

        const yes = form.querySelector("[name=is_azhari][value=yes]");
        if (yes) yes.checked = true;

        if (wrap) wrap.hidden = false;
      });
    });

    form.addEventListener("submit", async (event) => {
      event.preventDefault();

      const messageBox = form.querySelector("#admission-message");
      const submit = form.querySelector("#admission-submit");

      const data = new FormData(form);
      const payload = {};

      for (const [key, value] of data.entries()) {
        payload[key] = String(value).trim();
      }

      const azhariTrack = payload.track_type === "azhari";

      payload.is_azhari = azhariTrack || payload.is_azhari === "yes";

      if (!azhariTrack && !payload.is_azhari) {
        payload.education_stage = payload.education_stage || null;
      }

      if (!payload.requested_package_id) {
        delete payload.requested_package_id;
      }

      if (!payload.requested_fee) {
        delete payload.requested_fee;
      }

      payload.requested_schedule =
        [payload.preferred_days, payload.preferred_times]
          .filter(Boolean)
          .join(" — ") || null;

      if (!form.querySelector("#admission-consent").checked) {
        messageBox.innerHTML =
          '<div class="aw-notice error">يرجى الموافقة على مراجعة الطلب.</div>';
        return;
      }

      submit.disabled = true;
      messageBox.innerHTML =
        '<div class="aw-notice">جارٍ إرسال الطلب...</div>';

      try {
        const response = await fetch("/api/admissions", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify(payload),
        });

        const result = await response.json().catch(() => ({}));

        if (!response.ok) {
          throw new Error(result.error || "SUBMIT_FAILED");
        }

        const code = result?.data?.reference_code || "";

        form.innerHTML = `
          <section class="aw-success">
            <div class="aw-success-mark">✓</div>
            <h2>تم استلام طلبك</h2>
            <p>احتفظي برقم الطلب لمتابعة الحالة:</p>
            <div class="aw-reference">${this.escape(code)}</div>
            <p>يمكنك متابعة الحالة برقم الطلب ورقم الهاتف.</p>
            ${result?.data?.trial_required ? `<p>المسار الفردي يشمل حلقة تجريبية لتحديد المستوى قبل البدء.</p>` : ""}
            ${result?.data?.referral_discount ? `<p>تم تطبيق خصم الإحالة: ${this.escape(String(result.data.referral_discount))}</p>` : ""}
            <div class="aw-form-actions">
              <button class="aw-cta" type="button" id="admission-go-status">متابعة الطلب</button>
              <button class="aw-cta ghost" type="button" id="admission-go-home">الصفحة الرئيسية</button>
            </div>
          </section>
        `;

        form
          .querySelector("#admission-go-status")
          .addEventListener("click", () => this.renderApplicationStatus(code));

        form
          .querySelector("#admission-go-home")
          .addEventListener("click", () => this.renderPublicLanding());
      } catch (error) {
        const errors = {
          ACTIVE_APPLICATION_EXISTS:
            "لديك طلب قيد المراجعة بالفعل. يمكنك متابعة حالته برقم الطلب.",
          FULL_NAME_REQUIRED: "يرجى كتابة الاسم الكامل.",
          PHONE_REQUIRED: "يرجى كتابة رقم الهاتف.",
          GUARDIAN_NAME_REQUIRED: "يرجى كتابة اسم ولي الأمر.",
          GUARDIAN_PHONE_REQUIRED: "يرجى كتابة هاتف ولي الأمر.",
          EDUCATION_STAGE_REQUIRED: "يرجى اختيار المرحلة الدراسية.",
          INVALID_TRACK: "يرجى اختيار المسار المطلوب.",
        };

        messageBox.innerHTML = `<div class="aw-notice error">${this.escape(
          errors[String(error?.message || "")] ||
            "تعذر إرسال الطلب حاليًا. حاولي مرة أخرى."
        )}</div>`;
      } finally {
        submit.disabled = false;
      }
    });
  }

  renderApplicationStatus(code = "") {
    this.root.innerHTML = this.publicShell(`
      <section class="aw-form-page narrow">
        <div class="aw-form-heading">
          <span class="aw-eyebrow">متابعة الطلب</span>
          <h1>حالة طلب الالتحاق</h1>
          <p>أدخلي رقم الطلب ورقم الهاتف المسجل في الطلب.</p>
        </div>

        <form class="aw-form-card" id="status-form">
          <div class="aw-grid">
            <label>رقم الطلب
              <input name="reference" required value="${this.escape(code)}" placeholder="AW-XXXXXX">
            </label>
            <label>رقم الهاتف
              <input name="phone" required inputmode="tel">
            </label>
          </div>
          <div class="aw-form-actions">
            <button class="aw-cta" type="submit">عرض الحالة</button>
          </div>
          <div id="status-result"></div>
        </form>
      </section>
    `);

    this.bindPublicNavigation();

    const form = this.root.querySelector("#status-form");

    form.addEventListener("submit", async (event) => {
      event.preventDefault();

      const resultBox = form.querySelector("#status-result");
      const reference = form.reference.value.trim();
      const phone = form.phone.value.trim();

      resultBox.innerHTML = '<div class="aw-notice">جارٍ البحث...</div>';

      const labels = {
        pending: "قيد المراجعة",
        under_review: "تحت الدراسة",
        accepted: "مقبول",
        rejected: "مرفوض",
        waitlisted: "قائمة الانتظار",
        cancelled: "ملغى",
      };

      try {
        const response = await fetch(
          `/api/admissions?reference=${encodeURIComponent(reference)}&phone=${encodeURIComponent(phone)}`,
          { headers: { Accept: "application/json" } }
        );

        const data = await response.json().catch(() => ({}));

        if (!response.ok) {
          throw new Error(data.error || "NOT_FOUND");
        }

        const row = data.data;

        resultBox.innerHTML = `
          <div class="aw-status-card">
            <span class="aw-status-pill">${this.escape(
              labels[row.decision_status] || row.decision_status
            )}</span>
            <h3>${this.escape(row.full_name)}</h3>
            <p>رقم الطلب: <strong>${this.escape(row.reference_code)}</strong></p>
            <p>المسار: ${this.escape(
              { group: "حلقة جماعية", individual: "نظام حر — فردي", pair: "نظام حر — زوجي", azhari: "نظام أزهر" }[row.track_type] || row.track_type || "—"
            )}</p>
            ${row.education_stage ? `<p>المرحلة: ${this.escape(
              this.stageLabel(row.education_stage)
            )}</p>` : ""}
            ${row.decision_notes ? `<p>ملاحظات الإدارة: ${this.escape(row.decision_notes)}</p>` : ""}
            ${row.rejection_reason ? `<p>سبب الرفض: ${this.escape(row.rejection_reason)}</p>` : ""}
          </div>
        `;
      } catch {
        resultBox.innerHTML =
          '<div class="aw-notice error">لم نجد طلبًا بهذه البيانات.</div>';
      }
    });
  }

  renderForgotPassword() {
    this.root.innerHTML = this.publicShell(`
      <section class="aw-form-page narrow">
        <div class="aw-form-heading">
          <span class="aw-eyebrow">استعادة الوصول</span>
          <h1>نسيت كلمة المرور؟</h1>
          <p>أدخلي هاتفك أو بريدك. تسجّل الأكاديمية الطلب، ثم يصلك رمز إعادة التعيين من الإدارة.</p>
        </div>

        <form class="aw-form-card" id="reset-request-form">
          <label>رقم الهاتف أو البريد الإلكتروني
            <input name="identifier" required>
          </label>
          <div class="aw-form-actions">
            <button class="aw-cta" type="submit">إرسال الطلب</button>
          </div>
          <div id="reset-message"></div>
        </form>

        <form class="aw-form-card" id="reset-confirm-form" style="margin-top:18px">
          <h2>لديك رمز؟</h2>
          <div class="aw-grid">
            <label>رقم الهاتف أو البريد
              <input name="identifier" required>
            </label>
            <label>الرمز
              <input name="code" required maxlength="6" inputmode="numeric">
            </label>
            <label>كلمة المرور الجديدة
              <input name="new_password" type="password" required minlength="8">
            </label>
          </div>
          <div class="aw-form-actions">
            <button class="aw-cta" type="submit">تعيين كلمة المرور</button>
          </div>
          <div id="reset-confirm-message"></div>
        </form>
      </section>
    `);

    this.bindPublicNavigation();

    const requestForm = this.root.querySelector("#reset-request-form");
    const confirmForm = this.root.querySelector("#reset-confirm-form");

    requestForm.addEventListener("submit", async (event) => {
      event.preventDefault();

      const box = requestForm.querySelector("#reset-message");
      box.innerHTML = '<div class="aw-notice">جارٍ تسجيل الطلب...</div>';

      try {
        const response = await fetch("/api/password-reset", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "request",
            identifier: requestForm.identifier.value.trim(),
          }),
        });

        const data = await response.json().catch(() => ({}));

        if (!response.ok) throw new Error(data.error);

        box.innerHTML = `<div class="aw-notice">${this.escape(
          data.message || "تم تسجيل الطلب."
        )}</div>`;
      } catch {
        box.innerHTML =
          '<div class="aw-notice error">تعذر تسجيل الطلب حاليًا.</div>';
      }
    });

    confirmForm.addEventListener("submit", async (event) => {
      event.preventDefault();

      const box = confirmForm.querySelector("#reset-confirm-message");
      box.innerHTML = '<div class="aw-notice">جارٍ التعيين...</div>';

      try {
        const response = await fetch("/api/password-reset", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "confirm",
            identifier: confirmForm.identifier.value.trim(),
            code: confirmForm.code.value.trim(),
            new_password: confirmForm.new_password.value,
          }),
        });

        const data = await response.json().catch(() => ({}));

        if (!response.ok) throw new Error(data.error || "FAILED");

        box.innerHTML = `<div class="aw-notice">${this.escape(
          data.message || "تم تعيين كلمة المرور."
        )}</div>`;
      } catch (error) {
        const errors = {
          INVALID_CODE: "الرمز غير صحيح.",
          CODE_EXPIRED: "انتهت صلاحية الرمز. اطلبي رمزًا جديدًا.",
          PASSWORD_TOO_SHORT: "كلمة المرور يجب أن تكون 8 أحرف على الأقل.",
        };

        box.innerHTML = `<div class="aw-notice error">${this.escape(
          errors[String(error?.message || "")] ||
            "تعذر تعيين كلمة المرور."
        )}</div>`;
      }
    });
  }

  /* =======================================================
     Role based dashboard
  ======================================================= */

  async renderDashboard() {
    const content = this.root.querySelector("#app-content");
    if (!content) return;

    const name = this.escape(this.user?.full_name || "عضو الأوَّابين");

    this.setHeading(
      "لوحة التحكم",
      `${this.roleLabel()} — نظرة على بياناتك`
    );

    content.innerHTML = `
      <section class="dashboard-hero">
        <div>
          <span class="eyebrow">مرحبًا بكِ في الأوَّابين</span>
          <h2>${name}</h2>
          <p>${this.escape(
            this.myRoles().map((role) => this.roleLabel(role)).join(" · ")
          )}</p>
        </div>
        <div class="hero-actions">
          <button type="button" data-page-action="today">جدول اليوم</button>
          <button type="button" data-page-action="quran">القرآن والورد</button>
        </div>
      </section>

      <div id="role-dashboard">
        <div class="loading-state">
          <div class="loading-spinner"></div>
          <h3>جارٍ تحميل بياناتك...</h3>
        </div>
      </div>

      <button class="logout-button" id="logout-button" type="button">تسجيل الخروج</button>
    `;

    this.bindNavigation();

    this.root.querySelectorAll("[data-page-action]").forEach((button) => {
      button.addEventListener("click", () => {
        this.active = button.dataset.pageAction;
        this.root.querySelectorAll(".nav-item").forEach((item) => {
          item.classList.toggle("active", item.dataset.page === this.active);
        });
        this.renderModule(this.active);
      });
    });

    this.root
      .querySelector("#logout-button")
      ?.addEventListener("click", () => this.logout());

    await this.loadRoleDashboard();
  }

  async loadRoleDashboard() {
    const box = this.root.querySelector("#role-dashboard");
    if (!box) return;

    let data;

    try {
      data = await this.apiGet("/api/dashboard");
    } catch (error) {
      box.innerHTML = `
        <section class="content-card">
          <h3>تعذر تحميل لوحة التحكم</h3>
          <p>${this.escape(error?.message || "خطأ غير متوقع")}</p>
        </section>
      `;
      return;
    }

    const money = (value, currency = "EGP") =>
      `${Number(value || 0).toLocaleString("ar-EG")} ${currency}`;

    const blocks = [];

    if (data.supervisor && (this.user?.active_role || this.user?.role) === "supervisor") {
      const sup = data.supervisor;
      const sum = sup.summary || {};
      blocks.push(`
        <section class="fc-hero"><div><span class="eyebrow">لوحة المشرفة</span><h3>متابعة الحلقات والمعلمات المسندة</h3><p>${sup.circles?.length || 0} حلقة · ${sup.teachers?.length || 0} معلمة · ${sup.students?.length || 0} طالبة · ${Number(sum.pending_excuses || 0)} عذر معلق</p></div><div class="hero-actions"><button type="button" data-page-action="supervision">فتح لوحة الإشراف</button></div></section>
        <section class="statistics-grid">
          ${this.stat("◎", "الحلقات المسندة", sum.circles ?? 0, "متابعة الحضور والتسميع")}
          ${this.stat("◉", "المعلمات المسندات", sum.teachers ?? 0, "حضور وانتظام")}
          ${this.stat("▤", "الطالبات", sum.students ?? 0, "في الحلقات المسندة")}
          ${this.stat("!", "أعذار معلقة", sum.pending_excuses ?? 0, `${sum.escalated_excuses ?? 0} مرفوع للإدارة`)}
          ${this.stat("◷", "حصص مكتملة", sum.sessions_completed ?? 0, "في الحلقات المسندة")}
          ${this.stat("★", "تسميعات", sum.recitations ?? 0, "سجل الطالبات")}
        </section>
      `);
    }

    if (this.isStaff() && data.counts) {
      const counts = data.counts;
      const financial = data.financial || {};

      blocks.push(`
        <section class="statistics-grid">
          ${this.stat("◎", "الطالبات النشطات", counts.students ?? 0, "ملفات نشطة")}
          ${this.stat("◉", "المعلمات", counts.teachers ?? 0, "فريق الأكاديمية")}
          ${this.stat("▤", "الحلقات", counts.circles ?? 0, "حلقات نشطة")}
          ${this.stat("◷", "جلسات اليوم", counts.today ?? 0, "مواعيد اليوم")}
          ${this.stat("✉", "طلبات الالتحاق", counts.pending_admissions ?? 0, "بانتظار المراجعة")}
          ${this.stat("◆", "اشتراكات نشطة", counts.active_subscriptions ?? 0, "اشتراكات سارية")}
          ${this.stat("★", "مدفوعات الشهر", money(financial.payments_this_month), "المبالغ المحصلة")}
          ${this.stat("!", "غياب اليوم", counts.absent_today ?? 0, "بانتظار المتابعة")}
        </section>

        <section class="content-card">
          <div class="section-heading">
            <div>
              <span class="eyebrow">الإدارة</span>
              <h3>اختصارات سريعة</h3>
            </div>
          </div>
          <div class="feature-grid">
            ${this.feature("✉", "طلبات الالتحاق", "مراجعة وقبول وتحويل الطلبات إلى حسابات.", "admissions")}
            ${this.feature("▣", "الطالبات", "ملفات الطالبات والمتابعة.", "students")}
            ${this.feature("◆", "المالية", "المدفوعات والاشتراكات والكفالات.", "payments")}
            ${this.feature("◈", "التقارير", "مؤشرات الأداء والإحصاءات.", "reports")}
          </div>
        </section>
      `);
    }

    if (data.student) {
      const student = data.student;
      const info = student.student || {};
      const attendance = student.attendance || {};
      const total = Number(attendance.total || 0);
      const present = Number(attendance.present || 0);
      const rate = total ? Math.round((present / total) * 100) : 0;

      blocks.push(`
        <section class="content-card">
          <div class="section-heading">
            <div>
              <span class="eyebrow">بطاقتي</span>
              <h3>${this.escape(info.full_name || "طالبة")}</h3>
            </div>
            <span class="status-pill">${this.escape(info.student_code || "—")}</span>
          </div>
          <div class="statistics-grid compact">
            ${this.stat("◉", "نسبة الحضور", `${rate}%`, "من إجمالي الجلسات")}
            ${this.stat("◷", "الجلسات القادمة", (student.upcoming || []).length, "مواعيد قريبة")}
            ${this.stat("☾", "سجلات الحفظ", (student.quran || []).length, "آخر السجلات")}
            ${this.stat("◆", "إجمالي المدفوع", money(student.paid_total), "حتى الآن")}
          </div>
        </section>

        <section class="content-card">
          <div class="section-heading"><div>
            <span class="eyebrow">الحلقات</span>
            <h3>حلقاتي</h3>
          </div></div>
          ${(student.circles || []).length
            ? `<div class="dash-list">${student.circles.map((circle) => `
                <div class="dash-row">
                  <div><strong>${this.escape(circle.name)}</strong><small>${this.escape(circle.teacher_name || "—")}</small></div>
                  <span class="status-pill">${this.escape(
                    this.statusLabel(circle.enrollment_status || circle.status)
                  )}</span>
                </div>`).join("")}</div>`
            : '<div class="empty-state">لا توجد حلقة مسجلة حتى الآن.</div>'}
        </section>

        <section class="content-card">
          <div class="section-heading"><div>
            <span class="eyebrow">المواعيد</span>
            <h3>الجلسات القادمة</h3>
          </div></div>
          ${(student.upcoming || []).length
            ? `<div class="dash-list">${student.upcoming.map((session) => `
                <div class="dash-row">
                  <div><strong>${this.escape(session.circle_name || session.session_type || "جلسة")}</strong><small>${this.escape(session.session_date)} · ${this.escape(session.start_time)}</small></div>
                  <span class="status-pill">${this.escape(
                    this.statusLabel(session.status)
                  )}</span>
                </div>`).join("")}</div>`
            : '<div class="empty-state">لا توجد جلسات قادمة.</div>'}
        </section>

        <section class="content-card">
          <div class="section-heading"><div>
            <span class="eyebrow">المتابعة</span>
            <h3>آخر سجلات الحفظ والمراجعة</h3>
          </div></div>
          ${(student.quran || []).length
            ? `<div class="dash-list">${student.quran.map((row) => `
                <div class="dash-row">
                  <div><strong>${this.escape(row.surah_name || row.activity_type || "سجل")}</strong><small>${this.escape(row.amount_label || "")} · ${this.escape(row.recorded_at || "")}</small></div>
                  <span class="status-pill">${this.escape(
                    this.statusLabel(row.activity_type)
                  )}</span>
                </div>`).join("")}</div>`
            : '<div class="empty-state">لا توجد سجلات حفظ بعد.</div>'}
        </section>
      `);
    }

    if (data.teacher_view) {
      const teacher = data.teacher_view;

      blocks.push(`
        <section class="content-card">
          <div class="section-heading">
            <div>
              <span class="eyebrow">مساحة المعلمة</span>
              <h3>${this.escape(teacher.teacher?.full_name || "حلقاتي")}</h3>
            </div>
            <span class="status-pill">${teacher.students ?? 0} طالبة</span>
          </div>
          ${(teacher.circles || []).length
            ? `<div class="dash-list">${teacher.circles.map((circle) => `
                <div class="dash-row">
                  <div><strong>${this.escape(circle.name)}</strong><small>${this.escape(circle.level_name || "")}</small></div>
                  <span class="status-pill">${circle.students ?? 0} طالبة</span>
                </div>`).join("")}</div>`
            : '<div class="empty-state">لا توجد حلقات مسندة إليك.</div>'}
        </section>

        <section class="content-card">
          <div class="section-heading"><div>
            <span class="eyebrow">اليوم</span>
            <h3>جلسات اليوم</h3>
          </div></div>
          ${(teacher.today || []).length
            ? `<div class="dash-list">${teacher.today.map((session) => `
                <div class="dash-row">
                  <div><strong>${this.escape(session.circle_name || "جلسة")}</strong><small>${this.escape(session.start_time)} — ${this.escape(session.end_time)}</small></div>
                  <span class="status-pill">${this.escape(
                    this.statusLabel(session.status)
                  )}</span>
                </div>`).join("")}</div>`
            : '<div class="empty-state">لا توجد جلسات لهذا اليوم.</div>'}
        </section>
      `);
    }

    if (data.guardian) {
      const children = data.guardian.children || [];

      blocks.push(`
        <section class="content-card">
          <div class="section-heading">
            <div>
              <span class="eyebrow">ولي الأمر</span>
              <h3>أبنائي في الأكاديمية</h3>
            </div>
            <span class="status-pill">${children.length}</span>
          </div>
          ${children.length
            ? children.map((child) => {
                const attendance = child.attendance || {};
                const total = Number(attendance.total || 0);
                const present = Number(attendance.present || 0);
                const rate = total ? Math.round((present / total) * 100) : 0;

                return `<div class="dash-row">
                  <div>
                    <strong>${this.escape(child.full_name)}</strong>
                    <small>حضور ${rate}% · ${child.next_session ? `الجلسة القادمة ${this.escape(child.next_session.session_date)}` : "لا جلسة قادمة"}</small>
                  </div>
                  <span class="status-pill">${this.escape(child.student_code || "")}</span>
                </div>`;
              }).join("")
            : '<div class="empty-state">لا توجد طالبات مرتبطات بحسابك.</div>'}
        </section>
      `);
    }

    if (data.sponsor) {
      const sponsor = data.sponsor;

      blocks.push(`
        <section class="content-card">
          <div class="section-heading">
            <div>
              <span class="eyebrow">الكفالات</span>
              <h3>كفالاتي</h3>
            </div>
            <span class="status-pill">${money(sponsor.total_remaining, "")} متبقي</span>
          </div>
          ${(sponsor.sponsorships || []).length
            ? `<div class="dash-list">${sponsor.sponsorships.map((row) => `
                <div class="dash-row">
                  <div><strong>${this.escape(row.title || "كفالة")}</strong><small>${this.escape(row.start_date || "")} — ${this.escape(row.end_date || "")}</small></div>
                  <span class="status-pill">${this.escape(
                    this.statusLabel(row.status)
                  )}</span>
                </div>`).join("")}</div>`
            : '<div class="empty-state">لا توجد كفالات مرتبطة بحسابك.</div>'}

          ${(sponsor.beneficiaries || []).length
            ? `<h4 style="margin-top:18px">الطالبات</h4>
               <div class="dash-list">${sponsor.beneficiaries.map((row) => `
                <div class="dash-row">
                  <div><strong>${this.escape(row.full_name)}</strong><small>${this.escape(row.student_code || "")}</small></div>
                </div>`).join("")}</div>`
            : ""}
        </section>
      `);
    }

    if (!blocks.length) {
      blocks.push(`
        <section class="content-card">
          <h3>حسابك جاهز</h3>
          <p>لم تُسند إليك بيانات بعد. تواصلي مع إدارة الأكاديمية لإكمال ملفك.</p>
        </section>
      `);
    }

    box.innerHTML = blocks.join("");

    box.querySelectorAll("[data-page-action]").forEach((button) => {
      button.addEventListener("click", () => {
        this.active = button.dataset.pageAction;
        this.root.querySelectorAll(".nav-item").forEach((item) => {
          item.classList.toggle("active", item.dataset.page === this.active);
        });
        this.renderModule(this.active);
      });
    });
  }

  /* =======================================================
     Admission review (staff)
  ======================================================= */

  async renderAdmissionsModule() {
    const content = this.root.querySelector("#app-content");
    if (!content) return;

    this.setHeading("طلبات الالتحاق", "مراجعة الطلبات وقبولها");

    content.innerHTML = `
      <section class="content-card">
        <div class="section-heading">
          <div>
            <span class="eyebrow">الالتحاق</span>
            <h3>الطلبات الواردة</h3>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button class="secondary-button" id="admissions-notify-waitlist" type="button">إشعار قائمة الانتظار</button>
            <button class="secondary-button" id="admissions-open-trials" type="button">الحلقات التجريبية</button>
            <button class="secondary-button" id="admissions-refresh" type="button">تحديث</button>
          </div>
        </div>
        <div id="admissions-message"></div>
        <div id="admissions-list"><div class="empty-state">جارٍ التحميل...</div></div>
      </section>
    `;

    this.bindNavigation();

    const list = content.querySelector("#admissions-list");
    const message = content.querySelector("#admissions-message");

    const statusLabels = {
      pending: "قيد المراجعة",
      under_review: "تحت الدراسة",
      accepted: "مقبول",
      rejected: "مرفوض",
      waitlisted: "قائمة الانتظار",
      cancelled: "ملغى",
    };

    const load = async () => {
      list.innerHTML = '<div class="empty-state">جارٍ التحميل...</div>';

      try {
        const response = await this.apiGet("/api/admissions");
        const rows = Array.isArray(response?.data) ? response.data : [];

        if (!rows.length) {
          list.innerHTML = '<div class="empty-state">لا توجد طلبات حتى الآن.</div>';
          return;
        }

        const groups = ["pending", "under_review", "waitlisted", "accepted", "rejected"];
        const filter = content.querySelector("#admissions-filter")?.value || "all";
        const visible = filter === "all" ? rows : rows.filter((row) => row.decision_status === filter);

        list.innerHTML = visible.length
          ? visible.map((row) => `
            <div class="admission-row" data-id="${row.id}">
              <div class="admission-row-main">
                <strong>${this.escape(row.full_name)}</strong>
                <small>${this.escape(row.reference_code || "")} · ${this.escape(row.phone || "")}</small>
                <div class="admission-tags">
                  <span class="status-pill">${this.escape(statusLabels[row.decision_status] || row.decision_status)}</span>
                  <span class="status-pill">${this.escape(row.track_label || { group: "جماعي", individual: "فردي", pair: "زوجي", azhari: "نظام أزهر" }[row.track_type] || "—")}</span>
                  ${row.is_azhari ? '<span class="status-pill gold">أزهرية</span>' : ""}
                  ${row.education_stage ? `<span class="status-pill">${this.escape(
                    row.stage_label || this.stageLabel(row.education_stage)
                  )}</span>` : ""}
                  ${row.requested_fee !== null && row.requested_fee !== undefined ? `<span class="status-pill gold">الرسوم: ${this.escape(String(row.requested_fee))} ج.م</span>` : ""}
                </div>
                <small>ولي الأمر: ${this.escape(row.guardian_full_name || "—")} · ${this.escape(row.guardian_phone || "—")}</small>
                <small>العمر: ${this.escape(String(row.age ?? "—"))} · المحفوظ: ${this.escape(String(row.memorized_juz ?? "—"))} جزء · ${this.escape(String(row.memorized_surahs_count ?? "—"))} سورة · المراجع: ${this.escape(String(row.reviewed_juz ?? "—"))} جزء</small>
                <small>مستوى القرآن: ${this.escape(row.reading_level || "—")} · التجويد: ${this.escape(row.tajweed_level || "—")} · المصدر: ${this.escape(row.request_source || row.referral_source || "—")}</small>
                <small>الجدول المطلوب: ${this.escape(row.requested_schedule || [row.preferred_days, row.preferred_times].filter(Boolean).join(" — ") || "—")}</small>
                ${row.decision_status === "waitlisted" ? `<small style="color:#8a5a00;">قائمة الانتظار #${row.waitlist_position || "—"} · السبب: ${this.escape(row.waitlist_reason || "—")} · ${this.escape(row.seat_note || "")}</small>` : ""}
                ${row.track_type === "individual" ? `<small>الحلقة التجريبية: ${this.escape(row.trial_scheduled_for || "لم تُحدد" )} · الحالة: ${this.escape(row.admission_test_status || "pending")}${row.trial_result ? ` · النتيجة: ${this.escape(row.trial_result)}` : ""}${row.trial_recommendation ? ` · التوصية: ${this.escape(row.trial_recommendation)}` : ""}</small>` : ""}
              </div>
              <div class="admission-row-actions">
                ${row.status === "converted" ? '<span class="status-pill gold">تم التحويل</span>' : `
                  <button class="secondary-button" type="button" data-accept="${row.id}">${row.decision_status === "waitlisted" ? "قبول بضغطة" : "قبول وتحويل"}</button>
                  ${row.decision_status === "waitlisted" ? "" : `<button class="secondary-button" type="button" data-waitlist="${row.id}">قائمة الانتظار</button>`}
                  ${row.track_type === "individual" ? `<button class="secondary-button" type="button" data-open-trials="1">التجريبية</button>` : ""}
                  <button class="secondary-button" type="button" data-review="${row.id}">قيد الدراسة</button>
                  <button class="secondary-button danger" type="button" data-reject="${row.id}">رفض</button>
                `}
              </div>
            </div>
          `).join("")
          : '<div class="empty-state">لا توجد طلبات بهذه الحالة.</div>';

        list.querySelectorAll("[data-accept]").forEach((button) => {
          button.addEventListener("click", async () => {
            if (!confirm("قبول الطلب وإنشاء الحساب وملف الطالبة؟")) return;

            button.disabled = true;

            try {
              const result = await this.apiPatch(
                `/api/admissions?id=${button.dataset.accept}`,
                { action: "convert" }
              );

              const password = result?.data?.temporary_password;

              message.innerHTML = `<div class="quick-strip">تم القبول والتحويل.${password ? ` كلمة المرور المؤقتة: <strong>${this.escape(password)}</strong> — سلّمها للطالبة ولا تُعرض مرة أخرى.` : ""}</div>`;

              await load();
            } catch (error) {
              message.innerHTML = `<div class="quick-strip">${this.escape(error?.message || "تعذر قبول الطلب.")}</div>`;
            }
          });
        });

        list.querySelectorAll("[data-waitlist]").forEach((button) => {
          button.addEventListener("click", async () => {
            const reason = prompt("سبب وضع الطلب في قائمة الانتظار (مطلوب):");
            if (!reason) return;
            button.disabled = true;
            try {
              await this.apiPatch(`/api/admissions?id=${button.dataset.waitlist}`, {
                decision_status: "waitlisted",
                waitlist_reason: reason,
              });
              await load();
            } catch (error) {
              message.innerHTML = `<div class="quick-strip">${this.escape(error?.message || "تعذر تحديث الطلب.")}</div>`;
            }
          });
        });

        list.querySelectorAll("[data-open-trials]").forEach((button) => {
          button.addEventListener("click", () => this.renderModule("trial-sessions"));
        });

        list.querySelectorAll("[data-review]").forEach((button) => {
          button.addEventListener("click", async () => {
            button.disabled = true;

            try {
              await this.apiPatch(
                `/api/admissions?id=${button.dataset.review}`,
                { decision_status: "under_review" }
              );

              await load();
            } catch (error) {
              message.innerHTML = `<div class="quick-strip">${this.escape(error?.message || "تعذر تحديث الطلب.")}</div>`;
            }
          });
        });

        list.querySelectorAll("[data-reject]").forEach((button) => {
          button.addEventListener("click", async () => {
            const reason = prompt("سبب الرفض (مطلوب):");
            if (!reason) return;

            button.disabled = true;

            try {
              await this.apiPatch(
                `/api/admissions?id=${button.dataset.reject}`,
                {
                  decision_status: "rejected",
                  rejection_reason: reason,
                }
              );

              await load();
            } catch (error) {
              message.innerHTML = `<div class="quick-strip">${this.escape(error?.message || "تعذر رفض الطلب.")}</div>`;
            }
          });
        });
      } catch (error) {
        const code = String(error?.message || "");

        list.innerHTML = `<div class="empty-state">${
          code.includes("no such column")
            ? "يجب تطبيق Migration 054 أولًا لتفعيل طلبات الالتحاق."
            : "تعذر تحميل الطلبات."
        }</div>`;
      }
    };

    content.querySelector("#admissions-refresh")?.addEventListener("click", load);
    content.querySelector("#admissions-open-trials")?.addEventListener("click", () => this.renderModule("trial-sessions"));
    content.querySelector("#admissions-notify-waitlist")?.addEventListener("click", async () => {
      try {
        const result = await this.apiPatch("/api/admissions?id=0", { action: "notify-waitlist" });
        message.innerHTML = `<div class="quick-strip">${this.escape(result?.message || "تم إشعار قائمة الانتظار.")}</div>`;
        await load();
      } catch (error) {
        message.innerHTML = `<div class="quick-strip">${this.escape(error?.message || "تعذر إشعار قائمة الانتظار.")}</div>`;
      }
    });

    await load();
  }

  escape(value) {
    return String(value)
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#039;");
  }
}

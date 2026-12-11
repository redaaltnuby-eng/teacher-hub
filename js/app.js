import {
  getCountryInfo,
  formatDateTimeInCountry,
  formatClockNow,
  localInputToUtcIso,
  utcIsoToLocalInput,
  formatCountdown,
  buildWhatsAppUrl
} from './timezones.js';
import {
  loadState,
  saveState,
  resetToDemoData,
  uid,
  testSupabaseConnection
} from './storage.js';
import {
  generateQuizWithGemini,
  buildDemoFallbackQuiz,
  gradeQuizAttempt
} from './quiz.js';
import {
  loadCloudSession,
  saveCloudSession,
  fetchPublicCloudConfig,
  teacherSignUp,
  teacherSignIn,
  refreshTeacherToken,
  loadTeacherCloudData,
  cloudSaveProfile,
  cloudCreateStudent,
  cloudUpdateStudent,
  cloudDeleteStudent,
  cloudCreateLesson,
  cloudDeleteLesson,
  cloudUpsertAttendance,
  cloudGradeSubmission,
  cloudCreateQuiz,
  cloudToggleQuizPublish,
  cloudDeleteQuiz,
  fetchStudentCloudPortal,
  cloudStudentSubmitHomework,
  cloudStudentSubmitQuiz
} from './supabase-client.js';

let state = loadState();
let cloudSession = loadCloudSession();
// cloudSession = { mode: 'teacher', accessToken, refreshToken, userId, email }
// OR { mode: 'student', code, pin, student, teacher }
let publicCloudConfig = { supabaseUrl: '', supabaseAnonKey: '' };
let currentRole = 'teacher';
let currentTab = 'dashboard';
let authPortalTab = 'student'; // 'student' | 'teacher'
let selectedStudentId = state.students[0]?.id || '';
let activeQuizRunner = null;
let deferredInstallPrompt = null;
let isCloudLoading = false;

const TEACHER_NAV = [
  { id: 'dashboard', icon: '🏠', label: 'الرئيسية' },
  { id: 'lessons', icon: '📅', label: 'الحصص والحضور' },
  { id: 'students', icon: '👥', label: 'الطلاب والباقات' },
  { id: 'homework', icon: '📚', label: 'المذكرات والواجبات' },
  { id: 'quizzes', icon: '✨', label: 'كويزات Gemini' },
  { id: 'settings', icon: '⚙️', label: 'الإعدادات والربط' }
];

const STUDENT_NAV = [
  { id: 'dashboard', icon: '🏠', label: 'حصتي القادمة' },
  { id: 'lessons', icon: '📅', label: 'جدولي' },
  { id: 'homework', icon: '📝', label: 'واجباتي' },
  { id: 'quizzes', icon: '✨', label: 'اختباراتي' }
];

// ==========================================
// أدوات مساعدة عامة
// ==========================================
function esc(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function showToast(message, type = 'default') {
  const container = document.getElementById('toastContainer');
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => el.remove(), 3800);
}

function openModal(title, htmlContent, onBind) {
  document.getElementById('modalTitle').textContent = title;
  const body = document.getElementById('modalBody');
  body.innerHTML = htmlContent;
  document.getElementById('modalBackdrop').hidden = false;
  if (typeof onBind === 'function') onBind(body);
}

function closeModal() {
  document.getElementById('modalBackdrop').hidden = true;
  document.getElementById('modalBody').innerHTML = '';
}

function getSupabaseCreds() {
  const url = (publicCloudConfig.supabaseUrl || state.settings.supabaseUrl || '').trim().replace(/\/+$/, '');
  const key = (publicCloudConfig.supabaseAnonKey || state.settings.supabaseAnonKey || '').trim();
  return { url, key, isConfigured: Boolean(url && key) };
}

function isTeacherCloudActive() {
  return getSupabaseCreds().isConfigured && cloudSession?.mode === 'teacher' && Boolean(cloudSession?.accessToken);
}

function isStudentCloudActive() {
  return getSupabaseCreds().isConfigured && cloudSession?.mode === 'student' && Boolean(cloudSession?.code);
}

async function withTeacherAuthRetry(fn) {
  const { url, key } = getSupabaseCreds();
  try {
    return await fn(url, key, cloudSession);
  } catch (err) {
    if (err.status === 401 && cloudSession?.refreshToken) {
      try {
        const refreshed = await refreshTeacherToken(url, key, cloudSession.refreshToken);
        cloudSession = {
          ...cloudSession,
          accessToken: refreshed.access_token,
          refreshToken: refreshed.refresh_token || cloudSession.refreshToken
        };
        saveCloudSession(cloudSession);
        return await fn(url, key, cloudSession);
      } catch {
        cloudSession = null;
        saveCloudSession(null);
        showToast('انتهت الجلسة، يرجى تسجيل الدخول مجدداً', 'error');
        render();
        throw err;
      }
    }
    throw err;
  }
}

async function refreshCloudState() {
  const { url, key, isConfigured } = getSupabaseCreds();
  if (!isConfigured || !cloudSession) return;
  isCloudLoading = true;
  render();
  try {
    if (cloudSession.mode === 'teacher') {
      const cloud = await withTeacherAuthRetry((u, k, sess) =>
        loadTeacherCloudData(u, k, sess, state.settings)
      );
      state = {
        ...state,
        settings: { ...state.settings, ...cloud.profileSettings },
        students: cloud.students,
        lessons: cloud.lessons,
        attendance: cloud.attendance,
        submissions: cloud.submissions,
        quizzes: cloud.quizzes,
        quizAttempts: cloud.quizAttempts
      };
      if (!selectedStudentId || !state.students.some((s) => s.id === selectedStudentId)) {
        selectedStudentId = state.students[0]?.id || '';
      }
    } else if (cloudSession.mode === 'student') {
      const portal = await fetchStudentCloudPortal(url, key, cloudSession.code, cloudSession.pin);
      cloudSession = { ...cloudSession, student: portal.student, teacher: portal.teacher };
      saveCloudSession(cloudSession);
      currentRole = 'student';
      state = {
        ...state,
        settings: {
          ...state.settings,
          teacherName: portal.teacher.fullName,
          teacherWhatsapp: portal.teacher.whatsapp,
          subjectDefault: portal.teacher.subjectDefault
        },
        students: [portal.student],
        lessons: portal.lessons,
        attendance: portal.attendance,
        submissions: portal.submissions,
        quizzes: portal.quizzes,
        quizAttempts: portal.quizAttempts
      };
      selectedStudentId = portal.student.id;
    }
  } catch (err) {
    showToast(err.message || 'تعذر تحديث البيانات من السحابة', 'error');
  } finally {
    isCloudLoading = false;
    render();
  }
}

function persistAndRender() {
  if (!getSupabaseCreds().isConfigured) {
    saveState(state);
  }
  render();
}

function getActiveStudent() {
  if (isStudentCloudActive()) {
    return cloudSession.student || state.students[0] || null;
  }
  return state.students.find((s) => s.id === selectedStudentId) || state.students[0] || null;
}

function getDisplayCountry() {
  if (currentRole === 'student' || isStudentCloudActive()) {
    return getActiveStudent()?.country || 'EG';
  }
  return state.settings.teacherCountry || 'EG';
}

function getStudentById(id) {
  return state.students.find((s) => s.id === id);
}

function getLessonTargetLabel(lesson) {
  if (lesson.targetType === 'all') return 'جميع الطلاب';
  if (lesson.targetType === 'group') return `مجموعة: ${lesson.groupName || 'غير محددة'}`;
  const stu = getStudentById(lesson.studentId);
  return stu ? `${getCountryInfo(stu.country).flag} ${stu.fullName}` : 'طالب غير محدد';
}

function isLessonForStudent(lesson, student) {
  if (!student) return false;
  if (lesson.targetType === 'all') return true;
  if (lesson.targetType === 'student') return lesson.studentId === student.id;
  if (lesson.targetType === 'group') return Boolean(student.groupName) && lesson.groupName === student.groupName;
  return false;
}

function getAttendanceStatus(lessonId, studentId) {
  return state.attendance.find((a) => a.lessonId === lessonId && a.studentId === studentId)?.status || '';
}

function getAudienceStudents(lesson) {
  if (lesson.targetType === 'all') return state.students;
  if (lesson.targetType === 'group') {
    return state.students.filter((s) => s.groupName === lesson.groupName);
  }
  const stu = getStudentById(lesson.studentId);
  return stu ? [stu] : [];
}

function updateClockAndBadges() {
  const countryCode = getDisplayCountry();
  document.getElementById('activeClockText').textContent = formatClockNow(countryCode);
  const badge = document.getElementById('syncStatusBadge');
  const text = document.getElementById('syncStatusText');
  const { isConfigured } = getSupabaseCreds();

  if (isTeacherCloudActive()) {
    badge.classList.add('cloud');
    text.textContent = 'متصل سحابياً (حساب المعلم)';
  } else if (isStudentCloudActive()) {
    badge.classList.add('cloud');
    text.textContent = 'متصل سحابياً (بوابة الطالب)';
  } else if (isConfigured) {
    badge.classList.add('cloud');
    text.textContent = 'السحابة جاهزة — سجل الدخول';
  } else {
    badge.classList.remove('cloud');
    text.textContent = 'الوضع المحلي التجريبي';
  }
}

// ==========================================
// رسم القوائم والتبديل بين المعلم والطالب
// ==========================================
function renderNavigation() {
  const { isConfigured } = getSupabaseCreds();
  const needsCloudLogin = isConfigured && !cloudSession;
  const roleSwitcher = document.querySelector('.role-switcher');
  const pickerWrap = document.getElementById('studentPickerWrap');
  const select = document.getElementById('activeStudentSelect');

  if (needsCloudLogin) {
    roleSwitcher.hidden = true;
    pickerWrap.hidden = true;
    document.getElementById('desktopNav').innerHTML = `
      <div class="muted" style="font-size:0.86rem; padding:10px;">
        سجّل الدخول كطالب أو كمعلم للوصول إلى الحصص والاختبارات.
      </div>
    `;
    document.getElementById('mobileNav').innerHTML = '';
    document.getElementById('brandSubtitle').textContent = 'بوابة الدخول الآمنة';
    return;
  }

  if (isStudentCloudActive()) {
    currentRole = 'student';
    roleSwitcher.hidden = true;
    pickerWrap.hidden = true;
  } else {
    roleSwitcher.hidden = false;
    document.getElementById('roleTeacherBtn').classList.toggle('active', currentRole === 'teacher');
    document.getElementById('roleStudentBtn').classList.toggle('active', currentRole === 'student');
    if (currentRole === 'student' && state.students.length > 0) {
      pickerWrap.hidden = false;
      select.innerHTML = state.students
        .map(
          (s) =>
            `<option value="${esc(s.id)}" ${s.id === selectedStudentId ? 'selected' : ''}>${getCountryInfo(s.country).flag} ${esc(s.fullName)}</option>`
        )
        .join('');
    } else {
      pickerWrap.hidden = true;
    }
  }

  const items = currentRole === 'teacher' ? TEACHER_NAV : STUDENT_NAV;
  if (!items.some((i) => i.id === currentTab)) {
    currentTab = 'dashboard';
  }

  document.getElementById('desktopNav').innerHTML =
    items
      .map(
        (item) => `
        <button type="button" class="nav-item ${item.id === currentTab ? 'active' : ''}" data-tab="${item.id}">
          <span>${item.icon}</span>
          <span>${item.label}</span>
        </button>
      `
      )
      .join('') +
    (cloudSession
      ? `
        <hr style="border:none; border-top:1px solid var(--border); margin:10px 0;" />
        <button type="button" class="nav-item" id="cloudRefreshBtn">🔄 تحديث البيانات</button>
        <button type="button" class="nav-item" id="cloudLogoutBtn" style="color:var(--danger);">🚪 تسجيل الخروج</button>
      `
      : '');

  document.getElementById('mobileNav').innerHTML = items
    .slice(0, 5)
    .map(
      (item) => `
      <button type="button" class="mobile-nav-btn ${item.id === currentTab ? 'active' : ''}" data-tab="${item.id}">
        <span>${item.icon}</span>
        <span>${item.label}</span>
      </button>
    `
    )
    .join('');

  document.querySelectorAll('[data-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      currentTab = btn.dataset.tab;
      activeQuizRunner = null;
      render();
    });
  });

  document.getElementById('cloudRefreshBtn')?.addEventListener('click', refreshCloudState);
  document.getElementById('cloudLogoutBtn')?.addEventListener('click', () => {
    cloudSession = null;
    saveCloudSession(null);
    activeQuizRunner = null;
    state = loadState();
    currentRole = 'teacher';
    currentTab = 'dashboard';
    showToast('تم تسجيل الخروج');
    render();
  });

  document.getElementById('brandSubtitle').textContent =
    currentRole === 'teacher' ? `مرحباً ${state.settings.teacherName}` : 'بوابة الطالب الذكية';
}

// ==========================================
// شاشة الدخول السحابي (طالب أو معلم)
// ==========================================
function renderCloudAuthScreen() {
  const urlCode = new URLSearchParams(window.location.search).get('code') || '';
  if (urlCode) authPortalTab = 'student';

  return `
    <div style="max-width:480px; margin:24px auto;">
      <div class="card card-hero" style="margin-bottom:16px; text-align:center;">
        <h2 style="margin:0 0 6px;">مرحباً بك في منصة مُعلّمي 🎓</h2>
        <p style="margin:0; opacity:0.9;">دروس أ. رضا الطنوبي للغة الإنجليزية (مصر • السعودية • قطر)</p>
      </div>

      <div class="card">
        <div class="btn-row" style="margin-bottom:16px;">
          <button type="button" class="btn ${authPortalTab === 'student' ? 'btn-primary' : 'btn-outline'}" style="flex:1;" id="tabStudentAuth">🎒 دخول الطالب</button>
          <button type="button" class="btn ${authPortalTab === 'teacher' ? 'btn-primary' : 'btn-outline'}" style="flex:1;" id="tabTeacherAuth">👨‍🏫 دخول المعلم</button>
        </div>

        ${
          authPortalTab === 'student'
            ? `
          <form id="studentCloudLoginForm" class="form-grid">
            <div class="field">
              <label for="stLoginCode">كود الطالب (يعطيه لك المعلم)</label>
              <input id="stLoginCode" class="input" required placeholder="مثال: A1B2C3D4" value="${esc(urlCode)}" style="text-transform:uppercase; direction:ltr; text-align:right;" />
            </div>
            <div class="field">
              <label for="stLoginPin">الرقم السري (4 أرقام)</label>
              <input id="stLoginPin" class="input" type="password" inputmode="numeric" required placeholder="••••" style="direction:ltr; text-align:right;" />
            </div>
            <button type="submit" class="btn btn-primary btn-full" id="stLoginSubmitBtn">🚀 دخول إلى حصتي</button>
          </form>
        `
            : `
          <form id="teacherCloudLoginForm" class="form-grid">
            <div class="field">
              <label for="tcEmail">البريد الإلكتروني للمعلم</label>
              <input id="tcEmail" class="input" type="email" required placeholder="teacher@example.com" style="direction:ltr; text-align:right;" />
            </div>
            <div class="field">
              <label for="tcPassword">كلمة المرور (6 أحرف فأكثر)</label>
              <input id="tcPassword" class="input" type="password" required minlength="6" style="direction:ltr; text-align:right;" />
            </div>
            <div class="btn-row">
              <button type="submit" class="btn btn-primary" style="flex:1;" id="tcSignInBtn">تسجيل الدخول</button>
              <button type="button" class="btn btn-outline" style="flex:1;" id="tcSignUpBtn">إنشاء حساب معلم جديد</button>
            </div>
          </form>
          <p class="muted" style="font-size:0.82rem; margin:12px 0 0;">
            عند إنشاء حساب جديد لأول مرة: إذا وصلك بريد تأكيد من Supabase اضغط الرابط فيه ثم سجّل الدخول.
          </p>
        `
        }
      </div>
    </div>
  `;
}

// ==========================================
// واجهات المعلم
// ==========================================
function renderTeacherDashboard() {
  const now = Date.now();
  const upcoming = [...state.lessons]
    .filter((l) => new Date(l.startsAt).getTime() >= now - 60 * 60 * 1000 && l.status !== 'cancelled')
    .sort((a, b) => new Date(a.startsAt) - new Date(b.startsAt));

  const nextLesson = upcoming[0];
  const lowPackageStudents = state.students.filter((s) => s.remainingSessions <= 2);
  const ungradedCount = state.submissions.filter((sub) => !sub.score).length;

  return `
    <div class="page-header">
      <div>
        <h2 class="page-title">أهلاً بك، ${esc(state.settings.teacherName)} 👋</h2>
        <p class="page-subtitle">ملخص حصصك وطلابك عبر مصر والسعودية وقطر بتوقيت كل طالب تلقائياً.</p>
      </div>
      <div class="btn-row">
        <button class="btn btn-primary" id="quickAddLessonBtn">➕ حصة جديدة (Zoom / Meet)</button>
        <button class="btn btn-teal" id="quickGoQuizBtn">✨ توليد كويز بـ Gemini</button>
      </div>
    </div>

    <div class="grid grid-4" style="margin-bottom: 18px;">
      <div class="card stat-card">
        <div>
          <div class="stat-label">إجمالي الطلاب</div>
          <div class="stat-value">${state.students.length}</div>
        </div>
        <div class="stat-icon">👥</div>
      </div>
      <div class="card stat-card">
        <div>
          <div class="stat-label">الحصص القادمة</div>
          <div class="stat-value">${upcoming.length}</div>
        </div>
        <div class="stat-icon">📅</div>
      </div>
      <div class="card stat-card">
        <div>
          <div class="stat-label">باقات قاربت الانتهاء</div>
          <div class="stat-value">${lowPackageStudents.length}</div>
        </div>
        <div class="stat-icon">⏳</div>
      </div>
      <div class="card stat-card">
        <div>
          <div class="stat-label">واجبات بانتظار التصحيح</div>
          <div class="stat-value">${ungradedCount}</div>
        </div>
        <div class="stat-icon">📝</div>
      </div>
    </div>

    <div class="grid grid-2">
      <div class="card ${nextLesson ? 'card-hero' : ''}">
        <h3 class="section-title">الحصة القادمة</h3>
        ${
          nextLesson
            ? `
          <div class="badge badge-neutral" style="background: rgba(255,255,255,0.2); color: #fff; border:none;">
            ${nextLesson.platform === 'zoom' ? '🎥 Zoom' : '📹 Google Meet'} • ${esc(formatCountdown(nextLesson.startsAt))}
          </div>
          <h4 style="margin: 10px 0 4px; font-size: 1.2rem;">${esc(nextLesson.title)}</h4>
          <div class="meta-row">
            <span>👤 ${esc(getLessonTargetLabel(nextLesson))}</span>
            <span>🕒 بتوقيتك: ${esc(formatDateTimeInCountry(nextLesson.startsAt, state.settings.teacherCountry))}</span>
          </div>
          <div class="tz-preview-box" style="background: rgba(255,255,255,0.14); border-color: rgba(255,255,255,0.25); color: #fff; margin: 12px 0;">
            <div>🇪🇬 توقيت مصر: <strong>${esc(formatDateTimeInCountry(nextLesson.startsAt, 'EG'))}</strong></div>
            <div>🇸🇦 توقيت السعودية: <strong>${esc(formatDateTimeInCountry(nextLesson.startsAt, 'SA'))}</strong></div>
            <div>🇶🇦 توقيت قطر: <strong>${esc(formatDateTimeInCountry(nextLesson.startsAt, 'QA'))}</strong></div>
          </div>
          <div class="btn-row">
            <a class="btn btn-light" href="${esc(nextLesson.meetingUrl)}" target="_blank" rel="noopener">🚀 بدء الحصة الآن</a>
            <button class="btn btn-outline" style="background:transparent; color:#fff; border-color:rgba(255,255,255,0.45)" data-remind-lesson="${esc(nextLesson.id)}">💬 إرسال تذكير واتساب</button>
          </div>
        `
            : `<p class="muted">لا توجد حصص قادمة مجدولة حالياً. اضغط "حصة جديدة" لإضافة موعد.</p>`
        }
      </div>

      <div class="card">
        <h3 class="section-title">تنبيهات الباقات والمتابعة</h3>
        ${
          lowPackageStudents.length > 0
            ? lowPackageStudents
                .map((s) => {
                  const c = getCountryInfo(s.country);
                  return `
                  <div style="display:flex; justify-content:space-between; align-items:center; padding:10px 0; border-bottom:1px solid var(--border); gap:8px; flex-wrap:wrap;">
                    <div>
                      <strong>${c.flag} ${esc(s.fullName)}</strong>
                      <div class="muted" style="font-size:0.82rem;">متبقي ${s.remainingSessions} من ${s.totalSessions} حصص • ${s.paymentStatus === 'paid' ? 'مدفوع' : 'بانتظار السداد'}</div>
                    </div>
                    <button class="btn btn-sm btn-outline" data-renew-student="${esc(s.id)}">🔄 تجديد 8 حصص</button>
                  </div>
                `;
                })
                .join('')
            : `<div class="empty-state">جميع باقات الطلاب الحالية في وضع مريح ✅</div>`
        }
      </div>
    </div>
  `;
}

function renderTeacherLessons() {
  const sorted = [...state.lessons].sort((a, b) => new Date(b.startsAt) - new Date(a.startsAt));
  return `
    <div class="page-header">
      <div>
        <h2 class="page-title">جدول الحصص وتسجيل الحضور</h2>
        <p class="page-subtitle">تُحفظ المواعيد عالمياً وتُعرض بتوقيت كل طالب، مع خصم تلقائي عند تسجيل "حضر".</p>
      </div>
      <button class="btn btn-primary" id="openAddLessonBtn">➕ إضافة حصة جديدة</button>
    </div>

    <div class="grid">
      ${
        sorted.length === 0
          ? `<div class="empty-state">لا توجد حصص بعد. أضف أول حصة بالربط مع Zoom أو Google Meet.</div>`
          : sorted
              .map((lesson) => {
                const audience = getAudienceStudents(lesson);
                return `
                <div class="card">
                  <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:12px; flex-wrap:wrap;">
                    <div>
                      <div class="btn-row" style="margin-bottom:6px;">
                        <span class="badge ${lesson.platform === 'zoom' ? 'badge-primary' : 'badge-teal'}">
                          ${lesson.platform === 'zoom' ? '🎥 Zoom' : '📹 Google Meet'}
                        </span>
                        <span class="badge badge-neutral">${esc(lesson.durationMinutes)} دقيقة</span>
                        <span class="badge badge-warning">${esc(formatCountdown(lesson.startsAt))}</span>
                      </div>
                      <h3 style="margin:4px 0;">${esc(lesson.title)}</h3>
                      <div class="meta-row">
                        <span>👤 ${esc(getLessonTargetLabel(lesson))}</span>
                        <span>🕒 بتوقيتك: ${esc(formatDateTimeInCountry(lesson.startsAt, state.settings.teacherCountry))}</span>
                      </div>
                    </div>
                    <div class="btn-row">
                      <a class="btn btn-primary btn-sm" href="${esc(lesson.meetingUrl)}" target="_blank" rel="noopener">دخول الحصة</a>
                      <button class="btn btn-outline btn-sm" data-remind-lesson="${esc(lesson.id)}">💬 تذكير واتساب</button>
                      <button class="btn btn-outline btn-sm" data-delete-lesson="${esc(lesson.id)}">🗑️</button>
                    </div>
                  </div>

                  <div class="tz-preview-box" style="margin-top:10px;">
                    <span>🇪🇬 مصر: <strong>${esc(formatDateTimeInCountry(lesson.startsAt, 'EG'))}</strong> | 🇸🇦 السعودية: <strong>${esc(formatDateTimeInCountry(lesson.startsAt, 'SA'))}</strong> | 🇶🇦 قطر: <strong>${esc(formatDateTimeInCountry(lesson.startsAt, 'QA'))}</strong></span>
                  </div>

                  ${
                    audience.length > 0
                      ? `
                    <div style="margin-top:12px; padding-top:10px; border-top:1px solid var(--border);">
                      <strong style="font-size:0.86rem;">تسجيل الحضور:</strong>
                      <div style="display:grid; gap:8px; margin-top:8px;">
                        ${audience
                          .map((stu) => {
                            const status = getAttendanceStatus(lesson.id, stu.id);
                            return `
                            <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; background:var(--surface-alt); padding:8px 10px; border-radius:8px;">
                              <span>${getCountryInfo(stu.country).flag} <strong>${esc(stu.fullName)}</strong> <span class="muted">(متبقي ${stu.remainingSessions} حصة)</span></span>
                              <div class="btn-row">
                                <button class="btn btn-sm ${status === 'present' ? 'btn-success' : 'btn-outline'}" data-att="${esc(lesson.id)}|${esc(stu.id)}|present">✅ حضر</button>
                                <button class="btn btn-sm ${status === 'absent' ? 'btn-danger' : 'btn-outline'}" data-att="${esc(lesson.id)}|${esc(stu.id)}|absent">❌ غاب</button>
                                <button class="btn btn-sm ${status === 'excused' ? 'btn-warning' : 'btn-outline'}" data-att="${esc(lesson.id)}|${esc(stu.id)}|excused">📌 معتذر</button>
                              </div>
                            </div>
                          `;
                          })
                          .join('')}
                      </div>
                    </div>
                  `
                      : ''
                  }
                </div>
              `;
              })
              .join('')
      }
    </div>
  `;
}

function renderTeacherStudents() {
  return `
    <div class="page-header">
      <div>
        <h2 class="page-title">الطلاب والباقات</h2>
        <p class="page-subtitle">إدارة طلابك في مصر والسعودية وقطر وإرسال كود الدخول لكل طالب.</p>
      </div>
      <button class="btn btn-primary" id="openAddStudentBtn">➕ إضافة طالب جديد</button>
    </div>

    <div class="grid grid-3">
      ${state.students
        .map((s) => {
          const c = getCountryInfo(s.country);
          const wa = buildWhatsAppUrl(s.whatsapp, `أهلاً ${s.fullName}، معك ${state.settings.teacherName}.`);
          return `
          <div class="card">
            <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:8px;">
              <div>
                <h3 style="margin:0 0 4px;">${c.flag} ${esc(s.fullName)}</h3>
                <div class="muted" style="font-size:0.85rem;">${esc(s.grade)} • ${s.studyType === 'group' ? `مجموعة: ${esc(s.groupName)}` : 'درس فردي'}</div>
              </div>
              <span class="badge ${s.paymentStatus === 'paid' ? 'badge-success' : 'badge-warning'}">
                ${s.paymentStatus === 'paid' ? 'مدفوع' : 'بانتظار السداد'}
              </span>
            </div>

            ${
              s.accessCode
                ? `<div style="margin-top:10px; padding:8px 10px; background:var(--primary-soft); border-radius:8px; font-size:0.82rem; display:flex; justify-content:space-between; align-items:center; gap:6px; flex-wrap:wrap;">
                    <span>🔑 كود: <strong>${esc(s.accessCode)}</strong> • PIN: <strong>${esc(s.pinCode)}</strong></span>
                    <button class="btn btn-sm btn-light" data-send-access="${esc(s.id)}">📲 إرسال بيانات الدخول</button>
                  </div>`
                : ''
            }

            <div style="margin:12px 0; padding:10px; background:var(--surface-alt); border-radius:10px;">
              <div style="display:flex; justify-content:space-between; font-size:0.88rem;">
                <span>الحصص المتبقية</span>
                <strong style="color:${s.remainingSessions <= 2 ? 'var(--danger)' : 'var(--primary)'}">${s.remainingSessions} / ${s.totalSessions}</strong>
              </div>
              <div class="btn-row" style="margin-top:8px;">
                <button class="btn btn-sm btn-outline" data-session-delta="${esc(s.id)}|-1">-1 حصة</button>
                <button class="btn btn-sm btn-outline" data-session-delta="${esc(s.id)}|1">+1 حصة</button>
                <button class="btn btn-sm btn-outline" data-toggle-pay="${esc(s.id)}">💳 تغيير الدفع</button>
              </div>
            </div>

            ${
              s.weakTopics?.length
                ? `<div style="margin-bottom:10px;"><span class="muted" style="font-size:0.8rem;">نقاط تحتاج تقوية:</span><div class="btn-row" style="margin-top:4px;">${s.weakTopics.map((t) => `<span class="badge badge-danger">${esc(t)}</span>`).join('')}</div></div>`
                : ''
            }

            <div class="btn-row">
              ${wa ? `<a class="btn btn-sm btn-teal" href="${esc(wa)}" target="_blank" rel="noopener">💬 واتساب</a>` : ''}
              <button class="btn btn-sm btn-primary" data-ai-quiz-student="${esc(s.id)}">✨ كويز مخصص</button>
              <button class="btn btn-sm btn-outline" data-delete-student="${esc(s.id)}">🗑️</button>
            </div>
          </div>
        `;
        })
        .join('')}
    </div>
  `;
}

function renderTeacherHomework() {
  return `
    <div class="page-header">
      <div>
        <h2 class="page-title">المذكرات والواجبات</h2>
        <p class="page-subtitle">روابط ملفات الشرح المرفقة بالحصص وتسليمات الطلاب.</p>
      </div>
    </div>

    <div class="grid grid-2">
      <div class="card">
        <h3 class="section-title">واجبات الحصص</h3>
        ${state.lessons
          .map(
            (l) => `
            <div style="padding:10px 0; border-bottom:1px solid var(--border);">
              <strong>${esc(l.title)}</strong>
              <div class="muted" style="font-size:0.84rem;">${esc(getLessonTargetLabel(l))}</div>
              <p style="margin:6px 0; font-size:0.9rem;">${esc(l.homeworkPrompt || 'لا يوجد واجب مضاف.')}</p>
              ${l.materialUrl ? `<a class="btn btn-sm btn-outline" href="${esc(l.materialUrl)}" target="_blank" rel="noopener">📎 فتح ملف الشرح / Drive</a>` : ''}
            </div>
          `
          )
          .join('')}
      </div>

      <div class="card">
        <h3 class="section-title">تسليمات الطلاب</h3>
        ${
          state.submissions.length === 0
            ? `<div class="empty-state">لم يرسل الطلاب واجبات بعد.</div>`
            : state.submissions
                .map((sub) => {
                  const stu = getStudentById(sub.studentId);
                  const les = state.lessons.find((l) => l.id === sub.lessonId);
                  return `
                  <div style="padding:12px 0; border-bottom:1px solid var(--border);">
                    <div style="display:flex; justify-content:space-between; gap:8px;">
                      <strong>${stu ? `${getCountryInfo(stu.country).flag} ${esc(stu.fullName)}` : 'طالب'}</strong>
                      <span class="badge ${sub.score ? 'badge-success' : 'badge-warning'}">${sub.score ? `الدرجة: ${esc(sub.score)}` : 'بانتظار التصحيح'}</span>
                    </div>
                    <div class="muted" style="font-size:0.82rem;">الدرس: ${esc(les?.title || '')}</div>
                    <p style="margin:6px 0; font-size:0.9rem;">${esc(sub.answerText)}</p>
                    ${sub.attachmentUrl ? `<a href="${esc(sub.attachmentUrl)}" target="_blank" rel="noopener" style="font-size:0.85rem;">🔗 رابط المرفق</a>` : ''}
                    ${sub.teacherFeedback ? `<div class="badge badge-primary" style="display:block; margin-top:6px; border-radius:8px; padding:6px 10px;">تعليقك: ${esc(sub.teacherFeedback)}</div>` : ''}
                    <div style="margin-top:8px;">
                      <button class="btn btn-sm btn-primary" data-grade-sub="${esc(sub.id)}">✍️ تصحيح وإضافة ملاحظة</button>
                    </div>
                  </div>
                `;
                })
                .join('')
        }
      </div>
    </div>
  `;
}

function renderTeacherQuizzes() {
  const hasKey = Boolean(state.settings.localGeminiApiKey) || Boolean(publicCloudConfig.supabaseUrl);
  return `
    <div class="page-header">
      <div>
        <h2 class="page-title">مولّد الكويزات الذكي (Gemini)</h2>
        <p class="page-subtitle">أنشئ كويزات مخصصة حسب المنهج المصري أو السعودي أو القطري ونقاط ضعف كل طالب.</p>
      </div>
    </div>

    <div class="grid grid-2">
      <div class="card">
        <h3 class="section-title">✨ إنشاء كويز جديد</h3>
        ${
          !hasKey
            ? `<div class="badge badge-warning" style="display:block; border-radius:10px; padding:10px 12px; margin-bottom:12px;">
                ملاحظة: لتوليد أسئلة حقيقية، أضف مفتاح Gemini API في تبويب الإعدادات (أو في متغير البيئة GEMINI_API_KEY على Vercel).
              </div>`
            : ''
        }
        <form id="geminiQuizForm" class="form-grid">
          <div class="form-row-2">
            <div class="field">
              <label for="qzSubject">المادة</label>
              <input id="qzSubject" class="input" required value="${esc(state.settings.subjectDefault)}" />
            </div>
            <div class="field">
              <label for="qzCurriculum">المنهج / الدولة</label>
              <select id="qzCurriculum" class="select">
                <option value="EG">🇪🇬 المنهج المصري</option>
                <option value="SA">🇸🇦 المنهج السعودي</option>
                <option value="QA">🇶🇦 المنهج القطري</option>
                <option value="GENERAL">🌐 عام</option>
              </select>
            </div>
          </div>

          <div class="form-row-2">
            <div class="field">
              <label for="qzGrade">الصف الدراسي</label>
              <input id="qzGrade" class="input" required value="الصف الثاني الثانوي" />
            </div>
            <div class="field">
              <label for="qzStudent">تخصيص لطالب محدد (اختياري)</label>
              <select id="qzStudent" class="select">
                <option value="">كويز عام لكل الطلاب</option>
                ${state.students
                  .map(
                    (s) =>
                      `<option value="${esc(s.id)}">${getCountryInfo(s.country).flag} ${esc(s.fullName)}${s.weakTopics?.length ? ` (ضعف: ${esc(s.weakTopics[0])})` : ''}</option>`
                  )
                  .join('')}
              </select>
            </div>
          </div>

          <div class="field">
            <label for="qzTopic">موضوع الدرس أو ملخصه (يمكنك لصق نقاط الدرس هنا)</label>
            <textarea id="qzTopic" class="textarea" required placeholder="مثال: Present Perfect vs Past Simple, or Unit 3 Vocabulary & Conditionals..."></textarea>
          </div>

          <div class="form-row-2">
            <div class="field">
              <label for="qzDifficulty">مستوى الصعوبة</label>
              <select id="qzDifficulty" class="select">
                <option value="easy">سهل (تأسيس)</option>
                <option value="medium" selected>متوسط</option>
                <option value="hard">متقدم (تميّز)</option>
              </select>
            </div>
            <div class="field">
              <label for="qzCount">عدد الأسئلة</label>
              <select id="qzCount" class="select">
                <option value="3">3 أسئلة</option>
                <option value="5" selected>5 أسئلة</option>
                <option value="8">8 أسئلة</option>
                <option value="10">10 أسئلة</option>
              </select>
            </div>
          </div>

          <button type="submit" class="btn btn-primary" id="generateQuizBtn">✨ توليد الكويز الآن</button>
        </form>
      </div>

      <div class="card">
        <h3 class="section-title">الكويزات المحفوظة (${state.quizzes.length})</h3>
        ${
          state.quizzes.length === 0
            ? `<div class="empty-state">لا توجد كويزات بعد.</div>`
            : state.quizzes
                .map((q) => {
                  const target = q.targetStudentId ? getStudentById(q.targetStudentId) : null;
                  const attempts = state.quizAttempts.filter((a) => a.quizId === q.id);
                  return `
                  <div style="padding:12px 0; border-bottom:1px solid var(--border);">
                    <div style="display:flex; justify-content:space-between; gap:8px; align-items:flex-start;">
                      <div>
                        <strong>${esc(q.title)}</strong>
                        <div class="muted" style="font-size:0.83rem;">
                          ${esc(q.subject)} • ${q.questions.length} أسئلة • ${target ? `خاص بـ ${esc(target.fullName)}` : 'متاح للجميع'} • المحاولات: ${attempts.length}
                        </div>
                      </div>
                      <span class="badge ${q.isPublished ? 'badge-success' : 'badge-neutral'}">${q.isPublished ? 'منشور للطلاب' : 'مسودة'}</span>
                    </div>
                    <div class="btn-row" style="margin-top:8px;">
                      <button class="btn btn-sm btn-outline" data-preview-quiz="${esc(q.id)}">👁️ معاينة الأسئلة</button>
                      <button class="btn btn-sm ${q.isPublished ? 'btn-warning' : 'btn-success'}" data-toggle-publish="${esc(q.id)}">
                        ${q.isPublished ? 'إخفاء عن الطلاب' : '📢 نشر للطلاب'}
                      </button>
                      <button class="btn btn-sm btn-outline" data-delete-quiz="${esc(q.id)}">🗑️</button>
                    </div>
                  </div>
                `;
                })
                .join('')
        }
      </div>
    </div>
  `;
}

function renderTeacherSettings() {
  const s = state.settings;
  const serverManagedSupabase = Boolean(publicCloudConfig.supabaseUrl);
  return `
    <div class="page-header">
      <div>
        <h2 class="page-title">الإعدادات والربط السحابي</h2>
        <p class="page-subtitle">اضبط بياناتك وتوقيتك، ومفتاح Gemini API المجاني، وإعدادات Supabase.</p>
      </div>
    </div>

    <div class="grid grid-2">
      <div class="card">
        <h3 class="section-title">بيانات المعلم والمنصة</h3>
        <form id="settingsForm" class="form-grid">
          <div class="form-row-2">
            <div class="field">
              <label for="setTeacherName">اسم المعلم</label>
              <input id="setTeacherName" class="input" value="${esc(s.teacherName)}" required />
            </div>
            <div class="field">
              <label for="setTeacherWa">واتساب المعلم (للتواصل مع الطلاب)</label>
              <input id="setTeacherWa" class="input" placeholder="2010xxxxxxxx" value="${esc(s.teacherWhatsapp || '')}" />
            </div>
          </div>
          <div class="field">
            <label for="setSubject">المادة الافتراضية</label>
            <input id="setSubject" class="input" value="${esc(s.subjectDefault)}" required />
          </div>

          <div class="field">
            <label for="setCountry">دولة / توقيت المعلم</label>
            <select id="setCountry" class="select">
              <option value="EG" ${s.teacherCountry === 'EG' ? 'selected' : ''}>🇪🇬 مصر (Africa/Cairo)</option>
              <option value="SA" ${s.teacherCountry === 'SA' ? 'selected' : ''}>🇸🇦 السعودية (Asia/Riyadh)</option>
              <option value="QA" ${s.teacherCountry === 'QA' ? 'selected' : ''}>🇶🇦 قطر (Asia/Qatar)</option>
            </select>
          </div>

          <div class="field">
            <label for="setMeetUrl">رابط Google Meet الافتراضي</label>
            <input id="setMeetUrl" class="input" type="url" value="${esc(s.defaultMeetUrl)}" />
          </div>

          <div class="field">
            <label for="setZoomUrl">رابط Zoom الافتراضي</label>
            <input id="setZoomUrl" class="input" type="url" value="${esc(s.defaultZoomUrl)}" />
          </div>

          <hr style="border:none; border-top:1px solid var(--border); width:100%;" />

          <div class="form-row-2">
            <div class="field">
              <label for="setGeminiModel">نموذج Gemini</label>
              <select id="setGeminiModel" class="select">
                <option value="gemini-3.8-flash" ${s.geminiModel === 'gemini-3.8-flash' ? 'selected' : ''}>gemini-3.8-flash (سريع ومجاني - موصى به)</option>
                <option value="gemini-3.5-flash-lite" ${s.geminiModel === 'gemini-3.5-flash-lite' ? 'selected' : ''}>gemini-3.5-flash-lite (خفيف جداً)</option>
                <option value="gemini-2.5-flash" ${s.geminiModel === 'gemini-2.5-flash' ? 'selected' : ''}>gemini-2.5-flash</option>
                <option value="gemini-2.5-pro" ${s.geminiModel === 'gemini-2.5-pro' ? 'selected' : ''}>gemini-2.5-pro (متقدم)</option>
              </select>
            </div>
            <div class="field">
              <label for="setGeminiKey">مفتاح Gemini API (للتجربة المحلية)</label>
              <input id="setGeminiKey" class="input" type="password" placeholder="AIza..." value="${esc(s.localGeminiApiKey)}" />
            </div>
          </div>

          ${
            serverManagedSupabase
              ? `<div class="badge badge-success" style="padding:10px; border-radius:10px;">✅ إعدادات Supabase مضبوطة تلقائياً من الخادم (Vercel).</div>`
              : `
            <div class="field">
              <label for="setSbUrl">Supabase Project URL</label>
              <input id="setSbUrl" class="input" placeholder="https://xxxx.supabase.co" value="${esc(s.supabaseUrl)}" />
            </div>
            <div class="field">
              <label for="setSbKey">Supabase Anon Key</label>
              <input id="setSbKey" class="input" type="password" placeholder="eyJ..." value="${esc(s.supabaseAnonKey)}" />
            </div>
          `
          }

          <div class="btn-row">
            <button type="submit" class="btn btn-primary">💾 حفظ الإعدادات</button>
            ${!serverManagedSupabase ? `<button type="button" class="btn btn-outline" id="testSbBtn">🔌 اختبار اتصال Supabase</button>` : ''}
          </div>
        </form>
      </div>

      <div class="card">
        <h3 class="section-title">النسخ الاحتياطي وإدارة البيانات</h3>
        <p class="muted">يمكنك تصدير نسخة احتياطية من البيانات الحالية في أي وقت.</p>
        <div class="btn-row" style="margin-top:12px;">
          <button class="btn btn-outline" id="exportJsonBtn">⬇️ تصدير البيانات JSON</button>
          ${!isTeacherCloudActive() ? `<button class="btn btn-danger" id="resetDemoBtn">🔄 إعادة ضبط البيانات التجريبية</button>` : ''}
        </div>
      </div>
    </div>
  `;
}

// ==========================================
// واجهات الطالب
// ==========================================
function renderStudentDashboard() {
  const student = getActiveStudent();
  if (!student) return `<div class="empty-state">أضف طالباً من لوحة المعلم لمعاينة واجهة الطالب.</div>`;
  const country = getCountryInfo(student.country);
  const now = Date.now();
  const upcoming = state.lessons
    .filter((l) => isLessonForStudent(l, student) && new Date(l.startsAt).getTime() >= now - 60 * 60 * 1000 && l.status !== 'cancelled')
    .sort((a, b) => new Date(a.startsAt) - new Date(b.startsAt));
  const next = upcoming[0];
  const publishedQuizzes = state.quizzes.filter(
    (q) => q.isPublished && (!q.targetStudentId || q.targetStudentId === student.id)
  );
  const teacherWa = buildWhatsAppUrl(
    state.settings.teacherWhatsapp,
    `السلام عليكم أستاذ ${state.settings.teacherName}، أنا الطالب ${student.fullName}.`
  );

  return `
    <div class="page-header">
      <div>
        <h2 class="page-title">أهلاً بك يا ${esc(student.fullName)} ${country.flag}</h2>
        <p class="page-subtitle">جميع المواعيد هنا معروضة تلقائياً بتوقيت <strong>${country.name}</strong> • ${esc(student.grade)}</p>
      </div>
      ${teacherWa ? `<a class="btn btn-teal" href="${esc(teacherWa)}" target="_blank" rel="noopener">💬 تواصل مع المعلم</a>` : ''}
    </div>

    <div class="grid grid-3" style="margin-bottom:18px;">
      <div class="card stat-card">
        <div>
          <div class="stat-label">الحصص المتبقية في باقتك</div>
          <div class="stat-value">${student.remainingSessions}</div>
        </div>
        <div class="stat-icon">🎟️</div>
      </div>
      <div class="card stat-card">
        <div>
          <div class="stat-label">الحصص القادمة</div>
          <div class="stat-value">${upcoming.length}</div>
        </div>
        <div class="stat-icon">📅</div>
      </div>
      <div class="card stat-card">
        <div>
          <div class="stat-label">اختبارات متاحة لك</div>
          <div class="stat-value">${publishedQuizzes.length}</div>
        </div>
        <div class="stat-icon">✨</div>
      </div>
    </div>

    <div class="card ${next ? 'card-hero' : ''}">
      <h3 class="section-title">حصتك القادمة</h3>
      ${
        next
          ? `
        <div class="badge badge-neutral" style="background:rgba(255,255,255,0.2); color:#fff; border:none;">
          ${next.platform === 'zoom' ? '🎥 عبر Zoom' : '📹 عبر Google Meet'} • ${esc(formatCountdown(next.startsAt))}
        </div>
        <h4 style="margin:10px 0 4px; font-size:1.25rem;">${esc(next.title)}</h4>
        <div class="meta-row">
          <span>🕒 الموعد بتوقيت ${country.name}: <strong>${esc(formatDateTimeInCountry(next.startsAt, student.country))}</strong></span>
          <span>⏱️ المدة: ${next.durationMinutes} دقيقة</span>
        </div>
        <div class="btn-row" style="margin-top:14px;">
          <a class="btn btn-light" href="${esc(next.meetingUrl)}" target="_blank" rel="noopener">🚀 دخول الحصة الآن</a>
          ${next.materialUrl ? `<a class="btn btn-outline" style="background:transparent; color:#fff; border-color:rgba(255,255,255,0.45)" href="${esc(next.materialUrl)}" target="_blank" rel="noopener">📎 ملف الشرح</a>` : ''}
        </div>
      `
          : `<p class="muted">لا توجد حصص قادمة مجدولة لك حالياً.</p>`
      }
    </div>
  `;
}

function renderStudentLessons() {
  const student = getActiveStudent();
  if (!student) return '';
  const country = getCountryInfo(student.country);
  const myLessons = state.lessons
    .filter((l) => isLessonForStudent(l, student))
    .sort((a, b) => new Date(b.startsAt) - new Date(a.startsAt));

  return `
    <div class="page-header">
      <div>
        <h2 class="page-title">جدول حصصي (${country.flag} بتوقيت ${country.name})</h2>
        <p class="page-subtitle">اضغط "دخول الحصة" في موعد الدرس للانتقال مباشرة إلى Zoom أو Google Meet.</p>
      </div>
    </div>
    <div class="grid">
      ${
        myLessons.length === 0
          ? `<div class="empty-state">لا توجد حصص مسجلة لك حالياً.</div>`
          : myLessons
              .map((l) => {
                const att = getAttendanceStatus(l.id, student.id);
                return `
                <div class="card" style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:12px;">
                  <div>
                    <div class="btn-row" style="margin-bottom:6px;">
                      <span class="badge ${l.platform === 'zoom' ? 'badge-primary' : 'badge-teal'}">${l.platform === 'zoom' ? 'Zoom' : 'Google Meet'}</span>
                      ${att ? `<span class="badge ${att === 'present' ? 'badge-success' : att === 'absent' ? 'badge-danger' : 'badge-warning'}">${att === 'present' ? 'حضرت' : att === 'absent' ? 'غائب' : 'معتذر'}</span>` : ''}
                    </div>
                    <strong>${esc(l.title)}</strong>
                    <div class="muted" style="font-size:0.86rem;">🕒 ${esc(formatDateTimeInCountry(l.startsAt, student.country))} • ${esc(formatCountdown(l.startsAt))}</div>
                  </div>
                  <a class="btn btn-primary" href="${esc(l.meetingUrl)}" target="_blank" rel="noopener">دخول الحصة</a>
                </div>
              `;
              })
              .join('')
      }
    </div>
  `;
}

function renderStudentHomework() {
  const student = getActiveStudent();
  if (!student) return '';
  const myLessons = state.lessons.filter((l) => isLessonForStudent(l, student) && (l.homeworkPrompt || l.materialUrl));

  return `
    <div class="page-header">
      <div>
        <h2 class="page-title">واجباتي ومذكرات الشرح</h2>
        <p class="page-subtitle">حمّل ملفات الحصص وأرسل إجابات الواجبات ليصححها المعلم.</p>
      </div>
    </div>
    <div class="grid">
      ${
        myLessons.length === 0
          ? `<div class="empty-state">لا توجد واجبات أو مذكرات متاحة حالياً.</div>`
          : myLessons
              .map((l) => {
                const existing = state.submissions.find((s) => s.lessonId === l.id && s.studentId === student.id);
                return `
                <div class="card">
                  <h3 style="margin:0 0 6px;">${esc(l.title)}</h3>
                  <p style="margin:0 0 10px;">${esc(l.homeworkPrompt || 'مراجعة ملف الشرح')}</p>
                  <div class="btn-row" style="margin-bottom:10px;">
                    ${l.materialUrl ? `<a class="btn btn-sm btn-outline" href="${esc(l.materialUrl)}" target="_blank" rel="noopener">📎 فتح المذكرة</a>` : ''}
                    <button class="btn btn-sm btn-primary" data-submit-hw="${esc(l.id)}">${existing ? '✏️ تعديل التسليم' : '📤 إرسال حل الواجب'}</button>
                  </div>
                  ${
                    existing
                      ? `<div style="background:var(--surface-alt); padding:10px; border-radius:8px; font-size:0.88rem;">
                          <div><strong>حلك المرسل:</strong> ${esc(existing.answerText)}</div>
                          ${existing.score ? `<div style="margin-top:4px; color:var(--success);"><strong>الدرجة:</strong> ${esc(existing.score)} — ${esc(existing.teacherFeedback)}</div>` : `<div class="muted" style="margin-top:4px;">بانتظار مراجعة المعلم</div>`}
                        </div>`
                      : ''
                  }
                </div>
              `;
              })
              .join('')
      }
    </div>
  `;
}

function renderStudentQuizzes() {
  const student = getActiveStudent();
  if (!student) return '';

  if (activeQuizRunner) {
    const quiz = state.quizzes.find((q) => q.id === activeQuizRunner.quizId);
    if (quiz) {
      return renderInteractiveQuizPlayer(quiz, student);
    }
  }

  const visibleQuizzes = state.quizzes.filter(
    (q) => q.isPublished && (!q.targetStudentId || q.targetStudentId === student.id)
  );

  return `
    <div class="page-header">
      <div>
        <h2 class="page-title">اختباراتي التفاعلية ✨</h2>
        <p class="page-subtitle">اختبارات قصيرة مولدة بالذكاء الاصطناعي وتصحح تلقائياً مع شرح الأخطاء.</p>
      </div>
    </div>
    <div class="grid grid-2">
      ${
        visibleQuizzes.length === 0
          ? `<div class="empty-state">لا توجد اختبارات منشورة لك حالياً.</div>`
          : visibleQuizzes
              .map((q) => {
                const lastAttempt = [...state.quizAttempts]
                  .reverse()
                  .find((a) => a.quizId === q.id && a.studentId === student.id);
                return `
                <div class="card">
                  <div class="badge badge-primary">${esc(q.subject)} • ${q.questions.length} أسئلة</div>
                  <h3 style="margin:10px 0 4px;">${esc(q.title)}</h3>
                  <div class="muted" style="font-size:0.85rem;">${q.targetStudentId ? '🎯 اختبار مخصص لمستواك' : 'اختبار عام'}</div>
                  ${
                    lastAttempt
                      ? `<div class="badge badge-success" style="margin-top:8px;">آخر نتيجة: ${lastAttempt.score} / ${lastAttempt.totalQuestions}</div>`
                      : ''
                  }
                  <div style="margin-top:12px;">
                    <button class="btn btn-primary" data-start-quiz="${esc(q.id)}">${lastAttempt ? '🔁 إعادة المحاولة' : '🚀 ابدأ الاختبار'}</button>
                  </div>
                </div>
              `;
              })
              .join('')
      }
    </div>
  `;
}

function renderInteractiveQuizPlayer(quiz, student) {
  const result = activeQuizRunner.submittedResult;
  return `
    <div class="page-header">
      <div>
        <h2 class="page-title">${esc(quiz.title)}</h2>
        <p class="page-subtitle">${esc(student.fullName)} • اختر الإجابة الصحيحة لكل سؤال</p>
      </div>
      <button class="btn btn-outline" id="exitQuizBtn">↩️ العودة للاختبارات</button>
    </div>

    ${
      result
        ? `<div class="card card-hero" style="margin-bottom:16px;">
            <h3 style="margin:0;">نتيجتك: ${result.score} من ${result.totalQuestions} 🎉</h3>
            <p style="margin:6px 0 0;">${result.weakTopics.length ? `نقاط ننصح بمراجعتها: ${esc(result.weakTopics.join('، '))}` : 'أحسنت! أجبت عن جميع الأسئلة بشكل صحيح.'}</p>
          </div>`
        : ''
    }

    <div class="card">
      ${quiz.questions
        .map((q, qIdx) => {
          const chosen = activeQuizRunner.answers[qIdx];
          return `
          <div class="quiz-question-card">
            <strong>${qIdx + 1}. ${esc(q.question)}</strong>
            ${q.options
              .map((opt, optIdx) => {
                let cls = 'quiz-option';
                if (result) {
                  if (optIdx === Number(q.correctIndex)) cls += ' correct';
                  else if (Number(chosen) === optIdx) cls += ' wrong';
                } else if (Number(chosen) === optIdx) {
                  cls += ' selected';
                }
                return `
                <div class="${cls}" ${!result ? `data-pick-opt="${qIdx}|${optIdx}"` : ''}>
                  <span>${['أ', 'ب', 'ج', 'د'][optIdx] || optIdx + 1})</span>
                  <span>${esc(opt)}</span>
                </div>
              `;
              })
              .join('')}
            ${
              result && q.explanation
                ? `<div class="muted" style="margin-top:8px; font-size:0.85rem;">💡 <strong>التوضيح:</strong> ${esc(q.explanation)}</div>`
                : ''
            }
          </div>
        `;
        })
        .join('')}

      ${
        !result
          ? `<button class="btn btn-primary btn-full" id="submitQuizBtn">✅ تسليم الاختبار وعرض النتيجة</button>`
          : ''
      }
    </div>
  `;
}

// ==========================================
// النوافذ المنبثقة (إضافة طالب / حصة / معاينة كويز)
// ==========================================
function openAddStudentModal() {
  openModal(
    'إضافة طالب جديد',
    `
    <form id="addStudentForm" class="form-grid">
      <div class="form-row-2">
        <div class="field">
          <label for="stName">اسم الطالب</label>
          <input id="stName" class="input" required placeholder="مثال: عمر محمود" />
        </div>
        <div class="field">
          <label for="stCountry">الدولة (يضبط التوقيت تلقائياً)</label>
          <select id="stCountry" class="select">
            <option value="EG">🇪🇬 مصر</option>
            <option value="SA">🇸🇦 السعودية</option>
            <option value="QA">🇶🇦 قطر</option>
          </select>
        </div>
      </div>
      <div class="form-row-2">
        <div class="field">
          <label for="stGrade">الصف الدراسي</label>
          <input id="stGrade" class="input" required placeholder="مثال: الأول الثانوي" />
        </div>
        <div class="field">
          <label for="stWa">رقم الواتساب (مع كود الدولة)</label>
          <input id="stWa" class="input" placeholder="2010xxxxxxxx / 9665xxxxxxxx" />
        </div>
      </div>
      <div class="form-row-2">
        <div class="field">
          <label for="stType">نوع الدراسة</label>
          <select id="stType" class="select">
            <option value="individual">فردي (1-to-1)</option>
            <option value="group">مجموعة</option>
          </select>
        </div>
        <div class="field">
          <label for="stGroup">اسم المجموعة (إن وجدت)</label>
          <input id="stGroup" class="input" placeholder="مثال: مجموعة التميز" />
        </div>
      </div>
      <div class="form-row-2">
        <div class="field">
          <label for="stSessions">عدد الحصص في الباقة</label>
          <input id="stSessions" class="input" type="number" min="1" value="8" />
        </div>
        <div class="field">
          <label for="stPay">حالة الدفع</label>
          <select id="stPay" class="select">
            <option value="paid">مدفوع</option>
            <option value="pending">بانتظار السداد</option>
          </select>
        </div>
      </div>
      <button type="submit" class="btn btn-primary">حفظ الطالب</button>
    </form>
  `,
    (body) => {
      body.querySelector('#addStudentForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        const total = Math.max(1, Number(body.querySelector('#stSessions').value) || 8);
        const draft = {
          id: uid('stu'),
          fullName: body.querySelector('#stName').value.trim(),
          country: body.querySelector('#stCountry').value,
          grade: body.querySelector('#stGrade').value.trim(),
          whatsapp: body.querySelector('#stWa').value.trim(),
          studyType: body.querySelector('#stType').value,
          groupName: body.querySelector('#stGroup').value.trim(),
          remainingSessions: total,
          totalSessions: total,
          paymentStatus: body.querySelector('#stPay').value,
          weakTopics: []
        };

        try {
          if (isTeacherCloudActive()) {
            const created = await withTeacherAuthRetry((u, k, s) => cloudCreateStudent(u, k, s, draft));
            state.students.unshift(created);
          } else {
            state.students.push(draft);
          }
          closeModal();
          showToast('تمت إضافة الطالب بنجاح', 'success');
          persistAndRender();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    }
  );
}

function openAddLessonModal() {
  const defaultLocal = utcIsoToLocalInput(new Date(Date.now() + 2 * 3600 * 1000).toISOString(), state.settings.teacherCountry);
  const groups = [...new Set(state.students.map((s) => s.groupName).filter(Boolean))];

  openModal(
    'جدولة حصة جديدة (Zoom / Google Meet)',
    `
    <form id="addLessonForm" class="form-grid">
      <div class="field">
        <label for="lsTitle">عنوان الدرس</label>
        <input id="lsTitle" class="input" required placeholder="مثال: شرح Grammar الوحدة الثالثة وحل تدريبات" />
      </div>
      <div class="form-row-2">
        <div class="field">
          <label for="lsPlatform">منصة الحصة</label>
          <select id="lsPlatform" class="select">
            <option value="meet">📹 Google Meet</option>
            <option value="zoom">🎥 Zoom</option>
          </select>
        </div>
        <div class="field">
          <label for="lsDuration">المدة (بالدقائق)</label>
          <input id="lsDuration" class="input" type="number" min="15" value="60" />
        </div>
      </div>
      <div class="field">
        <label for="lsUrl">رابط الاجتماع (Zoom أو Google Meet)</label>
        <input id="lsUrl" class="input" type="url" required value="${esc(state.settings.defaultMeetUrl)}" />
      </div>
      <div class="form-row-2">
        <div class="field">
          <label for="lsWhen">الموعد بتوقيتك (${getCountryInfo(state.settings.teacherCountry).name})</label>
          <input id="lsWhen" class="input" type="datetime-local" required value="${esc(defaultLocal)}" />
        </div>
        <div class="field">
          <label for="lsTargetType">موجهة إلى</label>
          <select id="lsTargetType" class="select">
            <option value="student">طالب محدد</option>
            <option value="group">مجموعة</option>
            <option value="all">جميع الطلاب</option>
          </select>
        </div>
      </div>
      <div class="field" id="lsStudentWrap">
        <label for="lsStudent">اختر الطالب</label>
        <select id="lsStudent" class="select">
          ${state.students.map((s) => `<option value="${esc(s.id)}">${getCountryInfo(s.country).flag} ${esc(s.fullName)}</option>`).join('')}
        </select>
      </div>
      <div class="field" id="lsGroupWrap" hidden>
        <label for="lsGroup">اسم المجموعة</label>
        <input id="lsGroup" class="input" list="groupSuggestions" placeholder="أدخل اسم المجموعة" />
        <datalist id="groupSuggestions">
          ${groups.map((g) => `<option value="${esc(g)}"></option>`).join('')}
        </datalist>
      </div>

      <div class="tz-preview-box" id="lsTzPreview"></div>

      <div class="field">
        <label for="lsMaterial">رابط ملف الشرح / Drive (اختياري)</label>
        <input id="lsMaterial" class="input" type="url" placeholder="https://drive.google.com/..." />
      </div>
      <div class="field">
        <label for="lsHw">الواجب المطلوب (اختياري)</label>
        <textarea id="lsHw" class="textarea" placeholder="مثال: حل تمارين صفحة 12..."></textarea>
      </div>
      <button type="submit" class="btn btn-primary">💾 حفظ ونشر الحصة</button>
    </form>
  `,
    (body) => {
      const platformSel = body.querySelector('#lsPlatform');
      const urlInput = body.querySelector('#lsUrl');
      const whenInput = body.querySelector('#lsWhen');
      const preview = body.querySelector('#lsTzPreview');
      const targetSel = body.querySelector('#lsTargetType');

      function refreshTzPreview() {
        const utcIso = localInputToUtcIso(whenInput.value, state.settings.teacherCountry);
        preview.innerHTML = `
          <strong>معاينة الموعد عند طلابك:</strong>
          <span>🇪🇬 مصر: ${esc(formatDateTimeInCountry(utcIso, 'EG'))}</span>
          <span>🇸🇦 السعودية: ${esc(formatDateTimeInCountry(utcIso, 'SA'))}</span>
          <span>🇶🇦 قطر: ${esc(formatDateTimeInCountry(utcIso, 'QA'))}</span>
        `;
      }
      refreshTzPreview();

      whenInput.addEventListener('input', refreshTzPreview);
      platformSel.addEventListener('change', () => {
        urlInput.value =
          platformSel.value === 'zoom' ? state.settings.defaultZoomUrl : state.settings.defaultMeetUrl;
      });
      targetSel.addEventListener('change', () => {
        body.querySelector('#lsStudentWrap').hidden = targetSel.value !== 'student';
        body.querySelector('#lsGroupWrap').hidden = targetSel.value !== 'group';
      });

      body.querySelector('#addLessonForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        const startsAt = localInputToUtcIso(whenInput.value, state.settings.teacherCountry);
        const draft = {
          id: uid('les'),
          title: body.querySelector('#lsTitle').value.trim(),
          subject: state.settings.subjectDefault,
          startsAt,
          durationMinutes: Number(body.querySelector('#lsDuration').value) || 60,
          platform: platformSel.value,
          meetingUrl: urlInput.value.trim(),
          targetType: targetSel.value,
          studentId: targetSel.value === 'student' ? body.querySelector('#lsStudent').value : '',
          groupName: targetSel.value === 'group' ? body.querySelector('#lsGroup').value.trim() : '',
          materialUrl: body.querySelector('#lsMaterial').value.trim(),
          homeworkPrompt: body.querySelector('#lsHw').value.trim(),
          status: 'scheduled'
        };

        try {
          if (isTeacherCloudActive()) {
            const created = await withTeacherAuthRetry((u, k, s) => cloudCreateLesson(u, k, s, draft));
            state.lessons.unshift(created);
          } else {
            state.lessons.push(draft);
          }
          closeModal();
          showToast('تمت جدولة الحصة بنجاح', 'success');
          persistAndRender();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });
    }
  );
}

function openQuizPreviewModal(quizId) {
  const quiz = state.quizzes.find((q) => q.id === quizId);
  if (!quiz) return;
  openModal(
    `معاينة: ${quiz.title}`,
    `
    <div>
      ${quiz.questions
        .map(
          (q, idx) => `
          <div class="quiz-question-card">
            <strong>${idx + 1}. ${esc(q.question)}</strong>
            <ul style="margin:6px 0; padding-right:20px;">
              ${q.options
                .map(
                  (opt, oIdx) =>
                    `<li style="${oIdx === Number(q.correctIndex) ? 'color:var(--success); font-weight:700;' : ''}">${esc(opt)} ${oIdx === Number(q.correctIndex) ? '✓' : ''}</li>`
                )
                .join('')}
            </ul>
            ${q.explanation ? `<div class="muted" style="font-size:0.84rem;">💡 ${esc(q.explanation)}</div>` : ''}
          </div>
        `
        )
        .join('')}
    </div>
  `
  );
}

// ==========================================
// ربط الأحداث
// ==========================================
function bindCloudAuthEvents() {
  document.getElementById('tabStudentAuth')?.addEventListener('click', () => {
    authPortalTab = 'student';
    render();
  });
  document.getElementById('tabTeacherAuth')?.addEventListener('click', () => {
    authPortalTab = 'teacher';
    render();
  });

  document.getElementById('studentCloudLoginForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = document.getElementById('stLoginSubmitBtn');
    const code = document.getElementById('stLoginCode').value.trim().toUpperCase();
    const pin = document.getElementById('stLoginPin').value.trim();
    const { url, key } = getSupabaseCreds();

    btn.disabled = true;
    btn.textContent = '⏳ جاري التحقق...';
    try {
      const portal = await fetchStudentCloudPortal(url, key, code, pin);
      cloudSession = { mode: 'student', code, pin, student: portal.student, teacher: portal.teacher };
      saveCloudSession(cloudSession);
      currentRole = 'student';
      currentTab = 'dashboard';
      await refreshCloudState();
      showToast(`أهلاً بك يا ${portal.student.fullName}`, 'success');
    } catch (err) {
      showToast(err.message || 'تأكد من الكود والرقم السري', 'error');
      btn.disabled = false;
      btn.textContent = '🚀 دخول إلى حصتي';
    }
  });

  document.getElementById('teacherCloudLoginForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = document.getElementById('tcSignInBtn');
    const email = document.getElementById('tcEmail').value.trim();
    const password = document.getElementById('tcPassword').value;
    const { url, key } = getSupabaseCreds();

    btn.disabled = true;
    btn.textContent = '⏳ جاري الدخول...';
    try {
      const auth = await teacherSignIn(url, key, email, password);
      cloudSession = {
        mode: 'teacher',
        accessToken: auth.access_token,
        refreshToken: auth.refresh_token,
        userId: auth.user.id,
        email: auth.user.email
      };
      saveCloudSession(cloudSession);
      currentRole = 'teacher';
      currentTab = 'dashboard';
      await refreshCloudState();
      showToast('تم تسجيل دخول المعلم بنجاح', 'success');
    } catch (err) {
      showToast(err.message || 'فشل تسجيل الدخول', 'error');
      btn.disabled = false;
      btn.textContent = 'تسجيل الدخول';
    }
  });

  document.getElementById('tcSignUpBtn')?.addEventListener('click', async () => {
    const email = document.getElementById('tcEmail').value.trim();
    const password = document.getElementById('tcPassword').value;
    if (!email || password.length < 6) {
      showToast('أدخل بريداً إلكترونياً وكلمة مرور من 6 أحرف على الأقل', 'error');
      return;
    }
    const { url, key } = getSupabaseCreds();
    try {
      const res = await teacherSignUp(url, key, email, password);
      if (res.access_token) {
        cloudSession = {
          mode: 'teacher',
          accessToken: res.access_token,
          refreshToken: res.refresh_token,
          userId: res.user.id,
          email: res.user.email
        };
        saveCloudSession(cloudSession);
        currentRole = 'teacher';
        await refreshCloudState();
        showToast('تم إنشاء حساب المعلم والدخول بنجاح!', 'success');
      } else {
        showToast('تم إنشاء الحساب! افتح بريدك الإلكتروني واضغط رابط التأكيد ثم سجل الدخول.', 'success');
      }
    } catch (err) {
      showToast(err.message || 'تعذر إنشاء الحساب', 'error');
    }
  });
}

function bindViewEvents() {
  document.getElementById('quickAddLessonBtn')?.addEventListener('click', openAddLessonModal);
  document.getElementById('openAddLessonBtn')?.addEventListener('click', openAddLessonModal);
  document.getElementById('openAddStudentBtn')?.addEventListener('click', openAddStudentModal);
  document.getElementById('quickGoQuizBtn')?.addEventListener('click', () => {
    currentTab = 'quizzes';
    render();
  });

  // إرسال بيانات دخول الطالب عبر واتساب
  document.querySelectorAll('[data-send-access]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const stu = getStudentById(btn.dataset.sendAccess);
      if (!stu) return;
      const loginLink = `${window.location.origin}/?code=${encodeURIComponent(stu.accessCode)}`;
      const msg = `مرحباً ${stu.fullName}، رابط بوابة الحصص والاختبارات الخاصة بك:\n${loginLink}\nكود الطالب: ${stu.accessCode}\nالرقم السري (PIN): ${stu.pinCode}`;
      const wa = buildWhatsAppUrl(stu.whatsapp, msg);
      if (wa) {
        window.open(wa, '_blank', 'noopener');
      } else {
        navigator.clipboard?.writeText(msg);
        showToast('تم نسخ رابط وكود دخول الطالب');
      }
    });
  });

  // تذكير واتساب للحصة بتوقيت الطالب
  document.querySelectorAll('[data-remind-lesson]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const lesson = state.lessons.find((l) => l.id === btn.dataset.remindLesson);
      if (!lesson) return;
      const audience = getAudienceStudents(lesson);
      const first = audience[0];
      const targetCountry = first?.country || state.settings.teacherCountry;
      const localStr = formatDateTimeInCountry(lesson.startsAt, targetCountry);
      const msg = `مرحباً ${first ? first.fullName : ''}، تذكير بحصة "${lesson.title}" بتوقيت ${getCountryInfo(targetCountry).name}: ${localStr}\nرابط الدخول: ${lesson.meetingUrl}`;
      const url = buildWhatsAppUrl(first?.whatsapp || '', msg);
      if (url) {
        window.open(url, '_blank', 'noopener');
      } else {
        navigator.clipboard?.writeText(msg);
        showToast('تم نسخ رسالة التذكير');
      }
    });
  });

  // تسجيل الحضور مع خصم حصة واحدة
  document.querySelectorAll('[data-att]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const [lessonId, studentId, newStatus] = btn.dataset.att.split('|');
      const existing = state.attendance.find((a) => a.lessonId === lessonId && a.studentId === studentId);
      const stu = getStudentById(studentId);
      const prevStatus = existing?.status || '';

      let newRemaining = stu?.remainingSessions ?? 0;
      if (stu) {
        if (prevStatus !== 'present' && newStatus === 'present') {
          newRemaining = Math.max(0, stu.remainingSessions - 1);
        } else if (prevStatus === 'present' && newStatus !== 'present') {
          newRemaining = stu.remainingSessions + 1;
        }
      }

      try {
        if (isTeacherCloudActive()) {
          await withTeacherAuthRetry((u, k, s) => cloudUpsertAttendance(u, k, s, lessonId, studentId, newStatus));
          if (stu && newRemaining !== stu.remainingSessions) {
            await withTeacherAuthRetry((u, k, s) =>
              cloudUpdateStudent(u, k, s, studentId, { remainingSessions: newRemaining })
            );
          }
        }
        if (stu) stu.remainingSessions = newRemaining;
        if (existing) {
          existing.status = newStatus;
          existing.recordedAt = new Date().toISOString();
        } else {
          state.attendance.push({
            lessonId,
            studentId,
            status: newStatus,
            recordedAt: new Date().toISOString()
          });
        }
        showToast('تم تحديث الحضور ورصيد الحصص', 'success');
        persistAndRender();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  });

  document.querySelectorAll('[data-renew-student]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const stu = getStudentById(btn.dataset.renewStudent);
      if (!stu) return;
      const nextRem = stu.remainingSessions + 8;
      const nextTot = Math.max(stu.totalSessions, nextRem);
      try {
        if (isTeacherCloudActive()) {
          await withTeacherAuthRetry((u, k, s) =>
            cloudUpdateStudent(u, k, s, stu.id, {
              remainingSessions: nextRem,
              totalSessions: nextTot,
              paymentStatus: 'paid'
            })
          );
        }
        stu.remainingSessions = nextRem;
        stu.totalSessions = nextTot;
        stu.paymentStatus = 'paid';
        showToast(`تم تجديد باقة ${stu.fullName}`, 'success');
        persistAndRender();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  });

  document.querySelectorAll('[data-session-delta]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const [id, delta] = btn.dataset.sessionDelta.split('|');
      const stu = getStudentById(id);
      if (!stu) return;
      const nextRem = Math.max(0, stu.remainingSessions + Number(delta));
      try {
        if (isTeacherCloudActive()) {
          await withTeacherAuthRetry((u, k, s) =>
            cloudUpdateStudent(u, k, s, stu.id, { remainingSessions: nextRem })
          );
        }
        stu.remainingSessions = nextRem;
        persistAndRender();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  });

  document.querySelectorAll('[data-toggle-pay]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const stu = getStudentById(btn.dataset.togglePay);
      if (!stu) return;
      const nextPay = stu.paymentStatus === 'paid' ? 'pending' : 'paid';
      try {
        if (isTeacherCloudActive()) {
          await withTeacherAuthRetry((u, k, s) =>
            cloudUpdateStudent(u, k, s, stu.id, { paymentStatus: nextPay })
          );
        }
        stu.paymentStatus = nextPay;
        persistAndRender();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  });

  document.querySelectorAll('[data-delete-student]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.deleteStudent;
      try {
        if (isTeacherCloudActive()) {
          await withTeacherAuthRetry((u, k, s) => cloudDeleteStudent(u, k, s, id));
        }
        state.students = state.students.filter((s) => s.id !== id);
        showToast('تم حذف الطالب');
        persistAndRender();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  });

  document.querySelectorAll('[data-delete-lesson]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.deleteLesson;
      try {
        if (isTeacherCloudActive()) {
          await withTeacherAuthRetry((u, k, s) => cloudDeleteLesson(u, k, s, id));
        }
        state.lessons = state.lessons.filter((l) => l.id !== id);
        showToast('تم حذف الحصة');
        persistAndRender();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  });

  document.querySelectorAll('[data-ai-quiz-student]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const stu = getStudentById(btn.dataset.aiQuizStudent);
      currentTab = 'quizzes';
      render();
      if (stu) {
        const sel = document.getElementById('qzStudent');
        const cur = document.getElementById('qzCurriculum');
        const grd = document.getElementById('qzGrade');
        const top = document.getElementById('qzTopic');
        if (sel) sel.value = stu.id;
        if (cur) cur.value = stu.country;
        if (grd) grd.value = stu.grade;
        if (top && stu.weakTopics?.length) top.value = stu.weakTopics.join('، ');
      }
    });
  });

  // تصحيح الواجب (المعلم)
  document.querySelectorAll('[data-grade-sub]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const sub = state.submissions.find((s) => s.id === btn.dataset.gradeSub);
      if (!sub) return;
      openModal(
        'تصحيح الواجب',
        `
        <form id="gradeSubForm" class="form-grid">
          <div class="field">
            <label for="grScore">الدرجة (مثال: 10/10)</label>
            <input id="grScore" class="input" required value="${esc(sub.score)}" />
          </div>
          <div class="field">
            <label for="grFeedback">ملاحظة للطالب</label>
            <textarea id="grFeedback" class="textarea">${esc(sub.teacherFeedback)}</textarea>
          </div>
          <button type="submit" class="btn btn-primary">حفظ التقييم</button>
        </form>
      `,
        (body) => {
          body.querySelector('#gradeSubForm').addEventListener('submit', async (e) => {
            e.preventDefault();
            const score = body.querySelector('#grScore').value.trim();
            const feedback = body.querySelector('#grFeedback').value.trim();
            try {
              if (isTeacherCloudActive()) {
                await withTeacherAuthRetry((u, k, s) => cloudGradeSubmission(u, k, s, sub.id, score, feedback));
              }
              sub.score = score;
              sub.teacherFeedback = feedback;
              closeModal();
              showToast('تم حفظ تقييم الواجب', 'success');
              persistAndRender();
            } catch (err) {
              showToast(err.message, 'error');
            }
          });
        }
      );
    });
  });

  // إرسال الواجب (الطالب)
  document.querySelectorAll('[data-submit-hw]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const lessonId = btn.dataset.submitHw;
      const stu = getActiveStudent();
      if (!stu) return;
      const existing = state.submissions.find((s) => s.lessonId === lessonId && s.studentId === stu.id);
      openModal(
        'إرسال حل الواجب',
        `
        <form id="submitHwForm" class="form-grid">
          <div class="field">
            <label for="hwText">الإجابة أو ملخص الحل</label>
            <textarea id="hwText" class="textarea" required>${esc(existing?.answerText || '')}</textarea>
          </div>
          <div class="field">
            <label for="hwUrl">رابط صورة الحل أو ملف Google Drive (اختياري)</label>
            <input id="hwUrl" class="input" type="url" value="${esc(existing?.attachmentUrl || '')}" />
          </div>
          <button type="submit" class="btn btn-primary">إرسال للمعلم</button>
        </form>
      `,
        (body) => {
          body.querySelector('#submitHwForm').addEventListener('submit', async (e) => {
            e.preventDefault();
            const answerText = body.querySelector('#hwText').value.trim();
            const attachmentUrl = body.querySelector('#hwUrl').value.trim();
            try {
              if (isStudentCloudActive()) {
                const { url, key } = getSupabaseCreds();
                const saved = await cloudStudentSubmitHomework(
                  url,
                  key,
                  cloudSession.code,
                  cloudSession.pin,
                  lessonId,
                  answerText,
                  attachmentUrl
                );
                if (existing) {
                  Object.assign(existing, saved);
                } else {
                  state.submissions.push(saved);
                }
              } else if (existing) {
                existing.answerText = answerText;
                existing.attachmentUrl = attachmentUrl;
                existing.submittedAt = new Date().toISOString();
              } else {
                state.submissions.push({
                  id: uid('sub'),
                  lessonId,
                  studentId: stu.id,
                  answerText,
                  attachmentUrl,
                  teacherFeedback: '',
                  score: '',
                  submittedAt: new Date().toISOString()
                });
              }
              closeModal();
              showToast('تم إرسال الواجب بنجاح', 'success');
              persistAndRender();
            } catch (err) {
              showToast(err.message, 'error');
            }
          });
        }
      );
    });
  });

  // نموذج توليد كويز Gemini
  document.getElementById('geminiQuizForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = document.getElementById('generateQuizBtn');
    const subject = document.getElementById('qzSubject').value.trim();
    const curriculum = document.getElementById('qzCurriculum').value;
    const grade = document.getElementById('qzGrade').value.trim();
    const studentId = document.getElementById('qzStudent').value;
    const topic = document.getElementById('qzTopic').value.trim();
    const difficulty = document.getElementById('qzDifficulty').value;
    const count = Number(document.getElementById('qzCount').value) || 5;
    const targetStudent = studentId ? getStudentById(studentId) : null;

    btn.disabled = true;
    btn.textContent = '⏳ جاري التوليد عبر Gemini...';

    try {
      let generated;
      try {
        generated = await generateQuizWithGemini(
          {
            subject,
            curriculum,
            grade,
            topic,
            difficulty,
            count,
            weakTopics: targetStudent?.weakTopics || [],
            model: state.settings.geminiModel
          },
          state.settings.localGeminiApiKey
        );
      } catch (err) {
        if (err.code === 'MISSING_API_KEY') {
          generated = buildDemoFallbackQuiz({
            subject,
            curriculum,
            grade,
            topic,
            difficulty,
            count,
            targetStudent
          });
          showToast('تم إنشاء معاينة تجريبية. أضف مفتاح Gemini API للتوليد الحقيقي.');
        } else {
          throw err;
        }
      }

      const draftQuiz = {
        id: uid('quiz'),
        title: generated.title || `كويز ${topic}`,
        subject,
        curriculum,
        grade,
        difficulty,
        targetStudentId: studentId || '',
        isPublished: false,
        generatedByAi: !generated.isDemoFallback,
        createdAt: new Date().toISOString(),
        questions: generated.questions.map((q) => ({ ...q, id: q.id || uid('q') }))
      };

      if (isTeacherCloudActive()) {
        const created = await withTeacherAuthRetry((u, k, s) => cloudCreateQuiz(u, k, s, draftQuiz));
        state.quizzes.unshift(created);
      } else {
        state.quizzes.unshift(draftQuiz);
      }

      showToast('تم إنشاء الكويز! راجعه ثم اضغط "نشر للطلاب".', 'success');
      persistAndRender();
    } catch (err) {
      showToast(err.message || 'تعذر توليد الكويز', 'error');
      btn.disabled = false;
      btn.textContent = '✨ توليد الكويز الآن';
    }
  });

  document.querySelectorAll('[data-preview-quiz]').forEach((btn) => {
    btn.addEventListener('click', () => openQuizPreviewModal(btn.dataset.previewQuiz));
  });

  document.querySelectorAll('[data-toggle-publish]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const q = state.quizzes.find((item) => item.id === btn.dataset.togglePublish);
      if (!q) return;
      const nextPub = !q.isPublished;
      try {
        if (isTeacherCloudActive()) {
          await withTeacherAuthRetry((u, k, s) => cloudToggleQuizPublish(u, k, s, q.id, nextPub));
        }
        q.isPublished = nextPub;
        showToast(q.isPublished ? 'تم نشر الكويز للطلاب' : 'تم تحويل الكويز إلى مسودة', 'success');
        persistAndRender();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  });

  document.querySelectorAll('[data-delete-quiz]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.deleteQuiz;
      try {
        if (isTeacherCloudActive()) {
          await withTeacherAuthRetry((u, k, s) => cloudDeleteQuiz(u, k, s, id));
        }
        state.quizzes = state.quizzes.filter((q) => q.id !== id);
        persistAndRender();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  });

  // مشغل الكويز للطالب
  document.querySelectorAll('[data-start-quiz]').forEach((btn) => {
    btn.addEventListener('click', () => {
      activeQuizRunner = {
        quizId: btn.dataset.startQuiz,
        answers: {},
        submittedResult: null
      };
      render();
    });
  });

  document.getElementById('exitQuizBtn')?.addEventListener('click', () => {
    activeQuizRunner = null;
    render();
  });

  document.querySelectorAll('[data-pick-opt]').forEach((el) => {
    el.addEventListener('click', () => {
      const [qIdx, optIdx] = el.dataset.pickOpt.split('|').map(Number);
      if (!activeQuizRunner || activeQuizRunner.submittedResult) return;
      activeQuizRunner.answers[qIdx] = optIdx;
      render();
    });
  });

  document.getElementById('submitQuizBtn')?.addEventListener('click', async () => {
    const stu = getActiveStudent();
    const quiz = state.quizzes.find((q) => q.id === activeQuizRunner?.quizId);
    if (!stu || !quiz) return;

    try {
      let attemptResult;
      if (isStudentCloudActive()) {
        const { url, key } = getSupabaseCreds();
        const attempt = await cloudStudentSubmitQuiz(
          url,
          key,
          cloudSession.code,
          cloudSession.pin,
          quiz.id,
          activeQuizRunner.answers
        );
        attemptResult = {
          score: attempt.score,
          totalQuestions: attempt.totalQuestions,
          weakTopics: attempt.weakTopics
        };
        state.quizAttempts.unshift(attempt);
      } else {
        attemptResult = gradeQuizAttempt(quiz, activeQuizRunner.answers);
        state.quizAttempts.push({
          id: uid('att'),
          quizId: quiz.id,
          studentId: stu.id,
          answers: { ...activeQuizRunner.answers },
          ...attemptResult,
          completedAt: new Date().toISOString()
        });
        if (attemptResult.weakTopics.length > 0) {
          const merged = new Set([...(stu.weakTopics || []), ...attemptResult.weakTopics]);
          stu.weakTopics = Array.from(merged).slice(-5);
        }
        saveState(state);
      }

      activeQuizRunner.submittedResult = attemptResult;
      showToast(`حصلت على ${attemptResult.score} من ${attemptResult.totalQuestions}`, 'success');
      render();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  // الإعدادات
  document.getElementById('settingsForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const sbUrlInput = document.getElementById('setSbUrl');
    const sbKeyInput = document.getElementById('setSbKey');
    state.settings = {
      ...state.settings,
      teacherName: document.getElementById('setTeacherName').value.trim(),
      teacherWhatsapp: document.getElementById('setTeacherWa').value.trim(),
      subjectDefault: document.getElementById('setSubject').value.trim(),
      teacherCountry: document.getElementById('setCountry').value,
      defaultMeetUrl: document.getElementById('setMeetUrl').value.trim(),
      defaultZoomUrl: document.getElementById('setZoomUrl').value.trim(),
      geminiModel: document.getElementById('setGeminiModel').value,
      localGeminiApiKey: document.getElementById('setGeminiKey').value.trim(),
      supabaseUrl: sbUrlInput ? sbUrlInput.value.trim() : state.settings.supabaseUrl,
      supabaseAnonKey: sbKeyInput ? sbKeyInput.value.trim() : state.settings.supabaseAnonKey
    };
    saveState(state);

    try {
      if (isTeacherCloudActive()) {
        await withTeacherAuthRetry((u, k, s) => cloudSaveProfile(u, k, s, state.settings));
      }
      showToast('تم حفظ الإعدادات بنجاح', 'success');
      render();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  document.getElementById('testSbBtn')?.addEventListener('click', async () => {
    const url = document.getElementById('setSbUrl').value.trim();
    const key = document.getElementById('setSbKey').value.trim();
    try {
      await testSupabaseConnection(url, key);
      showToast('تم الاتصال بـ Supabase بنجاح!', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  document.getElementById('exportJsonBtn')?.addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `teacher-hub-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  });

  document.getElementById('resetDemoBtn')?.addEventListener('click', () => {
    state = resetToDemoData();
    selectedStudentId = state.students[0]?.id || '';
    showToast('تمت استعادة البيانات التجريبية', 'success');
    render();
  });
}

function render() {
  renderNavigation();
  updateClockAndBadges();

  const main = document.getElementById('mainContent');
  const { isConfigured } = getSupabaseCreds();

  if (isConfigured && !cloudSession) {
    main.innerHTML = renderCloudAuthScreen();
    bindCloudAuthEvents();
    return;
  }

  if (isCloudLoading) {
    main.innerHTML = `<div class="card empty-state">⏳ جاري مزامنة بياناتك مع Supabase...</div>`;
    return;
  }

  if (currentRole === 'teacher' && !isStudentCloudActive()) {
    const views = {
      dashboard: renderTeacherDashboard,
      lessons: renderTeacherLessons,
      students: renderTeacherStudents,
      homework: renderTeacherHomework,
      quizzes: renderTeacherQuizzes,
      settings: renderTeacherSettings
    };
    main.innerHTML = (views[currentTab] || renderTeacherDashboard)();
  } else {
    const views = {
      dashboard: renderStudentDashboard,
      lessons: renderStudentLessons,
      homework: renderStudentHomework,
      quizzes: renderStudentQuizzes
    };
    main.innerHTML = (views[currentTab] || renderStudentDashboard)();
  }

  bindViewEvents();
}

// تهيئة التطبيق
document.getElementById('roleTeacherBtn').addEventListener('click', () => {
  if (isStudentCloudActive()) return;
  currentRole = 'teacher';
  activeQuizRunner = null;
  render();
});

document.getElementById('roleStudentBtn').addEventListener('click', () => {
  currentRole = 'student';
  activeQuizRunner = null;
  render();
});

document.getElementById('activeStudentSelect').addEventListener('change', (e) => {
  selectedStudentId = e.target.value;
  activeQuizRunner = null;
  render();
});

document.getElementById('modalCloseBtn').addEventListener('click', closeModal);
document.getElementById('modalBackdrop').addEventListener('click', (e) => {
  if (e.target.id === 'modalBackdrop') closeModal();
});

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredInstallPrompt = e;
  const btn = document.getElementById('installPwaBtn');
  btn.hidden = false;
  btn.onclick = async () => {
    deferredInstallPrompt.prompt();
    await deferredInstallPrompt.userChoice;
    deferredInstallPrompt = null;
    btn.hidden = true;
  };
});

setInterval(updateClockAndBadges, 30000);

async function bootstrap() {
  publicCloudConfig = await fetchPublicCloudConfig();
  if (getSupabaseCreds().isConfigured && cloudSession) {
    await refreshCloudState();
  } else {
    render();
  }
}

bootstrap();

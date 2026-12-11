// عميل Supabase السحابي (بدون مكتبات خارجية): المصادقة، المزامنة للمعلم، وبوابة الطالب

const SESSION_KEY = 'teacher_hub_cloud_session_v1';

export function loadCloudSession() {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function saveCloudSession(session) {
  if (!session) {
    localStorage.removeItem(SESSION_KEY);
    return;
  }
  localStorage.setItem(SESSION_KEY, JSON.stringify(session));
}

export async function fetchPublicCloudConfig() {
  try {
    const res = await fetch('/api/config');
    if (!res.ok) return { supabaseUrl: '', supabaseAnonKey: '' };
    const data = await res.json();
    return {
      supabaseUrl: String(data.supabaseUrl || '').trim().replace(/\/+$/, ''),
      supabaseAnonKey: String(data.supabaseAnonKey || '').trim()
    };
  } catch {
    return { supabaseUrl: '', supabaseAnonKey: '' };
  }
}

function cleanUrl(url) {
  return String(url || '').trim().replace(/\/+$/, '');
}

async function sbFetch(baseUrl, anonKey, path, options = {}, accessToken = '') {
  const url = `${cleanUrl(baseUrl)}${path}`;
  const headers = {
    apikey: anonKey,
    Authorization: `Bearer ${accessToken || anonKey}`,
    'Content-Type': 'application/json',
    ...(options.headers || {})
  };
  const res = await fetch(url, { ...options, headers });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { message: text };
  }
  if (!res.ok) {
    const msg = data?.msg || data?.error_description || data?.message || data?.error || `HTTP ${res.status}`;
    const err = new Error(msg);
    err.status = res.status;
    throw err;
  }
  return data;
}

// ==========================================
// مصادقة المعلم (Supabase Auth)
// ==========================================
export async function teacherSignUp(baseUrl, anonKey, email, password) {
  return sbFetch(baseUrl, anonKey, '/auth/v1/signup', {
    method: 'POST',
    body: JSON.stringify({ email, password })
  });
}

export async function teacherSignIn(baseUrl, anonKey, email, password) {
  return sbFetch(baseUrl, anonKey, '/auth/v1/token?grant_type=password', {
    method: 'POST',
    body: JSON.stringify({ email, password })
  });
}

export async function refreshTeacherToken(baseUrl, anonKey, refreshToken) {
  return sbFetch(baseUrl, anonKey, '/auth/v1/token?grant_type=refresh_token', {
    method: 'POST',
    body: JSON.stringify({ refresh_token: refreshToken })
  });
}

// ==========================================
// تحويل أسماء الحقول بين PostgreSQL وواجهة التطبيق
// ==========================================
function mapStudentFromDb(r) {
  return {
    id: r.id,
    fullName: r.full_name,
    country: r.country,
    grade: r.grade || '',
    whatsapp: r.whatsapp || '',
    studyType: r.study_type || 'individual',
    groupName: r.group_name || '',
    remainingSessions: Number(r.remaining_sessions ?? 0),
    totalSessions: Number(r.total_sessions ?? 8),
    paymentStatus: r.payment_status || 'paid',
    weakTopics: Array.isArray(r.weak_topics) ? r.weak_topics : [],
    accessCode: r.access_code || '',
    pinCode: r.pin_code || ''
  };
}

function mapLessonFromDb(r) {
  return {
    id: r.id,
    title: r.title,
    subject: r.subject || 'اللغة الإنجليزية',
    startsAt: r.starts_at,
    durationMinutes: Number(r.duration_minutes ?? 60),
    platform: r.platform || 'meet',
    meetingUrl: r.meeting_url || '',
    targetType: r.target_type || 'student',
    studentId: r.student_id || '',
    groupName: r.group_name || '',
    materialUrl: r.material_url || '',
    homeworkPrompt: r.homework_prompt || '',
    status: r.status || 'scheduled'
  };
}

function mapAttendanceFromDb(r) {
  return {
    lessonId: r.lesson_id,
    studentId: r.student_id,
    status: r.status,
    recordedAt: r.recorded_at
  };
}

function mapSubmissionFromDb(r) {
  return {
    id: r.id,
    lessonId: r.lesson_id,
    studentId: r.student_id,
    answerText: r.answer_text || '',
    attachmentUrl: r.attachment_url || '',
    teacherFeedback: r.teacher_feedback || '',
    score: r.score || '',
    submittedAt: r.submitted_at
  };
}

function mapQuizFromDb(r) {
  return {
    id: r.id,
    title: r.title,
    subject: r.subject || 'اللغة الإنجليزية',
    curriculum: r.curriculum || 'GENERAL',
    grade: r.grade || '',
    difficulty: r.difficulty || 'medium',
    targetStudentId: r.target_student_id || '',
    isPublished: Boolean(r.is_published),
    generatedByAi: Boolean(r.generated_by_ai),
    createdAt: r.created_at,
    questions: Array.isArray(r.questions) ? r.questions : []
  };
}

function mapAttemptFromDb(r) {
  return {
    id: r.id,
    quizId: r.quiz_id,
    studentId: r.student_id,
    answers: r.answers || {},
    score: Number(r.score ?? 0),
    totalQuestions: Number(r.total_questions ?? 0),
    weakTopics: Array.isArray(r.weak_topics) ? r.weak_topics : [],
    completedAt: r.completed_at
  };
}

// ==========================================
// عمليات المعلم السحابية
// ==========================================
export async function loadTeacherCloudData(baseUrl, anonKey, session, fallbackSettings) {
  const token = session.accessToken;
  const userId = session.userId;

  let profiles = await sbFetch(baseUrl, anonKey, `/rest/v1/profiles?id=eq.${encodeURIComponent(userId)}`, {}, token);
  if (!Array.isArray(profiles) || profiles.length === 0) {
    profiles = await sbFetch(
      baseUrl,
      anonKey,
      '/rest/v1/profiles?on_conflict=id',
      {
        method: 'POST',
        headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
        body: JSON.stringify({
          id: userId,
          role: 'teacher',
          full_name: fallbackSettings.teacherName || 'أ. رضا الطنوبي',
          country: fallbackSettings.teacherCountry || 'EG',
          whatsapp: fallbackSettings.teacherWhatsapp || '',
          subject_default: fallbackSettings.subjectDefault || 'اللغة الإنجليزية',
          default_meet_url: fallbackSettings.defaultMeetUrl || 'https://meet.google.com/new',
          default_zoom_url: fallbackSettings.defaultZoomUrl || 'https://zoom.us/start/videomeeting'
        })
      },
      token
    );
  }

  const [students, lessons, attendance, submissions, quizzes, attempts] = await Promise.all([
    sbFetch(baseUrl, anonKey, '/rest/v1/students?order=created_at.desc', {}, token),
    sbFetch(baseUrl, anonKey, '/rest/v1/lessons?order=starts_at.desc', {}, token),
    sbFetch(baseUrl, anonKey, '/rest/v1/attendance', {}, token),
    sbFetch(baseUrl, anonKey, '/rest/v1/homework_submissions?order=submitted_at.desc', {}, token),
    sbFetch(baseUrl, anonKey, '/rest/v1/quizzes?order=created_at.desc', {}, token),
    sbFetch(baseUrl, anonKey, '/rest/v1/quiz_attempts?order=completed_at.desc', {}, token)
  ]);

  const prof = profiles[0] || {};
  return {
    profileSettings: {
      teacherName: prof.full_name || fallbackSettings.teacherName,
      teacherCountry: prof.country || fallbackSettings.teacherCountry,
      teacherWhatsapp: prof.whatsapp || '',
      subjectDefault: prof.subject_default || fallbackSettings.subjectDefault,
      defaultMeetUrl: prof.default_meet_url || fallbackSettings.defaultMeetUrl,
      defaultZoomUrl: prof.default_zoom_url || fallbackSettings.defaultZoomUrl
    },
    students: (students || []).map(mapStudentFromDb),
    lessons: (lessons || []).map(mapLessonFromDb),
    attendance: (attendance || []).map(mapAttendanceFromDb),
    submissions: (submissions || []).map(mapSubmissionFromDb),
    quizzes: (quizzes || []).map(mapQuizFromDb),
    quizAttempts: (attempts || []).map(mapAttemptFromDb)
  };
}

export async function cloudSaveProfile(baseUrl, anonKey, session, settings) {
  return sbFetch(
    baseUrl,
    anonKey,
    `/rest/v1/profiles?id=eq.${encodeURIComponent(session.userId)}`,
    {
      method: 'PATCH',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify({
        full_name: settings.teacherName,
        country: settings.teacherCountry,
        whatsapp: settings.teacherWhatsapp,
        subject_default: settings.subjectDefault,
        default_meet_url: settings.defaultMeetUrl,
        default_zoom_url: settings.defaultZoomUrl
      })
    },
    session.accessToken
  );
}

export async function cloudCreateStudent(baseUrl, anonKey, session, stu) {
  const rows = await sbFetch(
    baseUrl,
    anonKey,
    '/rest/v1/students',
    {
      method: 'POST',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify({
        teacher_id: session.userId,
        full_name: stu.fullName,
        country: stu.country,
        grade: stu.grade,
        whatsapp: stu.whatsapp,
        study_type: stu.studyType,
        group_name: stu.groupName,
        remaining_sessions: stu.remainingSessions,
        total_sessions: stu.totalSessions,
        payment_status: stu.paymentStatus,
        weak_topics: stu.weakTopics || []
      })
    },
    session.accessToken
  );
  return mapStudentFromDb(rows[0]);
}

export async function cloudUpdateStudent(baseUrl, anonKey, session, studentId, patch) {
  const dbPatch = {};
  if ('remainingSessions' in patch) dbPatch.remaining_sessions = patch.remainingSessions;
  if ('totalSessions' in patch) dbPatch.total_sessions = patch.totalSessions;
  if ('paymentStatus' in patch) dbPatch.payment_status = patch.paymentStatus;
  if ('weakTopics' in patch) dbPatch.weak_topics = patch.weakTopics;
  const rows = await sbFetch(
    baseUrl,
    anonKey,
    `/rest/v1/students?id=eq.${encodeURIComponent(studentId)}`,
    {
      method: 'PATCH',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify(dbPatch)
    },
    session.accessToken
  );
  return rows[0] ? mapStudentFromDb(rows[0]) : null;
}

export async function cloudDeleteStudent(baseUrl, anonKey, session, studentId) {
  return sbFetch(
    baseUrl,
    anonKey,
    `/rest/v1/students?id=eq.${encodeURIComponent(studentId)}`,
    { method: 'DELETE' },
    session.accessToken
  );
}

export async function cloudCreateLesson(baseUrl, anonKey, session, lesson) {
  const rows = await sbFetch(
    baseUrl,
    anonKey,
    '/rest/v1/lessons',
    {
      method: 'POST',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify({
        teacher_id: session.userId,
        title: lesson.title,
        subject: lesson.subject,
        starts_at: lesson.startsAt,
        duration_minutes: lesson.durationMinutes,
        platform: lesson.platform,
        meeting_url: lesson.meetingUrl,
        target_type: lesson.targetType,
        student_id: lesson.studentId || null,
        group_name: lesson.groupName || '',
        material_url: lesson.materialUrl || '',
        homework_prompt: lesson.homeworkPrompt || '',
        status: 'scheduled'
      })
    },
    session.accessToken
  );
  return mapLessonFromDb(rows[0]);
}

export async function cloudDeleteLesson(baseUrl, anonKey, session, lessonId) {
  return sbFetch(
    baseUrl,
    anonKey,
    `/rest/v1/lessons?id=eq.${encodeURIComponent(lessonId)}`,
    { method: 'DELETE' },
    session.accessToken
  );
}

export async function cloudUpsertAttendance(baseUrl, anonKey, session, lessonId, studentId, status) {
  return sbFetch(
    baseUrl,
    anonKey,
    '/rest/v1/attendance?on_conflict=lesson_id,student_id',
    {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
      body: JSON.stringify({
        lesson_id: lessonId,
        student_id: studentId,
        status,
        recorded_at: new Date().toISOString()
      })
    },
    session.accessToken
  );
}

export async function cloudGradeSubmission(baseUrl, anonKey, session, submissionId, score, teacherFeedback) {
  return sbFetch(
    baseUrl,
    anonKey,
    `/rest/v1/homework_submissions?id=eq.${encodeURIComponent(submissionId)}`,
    {
      method: 'PATCH',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify({ score, teacher_feedback: teacherFeedback })
    },
    session.accessToken
  );
}

export async function cloudCreateQuiz(baseUrl, anonKey, session, quiz) {
  const rows = await sbFetch(
    baseUrl,
    anonKey,
    '/rest/v1/quizzes',
    {
      method: 'POST',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify({
        teacher_id: session.userId,
        title: quiz.title,
        subject: quiz.subject,
        curriculum: quiz.curriculum,
        grade: quiz.grade,
        difficulty: quiz.difficulty,
        target_student_id: quiz.targetStudentId || null,
        questions: quiz.questions,
        is_published: Boolean(quiz.isPublished),
        generated_by_ai: Boolean(quiz.generatedByAi)
      })
    },
    session.accessToken
  );
  return mapQuizFromDb(rows[0]);
}

export async function cloudToggleQuizPublish(baseUrl, anonKey, session, quizId, isPublished) {
  return sbFetch(
    baseUrl,
    anonKey,
    `/rest/v1/quizzes?id=eq.${encodeURIComponent(quizId)}`,
    {
      method: 'PATCH',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify({ is_published: isPublished })
    },
    session.accessToken
  );
}

export async function cloudDeleteQuiz(baseUrl, anonKey, session, quizId) {
  return sbFetch(
    baseUrl,
    anonKey,
    `/rest/v1/quizzes?id=eq.${encodeURIComponent(quizId)}`,
    { method: 'DELETE' },
    session.accessToken
  );
}

// ==========================================
// بوابة الطالب السحابية (RPC آمنة)
// ==========================================
export async function fetchStudentCloudPortal(baseUrl, anonKey, code, pin) {
  const res = await sbFetch(baseUrl, anonKey, '/rest/v1/rpc/student_portal_data', {
    method: 'POST',
    body: JSON.stringify({ p_code: code, p_pin: pin })
  });
  return {
    student: mapStudentFromDb(res.student),
    teacher: {
      fullName: res.teacher?.full_name || 'المعلم',
      whatsapp: res.teacher?.whatsapp || '',
      subjectDefault: res.teacher?.subject_default || 'اللغة الإنجليزية'
    },
    lessons: (res.lessons || []).map(mapLessonFromDb),
    attendance: (res.attendance || []).map(mapAttendanceFromDb),
    submissions: (res.submissions || []).map(mapSubmissionFromDb),
    quizzes: (res.quizzes || []).map(mapQuizFromDb),
    quizAttempts: (res.quiz_attempts || []).map(mapAttemptFromDb)
  };
}

export async function cloudStudentSubmitHomework(baseUrl, anonKey, code, pin, lessonId, answerText, attachmentUrl) {
  const row = await sbFetch(baseUrl, anonKey, '/rest/v1/rpc/student_submit_homework', {
    method: 'POST',
    body: JSON.stringify({
      p_code: code,
      p_pin: pin,
      p_lesson_id: lessonId,
      p_answer_text: answerText,
      p_attachment_url: attachmentUrl || ''
    })
  });
  return mapSubmissionFromDb(row);
}

export async function cloudStudentSubmitQuiz(baseUrl, anonKey, code, pin, quizId, answers) {
  const row = await sbFetch(baseUrl, anonKey, '/rest/v1/rpc/student_submit_quiz', {
    method: 'POST',
    body: JSON.stringify({
      p_code: code,
      p_pin: pin,
      p_quiz_id: quizId,
      p_answers: answers
    })
  });
  return mapAttemptFromDb(row);
}

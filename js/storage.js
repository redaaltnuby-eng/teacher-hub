// طبقة التخزين الموحدة: وضع محلي تجريبي (localStorage) + مزامنة اختيارية مع Supabase

const STORAGE_KEY = 'teacher_hub_state_v2';

function futureIso(hoursFromNow) {
  return new Date(Date.now() + hoursFromNow * 60 * 60 * 1000).toISOString();
}

function pastIso(hoursAgo) {
  return new Date(Date.now() - hoursAgo * 60 * 60 * 1000).toISOString();
}

export function createSeedData() {
  return {
    settings: {
      teacherName: 'أ. رضا الطنوبي',
      teacherWhatsapp: '201000000000',
      subjectDefault: 'اللغة الإنجليزية',
      teacherCountry: 'EG',
      defaultMeetUrl: 'https://meet.google.com/new',
      defaultZoomUrl: 'https://zoom.us/start/videomeeting',
      geminiModel: 'gemini-3.8-flash',
      localGeminiApiKey: '',
      supabaseUrl: '',
      supabaseAnonKey: ''
    },
    students: [
      {
        id: 'stu-eg-1',
        fullName: 'يوسف أحمد',
        country: 'EG',
        grade: 'الصف الثالث الإعدادي',
        whatsapp: '201000000001',
        studyType: 'individual',
        groupName: '',
        remainingSessions: 6,
        totalSessions: 8,
        paymentStatus: 'paid',
        weakTopics: ['Present Perfect', 'Passive Voice']
      },
      {
        id: 'stu-sa-1',
        fullName: 'سارة عبد الله',
        country: 'SA',
        grade: 'الصف الثاني الثانوي (مسارات)',
        whatsapp: '966500000002',
        studyType: 'individual',
        groupName: '',
        remainingSessions: 2,
        totalSessions: 8,
        paymentStatus: 'pending',
        weakTopics: ['Conditionals (If)', 'Relative Clauses']
      },
      {
        id: 'stu-qa-1',
        fullName: 'خالد الكواري',
        country: 'QA',
        grade: 'الصف الأول الثانوي',
        whatsapp: '974500000003',
        studyType: 'group',
        groupName: 'مجموعة التميز - قطر',
        remainingSessions: 5,
        totalSessions: 8,
        paymentStatus: 'paid',
        weakTopics: ['Past Simple vs Past Continuous']
      }
    ],
    lessons: [
      {
        id: 'les-1',
        title: 'شرح قاعدة If الشرطية (Conditionals) وحل تدريبات',
        subject: 'اللغة الإنجليزية',
        startsAt: futureIso(2),
        durationMinutes: 60,
        platform: 'meet',
        meetingUrl: 'https://meet.google.com/abc-defg-hij',
        targetType: 'student',
        studentId: 'stu-sa-1',
        groupName: '',
        materialUrl: 'https://drive.google.com',
        homeworkPrompt: 'حل التمارين من رقم 1 إلى 10 على قاعدة If وكتابة 5 جمل من إنشائك.',
        status: 'scheduled'
      },
      {
        id: 'les-2',
        title: 'الفرق بين الماضي البسيط والماضي المستمر + Vocabulary',
        subject: 'اللغة الإنجليزية',
        startsAt: futureIso(26),
        durationMinutes: 60,
        platform: 'zoom',
        meetingUrl: 'https://zoom.us/j/1234567890',
        targetType: 'group',
        studentId: '',
        groupName: 'مجموعة التميز - قطر',
        materialUrl: 'https://drive.google.com',
        homeworkPrompt: 'حفظ كلمات الوحدة الأولى وحل الكويز المرفق قبل الحصة القادمة.',
        status: 'scheduled'
      },
      {
        id: 'les-3',
        title: 'المضارع التام والمبني للمجهول (Present Perfect & Passive)',
        subject: 'اللغة الإنجليزية',
        startsAt: pastIso(48),
        durationMinutes: 60,
        platform: 'meet',
        meetingUrl: 'https://meet.google.com/xyz-uvwx-rst',
        targetType: 'student',
        studentId: 'stu-eg-1',
        groupName: '',
        materialUrl: 'https://drive.google.com',
        homeworkPrompt: 'تحويل 8 جمل من المبني للمعلوم إلى المبني للمجهول.',
        status: 'completed'
      }
    ],
    attendance: [
      {
        lessonId: 'les-3',
        studentId: 'stu-eg-1',
        status: 'present',
        recordedAt: pastIso(47)
      }
    ],
    submissions: [
      {
        id: 'sub-1',
        lessonId: 'les-3',
        studentId: 'stu-eg-1',
        answerText: '1. The homework has been done. 2. The letter was sent yesterday...',
        attachmentUrl: '',
        teacherFeedback: 'ممتاز يا يوسف، انتبه فقط للتصريف الثالث للأفعال الشاذة.',
        score: '9/10',
        submittedAt: pastIso(24)
      }
    ],
    quizzes: [
      {
        id: 'quiz-1',
        title: 'كويز سريع: Grammar & Conditionals',
        subject: 'اللغة الإنجليزية',
        curriculum: 'SA',
        grade: 'الصف الثاني الثانوي',
        difficulty: 'medium',
        targetStudentId: '',
        isPublished: true,
        generatedByAi: true,
        createdAt: pastIso(12),
        questions: [
          {
            id: 'q1',
            question: 'If she _____ harder, she would pass the exam easily.',
            options: ['studies', 'studied', 'had studied', 'will study'],
            correctIndex: 1,
            topic: 'Conditionals (If)',
            explanation: 'هذه الحالة الثانية من If الشرطية: (If + Past Simple, would + infinitive).'
          },
          {
            id: 'q2',
            question: 'The new bridge _____ by the engineers last month.',
            options: ['built', 'was built', 'has built', 'is building'],
            correctIndex: 1,
            topic: 'Passive Voice',
            explanation: 'الجملة مبنية للمجهول في الماضي البسيط (was + التصريف الثالث built) لوجود last month.'
          },
          {
            id: 'q3',
            question: 'I have lived in Cairo _____ 2018.',
            options: ['for', 'since', 'ago', 'during'],
            correctIndex: 1,
            topic: 'Present Perfect',
            explanation: 'نستخدم since قبل نقطة بداية زمنية محددة مثل سنة 2018.'
          }
        ]
      }
    ],
    quizAttempts: []
  };
}

export function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      const seed = createSeedData();
      saveState(seed);
      return seed;
    }
    const parsed = JSON.parse(raw);
    const defaults = createSeedData();
    return {
      ...defaults,
      ...parsed,
      settings: { ...defaults.settings, ...(parsed.settings || {}) }
    };
  } catch {
    return createSeedData();
  }
}

export function saveState(state) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

export function resetToDemoData() {
  const seed = createSeedData();
  saveState(seed);
  return seed;
}

export function uid(prefix = 'id') {
  return `${prefix}-${Math.random().toString(36).slice(2, 8)}-${Date.now().toString(36)}`;
}

/**
 * اختبار اتصال REST اختياري بـ Supabase (يعمل بدون أي مكتبات خارجية)
 */
export async function testSupabaseConnection(supabaseUrl, supabaseAnonKey) {
  const cleanUrl = String(supabaseUrl || '').trim().replace(/\/+$/, '');
  if (!cleanUrl || !supabaseAnonKey) {
    throw new Error('أدخل رابط Supabase ومفتاح Anon Key أولاً.');
  }
  const res = await fetch(`${cleanUrl}/rest/v1/students?select=id&limit=1`, {
    headers: {
      apikey: supabaseAnonKey,
      Authorization: `Bearer ${supabaseAnonKey}`
    }
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`فشل الاتصال بـ Supabase (${res.status}): ${text.slice(0, 120)}`);
  }
  return true;
}

/**
 * مزامنة قراءة/حفظ بسيطة مع جداول Supabase عند تفعيلها
 */
export async function syncStudentsFromSupabase(supabaseUrl, supabaseAnonKey) {
  const cleanUrl = String(supabaseUrl || '').trim().replace(/\/+$/, '');
  const res = await fetch(`${cleanUrl}/rest/v1/students?select=*`, {
    headers: {
      apikey: supabaseAnonKey,
      Authorization: `Bearer ${supabaseAnonKey}`
    }
  });
  if (!res.ok) throw new Error('تعذر جلب الطلاب من Supabase');
  return res.json();
}

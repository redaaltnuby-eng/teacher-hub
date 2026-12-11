// منطق توليد الكويزات عبر Gemini API + مشغل الاختبارات والتصحيح الفوري
import { getCountryInfo } from './timezones.js';
import { uid } from './storage.js';

const CURRICULUM_LABELS = {
  EG: 'المنهج المصري',
  SA: 'المنهج السعودي',
  QA: 'المنهج القطري',
  GENERAL: 'منهج عربي عام'
};

const FALLBACK_MODELS = ['gemini-3.8-flash', 'gemini-3.5-flash-lite', 'gemini-2.5-flash'];

function buildQuizPrompt(payload) {
  const curriculum = CURRICULUM_LABELS[payload.curriculum] || CURRICULUM_LABELS.GENERAL;
  const count = Math.min(Math.max(Number(payload.count) || 5, 1), 10);
  const weak = Array.isArray(payload.weakTopics) && payload.weakTopics.length
    ? `ركّز على تقوية الطالب في النقاط التالية: ${payload.weakTopics.join('، ')}.`
    : '';
  const diff = payload.difficulty === 'easy' ? 'سهل تأسيسي' : payload.difficulty === 'hard' ? 'متقدم' : 'متوسط';

  return [
    `أنت معلم خبير في ${payload.subject} وفق ${curriculum} للصف "${payload.grade}".`,
    `أنشئ كويزاً من ${count} أسئلة اختيار من متعدد.`,
    'إذا كانت المادة لغة إنجليزية فاكتب الأسئلة والخيارات بالإنجليزية الواضحة، واكتب شرح الإجابة (explanation) بالعربية المبسطة.',
    `الموضوع: ${payload.topic}`,
    `مستوى الصعوبة: ${diff}.`,
    weak,
    'أعد الإجابة بصيغة JSON فقط بدون أي نص خارج JSON، بالبنية التالية:',
    '{"title": "عنوان الكويز", "questions": [{"question": "نص السؤال", "options": ["خيار 1", "خيار 2", "خيار 3", "خيار 4"], "correctIndex": 0, "topic": "الموضوع الفرعي", "explanation": "شرح مختصر للإجابة الصحيحة"}]}'
  ]
    .filter(Boolean)
    .join('\n');
}

async function callGeminiDirectFromBrowser(payload, apiKey) {
  const modelsToTry = [payload.model, ...FALLBACK_MODELS].filter((m, idx, arr) => m && arr.indexOf(m) === idx);
  let lastError = null;

  for (const model of modelsToTry) {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: buildQuizPrompt(payload) }] }],
        generationConfig: {
          responseMimeType: 'application/json',
          temperature: 0.4
        }
      })
    });

    const data = await res.json().catch(() => ({}));
    if (res.ok) {
      const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || '{}';
      return JSON.parse(rawText);
    }

    lastError = new Error(data?.error?.message || `خطأ من Gemini (${res.status})`);
    // إذا كان النموذج غير متاح (404) نجرب النموذج التالي تلقائياً
    if (res.status !== 404) {
      throw lastError;
    }
  }

  throw lastError || new Error('تعذر الاتصال بنموذج Gemini.');
}

/**
 * استدعاء نقطة النهاية الآمنة (/api/generate-quiz) التي تتصل بـ Gemini API،
 * مع مسار احتياطي مباشر في المتصفح أثناء التجربة المحلية إذا تعذر الوصول للخادم المحلي.
 */
export async function generateQuizWithGemini(payload, localApiKey = '') {
  const cleanKey = String(localApiKey || '').replace(/\s+/g, '');
  const headers = { 'Content-Type': 'application/json' };
  if (cleanKey) {
    headers['X-Gemini-Key'] = cleanKey;
  }

  let data = null;
  try {
    const response = await fetch('/api/generate-quiz', {
      method: 'POST',
      headers,
      body: JSON.stringify(payload)
    });

    data = await response.json().catch(() => ({}));
    if (!response.ok) {
      if (response.status === 404 && cleanKey) {
        data = await callGeminiDirectFromBrowser(payload, cleanKey);
      } else {
        const err = new Error(data.error || `تعذر التوليد (${response.status})`);
        err.code = data.code || 'API_ERROR';
        throw err;
      }
    }
  } catch (err) {
    const isNetworkErr = err instanceof TypeError || /fetch|network/i.test(err.message || '');
    if (isNetworkErr && cleanKey) {
      data = await callGeminiDirectFromBrowser(payload, cleanKey);
    } else if (isNetworkErr && !cleanKey) {
      const missingErr = new Error('تعذر الاتصال بالخادم المحلي ولم يتم إدخال مفتاح Gemini.');
      missingErr.code = 'MISSING_API_KEY';
      throw missingErr;
    } else {
      throw err;
    }
  }

  if (!Array.isArray(data?.questions) || data.questions.length === 0) {
    throw new Error('لم يُرجع النموذج أسئلة صالحة، حاول صياغة الموضوع بشكل أوضح.');
  }

  return data;
}

/**
 * قالب تجريبي ذكي عند عدم إضافة مفتاح Gemini API بعد، حتى يرى المعلم سير العمل كاملاً
 */
export function buildDemoFallbackQuiz({ subject, curriculum, grade, topic, difficulty, count, targetStudent }) {
  const country = getCountryInfo(curriculum === 'GENERAL' ? 'EG' : curriculum);
  const weakHint = targetStudent?.weakTopics?.length
    ? ` (مع التركيز على: ${targetStudent.weakTopics.join('، ')})`
    : '';

  const baseQuestions = [
    {
      question: `سؤال تجريبي (1) في "${topic}" — ${subject} (${country.curriculum}): ما الفكرة الأساسية المرتبطة بهذا الدرس؟`,
      options: [
        'تطبيق القاعدة الأساسية ثم التحقق من الناتج',
        'تغيير المعطيات دون خطوات حل',
        'الاعتماد على التخمين العشوائي',
        'إهمال الوحدات والشروط'
      ],
      correctIndex: 0,
      topic,
      explanation: 'هذه معاينة تجريبية. عند إضافة مفتاح Gemini API المجاني من الإعدادات سيتم توليد أسئلة حقيقية متخصصة في الدرس.'
    },
    {
      question: `سؤال تجريبي (2) بمستوى (${difficulty === 'hard' ? 'متقدم' : difficulty === 'easy' ? 'سهل' : 'متوسط'}): أي خطوة تأتي أولاً عند حل مسائل ${topic}؟`,
      options: [
        'كتابة النتيجة النهائية مباشرة',
        'تحديد المعطيات والمطلوب بوضوح',
        'حذف المتغيرات من المعادلة',
        'تجربة إجابات غير مرتبطة'
      ],
      correctIndex: 1,
      topic,
      explanation: 'تحديد المعطيات والمطلوب يقلل الأخطاء ويساعد على اختيار القانون المناسب.'
    },
    {
      question: `سؤال تجريبي (3) في ${topic}: ما الهدف من مراجعة الأخطاء الشائعة بعد الحل؟`,
      options: [
        'زيادة وقت الاختبار فقط',
        'تثبيت الفهم وتجنب تكرار الخطأ في الاختبارات القادمة',
        'عدم حل واجبات أخرى',
        'تجاهل التغذية الراجعة'
      ],
      correctIndex: 1,
      topic,
      explanation: 'مراجعة الخطأ وفهم سببه هما أسرع طريق لرفع المستوى الدراسي.'
    }
  ];

  const desired = Math.min(Math.max(Number(count) || 3, 1), 10);
  const questions = [];
  for (let i = 0; i < desired; i++) {
    const src = baseQuestions[i % baseQuestions.length];
    questions.push({
      ...src,
      id: uid('q'),
      question: i < baseQuestions.length ? src.question : `${src.question} (نموذج ${i + 1})`
    });
  }

  return {
    title: `كويز ${topic}${weakHint}`,
    subject,
    curriculum,
    grade,
    difficulty,
    questions,
    isDemoFallback: true
  };
}

/**
 * تصحيح إجابات الطالب وحساب الدرجة ونقاط الضعف
 */
export function gradeQuizAttempt(quiz, selectedAnswersMap) {
  let score = 0;
  const weakSet = new Set();

  quiz.questions.forEach((q, idx) => {
    const chosen = selectedAnswersMap[idx];
    if (Number(chosen) === Number(q.correctIndex)) {
      score += 1;
    } else if (q.topic) {
      weakSet.add(q.topic);
    }
  });

  return {
    score,
    totalQuestions: quiz.questions.length,
    weakTopics: Array.from(weakSet)
  };
}

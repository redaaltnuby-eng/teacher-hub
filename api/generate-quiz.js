// Vercel Serverless Function: POST /api/generate-quiz
// يعمل تلقائياً عند النشر على Vercel ويحمي GEMINI_API_KEY في الخادم

const CURRICULUM_LABELS = {
  EG: 'المنهج المصري',
  SA: 'المنهج السعودي',
  QA: 'المنهج القطري',
  GENERAL: 'منهج عربي عام'
};

const ALLOWED_MODELS = new Set([
  'gemini-3.8-flash',
  'gemini-3.6-flash',
  'gemini-3.5-flash-lite',
  'gemini-2.5-flash',
  'gemini-2.5-flash-lite',
  'gemini-2.5-pro'
]);

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  const apiKey = process.env.GEMINI_API_KEY || req.headers['x-gemini-key'] || '';
  if (!apiKey) {
    return res.status(400).json({
      code: 'MISSING_API_KEY',
      error: 'مفتاح Gemini API غير مضبوط. أضفه في الإعدادات أو في متغيرات البيئة GEMINI_API_KEY.'
    });
  }

  const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};
  const subject = String(body.subject || 'المادة الدراسية').slice(0, 120);
  const curriculum = CURRICULUM_LABELS[body.curriculum] || CURRICULUM_LABELS.GENERAL;
  const grade = String(body.grade || '').slice(0, 120);
  const topic = String(body.topic || '').slice(0, 2000);
  const difficulty = ['easy', 'medium', 'hard'].includes(body.difficulty) ? body.difficulty : 'medium';
  const count = Math.min(Math.max(Number(body.count) || 5, 1), 10);
  const weakTopics = Array.isArray(body.weakTopics) ? body.weakTopics.slice(0, 5) : [];
  const model = ALLOWED_MODELS.has(body.model) ? body.model : 'gemini-3.8-flash';

  if (!topic.trim()) {
    return res.status(400).json({ error: 'يرجى إدخال موضوع الدرس.' });
  }

  const prompt = [
    `أنت معلم خبير في ${subject} وفق ${curriculum} للصف "${grade}".`,
    `أنشئ كويزاً من ${count} أسئلة اختيار من متعدد باللغة العربية الفصحى الواضحة.`,
    `الموضوع: ${topic}`,
    `مستوى الصعوبة: ${difficulty === 'easy' ? 'سهل تأسيسي' : difficulty === 'hard' ? 'متقدم' : 'متوسط'}.`,
    weakTopics.length ? `ركّز على تقوية الطالب في النقاط التالية: ${weakTopics.join('، ')}.` : '',
    'أعد الإجابة بصيغة JSON فقط بدون أي نص خارج JSON، بالبنية التالية:',
    '{"title": "عنوان الكويز", "questions": [{"question": "نص السؤال", "options": ["خيار 1", "خيار 2", "خيار 3", "خيار 4"], "correctIndex": 0, "topic": "الموضوع الفرعي", "explanation": "شرح مختصر للإجابة الصحيحة"}]}'
  ]
    .filter(Boolean)
    .join('\n');

  try {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const geminiRes = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: {
          responseMimeType: 'application/json',
          temperature: 0.4
        }
      })
    });

    const data = await geminiRes.json();
    if (!geminiRes.ok) {
      return res.status(geminiRes.status).json({
        error: data?.error?.message || 'فشل الاتصال بخدمة Gemini API'
      });
    }

    const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || '{}';
    const parsed = JSON.parse(rawText);
    return res.status(200).json(parsed);
  } catch (err) {
    return res.status(500).json({ error: `خطأ في معالجة استجابة Gemini: ${err.message}` });
  }
};

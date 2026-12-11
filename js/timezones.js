// أدوات التوقيت والبلدان (مصر، السعودية، قطر) والتنسيق المحلي الدقيق

export const COUNTRIES = {
  EG: {
    code: 'EG',
    name: 'مصر',
    flag: '🇪🇬',
    timezone: 'Africa/Cairo',
    dialCode: '20',
    curriculum: 'المنهج المصري'
  },
  SA: {
    code: 'SA',
    name: 'السعودية',
    flag: '🇸🇦',
    timezone: 'Asia/Riyadh',
    dialCode: '966',
    curriculum: 'المنهج السعودي'
  },
  QA: {
    code: 'QA',
    name: 'قطر',
    flag: '🇶🇦',
    timezone: 'Asia/Qatar',
    dialCode: '974',
    curriculum: 'المنهج القطري'
  }
};

export function getCountryInfo(code) {
  return COUNTRIES[code] || COUNTRIES.EG;
}

/**
 * تنسيق تاريخ/وقت UTC إلى توقيت الدولة المحددة باللغة العربية
 */
export function formatDateTimeInCountry(isoString, countryCode = 'EG') {
  const { timezone } = getCountryInfo(countryCode);
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return 'تاريخ غير صالح';

  const datePart = new Intl.DateTimeFormat('ar-EG', {
    timeZone: timezone,
    weekday: 'short',
    month: 'short',
    day: 'numeric'
  }).format(date);

  const timePart = new Intl.DateTimeFormat('ar-EG', {
    timeZone: timezone,
    hour: 'numeric',
    minute: '2-digit',
    hour12: true
  }).format(date);

  return `${datePart} • ${timePart}`;
}

export function formatClockNow(countryCode = 'EG') {
  const info = getCountryInfo(countryCode);
  const time = new Intl.DateTimeFormat('ar-EG', {
    timeZone: info.timezone,
    hour: 'numeric',
    minute: '2-digit',
    hour12: true
  }).format(new Date());
  return `${info.flag} ${info.name}: ${time}`;
}

/**
 * تحويل قيمة <input type="datetime-local"> باعتبارها في توقيت دولة المعلم إلى UTC ISO
 */
export function localInputToUtcIso(localValue, teacherCountry = 'EG') {
  if (!localValue) return new Date().toISOString();
  const [dateStr, timeStr] = localValue.split('T');
  const [y, m, d] = dateStr.split('-').map(Number);
  const [hh, mm] = (timeStr || '00:00').split(':').map(Number);

  const { timezone } = getCountryInfo(teacherCountry);
  // تقدير أولي بـ UTC ثم حساب الإزاحة الفعلية للمنطقة الزمنية (يدعم التوقيت الصيفي تلقائياً)
  const utcGuess = new Date(Date.UTC(y, m - 1, d, hh, mm, 0));
  const tzParts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  }).formatToParts(utcGuess);

  const map = Object.fromEntries(tzParts.map((p) => [p.type, p.value]));
  const renderedAsUtc = Date.UTC(
    Number(map.year),
    Number(map.month) - 1,
    Number(map.day),
    Number(map.hour === '24' ? '00' : map.hour),
    Number(map.minute),
    0
  );
  const offsetMs = renderedAsUtc - utcGuess.getTime();
  return new Date(utcGuess.getTime() - offsetMs).toISOString();
}

/**
 * تحويل UTC ISO إلى قيمة مناسبة لحقل datetime-local بتوقيت دولة المعلم
 */
export function utcIsoToLocalInput(isoString, teacherCountry = 'EG') {
  const { timezone } = getCountryInfo(teacherCountry);
  const date = new Date(isoString);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  }).formatToParts(date);
  const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  const hour = map.hour === '24' ? '00' : map.hour;
  return `${map.year}-${map.month}-${map.day}T${hour}:${map.minute}`;
}

export function formatCountdown(isoString) {
  const diffMs = new Date(isoString).getTime() - Date.now();
  if (diffMs <= 0 && diffMs > -60 * 60 * 1000) {
    return 'جارية الآن';
  }
  if (diffMs <= 0) {
    return 'انتهى الموعد';
  }
  const totalMinutes = Math.floor(diffMs / 60000);
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const mins = totalMinutes % 60;
  if (days > 0) return `بعد ${days} يوم و ${hours} ساعة`;
  if (hours > 0) return `بعد ${hours} ساعة و ${mins} دقيقة`;
  return `بعد ${mins} دقيقة`;
}

/**
 * بناء رابط واتساب مباشر مع رسالة تذكير جاهزة بتوقيت الطالب
 */
export function buildWhatsAppUrl(phoneRaw, messageText = '') {
  const digits = String(phoneRaw || '').replace(/\D/g, '');
  if (!digits) return '';
  const encoded = encodeURIComponent(messageText);
  return `https://wa.me/${digits}${encoded ? `?text=${encoded}` : ''}`;
}

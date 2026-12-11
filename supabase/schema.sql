-- TeacherHub (منصة مُعلّمي) - Supabase PostgreSQL Schema & Student RPCs
-- الصق هذا الملف بالكامل في Supabase SQL Editor ثم اضغط Run

create extension if not exists "pgcrypto";

-- 1. جدول الملفات الشخصية (المعلم)
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  role text not null check (role in ('teacher', 'student')) default 'teacher',
  full_name text not null default 'أ. رضا الطنوبي',
  country text not null check (country in ('EG', 'SA', 'QA')) default 'EG',
  whatsapp text default '',
  subject_default text not null default 'اللغة الإنجليزية',
  default_meet_url text default 'https://meet.google.com/new',
  default_zoom_url text default 'https://zoom.us/start/videomeeting',
  created_at timestamptz not null default now()
);

-- 2. جدول الطلاب والباقات
create table if not exists public.students (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references public.profiles(id) on delete cascade,
  full_name text not null,
  country text not null check (country in ('EG', 'SA', 'QA')) default 'EG',
  grade text not null default '',
  whatsapp text default '',
  study_type text not null check (study_type in ('individual', 'group')) default 'individual',
  group_name text default '',
  remaining_sessions integer not null default 8,
  total_sessions integer not null default 8,
  payment_status text not null check (payment_status in ('paid', 'pending')) default 'paid',
  weak_topics jsonb not null default '[]'::jsonb,
  access_code text unique not null default upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8)),
  pin_code text not null default lpad((floor(random() * 9000 + 1000))::int::text, 4, '0'),
  notes text default '',
  created_at timestamptz not null default now()
);

alter table public.students add column if not exists weak_topics jsonb not null default '[]'::jsonb;
alter table public.students add column if not exists access_code text unique default upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
alter table public.students add column if not exists pin_code text default lpad((floor(random() * 9000 + 1000))::int::text, 4, '0');

-- 3. جدول الحصص المباشرة (Zoom / Google Meet)
create table if not exists public.lessons (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references public.profiles(id) on delete cascade,
  title text not null,
  subject text not null default 'اللغة الإنجليزية',
  starts_at timestamptz not null,
  duration_minutes integer not null default 60,
  platform text not null check (platform in ('zoom', 'meet')) default 'meet',
  meeting_url text not null,
  target_type text not null check (target_type in ('all', 'student', 'group')) default 'student',
  student_id uuid references public.students(id) on delete set null,
  group_name text default '',
  material_url text default '',
  homework_prompt text default '',
  status text not null check (status in ('scheduled', 'completed', 'cancelled')) default 'scheduled',
  created_at timestamptz not null default now()
);

-- 4. سجل الحضور
create table if not exists public.attendance (
  id uuid primary key default gen_random_uuid(),
  lesson_id uuid not null references public.lessons(id) on delete cascade,
  student_id uuid not null references public.students(id) on delete cascade,
  status text not null check (status in ('present', 'absent', 'excused')),
  recorded_at timestamptz not null default now(),
  unique (lesson_id, student_id)
);

-- 5. تسليمات الواجبات
create table if not exists public.homework_submissions (
  id uuid primary key default gen_random_uuid(),
  lesson_id uuid not null references public.lessons(id) on delete cascade,
  student_id uuid not null references public.students(id) on delete cascade,
  answer_text text default '',
  attachment_url text default '',
  teacher_feedback text default '',
  score text default '',
  submitted_at timestamptz not null default now(),
  unique (lesson_id, student_id)
);

-- 6. الكويزات
create table if not exists public.quizzes (
  id uuid primary key default gen_random_uuid(),
  teacher_id uuid not null references public.profiles(id) on delete cascade,
  title text not null,
  subject text not null default 'اللغة الإنجليزية',
  curriculum text not null check (curriculum in ('EG', 'SA', 'QA', 'GENERAL')) default 'GENERAL',
  grade text default '',
  difficulty text not null check (difficulty in ('easy', 'medium', 'hard')) default 'medium',
  target_student_id uuid references public.students(id) on delete set null,
  questions jsonb not null default '[]'::jsonb,
  is_published boolean not null default false,
  generated_by_ai boolean not null default false,
  created_at timestamptz not null default now()
);

-- 7. محاولات الطلاب في الكويزات
create table if not exists public.quiz_attempts (
  id uuid primary key default gen_random_uuid(),
  quiz_id uuid not null references public.quizzes(id) on delete cascade,
  student_id uuid not null references public.students(id) on delete cascade,
  answers jsonb not null default '{}'::jsonb,
  score integer not null default 0,
  total_questions integer not null default 0,
  weak_topics jsonb not null default '[]'::jsonb,
  completed_at timestamptz not null default now()
);

-- تفعيل الحماية على مستوى الصفوف (Row Level Security)
alter table public.profiles enable row level security;
alter table public.students enable row level security;
alter table public.lessons enable row level security;
alter table public.attendance enable row level security;
alter table public.homework_submissions enable row level security;
alter table public.quizzes enable row level security;
alter table public.quiz_attempts enable row level security;

-- سياسات المعلم المسجل (auth.uid)
drop policy if exists "Teacher manages own profile" on public.profiles;
create policy "Teacher manages own profile" on public.profiles
  for all using (auth.uid() = id) with check (auth.uid() = id);

drop policy if exists "Teachers manage their students" on public.students;
create policy "Teachers manage their students" on public.students
  for all using (auth.uid() = teacher_id) with check (auth.uid() = teacher_id);

drop policy if exists "Teachers manage their lessons" on public.lessons;
create policy "Teachers manage their lessons" on public.lessons
  for all using (auth.uid() = teacher_id) with check (auth.uid() = teacher_id);

drop policy if exists "Teachers manage attendance" on public.attendance;
create policy "Teachers manage attendance" on public.attendance
  for all using (
    exists (select 1 from public.lessons l where l.id = attendance.lesson_id and l.teacher_id = auth.uid())
  )
  with check (
    exists (select 1 from public.lessons l where l.id = attendance.lesson_id and l.teacher_id = auth.uid())
  );

drop policy if exists "Teachers manage submissions" on public.homework_submissions;
create policy "Teachers manage submissions" on public.homework_submissions
  for all using (
    exists (select 1 from public.lessons l where l.id = homework_submissions.lesson_id and l.teacher_id = auth.uid())
  )
  with check (
    exists (select 1 from public.lessons l where l.id = homework_submissions.lesson_id and l.teacher_id = auth.uid())
  );

drop policy if exists "Teachers manage quizzes" on public.quizzes;
create policy "Teachers manage quizzes" on public.quizzes
  for all using (auth.uid() = teacher_id) with check (auth.uid() = teacher_id);

drop policy if exists "Teachers view quiz attempts" on public.quiz_attempts;
create policy "Teachers view quiz attempts" on public.quiz_attempts
  for all using (
    exists (select 1 from public.quizzes q where q.id = quiz_attempts.quiz_id and q.teacher_id = auth.uid())
  );

-- ==========================================================
-- دوال بوابة الطالب الآمنة (الدخول بكود الطالب + الرقم السري PIN)
-- ==========================================================

create or replace function public.student_portal_data(p_code text, p_pin text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_student public.students%rowtype;
  v_teacher public.profiles%rowtype;
  v_lessons jsonb;
  v_attendance jsonb;
  v_submissions jsonb;
  v_quizzes jsonb;
  v_attempts jsonb;
begin
  select * into v_student
  from public.students
  where upper(trim(access_code)) = upper(trim(p_code))
    and trim(pin_code) = trim(p_pin)
  limit 1;

  if not found then
    raise exception 'كود الطالب أو الرقم السري غير صحيح';
  end if;

  select * into v_teacher from public.profiles where id = v_student.teacher_id;

  select coalesce(jsonb_agg(l order by l.starts_at desc), '[]'::jsonb) into v_lessons
  from public.lessons l
  where l.teacher_id = v_student.teacher_id
    and (
      l.target_type = 'all'
      or (l.target_type = 'student' and l.student_id = v_student.id)
      or (l.target_type = 'group' and coalesce(v_student.group_name, '') <> '' and l.group_name = v_student.group_name)
    );

  select coalesce(jsonb_agg(a), '[]'::jsonb) into v_attendance
  from public.attendance a
  where a.student_id = v_student.id;

  select coalesce(jsonb_agg(hs), '[]'::jsonb) into v_submissions
  from public.homework_submissions hs
  where hs.student_id = v_student.id;

  select coalesce(jsonb_agg(q order by q.created_at desc), '[]'::jsonb) into v_quizzes
  from public.quizzes q
  where q.teacher_id = v_student.teacher_id
    and q.is_published = true
    and (q.target_student_id is null or q.target_student_id = v_student.id);

  select coalesce(jsonb_agg(qa order by qa.completed_at desc), '[]'::jsonb) into v_attempts
  from public.quiz_attempts qa
  where qa.student_id = v_student.id;

  return jsonb_build_object(
    'student', to_jsonb(v_student) - 'pin_code',
    'teacher', jsonb_build_object(
      'full_name', coalesce(v_teacher.full_name, 'المعلم'),
      'whatsapp', coalesce(v_teacher.whatsapp, ''),
      'subject_default', coalesce(v_teacher.subject_default, 'اللغة الإنجليزية')
    ),
    'lessons', v_lessons,
    'attendance', v_attendance,
    'submissions', v_submissions,
    'quizzes', v_quizzes,
    'quiz_attempts', v_attempts
  );
end;
$$;

create or replace function public.student_submit_homework(
  p_code text,
  p_pin text,
  p_lesson_id uuid,
  p_answer_text text,
  p_attachment_url text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_student public.students%rowtype;
  v_lesson public.lessons%rowtype;
  v_row public.homework_submissions%rowtype;
begin
  select * into v_student
  from public.students
  where upper(trim(access_code)) = upper(trim(p_code))
    and trim(pin_code) = trim(p_pin)
  limit 1;

  if not found then
    raise exception 'كود الطالب أو الرقم السري غير صحيح';
  end if;

  select * into v_lesson
  from public.lessons
  where id = p_lesson_id and teacher_id = v_student.teacher_id;

  if not found then
    raise exception 'الحصة غير متاحة لهذا الطالب';
  end if;

  insert into public.homework_submissions (lesson_id, student_id, answer_text, attachment_url, submitted_at)
  values (p_lesson_id, v_student.id, coalesce(p_answer_text, ''), coalesce(p_attachment_url, ''), now())
  on conflict (lesson_id, student_id)
  do update set
    answer_text = excluded.answer_text,
    attachment_url = excluded.attachment_url,
    submitted_at = now()
  returning * into v_row;

  return to_jsonb(v_row);
end;
$$;

create or replace function public.student_submit_quiz(
  p_code text,
  p_pin text,
  p_quiz_id uuid,
  p_answers jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_student public.students%rowtype;
  v_quiz public.quizzes%rowtype;
  v_score integer := 0;
  v_total integer := 0;
  v_weak text[] := array[]::text[];
  v_item record;
  v_chosen text;
  v_attempt public.quiz_attempts%rowtype;
begin
  select * into v_student
  from public.students
  where upper(trim(access_code)) = upper(trim(p_code))
    and trim(pin_code) = trim(p_pin)
  limit 1;

  if not found then
    raise exception 'كود الطالب أو الرقم السري غير صحيح';
  end if;

  select * into v_quiz
  from public.quizzes
  where id = p_quiz_id
    and teacher_id = v_student.teacher_id
    and is_published = true
    and (target_student_id is null or target_student_id = v_student.id);

  if not found then
    raise exception 'الاختبار غير متاح';
  end if;

  v_total := jsonb_array_length(v_quiz.questions);

  for v_item in
    select value as q, (ordinality - 1) as idx
    from jsonb_array_elements(v_quiz.questions) with ordinality
  loop
    v_chosen := p_answers ->> (v_item.idx::text);
    if v_chosen is not null and v_chosen ~ '^\d+$' and (v_chosen::int = (v_item.q ->> 'correctIndex')::int) then
      v_score := v_score + 1;
    else
      if coalesce(v_item.q ->> 'topic', '') <> '' and not (v_weak @> array[v_item.q ->> 'topic']) then
        v_weak := array_append(v_weak, v_item.q ->> 'topic');
      end if;
    end if;
  end loop;

  insert into public.quiz_attempts (quiz_id, student_id, answers, score, total_questions, weak_topics)
  values (v_quiz.id, v_student.id, coalesce(p_answers, '{}'::jsonb), v_score, v_total, to_jsonb(v_weak))
  returning * into v_attempt;

  if array_length(v_weak, 1) > 0 then
    update public.students
    set weak_topics = (
      select coalesce(jsonb_agg(distinct val), '[]'::jsonb)
      from (
        select jsonb_array_elements_text(coalesce(weak_topics, '[]'::jsonb)) as val
        union
        select unnest(v_weak) as val
      ) merged
    )
    where id = v_student.id;
  end if;

  return to_jsonb(v_attempt);
end;
$$;

grant execute on function public.student_portal_data(text, text) to anon, authenticated;
grant execute on function public.student_submit_homework(text, text, uuid, text, text) to anon, authenticated;
grant execute on function public.student_submit_quiz(text, text, uuid, jsonb) to anon, authenticated;

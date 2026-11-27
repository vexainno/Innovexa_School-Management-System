-- The columns the analytics layer reads from the core school tables (SRS section 6).
-- The backend's migrations own these tables and may add more columns; these must exist.
-- The SQL tests (tests/test_sql.py) create exactly this to check analytics_schema.sql.

create extension if not exists pgcrypto;

create table if not exists public.students (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null,
  student_no  text not null,
  grade       int  not null,
  section     text not null,
  gender      text,
  status      text not null default 'active'        -- active | transferred | withdrawn | graduated
);

create table if not exists public.enrollments (       -- one row per student per school year
  student_id  uuid not null references public.students(id),
  year_id     uuid not null,
  grade       int  not null,
  section     text not null
);

create table if not exists public.periods (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null,
  name        text not null,
  start_date  date not null,
  end_date    date not null,
  is_current  boolean not null default false
);

create table if not exists public.teacher_assignments (
  school_id   uuid not null,
  staff_id    uuid not null,
  grade       int  not null,
  section     text not null,
  subject     text not null,
  is_current  boolean not null default true
);

create table if not exists public.attendance_records (
  school_id   uuid not null,
  student_id  uuid not null references public.students(id),
  date        date not null,
  status      text not null,                        -- present | absent | late | excused
  primary key (student_id, date)
);

create table if not exists public.grading_configs (
  school_id   uuid not null,
  version     int  not null,
  is_current  boolean not null,
  pass_mark   numeric not null,
  components  jsonb not null                        -- [{key, weight, max_marks}]
);

create table if not exists public.gradebooks (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null,
  period_id   uuid not null,
  grade       int  not null,
  section     text not null,
  subject     text not null,
  status      text not null                         -- draft | submitted | approved | returned | processed
);

create table if not exists public.gradebook_rows (
  gradebook_id uuid not null references public.gradebooks(id),
  student_id   uuid not null references public.students(id),
  classwork    numeric, quizzes numeric, midterm numeric, final numeric, total numeric
);

create table if not exists public.gradesheets (     -- one per student per period, after processing
  student_id  uuid not null,
  period_id   uuid not null,
  average     numeric,
  released    boolean not null default false
);

create table if not exists public.tasks (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null,
  grade       int  not null,
  section     text not null,
  status      text not null,                        -- draft | published | closed
  closes_at   timestamptz not null
);

create table if not exists public.submissions (
  id          uuid primary key default gen_random_uuid(),
  task_id     uuid not null references public.tasks(id),
  student_id  uuid not null references public.students(id),
  status      text not null,                        -- in_progress | submitted | graded
  late        boolean not null default false
);

create table if not exists public.incidents (
  school_id   uuid not null,
  student_id  uuid not null,
  reported_at timestamptz not null,
  severity    text not null                         -- minor | moderate | serious
);

create table if not exists public.fee_accounts (
  id                 uuid primary key default gen_random_uuid(),
  school_id          uuid not null,
  student_id         uuid not null,
  structure_id       uuid not null,
  charged_minor      bigint not null,
  concessions_minor  bigint not null default 0,
  is_current         boolean not null default true
);

create table if not exists public.fee_instalments (
  structure_id  uuid not null,
  due_date      date not null,
  percent       numeric not null
);

create table if not exists public.payments (
  id              uuid primary key default gen_random_uuid(),
  fee_account_id  uuid not null references public.fee_accounts(id),
  amount_minor    bigint not null check (amount_minor > 0),
  status          text not null,                    -- pending | succeeded | failed | refunded
  created_at      timestamptz not null default now()
);

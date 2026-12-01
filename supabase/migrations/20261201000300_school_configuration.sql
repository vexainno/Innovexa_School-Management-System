-- =====================================================================
-- School configuration. Nothing school-specific is inserted here: the
-- first school's real values are entered through the app or a
-- per-deployment configuration script, never hardcoded in migrations.
-- =====================================================================

-- ---------------------------------------------------------------------
-- school_profile: exactly one row per database (one school per project)
-- ---------------------------------------------------------------------
create table public.school_profile (
  id                uuid primary key default gen_random_uuid(),
  name              text not null check (length(btrim(name)) > 0),
  short_name        text,
  motto             text,
  logo_path         text,
  address           text,
  city              text,
  region            text,
  country_code      char(2),
  phone             text,
  email             text,
  website           text,
  registration_no   text,
  ministry_name     text,
  timezone          text not null default 'UTC',
  currency_code     char(3) not null default 'USD' check (currency_code ~ '^[A-Z]{3}$'),
  locale            text not null default 'en',
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

-- Singleton: a second row is rejected.
create unique index school_profile_singleton_idx on public.school_profile ((true));

create or replace function private.validate_timezone()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if not exists (select 1 from pg_catalog.pg_timezone_names where name = new.timezone) then
    perform private.fail('invalid_timezone', format('Unknown timezone: %s', new.timezone));
  end if;
  return new;
end;
$$;

create trigger school_profile_validate_timezone
  before insert or update of timezone on public.school_profile
  for each row execute function private.validate_timezone();

create trigger school_profile_set_updated_at
  before update on public.school_profile
  for each row execute function private.set_updated_at();

-- ---------------------------------------------------------------------
-- school_settings: flexible, validated key/value configuration.
-- Unknown keys and wrongly shaped values are rejected.
-- ---------------------------------------------------------------------
create table public.school_settings (
  id          uuid primary key default gen_random_uuid(),
  key         text not null unique,
  value       jsonb not null,
  updated_by  uuid references public.profiles (id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create or replace function private.validate_school_setting()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v jsonb := new.value;
  t text := jsonb_typeof(new.value);
begin
  case new.key
    when 'attendance.mode' then
      if t <> 'string' or v #>> '{}' not in ('daily', 'per_period') then
        perform private.fail('invalid_setting', 'attendance.mode must be "daily" or "per_period"');
      end if;
    when 'attendance.late_after_minutes' then
      if t <> 'number' or (v #>> '{}')::numeric < 0 or (v #>> '{}')::numeric > 240 then
        perform private.fail('invalid_setting', 'attendance.late_after_minutes must be a number between 0 and 240');
      end if;
    when 'communication.parent_teacher_messaging' then
      if t <> 'boolean' then
        perform private.fail('invalid_setting', 'communication.parent_teacher_messaging must be true or false');
      end if;
    when 'communication.channels' then
      if t <> 'array' or exists (
        select 1 from jsonb_array_elements_text(v) c where c not in ('in_app', 'email', 'sms')
      ) then
        perform private.fail('invalid_setting', 'communication.channels must be an array of "in_app", "email", "sms"');
      end if;
    when 'report_card.header' then
      if t <> 'object' then
        perform private.fail('invalid_setting', 'report_card.header must be an object');
      end if;
    when 'report_card.options' then
      if t <> 'object' then
        perform private.fail('invalid_setting', 'report_card.options must be an object');
      end if;
    when 'branding.colors' then
      if t <> 'object' then
        perform private.fail('invalid_setting', 'branding.colors must be an object');
      end if;
    when 'students.number_format' then
      if t <> 'string' or length(v #>> '{}') > 64 then
        perform private.fail('invalid_setting', 'students.number_format must be a short string pattern');
      end if;
    when 'finance.receipt_prefix' then
      if t <> 'string' or length(v #>> '{}') > 16 then
        perform private.fail('invalid_setting', 'finance.receipt_prefix must be a string of at most 16 characters');
      end if;
    else
      perform private.fail('unknown_setting', format('Unknown school setting: %s', new.key));
  end case;
  return new;
end;
$$;

create trigger school_settings_validate
  before insert or update on public.school_settings
  for each row execute function private.validate_school_setting();

create trigger school_settings_set_updated_at
  before update on public.school_settings
  for each row execute function private.set_updated_at();

create trigger school_settings_audit
  after insert or update or delete on public.school_settings
  for each row execute function private.audit_row_change();

-- ---------------------------------------------------------------------
-- modules: the product's module catalogue; each school toggles them.
-- The catalogue is product-level (not school-specific) data.
-- ---------------------------------------------------------------------
create table public.modules (
  id          uuid primary key default gen_random_uuid(),
  key         text not null unique check (key ~ '^[a-z][a-z0-9_]*$'),
  name        text not null,
  description text,
  is_core     boolean not null default false,
  enabled     boolean not null default true,
  sort_order  integer not null default 0,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint modules_core_always_enabled check (not is_core or enabled)
);

create trigger modules_set_updated_at
  before update on public.modules
  for each row execute function private.set_updated_at();

create trigger modules_audit
  after update on public.modules
  for each row execute function private.audit_row_change();

insert into public.modules (key, name, is_core, sort_order) values
  ('administration',  'School administration',      true,  10),
  ('students',        'Student records',            true,  20),
  ('academics',       'Academics and timetable',    true,  30),
  ('attendance',      'Attendance',                 false, 40),
  ('assessment',      'Assessment and gradebooks',  false, 50),
  ('report_cards',    'Report cards',               false, 60),
  ('online_learning', 'Assignments and online quizzes', false, 70),
  ('finance',         'Fees and finance',           false, 80),
  ('library',         'Library',                    false, 90),
  ('discipline',      'Discipline',                 false, 100),
  ('counseling',      'Counseling',                 false, 110),
  ('communication',   'Announcements and messaging', false, 120),
  ('admissions',      'Admissions',                 false, 130);

-- ---------------------------------------------------------------------
-- grade_levels: names and ordering are per school (Nursery, KG, Grade 1…)
-- ---------------------------------------------------------------------
create table public.grade_levels (
  id          uuid primary key default gen_random_uuid(),
  code        text not null unique check (length(btrim(code)) > 0),
  name        text not null check (length(btrim(name)) > 0),
  short_name  text,
  stage       text,
  sort_order  integer not null unique,
  is_active   boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create trigger grade_levels_set_updated_at
  before update on public.grade_levels
  for each row execute function private.set_updated_at();

-- ---------------------------------------------------------------------
-- academic_years. status is changed only by public.activate_academic_year()
-- (column privileges below in the grants migration).
-- ---------------------------------------------------------------------
create table public.academic_years (
  id            uuid primary key default gen_random_uuid(),
  name          text not null unique check (length(btrim(name)) > 0),
  starts_on     date not null,
  ends_on       date not null,
  status        text not null default 'planned' check (status in ('planned', 'active', 'closed')),
  activated_at  timestamptz,
  closed_at     timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint academic_years_dates check (ends_on > starts_on)
);

-- At most one active year.
create unique index academic_years_one_active_idx
  on public.academic_years ((true)) where status = 'active';

create trigger academic_years_set_updated_at
  before update on public.academic_years
  for each row execute function private.set_updated_at();

create trigger academic_years_audit
  after insert or update or delete on public.academic_years
  for each row execute function private.audit_row_change();

-- ---------------------------------------------------------------------
-- terms: semesters / terms / marking periods, optionally nested.
-- ---------------------------------------------------------------------
create table public.terms (
  id                uuid primary key default gen_random_uuid(),
  academic_year_id  uuid not null references public.academic_years (id) on delete restrict,
  parent_term_id    uuid references public.terms (id) on delete restrict,
  name              text not null check (length(btrim(name)) > 0),
  kind              text not null check (kind in ('semester', 'term', 'marking_period', 'quarter')),
  sequence          smallint not null check (sequence > 0),
  starts_on         date not null,
  ends_on           date not null,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  constraint terms_dates check (ends_on > starts_on),
  constraint terms_not_own_parent check (parent_term_id is distinct from id)
);

create unique index terms_sequence_idx
  on public.terms (academic_year_id, coalesce(parent_term_id, '00000000-0000-0000-0000-000000000000'::uuid), sequence);
create index terms_year_idx on public.terms (academic_year_id);

create or replace function private.validate_term()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  y record;
  p record;
begin
  select starts_on, ends_on into y from public.academic_years where id = new.academic_year_id;
  if new.starts_on < y.starts_on or new.ends_on > y.ends_on then
    perform private.fail('term_outside_year', 'Term dates must fall within the academic year');
  end if;
  if new.parent_term_id is not null then
    select academic_year_id, starts_on, ends_on into p from public.terms where id = new.parent_term_id;
    if p.academic_year_id <> new.academic_year_id then
      perform private.fail('term_parent_year', 'A sub-term must belong to the same academic year as its parent');
    end if;
    if new.starts_on < p.starts_on or new.ends_on > p.ends_on then
      perform private.fail('term_outside_parent', 'Sub-term dates must fall within the parent term');
    end if;
  end if;
  return new;
end;
$$;

create trigger terms_validate
  before insert or update on public.terms
  for each row execute function private.validate_term();

create trigger terms_set_updated_at
  before update on public.terms
  for each row execute function private.set_updated_at();

-- ---------------------------------------------------------------------
-- subjects and rooms
-- ---------------------------------------------------------------------
create table public.subjects (
  id          uuid primary key default gen_random_uuid(),
  code        text not null unique check (length(btrim(code)) > 0),
  name        text not null check (length(btrim(name)) > 0),
  short_name  text,
  description text,
  is_active   boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create trigger subjects_set_updated_at
  before update on public.subjects
  for each row execute function private.set_updated_at();

create table public.rooms (
  id          uuid primary key default gen_random_uuid(),
  code        text not null unique check (length(btrim(code)) > 0),
  name        text not null,
  building    text,
  kind        text,
  capacity    integer check (capacity is null or capacity > 0),
  is_active   boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create trigger rooms_set_updated_at
  before update on public.rooms
  for each row execute function private.set_updated_at();

-- ---------------------------------------------------------------------
-- class_sections: year-scoped, so last year's classes stay intact when
-- next year's are created. homeroom staff is added in the identity migration.
-- ---------------------------------------------------------------------
create table public.class_sections (
  id                uuid primary key default gen_random_uuid(),
  academic_year_id  uuid not null references public.academic_years (id) on delete restrict,
  grade_level_id    uuid not null references public.grade_levels (id) on delete restrict,
  name              text not null check (length(btrim(name)) > 0),
  display_name      text,
  room_id           uuid references public.rooms (id) on delete set null,
  capacity          integer check (capacity is null or capacity > 0),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  constraint class_sections_unique_name unique (academic_year_id, grade_level_id, name),
  -- target for composite FKs that guarantee year consistency
  constraint class_sections_id_year_key unique (id, academic_year_id)
);

create index class_sections_grade_idx on public.class_sections (grade_level_id);

create trigger class_sections_set_updated_at
  before update on public.class_sections
  for each row execute function private.set_updated_at();

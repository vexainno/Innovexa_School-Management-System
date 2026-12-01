-- =====================================================================
-- Identity: staff, students, guardians, verified guardian links and
-- year-scoped enrollments.
--
-- A person record (staff/student/guardian) can exist before it has a
-- login. profile_id links it to a Supabase Auth user once activated.
-- =====================================================================

-- Ensures a person record links only to a profile of the matching type.
create or replace function private.check_profile_account_type()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_expected text := tg_argv[0];
  v_actual text;
begin
  if new.profile_id is null then
    return new;
  end if;
  select account_type into v_actual from public.profiles where id = new.profile_id;
  if v_actual is distinct from v_expected then
    perform private.fail('profile_type_mismatch',
      format('%s records can only be linked to %s accounts', tg_table_name, v_expected));
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------------
-- staff
-- ---------------------------------------------------------------------
create table public.staff (
  id                 uuid primary key default gen_random_uuid(),
  profile_id         uuid unique references public.profiles (id) on delete set null,
  staff_no           text not null unique check (length(btrim(staff_no)) > 0),
  first_name         text not null check (length(btrim(first_name)) > 0),
  last_name          text not null check (length(btrim(last_name)) > 0),
  other_names        text,
  gender             text check (gender in ('M', 'F')),
  email              text,
  phone              text,
  position           text,
  staff_category     text not null default 'teaching' check (staff_category in ('teaching', 'administration', 'support')),
  employment_status  text not null default 'active' check (employment_status in ('active', 'on_leave', 'suspended', 'left')),
  hired_on           date,
  left_on            date,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  constraint staff_left_after_hired check (left_on is null or hired_on is null or left_on >= hired_on)
);

create index staff_name_idx on public.staff (last_name, first_name);

create trigger staff_profile_type
  before insert or update of profile_id on public.staff
  for each row execute function private.check_profile_account_type('staff');

create trigger staff_set_updated_at
  before update on public.staff
  for each row execute function private.set_updated_at();

create trigger staff_audit
  after insert or update or delete on public.staff
  for each row execute function private.audit_row_change();

alter table public.class_sections
  add column homeroom_staff_id uuid references public.staff (id) on delete set null;
create index class_sections_homeroom_idx on public.class_sections (homeroom_staff_id);

-- ---------------------------------------------------------------------
-- students. status changes go through enrollment RPCs.
-- ---------------------------------------------------------------------
create table public.students (
  id              uuid primary key default gen_random_uuid(),
  profile_id      uuid unique references public.profiles (id) on delete set null,
  student_no      text not null unique check (length(btrim(student_no)) > 0),
  first_name      text not null check (length(btrim(first_name)) > 0),
  last_name       text not null check (length(btrim(last_name)) > 0),
  middle_name     text,
  gender          text check (gender in ('M', 'F')),
  date_of_birth   date,
  admission_date  date,
  address         text,
  status          text not null default 'active'
                  check (status in ('active', 'transferred', 'withdrawn', 'graduated')),
  status_note     text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create index students_name_idx on public.students (last_name, first_name);
create index students_status_idx on public.students (status);

create trigger students_profile_type
  before insert or update of profile_id on public.students
  for each row execute function private.check_profile_account_type('student');

create trigger students_set_updated_at
  before update on public.students
  for each row execute function private.set_updated_at();

create trigger students_audit
  after insert or update or delete on public.students
  for each row execute function private.audit_row_change();

-- ---------------------------------------------------------------------
-- guardians
-- ---------------------------------------------------------------------
create table public.guardians (
  id          uuid primary key default gen_random_uuid(),
  profile_id  uuid unique references public.profiles (id) on delete set null,
  first_name  text not null check (length(btrim(first_name)) > 0),
  last_name   text not null check (length(btrim(last_name)) > 0),
  phone       text,
  email       text,
  address     text,
  occupation  text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index guardians_name_idx on public.guardians (last_name, first_name);

create trigger guardians_profile_type
  before insert or update of profile_id on public.guardians
  for each row execute function private.check_profile_account_type('guardian');

create trigger guardians_set_updated_at
  before update on public.guardians
  for each row execute function private.set_updated_at();

create trigger guardians_audit
  after insert or update or delete on public.guardians
  for each row execute function private.audit_row_change();

-- ---------------------------------------------------------------------
-- guardian_links: a guardian sees a child's records only when the link
-- is 'verified'. Verification/revocation happen through RPCs only.
-- ---------------------------------------------------------------------
create table public.guardian_links (
  id                uuid primary key default gen_random_uuid(),
  guardian_id       uuid not null references public.guardians (id) on delete cascade,
  student_id        uuid not null references public.students (id) on delete cascade,
  relationship      text not null check (length(btrim(relationship)) > 0),
  is_primary        boolean not null default false,
  can_pickup        boolean not null default false,
  receives_reports  boolean not null default true,
  status            text not null default 'pending' check (status in ('pending', 'verified', 'revoked')),
  verified_at       timestamptz,
  verified_by       uuid references public.profiles (id) on delete set null,
  revoked_at        timestamptz,
  revoked_reason    text,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  constraint guardian_links_unique unique (guardian_id, student_id),
  constraint guardian_links_verified_consistency
    check ((status = 'verified') = (verified_at is not null) or status = 'revoked')
);

create index guardian_links_student_idx on public.guardian_links (student_id);
create unique index guardian_links_one_primary_idx
  on public.guardian_links (student_id) where is_primary and status <> 'revoked';

create trigger guardian_links_set_updated_at
  before update on public.guardian_links
  for each row execute function private.set_updated_at();

create trigger guardian_links_audit
  after insert or update or delete on public.guardian_links
  for each row execute function private.audit_row_change();

-- ---------------------------------------------------------------------
-- enrollments: which section a student is in, per academic year.
-- Composite FK guarantees the section belongs to the same year.
-- Rows are never deleted when a student moves; they are ended.
-- ---------------------------------------------------------------------
create table public.enrollments (
  id                uuid primary key default gen_random_uuid(),
  student_id        uuid not null references public.students (id) on delete restrict,
  academic_year_id  uuid not null references public.academic_years (id) on delete restrict,
  class_section_id  uuid not null,
  status            text not null default 'active'
                    check (status in ('active', 'completed', 'moved', 'transferred', 'withdrawn', 'graduated')),
  enrolled_on       date not null default current_date,
  ended_on          date,
  end_reason        text,
  created_by        uuid references public.profiles (id) on delete set null,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  constraint enrollments_section_year_fk
    foreign key (class_section_id, academic_year_id)
    references public.class_sections (id, academic_year_id) on delete restrict,
  constraint enrollments_end_consistency
    check ((status = 'active') = (ended_on is null)),
  constraint enrollments_dates check (ended_on is null or ended_on >= enrolled_on)
);

-- One active enrollment per student per year.
create unique index enrollments_one_active_idx
  on public.enrollments (student_id, academic_year_id) where status = 'active';
create index enrollments_section_idx on public.enrollments (class_section_id) where status = 'active';
create index enrollments_student_idx on public.enrollments (student_id);

create trigger enrollments_set_updated_at
  before update on public.enrollments
  for each row execute function private.set_updated_at();

create trigger enrollments_audit
  after insert or update or delete on public.enrollments
  for each row execute function private.audit_row_change();

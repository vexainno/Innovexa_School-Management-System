-- =====================================================================
-- Academic structure: who teaches what, and the published timetable.
-- =====================================================================

create table public.teaching_assignments (
  id                uuid primary key default gen_random_uuid(),
  academic_year_id  uuid not null references public.academic_years (id) on delete restrict,
  class_section_id  uuid not null,
  subject_id        uuid not null references public.subjects (id) on delete restrict,
  staff_id          uuid not null references public.staff (id) on delete restrict,
  assignment_role   text not null default 'subject_teacher' check (assignment_role in ('subject_teacher', 'co_teacher')),
  starts_on         date,
  ends_on           date,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  constraint teaching_assignments_section_year_fk
    foreign key (class_section_id, academic_year_id)
    references public.class_sections (id, academic_year_id) on delete restrict,
  constraint teaching_assignments_unique unique (class_section_id, subject_id, staff_id),
  constraint teaching_assignments_dates check (ends_on is null or starts_on is null or ends_on >= starts_on)
);

create index teaching_assignments_staff_idx on public.teaching_assignments (staff_id, academic_year_id);
create index teaching_assignments_subject_idx on public.teaching_assignments (subject_id);

create trigger teaching_assignments_set_updated_at
  before update on public.teaching_assignments
  for each row execute function private.set_updated_at();

create trigger teaching_assignments_audit
  after insert or update or delete on public.teaching_assignments
  for each row execute function private.audit_row_change();

-- ---------------------------------------------------------------------
-- timetable_versions: draft → published → archived. Only one published
-- version per academic year. Status changes go through RPC.
-- bell_schedule holds the day structure (assembly, lessons, breaks…) as
-- the existing schedule builder models it.
-- ---------------------------------------------------------------------
create table public.timetable_versions (
  id                uuid primary key default gen_random_uuid(),
  academic_year_id  uuid not null references public.academic_years (id) on delete restrict,
  term_id           uuid references public.terms (id) on delete restrict,
  name              text not null check (length(btrim(name)) > 0),
  status            text not null default 'draft' check (status in ('draft', 'published', 'archived')),
  school_days       smallint[] not null default '{1,2,3,4,5}'
                    check (school_days <@ '{1,2,3,4,5,6,7}'::smallint[] and cardinality(school_days) > 0),
  bell_schedule     jsonb not null default '[]'::jsonb check (jsonb_typeof(bell_schedule) = 'array'),
  effective_from    date,
  published_at      timestamptz,
  published_by      uuid references public.profiles (id) on delete set null,
  created_by        uuid references public.profiles (id) on delete set null,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  constraint timetable_versions_published_consistency
    check ((status = 'draft') = (published_at is null))
);

create unique index timetable_versions_one_published_idx
  on public.timetable_versions (academic_year_id) where status = 'published';

create trigger timetable_versions_set_updated_at
  before update on public.timetable_versions
  for each row execute function private.set_updated_at();

create trigger timetable_versions_audit
  after insert or update or delete on public.timetable_versions
  for each row execute function private.audit_row_change();

-- ---------------------------------------------------------------------
-- timetable_slots: one lesson in one period on one weekday.
-- Constraints prevent double-booking a section, a teacher or a room.
-- ---------------------------------------------------------------------
create table public.timetable_slots (
  id                    uuid primary key default gen_random_uuid(),
  timetable_version_id  uuid not null references public.timetable_versions (id) on delete cascade,
  weekday               smallint not null check (weekday between 1 and 7),
  period                smallint not null check (period between 1 and 20),
  class_section_id      uuid not null references public.class_sections (id) on delete restrict,
  subject_id            uuid not null references public.subjects (id) on delete restrict,
  staff_id              uuid references public.staff (id) on delete set null,
  room_id               uuid references public.rooms (id) on delete set null,
  starts_at             time,
  ends_at               time,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  constraint timetable_slots_times check (ends_at is null or starts_at is null or ends_at > starts_at),
  constraint timetable_slots_section_unique unique (timetable_version_id, weekday, period, class_section_id)
);

create unique index timetable_slots_teacher_unique
  on public.timetable_slots (timetable_version_id, weekday, period, staff_id) where staff_id is not null;
create unique index timetable_slots_room_unique
  on public.timetable_slots (timetable_version_id, weekday, period, room_id) where room_id is not null;
create index timetable_slots_section_idx on public.timetable_slots (class_section_id);
create index timetable_slots_staff_idx on public.timetable_slots (staff_id);

create trigger timetable_slots_set_updated_at
  before update on public.timetable_slots
  for each row execute function private.set_updated_at();

-- Slots of a published or archived version are frozen; the section must
-- belong to the version's academic year.
create or replace function private.validate_timetable_slot()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_version record;
  v_row public.timetable_slots := coalesce(new, old);
begin
  select status, academic_year_id into v_version
  from public.timetable_versions where id = v_row.timetable_version_id;

  if v_version.status <> 'draft' then
    perform private.fail('timetable_frozen', 'Published or archived timetables cannot be edited; create a new draft version');
  end if;

  if tg_op <> 'DELETE' and not exists (
    select 1 from public.class_sections
    where id = new.class_section_id and academic_year_id = v_version.academic_year_id
  ) then
    perform private.fail('timetable_section_year', 'The class section does not belong to this timetable''s academic year');
  end if;

  return v_row;
end;
$$;

create trigger timetable_slots_validate
  before insert or update or delete on public.timetable_slots
  for each row execute function private.validate_timetable_slot();

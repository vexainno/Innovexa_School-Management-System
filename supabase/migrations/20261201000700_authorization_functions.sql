-- =====================================================================
-- Authorization functions used by RLS policies and RPCs.
--
-- All are SECURITY DEFINER with an empty search_path so they can read
-- the access-control tables regardless of the caller's own RLS, and
-- they live in `private`, which the API does not expose.
-- Every check starts from auth.uid(); a disabled profile has no access.
-- =====================================================================

create or replace function private.is_active_user()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and status = 'active'
  );
$$;

create or replace function private.account_type()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select account_type from public.profiles
  where id = auth.uid() and status = 'active';
$$;

-- Permissions held directly through live role grants.
create or replace function private.role_permission_keys(p_profile_id uuid)
returns setof text
language sql
stable
security definer
set search_path = ''
as $$
  select distinct p.key
  from public.user_roles ur
  join public.role_permissions rp on rp.role_id = ur.role_id
  join public.permissions p on p.id = rp.permission_id
  join public.profiles pr on pr.id = ur.profile_id
  where ur.profile_id = p_profile_id
    and pr.status = 'active'
    and ur.revoked_at is null
    and (ur.expires_at is null or ur.expires_at > now());
$$;

-- Effective permissions = own role permissions + live delegations whose
-- delegator still holds the permission through a role (no re-delegation).
create or replace function private.effective_permission_keys(p_profile_id uuid)
returns setof text
language sql
stable
security definer
set search_path = ''
as $$
  select k from private.role_permission_keys(p_profile_id) as k
  union
  select p.key
  from public.delegations d
  join public.permissions p on p.id = d.permission_id
  join public.profiles pr on pr.id = d.delegate_id
  where d.delegate_id = p_profile_id
    and pr.status = 'active'
    and d.revoked_at is null
    and now() >= d.starts_at and now() < d.ends_at
    and p.delegable
    and p.key in (select private.role_permission_keys(d.delegator_id));
$$;

create or replace function private.has_permission(p_key text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select auth.uid() is not null
     and exists (select 1 from private.effective_permission_keys(auth.uid()) as k where k = p_key);
$$;

create or replace function private.current_staff_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select s.id from public.staff s
  join public.profiles p on p.id = s.profile_id
  where s.profile_id = auth.uid() and p.status = 'active' and s.employment_status <> 'left';
$$;

create or replace function private.current_student_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select s.id from public.students s
  join public.profiles p on p.id = s.profile_id
  where s.profile_id = auth.uid() and p.status = 'active';
$$;

create or replace function private.current_guardian_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select g.id from public.guardians g
  join public.profiles p on p.id = g.profile_id
  where g.profile_id = auth.uid() and p.status = 'active';
$$;

create or replace function private.active_academic_year_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select id from public.academic_years where status = 'active';
$$;

-- ---------------------------------------------------------------------
-- Relationship checks
-- ---------------------------------------------------------------------

-- The caller is the student.
create or replace function private.is_student_self(p_student_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_student_id is not null and p_student_id = private.current_student_id();
$$;

-- The caller is a guardian with a VERIFIED link to the student.
create or replace function private.is_verified_guardian_of(p_student_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.guardian_links gl
    where gl.student_id = p_student_id
      and gl.guardian_id = private.current_guardian_id()
      and gl.status = 'verified'
  );
$$;

-- The caller teaches (or is homeroom teacher of) the section in the active year.
create or replace function private.teaches_section(p_section_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.class_sections cs
    join public.academic_years y on y.id = cs.academic_year_id and y.status = 'active'
    where cs.id = p_section_id
      and (
        cs.homeroom_staff_id = private.current_staff_id()
        or exists (
          select 1 from public.teaching_assignments ta
          where ta.class_section_id = cs.id
            and ta.staff_id = private.current_staff_id()
            and (ta.ends_on is null or ta.ends_on >= current_date)
        )
      )
  );
$$;

-- The caller teaches the subject in the section (active year).
create or replace function private.teaches_subject_in_section(p_section_id uuid, p_subject_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.teaching_assignments ta
    join public.academic_years y on y.id = ta.academic_year_id and y.status = 'active'
    where ta.class_section_id = p_section_id
      and ta.subject_id = p_subject_id
      and ta.staff_id = private.current_staff_id()
      and (ta.ends_on is null or ta.ends_on >= current_date)
  );
$$;

-- The caller teaches a section the student is actively enrolled in.
create or replace function private.teaches_student(p_student_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.enrollments e
    where e.student_id = p_student_id
      and e.status = 'active'
      and private.teaches_section(e.class_section_id)
  );
$$;

-- Single entry point for "may the caller see this student's record".
create or replace function private.can_view_student(p_student_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.is_active_user() and (
       private.has_permission('student.view_all')
    or private.is_student_self(p_student_id)
    or private.is_verified_guardian_of(p_student_id)
    or private.teaches_student(p_student_id)
  );
$$;

-- Lock everything down, then grant only to the roles that evaluate RLS.
revoke all on all functions in schema private from public, anon;
grant execute on all functions in schema private to authenticated, service_role;

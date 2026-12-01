-- =====================================================================
-- Workflow RPCs (exposed via PostgREST as /rest/v1/rpc/<name>).
--
-- Each function: SECURITY DEFINER, empty search_path, checks the caller's
-- permission itself, validates input, runs in a single transaction and
-- writes an audit entry. Clients cannot change these status fields any
-- other way (see column privileges in the RLS migration).
-- =====================================================================

-- ---------------------------------------------------------------------
-- Public branding for the sign-in page (callable without signing in).
-- ---------------------------------------------------------------------
create or replace function public.get_school_branding()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select jsonb_build_object(
       'name', name, 'short_name', short_name, 'motto', motto, 'logo_path', logo_path)
     from public.school_profile limit 1),
    '{}'::jsonb);
$$;

-- ---------------------------------------------------------------------
-- Everything the frontend needs to build the session: who am I, which
-- roles and permissions do I hold, which records am I linked to.
-- The frontend uses this for UX only; the database still enforces.
-- ---------------------------------------------------------------------
create or replace function public.get_my_access()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_profile public.profiles;
begin
  if v_uid is null then
    perform private.fail('not_authenticated', 'Sign in required');
  end if;

  select * into v_profile from public.profiles where id = v_uid;
  if not found then
    perform private.fail('no_profile', 'This account has no profile');
  end if;

  return jsonb_build_object(
    'profile', jsonb_build_object(
      'id', v_profile.id,
      'display_name', v_profile.display_name,
      'account_type', v_profile.account_type,
      'status', v_profile.status),
    'roles', coalesce((
      select jsonb_agg(jsonb_build_object('key', r.key, 'name', r.name, 'expires_at', ur.expires_at) order by r.key)
      from public.user_roles ur join public.roles r on r.id = ur.role_id
      where ur.profile_id = v_uid and ur.revoked_at is null
        and (ur.expires_at is null or ur.expires_at > now())
        and v_profile.status = 'active'), '[]'::jsonb),
    'permissions', coalesce((
      select jsonb_agg(k order by k) from private.effective_permission_keys(v_uid) as k), '[]'::jsonb),
    'staff_id', private.current_staff_id(),
    'student_id', private.current_student_id(),
    'guardian_id', private.current_guardian_id(),
    'linked_student_ids', coalesce((
      select jsonb_agg(gl.student_id)
      from public.guardian_links gl
      where gl.guardian_id = private.current_guardian_id() and gl.status = 'verified'), '[]'::jsonb),
    'active_academic_year_id', private.active_academic_year_id(),
    'enabled_modules', coalesce((
      select jsonb_agg(key order by sort_order) from public.modules where enabled), '[]'::jsonb)
  );
end;
$$;

-- ---------------------------------------------------------------------
-- Academic year activation: closes the current active year and activates
-- the chosen planned year atomically.
-- ---------------------------------------------------------------------
create or replace function public.activate_academic_year(p_academic_year_id uuid)
returns public.academic_years
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_year public.academic_years;
  v_prev uuid;
begin
  if not private.has_permission('academic_year.manage') then
    perform private.fail('forbidden', 'You do not have permission to activate academic years');
  end if;

  select * into v_year from public.academic_years where id = p_academic_year_id for update;
  if not found then
    perform private.fail('not_found', 'Academic year not found');
  end if;
  if v_year.status <> 'planned' then
    perform private.fail('invalid_state', format('Only a planned year can be activated (this one is %s)', v_year.status));
  end if;
  if not exists (select 1 from public.terms where academic_year_id = v_year.id) then
    perform private.fail('no_terms', 'Add at least one term before activating the academic year');
  end if;

  update public.academic_years
     set status = 'closed', closed_at = now()
   where status = 'active'
  returning id into v_prev;

  update public.academic_years
     set status = 'active', activated_at = now()
   where id = v_year.id
  returning * into v_year;

  perform private.write_audit('academic_year.activate', 'academic_years', v_year.id, null, null,
    jsonb_build_object('closed_year_id', v_prev));
  return v_year;
end;
$$;

-- ---------------------------------------------------------------------
-- Enrollment operations
-- ---------------------------------------------------------------------
create or replace function public.enroll_student(
  p_student_id uuid,
  p_class_section_id uuid,
  p_enrolled_on date default current_date
)
returns public.enrollments
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_section public.class_sections;
  v_year_status text;
  v_student_status text;
  v_row public.enrollments;
begin
  if not private.has_permission('enrollment.manage') then
    perform private.fail('forbidden', 'You do not have permission to enroll students');
  end if;

  select status into v_student_status from public.students where id = p_student_id for update;
  if not found then
    perform private.fail('not_found', 'Student not found');
  end if;
  if v_student_status <> 'active' then
    perform private.fail('invalid_state', format('Cannot enroll a student whose status is %s', v_student_status));
  end if;

  select * into v_section from public.class_sections where id = p_class_section_id;
  if not found then
    perform private.fail('not_found', 'Class section not found');
  end if;
  select status into v_year_status from public.academic_years where id = v_section.academic_year_id;
  if v_year_status = 'closed' then
    perform private.fail('year_closed', 'Cannot enroll into a closed academic year');
  end if;

  if exists (select 1 from public.enrollments
             where student_id = p_student_id and academic_year_id = v_section.academic_year_id and status = 'active') then
    perform private.fail('already_enrolled', 'The student already has an active enrollment this year; move them instead');
  end if;

  if v_section.capacity is not null and (
    select count(*) from public.enrollments where class_section_id = v_section.id and status = 'active'
  ) >= v_section.capacity then
    perform private.fail('section_full', 'The class section is at capacity');
  end if;

  insert into public.enrollments (student_id, academic_year_id, class_section_id, enrolled_on, created_by)
  values (p_student_id, v_section.academic_year_id, v_section.id, coalesce(p_enrolled_on, current_date), auth.uid())
  returning * into v_row;

  return v_row;
end;
$$;

create or replace function public.move_student_section(
  p_enrollment_id uuid,
  p_new_class_section_id uuid,
  p_effective_on date default current_date
)
returns public.enrollments
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old public.enrollments;
  v_section public.class_sections;
  v_new public.enrollments;
begin
  if not private.has_permission('enrollment.manage') then
    perform private.fail('forbidden', 'You do not have permission to move students');
  end if;

  select * into v_old from public.enrollments where id = p_enrollment_id for update;
  if not found or v_old.status <> 'active' then
    perform private.fail('invalid_state', 'Only an active enrollment can be moved');
  end if;
  select * into v_section from public.class_sections where id = p_new_class_section_id;
  if not found or v_section.academic_year_id <> v_old.academic_year_id then
    perform private.fail('invalid_section', 'The new section must belong to the same academic year');
  end if;
  if v_section.id = v_old.class_section_id then
    perform private.fail('invalid_section', 'The student is already in this section');
  end if;
  if p_effective_on < v_old.enrolled_on then
    perform private.fail('invalid_date', 'The move date cannot be before the original enrollment date');
  end if;

  update public.enrollments
     set status = 'moved', ended_on = p_effective_on, end_reason = 'Moved to another section'
   where id = v_old.id;

  insert into public.enrollments (student_id, academic_year_id, class_section_id, enrolled_on, created_by)
  values (v_old.student_id, v_old.academic_year_id, v_section.id, p_effective_on, auth.uid())
  returning * into v_new;

  return v_new;
end;
$$;

create or replace function public.end_enrollment(
  p_enrollment_id uuid,
  p_outcome text,
  p_ended_on date default current_date,
  p_reason text default null
)
returns public.enrollments
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.enrollments;
begin
  if not private.has_permission('enrollment.manage') then
    perform private.fail('forbidden', 'You do not have permission to end enrollments');
  end if;
  if p_outcome not in ('completed', 'transferred', 'withdrawn', 'graduated') then
    perform private.fail('invalid_outcome', 'Outcome must be completed, transferred, withdrawn or graduated');
  end if;
  if p_outcome in ('transferred', 'withdrawn') and nullif(btrim(p_reason), '') is null then
    perform private.fail('reason_required', 'A reason is required for transfers and withdrawals');
  end if;

  select * into v_row from public.enrollments where id = p_enrollment_id for update;
  if not found or v_row.status <> 'active' then
    perform private.fail('invalid_state', 'Only an active enrollment can be ended');
  end if;

  update public.enrollments
     set status = p_outcome, ended_on = coalesce(p_ended_on, current_date), end_reason = p_reason
   where id = v_row.id
  returning * into v_row;

  if p_outcome in ('transferred', 'withdrawn', 'graduated') then
    update public.students set status = p_outcome, status_note = p_reason where id = v_row.student_id;
  end if;

  return v_row;
end;
$$;

-- ---------------------------------------------------------------------
-- Role assignment. Callers with users.manage may only grant roles whose
-- permissions they themselves hold (no privilege escalation); holders of
-- roles.manage may grant any role. Nobody may change their own roles.
-- ---------------------------------------------------------------------
create or replace function private.assert_can_grant_role(p_role_id uuid, p_target uuid)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not (private.has_permission('users.manage') or private.has_permission('roles.manage')) then
    perform private.fail('forbidden', 'You do not have permission to manage user roles');
  end if;
  if p_target = auth.uid() then
    perform private.fail('self_grant', 'You cannot change your own roles');
  end if;
  if not private.has_permission('roles.manage') and exists (
    select 1 from public.role_permissions rp
    join public.permissions p on p.id = rp.permission_id
    where rp.role_id = p_role_id
      and p.key not in (select private.effective_permission_keys(auth.uid()))
  ) then
    perform private.fail('escalation', 'You cannot grant a role with permissions you do not hold');
  end if;
end;
$$;

create or replace function public.assign_role(
  p_profile_id uuid,
  p_role_key text,
  p_expires_at timestamptz default null
)
returns public.user_roles
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role public.roles;
  v_row public.user_roles;
begin
  select * into v_role from public.roles where key = p_role_key;
  if not found then
    perform private.fail('not_found', format('Role %s not found', p_role_key));
  end if;
  perform private.assert_can_grant_role(v_role.id, p_profile_id);

  if not exists (select 1 from public.profiles where id = p_profile_id) then
    perform private.fail('not_found', 'User not found');
  end if;
  if exists (select 1 from public.user_roles
             where profile_id = p_profile_id and role_id = v_role.id and revoked_at is null) then
    perform private.fail('already_granted', 'The user already has this role');
  end if;

  insert into public.user_roles (profile_id, role_id, granted_by, expires_at)
  values (p_profile_id, v_role.id, auth.uid(), p_expires_at)
  returning * into v_row;
  return v_row;
end;
$$;

create or replace function public.revoke_role(p_user_role_id uuid)
returns public.user_roles
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.user_roles;
begin
  select * into v_row from public.user_roles where id = p_user_role_id for update;
  if not found or v_row.revoked_at is not null then
    perform private.fail('invalid_state', 'Role grant not found or already revoked');
  end if;
  perform private.assert_can_grant_role(v_row.role_id, v_row.profile_id);

  update public.user_roles set revoked_at = now(), revoked_by = auth.uid()
   where id = v_row.id returning * into v_row;
  return v_row;
end;
$$;

-- ---------------------------------------------------------------------
-- Guardian verification
-- ---------------------------------------------------------------------
create or replace function public.verify_guardian_link(p_link_id uuid)
returns public.guardian_links
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.guardian_links;
begin
  if not private.has_permission('guardian.verify') then
    perform private.fail('forbidden', 'You do not have permission to verify guardians');
  end if;
  select * into v_row from public.guardian_links where id = p_link_id for update;
  if not found then
    perform private.fail('not_found', 'Guardian link not found');
  end if;
  if v_row.status <> 'pending' then
    perform private.fail('invalid_state', format('Only a pending link can be verified (this one is %s)', v_row.status));
  end if;

  update public.guardian_links
     set status = 'verified', verified_at = now(), verified_by = auth.uid()
   where id = v_row.id returning * into v_row;
  return v_row;
end;
$$;

create or replace function public.revoke_guardian_link(p_link_id uuid, p_reason text)
returns public.guardian_links
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.guardian_links;
begin
  if not private.has_permission('guardian.verify') then
    perform private.fail('forbidden', 'You do not have permission to revoke guardian links');
  end if;
  if nullif(btrim(p_reason), '') is null then
    perform private.fail('reason_required', 'A reason is required');
  end if;
  select * into v_row from public.guardian_links where id = p_link_id for update;
  if not found or v_row.status = 'revoked' then
    perform private.fail('invalid_state', 'Guardian link not found or already revoked');
  end if;

  update public.guardian_links
     set status = 'revoked', revoked_at = now(), revoked_reason = p_reason, is_primary = false
   where id = v_row.id returning * into v_row;
  return v_row;
end;
$$;

-- ---------------------------------------------------------------------
-- Delegation
-- ---------------------------------------------------------------------
create or replace function public.create_delegation(
  p_delegate_id uuid,
  p_permission_key text,
  p_ends_at timestamptz,
  p_reason text,
  p_starts_at timestamptz default now()
)
returns public.delegations
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_perm public.permissions;
  v_row public.delegations;
begin
  if not private.is_active_user() then
    perform private.fail('forbidden', 'Your account is not active');
  end if;
  select * into v_perm from public.permissions where key = p_permission_key;
  if not found then
    perform private.fail('not_found', 'Permission not found');
  end if;
  if not v_perm.delegable then
    perform private.fail('not_delegable', 'This permission cannot be delegated');
  end if;
  if p_permission_key not in (select private.role_permission_keys(auth.uid())) then
    perform private.fail('forbidden', 'You can only delegate permissions you hold through your own roles');
  end if;
  if not exists (select 1 from public.profiles
                 where id = p_delegate_id and account_type = 'staff' and status = 'active') then
    perform private.fail('invalid_delegate', 'Delegations can only be made to an active staff account');
  end if;

  insert into public.delegations (delegator_id, delegate_id, permission_id, starts_at, ends_at, reason)
  values (auth.uid(), p_delegate_id, v_perm.id, coalesce(p_starts_at, now()), p_ends_at, p_reason)
  returning * into v_row;
  return v_row;
end;
$$;

create or replace function public.revoke_delegation(p_delegation_id uuid)
returns public.delegations
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.delegations;
begin
  select * into v_row from public.delegations where id = p_delegation_id for update;
  if not found or v_row.revoked_at is not null then
    perform private.fail('invalid_state', 'Delegation not found or already revoked');
  end if;
  if v_row.delegator_id <> auth.uid() and not private.has_permission('delegation.manage') then
    perform private.fail('forbidden', 'Only the delegator or an administrator can revoke this delegation');
  end if;

  update public.delegations set revoked_at = now(), revoked_by = auth.uid()
   where id = v_row.id returning * into v_row;
  return v_row;
end;
$$;

-- ---------------------------------------------------------------------
-- Timetable publishing: archives the previously published version for
-- the year and freezes the new one.
-- ---------------------------------------------------------------------
create or replace function public.publish_timetable_version(p_version_id uuid)
returns public.timetable_versions
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.timetable_versions;
begin
  if not private.has_permission('timetable.manage') then
    perform private.fail('forbidden', 'You do not have permission to publish timetables');
  end if;
  select * into v_row from public.timetable_versions where id = p_version_id for update;
  if not found or v_row.status <> 'draft' then
    perform private.fail('invalid_state', 'Only a draft timetable can be published');
  end if;
  if not exists (select 1 from public.timetable_slots where timetable_version_id = v_row.id) then
    perform private.fail('empty_timetable', 'The timetable has no lessons');
  end if;

  update public.timetable_versions set status = 'archived'
   where academic_year_id = v_row.academic_year_id and status = 'published';

  update public.timetable_versions
     set status = 'published', published_at = now(), published_by = auth.uid(),
         effective_from = coalesce(effective_from, current_date)
   where id = v_row.id returning * into v_row;
  return v_row;
end;
$$;

-- ---------------------------------------------------------------------
-- Account status: disabling also revokes every session immediately.
-- (Already-issued access tokens are rejected by RLS too, because every
-- check requires an active profile.)
-- ---------------------------------------------------------------------
create or replace function public.set_account_status(
  p_profile_id uuid,
  p_status text,
  p_reason text default null
)
returns public.profiles
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.profiles;
begin
  if not private.has_permission('users.manage') then
    perform private.fail('forbidden', 'You do not have permission to manage accounts');
  end if;
  if p_profile_id = auth.uid() then
    perform private.fail('self_change', 'You cannot change the status of your own account');
  end if;
  if p_status not in ('active', 'disabled') then
    perform private.fail('invalid_status', 'Status must be active or disabled');
  end if;
  if p_status = 'disabled' and nullif(btrim(p_reason), '') is null then
    perform private.fail('reason_required', 'A reason is required to disable an account');
  end if;
  if not private.has_permission('roles.manage')
     and 'roles.manage' in (select private.role_permission_keys(p_profile_id)) then
    perform private.fail('forbidden', 'Only a school administrator can change an administrator''s account');
  end if;

  select * into v_row from public.profiles where id = p_profile_id for update;
  if not found then
    perform private.fail('not_found', 'User not found');
  end if;

  update public.profiles
     set status = p_status,
         disabled_at = case when p_status = 'disabled' then now() end,
         disabled_reason = case when p_status = 'disabled' then p_reason end
   where id = p_profile_id returning * into v_row;

  if p_status = 'disabled' then
    delete from auth.refresh_tokens where user_id = p_profile_id::text;
    delete from auth.sessions where user_id = p_profile_id;
  end if;

  return v_row;
end;
$$;

-- ---------------------------------------------------------------------
-- Grants: RPCs are for signed-in users; branding is also public.
-- ---------------------------------------------------------------------
revoke execute on all functions in schema public from public, anon;
grant execute on function public.get_school_branding() to anon, authenticated;
grant execute on function
  public.get_my_access(),
  public.activate_academic_year(uuid),
  public.enroll_student(uuid, uuid, date),
  public.move_student_section(uuid, uuid, date),
  public.end_enrollment(uuid, text, date, text),
  public.assign_role(uuid, text, timestamptz),
  public.revoke_role(uuid),
  public.verify_guardian_link(uuid),
  public.revoke_guardian_link(uuid, text),
  public.create_delegation(uuid, text, timestamptz, text, timestamptz),
  public.revoke_delegation(uuid),
  public.publish_timetable_version(uuid),
  public.set_account_status(uuid, text, text)
to authenticated;

revoke all on function private.assert_can_grant_role(uuid, uuid) from public, anon;
grant execute on function private.assert_can_grant_role(uuid, uuid) to authenticated, service_role;

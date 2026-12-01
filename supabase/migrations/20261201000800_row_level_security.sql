-- =====================================================================
-- Row Level Security and table privileges.
--
-- Model:
--   * anon has no table access at all (public branding goes through an RPC).
--   * authenticated gets the minimum table/column privileges; RLS then
--     decides which rows. No policy = no access (deny by default).
--   * Workflow/status columns (academic year status, enrollment, guardian
--     verification, role grants, delegations) have NO direct write
--     privilege; they change only through the RPCs in the next migration.
--   * profile_id link columns cannot be set by clients, so no one can
--     attach a staff/student/guardian record to their own login.
-- Helper calls are wrapped in (select …) so Postgres evaluates them once
-- per statement rather than once per row.
-- =====================================================================

do $$
declare t text;
begin
  foreach t in array array[
    'profiles','audit_log','school_profile','school_settings','modules','grade_levels',
    'academic_years','terms','subjects','rooms','class_sections','staff','students',
    'guardians','guardian_links','enrollments','permissions','roles','role_permissions',
    'user_roles','delegations','teaching_assignments','timetable_versions','timetable_slots'
  ] loop
    -- ENABLE (not FORCE): the table owner, which runs the SECURITY DEFINER
    -- helpers and RPCs, must bypass RLS; API roles never own tables.
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- profiles
-- ---------------------------------------------------------------------
grant select on public.profiles to authenticated;
grant update (display_name, phone, avatar_path) on public.profiles to authenticated;

create policy profiles_select_own on public.profiles
  for select to authenticated
  using (id = (select auth.uid()));

create policy profiles_select_admin on public.profiles
  for select to authenticated
  using ((select private.has_permission('users.manage')));

-- Staff can see the names of other staff accounts (directory, sign-offs).
create policy profiles_select_staff_directory on public.profiles
  for select to authenticated
  using (account_type = 'staff' and (select private.account_type()) = 'staff');

create policy profiles_update_own on public.profiles
  for update to authenticated
  using (id = (select auth.uid()) and (select private.is_active_user()))
  with check (id = (select auth.uid()));

-- ---------------------------------------------------------------------
-- audit_log: read-only, for auditors.
-- ---------------------------------------------------------------------
grant select on public.audit_log to authenticated;

create policy audit_log_select on public.audit_log
  for select to authenticated
  using ((select private.has_permission('audit.view')));

-- ---------------------------------------------------------------------
-- School configuration: any active user reads; configurers write.
-- ---------------------------------------------------------------------
grant select, insert, update on public.school_profile to authenticated;

create policy school_profile_select on public.school_profile
  for select to authenticated using ((select private.is_active_user()));
create policy school_profile_insert on public.school_profile
  for insert to authenticated with check ((select private.has_permission('school.configure')));
create policy school_profile_update on public.school_profile
  for update to authenticated
  using ((select private.has_permission('school.configure')))
  with check ((select private.has_permission('school.configure')));

grant select, insert, update, delete on public.school_settings to authenticated;

create policy school_settings_select on public.school_settings
  for select to authenticated using ((select private.is_active_user()));
create policy school_settings_write on public.school_settings
  for all to authenticated
  using ((select private.has_permission('school.configure')))
  with check ((select private.has_permission('school.configure')));

grant select on public.modules to authenticated;
grant update (enabled, sort_order, name, description) on public.modules to authenticated;

create policy modules_select on public.modules
  for select to authenticated using ((select private.is_active_user()));
create policy modules_update on public.modules
  for update to authenticated
  using ((select private.has_permission('school.configure')))
  with check ((select private.has_permission('school.configure')));

-- grade_levels, subjects, rooms, class_sections: structure managers write.
do $$
declare t text;
begin
  foreach t in array array['grade_levels', 'subjects', 'rooms', 'class_sections'] loop
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format($p$create policy %1$s_select on public.%1$I
      for select to authenticated using ((select private.is_active_user()))$p$, t);
    execute format($p$create policy %1$s_write on public.%1$I
      for all to authenticated
      using ((select private.has_permission('academic_structure.manage')))
      with check ((select private.has_permission('academic_structure.manage')))$p$, t);
  end loop;
end $$;

-- academic_years: status is NOT client-writable.
grant select on public.academic_years to authenticated;
grant insert (name, starts_on, ends_on) on public.academic_years to authenticated;
grant update (name, starts_on, ends_on) on public.academic_years to authenticated;
grant delete on public.academic_years to authenticated;

create policy academic_years_select on public.academic_years
  for select to authenticated using ((select private.is_active_user()));
create policy academic_years_insert on public.academic_years
  for insert to authenticated
  with check ((select private.has_permission('academic_year.manage')) and status = 'planned');
create policy academic_years_update on public.academic_years
  for update to authenticated
  using ((select private.has_permission('academic_year.manage')) and status <> 'closed')
  with check ((select private.has_permission('academic_year.manage')));
create policy academic_years_delete on public.academic_years
  for delete to authenticated
  using ((select private.has_permission('academic_year.manage')) and status = 'planned');

grant select, insert, update, delete on public.terms to authenticated;

create policy terms_select on public.terms
  for select to authenticated using ((select private.is_active_user()));
create policy terms_write on public.terms
  for all to authenticated
  using ((select private.has_permission('academic_year.manage')))
  with check ((select private.has_permission('academic_year.manage')));

-- ---------------------------------------------------------------------
-- staff
-- ---------------------------------------------------------------------
grant select on public.staff to authenticated;
grant insert (staff_no, first_name, last_name, other_names, gender, email, phone, position,
              staff_category, employment_status, hired_on, left_on)
  on public.staff to authenticated;
grant update (staff_no, first_name, last_name, other_names, gender, email, phone, position,
              staff_category, employment_status, hired_on, left_on)
  on public.staff to authenticated;

create policy staff_select on public.staff
  for select to authenticated
  using (
    (select private.account_type()) = 'staff'
    or (select private.has_permission('staff.view'))
  );
create policy staff_insert on public.staff
  for insert to authenticated with check ((select private.has_permission('staff.manage')));
create policy staff_update on public.staff
  for update to authenticated
  using ((select private.has_permission('staff.manage')))
  with check ((select private.has_permission('staff.manage')));

-- ---------------------------------------------------------------------
-- students: strict per-record isolation.
-- ---------------------------------------------------------------------
grant select on public.students to authenticated;
grant insert (student_no, first_name, last_name, middle_name, gender, date_of_birth, admission_date, address)
  on public.students to authenticated;
grant update (student_no, first_name, last_name, middle_name, gender, date_of_birth, admission_date, address)
  on public.students to authenticated;

create policy students_select on public.students
  for select to authenticated
  using ((select private.can_view_student(id)));
create policy students_insert on public.students
  for insert to authenticated
  with check ((select private.has_permission('student.register')) and status = 'active');
create policy students_update on public.students
  for update to authenticated
  using ((select private.has_permission('student.register')))
  with check ((select private.has_permission('student.register')));

-- ---------------------------------------------------------------------
-- guardians
-- ---------------------------------------------------------------------
grant select on public.guardians to authenticated;
grant insert (first_name, last_name, phone, email, address, occupation) on public.guardians to authenticated;
grant update (first_name, last_name, phone, email, address, occupation) on public.guardians to authenticated;

create policy guardians_select on public.guardians
  for select to authenticated
  using (
    id = (select private.current_guardian_id())
    or (select private.has_permission('guardian.manage'))
    or (select private.has_permission('guardian.verify'))
    or (select private.has_permission('student.view_all'))
    or exists (
      select 1 from public.guardian_links gl
      where gl.guardian_id = guardians.id
        and gl.status = 'verified'
        and private.teaches_student(gl.student_id)
    )
  );
create policy guardians_insert on public.guardians
  for insert to authenticated with check ((select private.has_permission('guardian.manage')));
create policy guardians_update on public.guardians
  for update to authenticated
  using ((select private.has_permission('guardian.manage')))
  with check ((select private.has_permission('guardian.manage')));

-- ---------------------------------------------------------------------
-- guardian_links: created as 'pending'; verified only via RPC.
-- ---------------------------------------------------------------------
grant select on public.guardian_links to authenticated;
grant insert (guardian_id, student_id, relationship, is_primary, can_pickup, receives_reports)
  on public.guardian_links to authenticated;
grant update (relationship, is_primary, can_pickup, receives_reports) on public.guardian_links to authenticated;

create policy guardian_links_select on public.guardian_links
  for select to authenticated
  using (
    guardian_id = (select private.current_guardian_id())
    or (select private.has_permission('guardian.manage'))
    or (select private.has_permission('guardian.verify'))
    or (select private.has_permission('student.view_all'))
    or (status = 'verified' and private.teaches_student(student_id))
  );
create policy guardian_links_insert on public.guardian_links
  for insert to authenticated
  with check ((select private.has_permission('guardian.manage')) and status = 'pending');
create policy guardian_links_update on public.guardian_links
  for update to authenticated
  using ((select private.has_permission('guardian.manage')) and status <> 'revoked')
  with check ((select private.has_permission('guardian.manage')));

-- ---------------------------------------------------------------------
-- enrollments: readable alongside the student; written only by RPC.
-- ---------------------------------------------------------------------
grant select on public.enrollments to authenticated;

create policy enrollments_select on public.enrollments
  for select to authenticated
  using (
    (select private.has_permission('enrollment.manage'))
    or private.can_view_student(student_id)
  );

-- ---------------------------------------------------------------------
-- Access-control tables
-- ---------------------------------------------------------------------
grant select on public.permissions to authenticated;
create policy permissions_select on public.permissions
  for select to authenticated using ((select private.is_active_user()));

-- is_system cannot be set by clients; system roles cannot be deleted (trigger).
grant select, delete on public.roles to authenticated;
grant insert (key, name, description, account_type) on public.roles to authenticated;
grant update (name, description) on public.roles to authenticated;
create policy roles_select on public.roles
  for select to authenticated using ((select private.is_active_user()));
create policy roles_write on public.roles
  for all to authenticated
  using ((select private.has_permission('roles.manage')))
  with check ((select private.has_permission('roles.manage')));

-- Note: roles.manage is the highest administrative permission: a holder can
-- change any role's permission set. Grant it only to school administrators.
grant select, insert, delete on public.role_permissions to authenticated;
create policy role_permissions_select on public.role_permissions
  for select to authenticated using ((select private.is_active_user()));
create policy role_permissions_write on public.role_permissions
  for all to authenticated
  using ((select private.has_permission('roles.manage')))
  with check ((select private.has_permission('roles.manage')));

grant select on public.user_roles to authenticated;
create policy user_roles_select on public.user_roles
  for select to authenticated
  using (
    profile_id = (select auth.uid())
    or (select private.has_permission('users.manage'))
    or (select private.has_permission('roles.manage'))
  );

grant select on public.delegations to authenticated;
create policy delegations_select on public.delegations
  for select to authenticated
  using (
    delegator_id = (select auth.uid())
    or delegate_id = (select auth.uid())
    or (select private.has_permission('delegation.manage'))
  );

-- ---------------------------------------------------------------------
-- Academic structure
-- ---------------------------------------------------------------------
grant select, insert, update, delete on public.teaching_assignments to authenticated;

create policy teaching_assignments_select on public.teaching_assignments
  for select to authenticated
  using (
    (select private.account_type()) = 'staff'
    or exists (
      select 1 from public.enrollments e
      where e.class_section_id = teaching_assignments.class_section_id
        and e.status = 'active'
        and (private.is_student_self(e.student_id) or private.is_verified_guardian_of(e.student_id))
    )
  );
create policy teaching_assignments_write on public.teaching_assignments
  for all to authenticated
  using ((select private.has_permission('teaching_assignment.manage')))
  with check ((select private.has_permission('teaching_assignment.manage')));

grant select, delete on public.timetable_versions to authenticated;
grant insert (academic_year_id, term_id, name, school_days, bell_schedule, effective_from)
  on public.timetable_versions to authenticated;
grant update (term_id, name, school_days, bell_schedule, effective_from)
  on public.timetable_versions to authenticated;

create policy timetable_versions_select on public.timetable_versions
  for select to authenticated
  using (
    (select private.account_type()) = 'staff'
    or (status = 'published' and (select private.is_active_user()))
  );
create policy timetable_versions_insert on public.timetable_versions
  for insert to authenticated
  with check ((select private.has_permission('timetable.manage')) and status = 'draft');
create policy timetable_versions_update on public.timetable_versions
  for update to authenticated
  using ((select private.has_permission('timetable.manage')) and status = 'draft')
  with check ((select private.has_permission('timetable.manage')));
create policy timetable_versions_delete on public.timetable_versions
  for delete to authenticated
  using ((select private.has_permission('timetable.manage')) and status = 'draft');

grant select, insert, update, delete on public.timetable_slots to authenticated;

create policy timetable_slots_select on public.timetable_slots
  for select to authenticated
  using (
    (select private.account_type()) = 'staff'
    or exists (
      select 1 from public.timetable_versions v
      join public.enrollments e on e.class_section_id = timetable_slots.class_section_id and e.status = 'active'
      where v.id = timetable_slots.timetable_version_id
        and v.status = 'published'
        and (private.is_student_self(e.student_id) or private.is_verified_guardian_of(e.student_id))
    )
  );
create policy timetable_slots_write on public.timetable_slots
  for all to authenticated
  using ((select private.has_permission('timetable.manage')))
  with check ((select private.has_permission('timetable.manage')));

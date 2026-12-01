-- =====================================================================
-- Academic structure rules.
--
--  * A CLOSED academic year is read-only: its terms, class sections,
--    teaching assignments and timetables cannot be created, changed or
--    deleted, so historical records keep describing what really happened.
--  * Staff who have left cannot receive new teaching assignments or a
--    homeroom.
--  * copy_class_sections() prepares a new year from an earlier one.
-- =====================================================================

create or replace function private.year_is_closed(p_year_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.academic_years where id = p_year_id and status = 'closed');
$$;

create or replace function private.protect_closed_year()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_year uuid;
begin
  if tg_table_name = 'timetable_versions' then
    v_year := coalesce(new.academic_year_id, old.academic_year_id);
  elsif tg_op = 'DELETE' then
    v_year := old.academic_year_id;
  else
    v_year := new.academic_year_id;
    if tg_op = 'UPDATE' and private.year_is_closed(old.academic_year_id) then
      v_year := old.academic_year_id;
    end if;
  end if;
  if private.year_is_closed(v_year) then
    perform private.fail('year_closed', 'This academic year is closed; its records can no longer be changed');
  end if;
  return coalesce(new, old);
end;
$$;

create trigger terms_protect_closed_year
  before insert or update or delete on public.terms
  for each row execute function private.protect_closed_year();
create trigger class_sections_protect_closed_year
  before insert or update or delete on public.class_sections
  for each row execute function private.protect_closed_year();
create trigger teaching_assignments_protect_closed_year
  before insert or update or delete on public.teaching_assignments
  for each row execute function private.protect_closed_year();
create trigger timetable_versions_protect_closed_year
  before insert or update or delete on public.timetable_versions
  for each row execute function private.protect_closed_year();

-- Staff who have left ----------------------------------------------------
create or replace function private.require_current_staff()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_staff uuid;
begin
  -- Separate branches: PL/pgSQL resolves every field reference in an expression.
  if tg_table_name = 'class_sections' then
    v_staff := new.homeroom_staff_id;
  else
    v_staff := new.staff_id;
  end if;
  if v_staff is not null and exists (select 1 from public.staff where id = v_staff and employment_status = 'left') then
    perform private.fail('staff_left', 'This staff member has left the school and cannot be assigned');
  end if;
  return new;
end;
$$;

create trigger teaching_assignments_current_staff
  before insert or update of staff_id on public.teaching_assignments
  for each row execute function private.require_current_staff();
create trigger class_sections_current_homeroom
  before insert or update of homeroom_staff_id on public.class_sections
  for each row execute function private.require_current_staff();

-- Copy sections into a new year ----------------------------------------
create or replace function public.copy_class_sections(p_from_year uuid, p_to_year uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  if not private.has_permission('academic_structure.manage') then
    perform private.fail('forbidden', 'You do not have permission to manage classes and sections');
  end if;
  if p_from_year = p_to_year then
    perform private.fail('same_year', 'Choose a different year to copy from');
  end if;
  if private.year_is_closed(p_to_year) then
    perform private.fail('year_closed', 'This academic year is closed; its records can no longer be changed');
  end if;
  if not exists (select 1 from public.academic_years where id = p_from_year)
     or not exists (select 1 from public.academic_years where id = p_to_year) then
    perform private.fail('not_found', 'Academic year not found');
  end if;

  insert into public.class_sections (academic_year_id, grade_level_id, name, display_name, room_id, capacity)
  select p_to_year, cs.grade_level_id, cs.name, cs.display_name, cs.room_id, cs.capacity
  from public.class_sections cs
  join public.grade_levels g on g.id = cs.grade_level_id and g.is_active
  where cs.academic_year_id = p_from_year
  on conflict (academic_year_id, grade_level_id, name) do nothing;
  get diagnostics v_count = row_count;

  perform private.write_audit('class_sections.copied', 'academic_years', p_to_year, null, null,
    jsonb_build_object('from_year', p_from_year, 'copied', v_count));
  return v_count;
end;
$$;

revoke all on function private.year_is_closed(uuid) from public, anon;
grant execute on function private.year_is_closed(uuid) to authenticated, service_role;
revoke execute on function public.copy_class_sections(uuid, uuid) from public, anon;
grant execute on function public.copy_class_sections(uuid, uuid) to authenticated;

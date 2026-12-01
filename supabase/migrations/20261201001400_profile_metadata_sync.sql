-- =====================================================================
-- Keep a new profile in step with the auth user's app_metadata.
--
-- Supabase Auth's admin API inserts the user first and writes
-- app_metadata in a second statement, so the insert trigger saw no
-- account_type and created every invited user as 'staff'. This trigger
-- applies account_type / display_name / status from app_metadata while
-- the profile is still UNCLAIMED (not linked to a staff, student or
-- guardian record and holding no roles). After that, metadata changes
-- never alter an account's type: that would be a privilege change.
-- =====================================================================

create or replace function private.sync_profile_from_auth_metadata()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_type text := new.raw_app_meta_data ->> 'account_type';
  v_name text := nullif(btrim(new.raw_app_meta_data ->> 'display_name'), '');
  v_status text := new.raw_app_meta_data ->> 'status';
begin
  if new.raw_app_meta_data is not distinct from old.raw_app_meta_data then
    return new;
  end if;

  if exists (select 1 from public.staff where profile_id = new.id)
     or exists (select 1 from public.students where profile_id = new.id)
     or exists (select 1 from public.guardians where profile_id = new.id)
     or exists (select 1 from public.user_roles where profile_id = new.id) then
    return new;  -- claimed: ignore
  end if;

  update public.profiles
     set account_type = case when v_type in ('staff', 'student', 'guardian') then v_type else account_type end,
         display_name = coalesce(v_name, display_name),
         status = case when v_status = 'invited' and status = 'active' then 'invited' else status end
   where id = new.id;
  return new;
end;
$$;

revoke all on function private.sync_profile_from_auth_metadata() from public, anon, authenticated;

create trigger on_auth_user_metadata_updated
  after update of raw_app_meta_data on auth.users
  for each row execute function private.sync_profile_from_auth_metadata();

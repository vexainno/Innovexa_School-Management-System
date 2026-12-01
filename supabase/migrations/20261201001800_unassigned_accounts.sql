-- =====================================================================
-- Self-registration and other unexpected logins get NO access.
--
-- Accounts are created by the school (invite-user, or the documented
-- first-administrator bootstrap), which always sets a valid account_type in
-- app_metadata (writable only by trusted server code). A login created any
-- other way — public sign-up left enabled, a dashboard "Add user" without
-- metadata, a third-party provider — previously defaulted to an ACTIVE
-- 'staff' profile, which passes staff-level row checks.
--
-- Now such a login gets account_type 'unassigned' with status 'invited':
--  * it can never be active (constraint), so every access check fails;
--  * no role can be granted to it (role account types never match);
--  * it cannot be linked to a staff, student or guardian record;
--  * user-controlled metadata (raw_user_meta_data) is never consulted.
-- Only trusted server code can turn it into a real account, by writing a
-- valid account_type to app_metadata while it is still unclaimed.
-- =====================================================================

alter table public.profiles drop constraint profiles_account_type_check;
alter table public.profiles add constraint profiles_account_type_check
  check (account_type in ('staff', 'student', 'guardian', 'unassigned'));
alter table public.profiles add constraint profiles_unassigned_never_active
  check (account_type <> 'unassigned' or status <> 'active');

create or replace function private.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  -- app_metadata only: users cannot write it. raw_user_meta_data is ignored.
  v_type text := new.raw_app_meta_data ->> 'account_type';
  -- coalesce: a missing type must count as invalid (NULL IN (...) is NULL, not false).
  v_valid boolean := coalesce(v_type in ('staff', 'student', 'guardian'), false);
  v_name text := coalesce(nullif(btrim(new.raw_app_meta_data ->> 'display_name'), ''), 'New user');
  v_status text;
begin
  if not v_valid then
    v_type := 'unassigned';
    v_status := 'invited';
  elsif new.raw_app_meta_data ->> 'status' = 'invited' then
    v_status := 'invited';
  else
    v_status := 'active';
  end if;

  insert into public.profiles (id, account_type, display_name, status)
  values (new.id, v_type, v_name, v_status);

  if not v_valid then
    perform private.write_audit('account.unassigned_created', 'profiles', new.id, null, null,
      jsonb_build_object('reason', 'login created without a school-issued account type'));
  end if;
  return new;
end;
$$;

-- Metadata written after creation (Auth's admin API inserts first, then sets
-- app_metadata) may assign a real type to an UNCLAIMED account. Assigning
-- never activates: invited stays invited.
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
     or exists (select 1 from public.user_roles where profile_id = new.id)
     or exists (select 1 from public.profiles where id = new.id and status = 'deleted') then
    return new;  -- claimed or deleted: ignore
  end if;

  update public.profiles
     set account_type = case when v_type in ('staff', 'student', 'guardian') then v_type else account_type end,
         display_name = coalesce(v_name, display_name),
         status = case when v_status = 'invited' and status = 'active' then 'invited' else status end
   where id = new.id;
  return new;
end;
$$;

revoke all on function private.handle_new_auth_user(), private.sync_profile_from_auth_metadata() from public, anon, authenticated;

-- Clear messages instead of a bare constraint error -----------------------
create or replace function private.unassigned_cannot_activate()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.account_type = 'unassigned' and new.status = 'active' then
    perform private.fail('account_unassigned',
      'This login was not issued by the school and cannot be activated. Disable it, or create the account by invitation.');
  end if;
  return new;
end;
$$;

create trigger profiles_unassigned_cannot_activate
  before update on public.profiles
  for each row execute function private.unassigned_cannot_activate();

create or replace function private.no_codes_for_unassigned()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if exists (select 1 from public.profiles where id = new.profile_id and account_type = 'unassigned') then
    perform private.fail('account_unassigned', 'This login was not issued by the school; activation codes cannot be issued for it.');
  end if;
  return new;
end;
$$;

create trigger account_activations_no_unassigned
  before insert on public.account_activations
  for each row execute function private.no_codes_for_unassigned();

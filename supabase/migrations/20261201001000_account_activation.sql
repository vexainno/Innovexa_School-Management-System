-- =====================================================================
-- Account activation and staff-controlled recovery.
--
-- Flow (see docs/backend/authentication.md):
--   1. Staff create the person record (student/guardian/staff).
--   2. The `invite-user` Edge Function (service role) creates the auth
--      user and links the profile. Students get an internal, never-shown
--      auth email; they sign in with their student number.
--   3. Staff issue a one-time code here (shown once, stored only hashed).
--   4. The `activate-account` Edge Function redeems the code and sets the
--      password through the Auth admin API.
-- Codes expire, can be revoked, are single-use and lock after 5 failures.
-- =====================================================================

create table public.account_activations (
  id               uuid primary key default gen_random_uuid(),
  profile_id       uuid not null references public.profiles (id) on delete cascade,
  purpose          text not null check (purpose in ('activation', 'recovery')),
  code_hash        text not null,
  expires_at       timestamptz not null,
  used_at          timestamptz,
  revoked_at       timestamptz,
  failed_attempts  smallint not null default 0,
  created_by       uuid references public.profiles (id) on delete set null,
  created_at       timestamptz not null default now(),
  constraint account_activations_expiry check (expires_at > created_at)
);

create index account_activations_profile_idx
  on public.account_activations (profile_id) where used_at is null and revoked_at is null;

create trigger account_activations_audit
  after insert or update on public.account_activations
  for each row execute function private.audit_row_change();

alter table public.account_activations enable row level security;
revoke all on public.account_activations from anon, authenticated;
-- Admins can see code status, never the hash.
grant select (id, profile_id, purpose, expires_at, used_at, revoked_at, failed_attempts, created_by, created_at)
  on public.account_activations to authenticated;

create policy account_activations_select on public.account_activations
  for select to authenticated
  using ((select private.has_permission('users.manage')));

-- Audit rows must not leak code hashes.
create or replace function private.audit_row_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old jsonb := case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) - 'code_hash' end;
  v_new jsonb := case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) - 'code_hash' end;
  v_id  uuid  := coalesce((v_new ->> 'id')::uuid, (v_old ->> 'id')::uuid);
begin
  if tg_op = 'UPDATE' and v_old - 'updated_at' = v_new - 'updated_at' then
    return new;
  end if;
  perform private.write_audit(lower(tg_op), tg_table_name, v_id, v_old, v_new);
  return coalesce(new, old);
end;
$$;

create or replace function private.hash_activation_code(p_code text)
returns text
language sql
immutable
set search_path = ''
as $$
  select encode(extensions.digest(upper(regexp_replace(p_code, '[^A-Za-z0-9]', '', 'g')), 'sha256'), 'hex');
$$;

-- Who may issue codes for a given account.
create or replace function private.can_manage_account(p_profile_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.has_permission('users.manage')
      or (private.has_permission('student.register')
          and exists (select 1 from public.profiles where id = p_profile_id and account_type in ('student', 'guardian')));
$$;

-- Issues a new code, revoking any outstanding ones. Returns the plain
-- code once; only its hash is stored.
create or replace function public.issue_activation_code(
  p_profile_id uuid,
  p_purpose text default 'activation',
  p_valid_hours integer default 72
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';  -- no 0/O/1/I
  v_bytes bytea := extensions.gen_random_bytes(10);
  v_code text := '';
  v_row public.account_activations;
  i integer;
begin
  if not private.can_manage_account(p_profile_id) then
    perform private.fail('forbidden', 'You do not have permission to issue codes for this account');
  end if;
  if p_profile_id = auth.uid() then
    perform private.fail('self_change', 'You cannot issue a code for your own account');
  end if;
  if p_purpose not in ('activation', 'recovery') then
    perform private.fail('invalid_purpose', 'Purpose must be activation or recovery');
  end if;
  if p_valid_hours is null or p_valid_hours < 1 or p_valid_hours > 336 then
    perform private.fail('invalid_validity', 'Codes are valid for 1 to 336 hours');
  end if;
  if not exists (select 1 from public.profiles where id = p_profile_id and status <> 'disabled') then
    perform private.fail('invalid_state', 'Account not found or disabled');
  end if;

  for i in 0..9 loop
    v_code := v_code || substr(v_alphabet, (get_byte(v_bytes, i) % 32) + 1, 1);
  end loop;

  update public.account_activations set revoked_at = now()
   where profile_id = p_profile_id and used_at is null and revoked_at is null;

  insert into public.account_activations (profile_id, purpose, code_hash, expires_at, created_by)
  values (p_profile_id, p_purpose, private.hash_activation_code(v_code),
          now() + make_interval(hours => p_valid_hours), auth.uid())
  returning * into v_row;

  return jsonb_build_object(
    'activation_id', v_row.id,
    'code', substr(v_code, 1, 5) || '-' || substr(v_code, 6, 5),
    'expires_at', v_row.expires_at);
end;
$$;

create or replace function public.revoke_activation_codes(p_profile_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  if not private.can_manage_account(p_profile_id) then
    perform private.fail('forbidden', 'You do not have permission to revoke codes for this account');
  end if;
  update public.account_activations set revoked_at = now()
   where profile_id = p_profile_id and used_at is null and revoked_at is null;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- ---------------------------------------------------------------------
-- Service-role only (called by Edge Functions, never by browsers).
-- ---------------------------------------------------------------------

-- Validates and consumes a code. Returns true on success. Wrong codes
-- count towards a lockout of the outstanding code after 5 failures.
create or replace function public.redeem_activation_code(p_profile_id uuid, p_code text)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_row public.account_activations;
begin
  select * into v_row from public.account_activations
   where profile_id = p_profile_id and used_at is null and revoked_at is null and expires_at > now()
   order by created_at desc
   limit 1
   for update;

  if not found then
    return false;
  end if;

  if v_row.code_hash <> private.hash_activation_code(coalesce(p_code, '')) then
    update public.account_activations
       set failed_attempts = failed_attempts + 1,
           revoked_at = case when failed_attempts + 1 >= 5 then now() end
     where id = v_row.id;
    return false;
  end if;

  update public.account_activations set used_at = now() where id = v_row.id;
  update public.profiles set status = 'active' where id = p_profile_id and status = 'invited';
  return true;
end;
$$;

-- Resolves a student number to the student's auth user id, so the
-- sign-in Edge Function can authenticate without the client ever seeing
-- the internal auth email.
create or replace function public.resolve_student_login(p_student_no text)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select s.profile_id
  from public.students s
  join public.profiles p on p.id = s.profile_id
  where upper(btrim(s.student_no)) = upper(btrim(p_student_no))
    and p.status in ('active', 'invited')
    and s.status = 'active';
$$;

revoke execute on function
  public.issue_activation_code(uuid, text, integer),
  public.revoke_activation_codes(uuid),
  public.redeem_activation_code(uuid, text),
  public.resolve_student_login(text)
from public, anon, authenticated;

grant execute on function
  public.issue_activation_code(uuid, text, integer),
  public.revoke_activation_codes(uuid)
to authenticated;

grant execute on function
  public.redeem_activation_code(uuid, text),
  public.resolve_student_login(text)
to service_role;

revoke all on function private.hash_activation_code(text), private.can_manage_account(uuid) from public, anon;
grant execute on function private.hash_activation_code(text), private.can_manage_account(uuid) to authenticated, service_role;

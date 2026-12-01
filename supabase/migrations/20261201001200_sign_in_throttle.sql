-- =====================================================================
-- Per-identifier sign-in throttling for server-side sign-in flows
-- (student number sign-in, activation-code redemption).
--
-- These flows reach Supabase Auth from the Edge Function's address, so
-- Auth's per-IP limits cannot tell one attacker from a whole class
-- signing in. This throttle limits failures per identifier instead.
-- Identifiers are stored hashed.
-- =====================================================================

create table private.sign_in_attempts (
  id               bigint generated always as identity primary key,
  identifier_hash  text not null,
  flow             text not null check (flow in ('student_sign_in', 'activation')),
  succeeded        boolean not null,
  attempted_at     timestamptz not null default now()
);

create index sign_in_attempts_lookup_idx
  on private.sign_in_attempts (identifier_hash, flow, attempted_at desc);

revoke all on private.sign_in_attempts from public, authenticated;

-- Returns false while the identifier is locked out: 10 failures within
-- 15 minutes since the last success.
create or replace function public.sign_in_allowed(p_identifier text, p_flow text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  with h as (
    select encode(extensions.digest(lower(btrim(p_identifier)), 'sha256'), 'hex') as v
  ), last_success as (
    select max(attempted_at) as at from private.sign_in_attempts, h
    where identifier_hash = h.v and flow = p_flow and succeeded
  )
  select count(*) < 10
  from private.sign_in_attempts a, h, last_success s
  where a.identifier_hash = h.v
    and a.flow = p_flow
    and not a.succeeded
    and a.attempted_at > now() - interval '15 minutes'
    and (s.at is null or a.attempted_at > s.at);
$$;

create or replace function public.record_sign_in_attempt(p_identifier text, p_flow text, p_succeeded boolean)
returns void
language sql
volatile
security definer
set search_path = ''
as $$
  insert into private.sign_in_attempts (identifier_hash, flow, succeeded)
  values (encode(extensions.digest(lower(btrim(p_identifier)), 'sha256'), 'hex'), p_flow, p_succeeded);
  -- Keep the table small.
  delete from private.sign_in_attempts where attempted_at < now() - interval '30 days';
$$;

-- Resolves a staff/guardian sign-in email to the auth user id (activation flow).
create or replace function public.resolve_email_login(p_email text)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select u.id from auth.users u
  join public.profiles p on p.id = u.id
  where lower(u.email) = lower(btrim(p_email))
    and p.account_type in ('staff', 'guardian')
    and p.status in ('active', 'invited');
$$;

-- Ends every session of a user (after a staff-controlled recovery or
-- password reset, so a compromised session cannot continue).
create or replace function public.revoke_user_sessions(p_profile_id uuid)
returns void
language sql
volatile
security definer
set search_path = ''
as $$
  delete from auth.refresh_tokens where user_id = p_profile_id::text;
  delete from auth.sessions where user_id = p_profile_id;
$$;

revoke execute on function
  public.sign_in_allowed(text, text),
  public.record_sign_in_attempt(text, text, boolean),
  public.resolve_email_login(text),
  public.revoke_user_sessions(uuid)
from public, anon, authenticated;
grant execute on function
  public.sign_in_allowed(text, text),
  public.record_sign_in_attempt(text, text, boolean),
  public.resolve_email_login(text),
  public.revoke_user_sessions(uuid)
to service_role;

-- =====================================================================
-- Profiles (one per Supabase Auth user) and the append-only audit log.
-- =====================================================================

create table public.profiles (
  id             uuid primary key references auth.users (id) on delete cascade,
  account_type   text not null check (account_type in ('staff', 'student', 'guardian')),
  display_name   text not null check (length(btrim(display_name)) > 0),
  phone          text,
  avatar_path    text,
  status         text not null default 'active' check (status in ('invited', 'active', 'disabled')),
  disabled_at    timestamptz,
  disabled_reason text,
  last_seen_at   timestamptz,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  constraint profiles_disabled_consistency
    check ((status = 'disabled') = (disabled_at is not null))
);

comment on table public.profiles is
  'Application identity for each auth user. account_type and status are set only by trusted server code (app_metadata / RPC), never by the user.';

create trigger profiles_set_updated_at
  before update on public.profiles
  for each row execute function private.set_updated_at();

-- Create the profile when an auth user is created. Values come from
-- raw_app_meta_data, which only the service role can write. Never read
-- raw_user_meta_data here: the user controls it.
create or replace function private.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_type text := coalesce(new.raw_app_meta_data ->> 'account_type', 'staff');
  v_name text := coalesce(nullif(btrim(new.raw_app_meta_data ->> 'display_name'), ''),
                          split_part(coalesce(new.email, ''), '@', 1),
                          'New user');
  v_status text := case when new.raw_app_meta_data ->> 'status' = 'invited' then 'invited' else 'active' end;
begin
  insert into public.profiles (id, account_type, display_name, status)
  values (new.id, v_type, v_name, v_status);
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function private.handle_new_auth_user();

-- ---------------------------------------------------------------------
-- Audit log: append-only. Clients never get INSERT/UPDATE/DELETE; rows
-- are written only by security-definer code below.
-- ---------------------------------------------------------------------
create table public.audit_log (
  id            uuid primary key default gen_random_uuid(),
  occurred_at   timestamptz not null default now(),
  actor_id      uuid references public.profiles (id) on delete set null,
  action        text not null,
  entity_table  text,
  entity_id     uuid,
  before_data   jsonb,
  after_data    jsonb,
  details       jsonb not null default '{}'::jsonb
);

create index audit_log_occurred_at_idx on public.audit_log (occurred_at desc);
create index audit_log_entity_idx on public.audit_log (entity_table, entity_id);
create index audit_log_actor_idx on public.audit_log (actor_id);

create or replace function private.write_audit(
  p_action text,
  p_entity_table text default null,
  p_entity_id uuid default null,
  p_before jsonb default null,
  p_after jsonb default null,
  p_details jsonb default '{}'::jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
begin
  -- Service-role / migration contexts have no auth.uid(); record null actor.
  if v_actor is not null and not exists (select 1 from public.profiles where id = v_actor) then
    v_actor := null;
  end if;
  insert into public.audit_log (actor_id, action, entity_table, entity_id, before_data, after_data, details)
  values (v_actor, p_action, p_entity_table, p_entity_id, p_before, p_after, coalesce(p_details, '{}'::jsonb));
end;
$$;

-- Generic row-change trigger for sensitive tables.
create or replace function private.audit_row_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old jsonb := case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) end;
  v_new jsonb := case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) end;
  v_id  uuid  := coalesce((v_new ->> 'id')::uuid, (v_old ->> 'id')::uuid);
begin
  if tg_op = 'UPDATE' and v_old - 'updated_at' = v_new - 'updated_at' then
    return new;  -- no material change
  end if;
  perform private.write_audit(lower(tg_op), tg_table_name, v_id, v_old, v_new);
  return coalesce(new, old);
end;
$$;

create trigger profiles_audit
  after insert or update or delete on public.profiles
  for each row execute function private.audit_row_change();

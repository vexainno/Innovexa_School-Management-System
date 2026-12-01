-- =====================================================================
-- Foundation: schemas, extensions, shared helpers, privilege hardening.
--
-- One database = one school. There is no school_id / tenant column
-- anywhere: isolation between schools comes from separate Supabase
-- projects, not from rows in a shared database.
-- =====================================================================

-- Internal helpers live in `private`, which is NOT listed in the API
-- schemas (config.toml [api].schemas), so PostgREST never exposes it.
create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated, service_role;

create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------------
-- Deny-by-default privileges.
-- Supabase grants anon/authenticated full table privileges on new
-- objects in `public` by default. We remove that so every table must
-- opt in to grants explicitly, and RLS then narrows rows further.
-- ---------------------------------------------------------------------
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke execute on functions from public, anon, authenticated;
alter default privileges in schema private revoke execute on functions from public;

-- ---------------------------------------------------------------------
-- updated_at maintenance
-- ---------------------------------------------------------------------
create or replace function private.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- ---------------------------------------------------------------------
-- Raise a client-safe error with a stable code the frontend can map.
-- ---------------------------------------------------------------------
create or replace function private.fail(code text, message text)
returns void
language plpgsql
set search_path = ''
as $$
begin
  raise exception using errcode = 'P0001', message = message, hint = code;
end;
$$;
grant execute on function private.fail(text, text) to authenticated, service_role;

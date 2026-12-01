-- Structural security guarantees that must hold for every table and function.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

-- Start from an empty school inside this test's transaction (rolled back
-- at the end), so the suite also runs on a database loaded with dev seed.
truncate public.school_profile, public.school_settings, public.academic_years, public.grade_levels,
         public.subjects, public.rooms, public.staff, public.students, public.guardians cascade;

select plan(22);

-- Core tables exist ----------------------------------------------------
select is(
  (select count(*)::int from unnest(array[
     'school_profile','school_settings','modules','grade_levels','academic_years','terms','class_sections',
     'subjects','rooms','profiles','staff','students','guardians','guardian_links','enrollments',
     'permissions','roles','role_permissions','user_roles','delegations','teaching_assignments',
     'timetable_versions','timetable_slots','audit_log','account_activations']) t
   where to_regclass('public.' || t) is not null),
  25, 'all 25 core tables exist');

-- RLS everywhere ---------------------------------------------------------
select is(
  (select coalesce(string_agg(c.relname, ', '), '')
     from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity),
  '', 'every table in public has row level security enabled');

-- anon has no table privileges at all -------------------------------------
select is(
  (select coalesce(string_agg(c.relname, ', '), '')
     from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'v', 'm')
      and (has_table_privilege('anon', c.oid, 'SELECT')
           or has_table_privilege('anon', c.oid, 'INSERT')
           or has_table_privilege('anon', c.oid, 'UPDATE')
           or has_table_privilege('anon', c.oid, 'DELETE'))),
  '', 'anon has no privileges on any public table');

-- Trusted server code (Edge Functions) can use every application table ------
select is(
  (select coalesce(string_agg(c.relname, ', '), '')
     from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r'
      and not (has_table_privilege('service_role', c.oid, 'SELECT')
               and has_table_privilege('service_role', c.oid, 'INSERT')
               and has_table_privilege('service_role', c.oid, 'UPDATE')
               and has_table_privilege('service_role', c.oid, 'DELETE'))),
  '', 'service_role can read and write every public table');

-- Only the branding RPC is callable without signing in ---------------------
select is(
  (select coalesce(string_agg(p.proname, ', ' order by p.proname), '')
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and has_function_privilege('anon', p.oid, 'EXECUTE')),
  'get_school_branding', 'anon can execute only get_school_branding');

-- Service-role-only functions are not callable by signed-in users -----------
select ok(not has_function_privilege('authenticated', 'public.redeem_activation_code(uuid, text)', 'EXECUTE'),
  'authenticated cannot redeem activation codes directly');
select ok(not has_function_privilege('authenticated', 'public.resolve_student_login(text)', 'EXECUTE'),
  'authenticated cannot resolve student logins');
select ok(has_function_privilege('service_role', 'public.resolve_student_login(text)', 'EXECUTE'),
  'service_role can resolve student logins');
select ok(not has_function_privilege('authenticated', 'public.record_sign_in_attempt(text, text, boolean)', 'EXECUTE'),
  'authenticated cannot write sign-in throttle records');
select ok(not has_function_privilege('authenticated', 'public.revoke_user_sessions(uuid)', 'EXECUTE')
          and not has_function_privilege('authenticated', 'public.resolve_email_login(text)', 'EXECUTE'),
  'session revocation and email resolution are service-role only');

-- Auth email hook: only Supabase Auth may call it; it sends nothing and audits.
select ok(has_function_privilege('supabase_auth_admin', 'public.hook_send_email(jsonb)', 'EXECUTE')
          and not has_function_privilege('authenticated', 'public.hook_send_email(jsonb)', 'EXECUTE')
          and not has_function_privilege('anon', 'public.hook_send_email(jsonb)', 'EXECUTE'),
  'only Supabase Auth can call the send-email hook');
select is(public.hook_send_email('{"user":{"id":"00000000-0000-0000-0000-000000000001"},"email_data":{"email_action_type":"recovery"}}'::jsonb),
  '{}'::jsonb, 'the send-email hook accepts and suppresses the email');
select ok(exists (select 1 from public.audit_log where action = 'auth_email.suppressed' and details ->> 'email_action_type' = 'recovery'),
  'suppressed Auth emails are audited');

-- Every SECURITY DEFINER function pins its search_path -----------------------
select is(
  (select coalesce(string_agg(n.nspname || '.' || p.proname, ', '), '')
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'private') and p.prosecdef
      and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%')),
  '', 'every SECURITY DEFINER function sets search_path');

-- Workflow status columns are not client-writable ---------------------------
select ok(not has_column_privilege('authenticated', 'public.academic_years', 'status', 'UPDATE'),
  'academic_years.status is not directly updatable');
select ok(not has_column_privilege('authenticated', 'public.students', 'status', 'UPDATE'),
  'students.status is not directly updatable');
select ok(not has_column_privilege('authenticated', 'public.guardian_links', 'status', 'INSERT'),
  'guardian_links.status cannot be set on insert');
select ok(not has_column_privilege('authenticated', 'public.students', 'profile_id', 'UPDATE'),
  'students.profile_id cannot be linked by clients');
select ok(not has_table_privilege('authenticated', 'public.enrollments', 'INSERT'),
  'enrollments are written only through RPCs');
select ok(not has_table_privilege('authenticated', 'public.audit_log', 'INSERT')
          and not has_table_privilege('authenticated', 'public.audit_log', 'DELETE'),
  'audit log is append-only for clients (no insert/delete)');
select ok(not has_column_privilege('authenticated', 'public.account_activations', 'code_hash', 'SELECT'),
  'activation code hashes are never readable');

-- Configuration invariants --------------------------------------------------
insert into public.school_profile (name) values ('Structure Test School');
select throws_ok($$ insert into public.school_profile (name) values ('Second School') $$,
  '23505', null, 'only one school_profile row can exist');

select * from finish();
rollback;

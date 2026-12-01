-- Self-registration and other logins without a school-issued account type get no access.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

-- Start from an empty school inside this test's transaction (rolled back
-- at the end), so the suite also runs on a database loaded with dev seed.
truncate public.school_profile, public.school_settings, public.academic_years, public.grade_levels,
         public.subjects, public.rooms, public.staff, public.students, public.guardians cascade;

-- ===================== fixture (identical in 02 and 03) =====================
create schema tests;
grant usage on schema tests to authenticated;

create function tests.uid(p_key text) returns uuid language sql immutable
as $$ select md5('innosysedu-test-' || p_key)::uuid $$;

create function tests.new_user(p_key text, p_type text) returns uuid language plpgsql as $$
begin
  insert into auth.users (id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  values (tests.uid(p_key), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
          p_key || '@test.invalid', jsonb_build_object('account_type', p_type, 'display_name', p_key), '{}', now(), now());
  return tests.uid(p_key);
end $$;

create function tests.give_role(p_key text, p_role text) returns void language sql as $$
  insert into public.user_roles (profile_id, role_id) select tests.uid(p_key), id from public.roles where key = p_role
$$;

-- Switch the JWT identity; the caller then runs `set local role authenticated`.
create function tests.act_as(p_key text) returns void language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', tests.uid(p_key), 'role', 'authenticated')::text, true)
$$;
grant execute on all functions in schema tests to authenticated;

do $$ begin
  perform tests.new_user(k, t) from (values
    ('admin','staff'), ('principal','staff'), ('registrar','staff'), ('teacher_a','staff'), ('teacher_b','staff'),
    ('counselor','staff'), ('student_1','student'), ('student_2','student'), ('guardian_1','guardian'), ('guardian_2','guardian')
  ) v(k, t);
  perform tests.give_role(k, r) from (values
    ('admin','school_admin'), ('principal','principal'), ('registrar','registrar'), ('teacher_a','teacher'),
    ('teacher_b','teacher'), ('counselor','counselor'), ('student_1','student'), ('student_2','student'),
    ('guardian_1','parent'), ('guardian_2','parent')
  ) v(k, r);
end $$;

insert into public.school_profile (name, timezone, currency_code) values ('Synthetic Test School', 'UTC', 'USD');
insert into public.academic_years (id, name, starts_on, ends_on, status, activated_at)
  values (tests.uid('y1'), 'Year One', '2026-09-01', '2027-07-15', 'active', now());
insert into public.terms (academic_year_id, name, kind, sequence, starts_on, ends_on)
  values (tests.uid('y1'), 'Term 1', 'term', 1, '2026-09-01', '2026-12-20');
insert into public.grade_levels (id, code, name, sort_order) values (tests.uid('g1'), 'G1', 'Level One', 1);
insert into public.class_sections (id, academic_year_id, grade_level_id, name) values
  (tests.uid('sec_a'), tests.uid('y1'), tests.uid('g1'), 'A'),
  (tests.uid('sec_b'), tests.uid('y1'), tests.uid('g1'), 'B');
insert into public.subjects (id, code, name) values (tests.uid('math'), 'MATH', 'Mathematics'), (tests.uid('eng'), 'ENG', 'English');
insert into public.staff (id, profile_id, staff_no, first_name, last_name) values
  (tests.uid('st_a'), tests.uid('teacher_a'), 'T-A', 'Teacher', 'Alpha'),
  (tests.uid('st_b'), tests.uid('teacher_b'), 'T-B', 'Teacher', 'Beta');
insert into public.students (id, profile_id, student_no, first_name, last_name) values
  (tests.uid('s1'), tests.uid('student_1'), 'S-001', 'Student', 'One'),
  (tests.uid('s2'), tests.uid('student_2'), 'S-002', 'Student', 'Two');
insert into public.guardians (id, profile_id, first_name, last_name) values
  (tests.uid('gd1'), tests.uid('guardian_1'), 'Guardian', 'One'),
  (tests.uid('gd2'), tests.uid('guardian_2'), 'Guardian', 'Two');
insert into public.guardian_links (id, guardian_id, student_id, relationship, status, verified_at) values
  (tests.uid('gl1'), tests.uid('gd1'), tests.uid('s1'), 'Mother', 'verified', now()),
  (tests.uid('gl2'), tests.uid('gd2'), tests.uid('s2'), 'Father', 'pending', null);
insert into public.enrollments (student_id, academic_year_id, class_section_id, enrolled_on) values
  (tests.uid('s1'), tests.uid('y1'), tests.uid('sec_a'), '2026-09-01'),
  (tests.uid('s2'), tests.uid('y1'), tests.uid('sec_b'), '2026-09-01');
insert into public.teaching_assignments (academic_year_id, class_section_id, subject_id, staff_id) values
  (tests.uid('y1'), tests.uid('sec_a'), tests.uid('math'), tests.uid('st_a')),
  (tests.uid('y1'), tests.uid('sec_b'), tests.uid('eng'),  tests.uid('st_b'));
-- =========================== end fixture ===================================

-- A self-registration as Supabase Auth creates it: app_metadata holds only the provider;
-- the attacker fills user_metadata (which they control) with privileged-looking values.
insert into auth.users (id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
values (tests.uid('intruder'), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'intruder@example.org',
        '{"provider":"email","providers":["email"]}',
        '{"account_type":"staff","status":"active","role":"school_admin","display_name":"Principal (fake)"}', now(), now());
-- A login whose app_metadata names an invalid type.
insert into auth.users (id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
values (tests.uid('badtype'), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'badtype@example.org',
        '{"provider":"email","account_type":"admin"}', '{}', now(), now());
insert into storage.objects (bucket_id, name) values ('school-documents', 'policies/staff-handbook.pdf');
create temp table t (k text primary key, v jsonb);
grant all on t to authenticated, service_role;
grant usage on schema tests to service_role;
grant execute on all functions in schema tests to service_role;

select plan(29);

-- what the login became
select is((select account_type || '/' || status from public.profiles where id = tests.uid('intruder')), 'unassigned/invited',
  'a self-registered login becomes unassigned and inactive');
select is((select display_name from public.profiles where id = tests.uid('intruder')), 'New user',
  'user-controlled metadata is ignored (no self-chosen name or type)');
select is((select account_type from public.profiles where id = tests.uid('badtype')), 'unassigned',
  'an invalid account type in metadata is not accepted');
select ok(exists (select 1 from public.audit_log where action = 'account.unassigned_created' and entity_id = tests.uid('intruder')),
  'unexpected logins are recorded in the audit log');

-- no access anywhere
select tests.act_as('intruder');
set local role authenticated;
select is(public.get_my_access() -> 'permissions', '[]'::jsonb, 'it has no permissions');
select is(public.get_my_access() -> 'roles', '[]'::jsonb, 'it has no roles');
select is((select count(*)::int from public.staff), 0, 'it cannot read staff records (staff-level checks fail)');
select is((select count(*)::int from public.profiles), 1, 'it sees only its own profile row');
select is((select count(*)::int from public.students), 0, 'it cannot read students');
select is((select count(*)::int from public.teaching_assignments) + (select count(*)::int from public.timetable_versions), 0,
  'it cannot read teaching assignments or timetables');
select is((select count(*)::int from public.school_profile) + (select count(*)::int from public.subjects), 0,
  'it cannot even read school configuration');
select is((select count(*)::int from storage.objects where bucket_id = 'school-documents'), 0, 'it cannot read staff documents in storage');
select throws_ok($$ insert into public.subjects (code, name) values ('HACK', 'Hack') $$, '42501', null, 'it cannot write');
select throws_ok($$ select public.assign_role(tests.uid('intruder'), 'school_admin') $$, 'P0001', null, 'it cannot grant itself a role');
reset role;

-- no way up, even for an administrator
select tests.act_as('admin');
set local role authenticated;
select throws_ok($$ select public.assign_role(tests.uid('intruder'), 'teacher') $$, 'P0001',
  'This role cannot be given to this type of account', 'no staff role can be granted to it');
select throws_ok($$ select public.assign_role(tests.uid('intruder'), 'student') $$, 'P0001',
  'This role cannot be given to this type of account', 'no student or guardian role either');
select throws_ok($$ select public.set_account_status(tests.uid('intruder'), 'active') $$, 'P0001',
  'This login was not issued by the school and cannot be activated. Disable it, or create the account by invitation.', 'it cannot be activated');
select throws_ok($$ select public.issue_activation_code(tests.uid('intruder')) $$, 'P0001',
  'This login was not issued by the school; activation codes cannot be issued for it.', 'no activation code can be issued for it');
select lives_ok($$ select public.set_account_status(tests.uid('intruder'), 'disabled', 'Unexpected self-registration') $$,
  'an administrator can disable it');
reset role;

select throws_ok($$ update public.staff set profile_id = tests.uid('badtype') where id = tests.uid('st_b') $$, 'P0001',
  'staff records can only be linked to staff accounts', 'it cannot be linked to a staff record');
select throws_ok($$ update public.profiles set status = 'active' where id = tests.uid('badtype') $$, 'P0001',
  'This login was not issued by the school and cannot be activated. Disable it, or create the account by invitation.',
  'not even a direct database update can activate it');
update auth.users set raw_user_meta_data = '{"account_type":"staff"}' where id = tests.uid('badtype');
select is((select account_type from public.profiles where id = tests.uid('badtype')), 'unassigned', 'changing user metadata later changes nothing');

-- the trusted path still works: server code assigns a type, then the school activates
update auth.users set raw_app_meta_data = raw_app_meta_data || '{"account_type":"student","display_name":"Real Student","status":"invited"}'
 where id = tests.uid('badtype');
select is((select account_type || '/' || status || '/' || display_name from public.profiles where id = tests.uid('badtype')), 'student/invited/Real Student',
  'trusted server code can assign a real type to an unclaimed login, without activating it');
select tests.act_as('registrar');
set local role authenticated;
insert into t select 'code', public.issue_activation_code(tests.uid('badtype'));
reset role;
set local role service_role;
select is(public.redeem_activation_code(tests.uid('badtype'), (select v ->> 'code' from t where k = 'code')), true, 'the school-issued code activates it');
reset role;
select is((select status from public.profiles where id = tests.uid('badtype')), 'active', 'only then is the account active');
select is((select account_type from public.profiles where id = tests.uid('teacher_a')), 'staff', 'school-issued accounts are unaffected');

-- The documented first-administrator bootstrap (docs/deployment/new-school.md), exactly as written there.
insert into auth.users (id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
values (tests.uid('first_admin'), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'head@school.example',
        '{"provider":"email","providers":["email"]}', '{}', now(), now());  -- Dashboard → Add user (no metadata)
select is((select account_type from public.profiles where id = tests.uid('first_admin')), 'unassigned', 'a dashboard-added user starts unassigned');
update auth.users set raw_app_meta_data = raw_app_meta_data || '{"account_type":"staff","display_name":"Head Teacher"}' where email = 'head@school.example';
update public.profiles set status = 'active' where id = (select id from auth.users where email = 'head@school.example');
insert into public.user_roles (profile_id, role_id)
select u.id, r.id from auth.users u, public.roles r where u.email = 'head@school.example' and r.key = 'school_admin';
select is((select account_type || '/' || status || '/' || display_name from public.profiles where id = tests.uid('first_admin')), 'staff/active/Head Teacher',
  'the bootstrap steps produce an active staff profile');
select tests.act_as('first_admin');
set local role authenticated;
select ok(public.get_my_access() -> 'permissions' ? 'users.manage', 'the bootstrapped administrator can manage the school');
reset role;

select * from finish();
rollback;

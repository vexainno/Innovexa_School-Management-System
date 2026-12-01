-- Row-level access: students, guardians, teachers and staff roles see only
-- what they are entitled to; writes outside a role are refused.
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

select plan(32);

-- ---------------------------------------------------------------- anon
set local role anon;
select throws_ok($$ select * from public.students $$, '42501', null, 'anon cannot read students');
select throws_ok($$ select public.get_my_access() $$, '42501', null, 'anon cannot call get_my_access');
select is(public.get_school_branding() ->> 'name', 'Synthetic Test School', 'anon can read public branding');
reset role;

-- ----------------------------------------------------------- student_1
select tests.act_as('student_1');
set local role authenticated;
select results_eq($$ select id from public.students $$, array[tests.uid('s1')],
  'a student sees only their own record');
select is((select count(*)::int from public.enrollments), 1, 'a student sees only their own enrollment');
update public.students set first_name = 'Changed' where id = tests.uid('s1');
select is((select first_name from public.students where id = tests.uid('s1')), 'Student',
  'a student cannot edit their own record');
select is((select count(*)::int from public.staff), 0, 'a student cannot read the staff table');
select is((select count(*)::int from public.audit_log), 0, 'a student cannot read the audit log');
select is((select count(*)::int from public.guardians), 0, 'a student cannot read guardian records');
select throws_like($$ select public.enroll_student(tests.uid('s1'), tests.uid('sec_b')) $$,
  '%permission to enroll%', 'a student cannot call enrollment RPCs');
select is(public.get_my_access() ->> 'student_id', tests.uid('s1')::text, 'get_my_access resolves the student record');
select is(public.get_my_access() -> 'permissions', '[]'::jsonb, 'a student holds no staff permissions');
reset role;

-- -------------------------------------------------- guardians
select tests.act_as('guardian_1');
set local role authenticated;
select results_eq($$ select id from public.students $$, array[tests.uid('s1')],
  'a verified guardian sees only their linked child');
select is(public.get_my_access() -> 'linked_student_ids', jsonb_build_array(tests.uid('s1')),
  'get_my_access lists verified children');
reset role;

select tests.act_as('guardian_2');
set local role authenticated;
select is((select count(*)::int from public.students), 0, 'a guardian with a pending link sees no student');
select is((select count(*)::int from public.guardian_links), 1, 'a guardian can see their own pending link');
select throws_ok($$ select public.verify_guardian_link(tests.uid('gl2')) $$, 'P0001', null,
  'a guardian cannot verify their own link');
reset role;

-- ----------------------------------------------------- teachers
select tests.act_as('teacher_a');
set local role authenticated;
select results_eq($$ select id from public.students $$, array[tests.uid('s1')],
  'a teacher sees only students in sections they teach');
select results_eq($$ select id from public.guardians $$, array[tests.uid('gd1')],
  'a teacher sees only verified guardians of their students');
select throws_ok($$ insert into public.students (student_no, first_name, last_name) values ('X-1', 'No', 'Access') $$,
  '42501', null, 'a teacher cannot create students');
select throws_ok($$ insert into public.user_roles (profile_id, role_id) select tests.uid('teacher_a'), id from public.roles where key = 'principal' $$,
  '42501', null, 'a teacher cannot grant themselves a role');
reset role;

-- -------------------------------------------------- registrar
select tests.act_as('registrar');
set local role authenticated;
select is((select count(*)::int from public.students), 2, 'the registrar sees every student');
select lives_ok($$ insert into public.students (student_no, first_name, last_name) values ('S-003', 'Student', 'Three') $$,
  'the registrar can create students');
select throws_ok($$ update public.students set status = 'withdrawn' where id = tests.uid('s1') $$,
  '42501', null, 'the registrar cannot set student status directly');
select throws_ok($$ insert into public.guardian_links (guardian_id, student_id, relationship, status)
                    values (tests.uid('gd1'), tests.uid('s2'), 'Aunt', 'verified') $$,
  '42501', null, 'a guardian link cannot be created already verified');
select is((select count(*)::int from public.audit_log), 0, 'the registrar cannot read the audit log');
reset role;

-- --------------------------------------------------- admin
select tests.act_as('admin');
set local role authenticated;
select ok((select count(*) from public.audit_log) > 0, 'the school admin can read the audit log');
select throws_ok($$ update public.academic_years set status = 'closed' $$,
  '42501', null, 'academic year status cannot be changed by direct update');
reset role;

-- ------------------------------------------- counselor sees students, not users
select tests.act_as('counselor');
set local role authenticated;
select is((select count(*)::int from public.students), 3, 'the counselor sees every student');
select is((select count(*)::int from public.user_roles), 1, 'the counselor sees only their own role grants');
reset role;

-- ------------------------------------------------ disabled account
select tests.act_as('teacher_b');
set local role authenticated;
select is((select count(*)::int from public.students), 1, 'an active teacher sees their students');
reset role;
update public.profiles set status = 'disabled', disabled_at = now(), disabled_reason = 'test' where id = tests.uid('teacher_b');
select tests.act_as('teacher_b');
set local role authenticated;
select is((select count(*)::int from public.students), 0, 'a disabled account loses all access immediately');
reset role;

select * from finish();
rollback;

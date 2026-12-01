-- Workflow RPCs: enrollment, guardian verification, roles, delegation,
-- timetable publishing, academic year activation, settings validation,
-- activation codes and account disabling.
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

-- Extra fixture for workflow tests (runs as postgres).
insert into public.students (id, student_no, first_name, last_name) values (tests.uid('s3'), 'S-003', 'Student', 'Three');
grant usage on schema tests to service_role;
grant execute on all functions in schema tests to service_role;
create temp table code_holder (label text primary key, code text);
grant all on code_holder to authenticated, service_role;
insert into auth.sessions (id, user_id, created_at, updated_at) values (gen_random_uuid(), tests.uid('teacher_b'), now(), now());

select plan(66);

-- ======================================================= enrollment
select tests.act_as('registrar');
set local role authenticated;
select lives_ok($$ select public.enroll_student(tests.uid('s3'), tests.uid('sec_a'), '2026-09-02') $$,
  'registrar enrolls a student');
select throws_ok($$ select public.enroll_student(tests.uid('s3'), tests.uid('sec_b')) $$, 'P0001',
  'The student already has an active enrollment this year; move them instead',
  'a second active enrollment in the same year is refused');
select is((public.move_student_section(
            (select id from public.enrollments where student_id = tests.uid('s3') and status = 'active'),
            tests.uid('sec_b'), '2026-10-01')).class_section_id,
          tests.uid('sec_b'), 'moving a student creates an enrollment in the new section');
select is((select count(*)::int from public.enrollments where student_id = tests.uid('s3') and status = 'moved'), 1,
  'the previous enrollment is kept as history');
select throws_ok($$ select public.end_enrollment(
                      (select id from public.enrollments where student_id = tests.uid('s3') and status = 'active'), 'withdrawn') $$,
  'P0001', 'A reason is required for transfers and withdrawals', 'withdrawal requires a reason');
select lives_ok($$ select public.end_enrollment(
                      (select id from public.enrollments where student_id = tests.uid('s3') and status = 'active'),
                      'withdrawn', '2026-11-01', 'Family relocated') $$, 'registrar withdraws a student');
select is((select status from public.students where id = tests.uid('s3')), 'withdrawn',
  'withdrawal updates the student status');
select throws_ok($$ select public.enroll_student(tests.uid('s3'), tests.uid('sec_a')) $$, 'P0001',
  'Cannot enroll a student whose status is withdrawn', 'a withdrawn student cannot be re-enrolled');
reset role;

-- ============================================= guardian verification
select tests.act_as('teacher_a');
set local role authenticated;
select throws_ok($$ select public.verify_guardian_link(tests.uid('gl2')) $$, 'P0001',
  'You do not have permission to verify guardians', 'a teacher cannot verify guardians');
reset role;

select tests.act_as('registrar');
set local role authenticated;
select lives_ok($$ select public.verify_guardian_link(tests.uid('gl2')) $$, 'registrar verifies a guardian link');
reset role;

select tests.act_as('guardian_2');
set local role authenticated;
select results_eq($$ select id from public.students $$, array[tests.uid('s2')],
  'once verified, the guardian sees their child');
reset role;

select tests.act_as('registrar');
set local role authenticated;
select throws_ok($$ select public.revoke_guardian_link(tests.uid('gl2'), ' ') $$, 'P0001',
  'A reason is required', 'revoking a link requires a reason');
select lives_ok($$ select public.revoke_guardian_link(tests.uid('gl2'), 'Court order') $$, 'registrar revokes a link');
reset role;

select tests.act_as('guardian_2');
set local role authenticated;
select is((select count(*)::int from public.students), 0, 'after revocation the guardian loses access');
reset role;

-- ============================================== role assignment
select tests.act_as('principal');
set local role authenticated;
select throws_ok($$ select public.assign_role(tests.uid('teacher_a'), 'school_admin') $$, 'P0001',
  'You cannot grant a role with permissions you do not hold', 'principal cannot grant a more powerful role');
select throws_ok($$ select public.assign_role(tests.uid('principal'), 'teacher') $$, 'P0001',
  'You cannot change your own roles', 'nobody can change their own roles');
reset role;

select tests.act_as('admin');
set local role authenticated;
select lives_ok($$ select public.assign_role(tests.uid('counselor'), 'librarian') $$, 'admin grants an additional role');
select throws_ok($$ select public.assign_role(tests.uid('student_1'), 'teacher') $$, 'P0001',
  'This role cannot be given to this type of account', 'a staff role cannot be given to a student account');
select throws_ok($$ select public.assign_role(tests.uid('counselor'), 'librarian') $$, 'P0001',
  'The user already has this role', 'duplicate grants are refused');
reset role;

-- ================================================== delegation
select tests.act_as('principal');
set local role authenticated;
select throws_ok($$ select public.create_delegation(tests.uid('teacher_a'), 'results.publish', now() + interval '7 days', 'Leave') $$,
  'P0001', 'This permission cannot be delegated', 'non-delegable permissions cannot be lent');
select lives_ok($$ select public.create_delegation(tests.uid('teacher_a'), 'gradebook.approve', now() + interval '7 days', 'Annual leave') $$,
  'principal delegates gradebook approval');
reset role;

select tests.act_as('teacher_a');
set local role authenticated;
select ok(public.get_my_access() -> 'permissions' ? 'gradebook.approve', 'the delegate holds the delegated permission');
select throws_ok($$ select public.create_delegation(tests.uid('teacher_b'), 'gradebook.approve', now() + interval '1 day', 'Pass on') $$,
  'P0001', 'You can only delegate permissions you hold through your own roles', 'delegated permissions cannot be re-delegated');
reset role;

select tests.act_as('principal');
set local role authenticated;
select lives_ok($$ select public.revoke_delegation((select id from public.delegations where delegator_id = tests.uid('principal'))) $$,
  'the delegator revokes the delegation');
reset role;

select tests.act_as('teacher_a');
set local role authenticated;
select ok(not (public.get_my_access() -> 'permissions' ? 'gradebook.approve'), 'revoking the delegation removes the permission');
reset role;

-- =================================================== timetable
select tests.act_as('principal');
set local role authenticated;
select lives_ok($$ insert into public.timetable_versions (academic_year_id, name) values (tests.uid('y1'), 'Version 1') $$,
  'create a draft timetable');
select lives_ok($$ insert into public.timetable_slots (timetable_version_id, weekday, period, class_section_id, subject_id, staff_id)
                   select id, 1, 1, tests.uid('sec_a'), tests.uid('math'), tests.uid('st_a')
                   from public.timetable_versions where name = 'Version 1' $$,
  'add a lesson');
select throws_ok($$ insert into public.timetable_slots (timetable_version_id, weekday, period, class_section_id, subject_id, staff_id)
                    select id, 1, 1, tests.uid('sec_b'), tests.uid('math'), tests.uid('st_a')
                    from public.timetable_versions where name = 'Version 1' $$,
  '23505', null, 'a teacher cannot be double-booked');
select lives_ok($$ select public.publish_timetable_version((select id from public.timetable_versions where name = 'Version 1')) $$,
  'publish the timetable');
select throws_like($$ insert into public.timetable_slots (timetable_version_id, weekday, period, class_section_id, subject_id)
                      select id, 2, 1, tests.uid('sec_a'), tests.uid('math')
                      from public.timetable_versions where name = 'Version 1' $$,
  'Published or archived timetables cannot be edited%', 'a published timetable is frozen');
reset role;

select tests.act_as('student_1');
set local role authenticated;
select is((select count(*)::int from public.timetable_slots), 1, 'a student sees their section''s published lessons');
reset role;

select tests.act_as('student_2');
set local role authenticated;
select is((select count(*)::int from public.timetable_slots), 0, 'a student does not see other sections'' lessons');
reset role;

-- ======================================== academic year activation
select tests.act_as('registrar');
set local role authenticated;
select throws_ok($$ select public.activate_academic_year(tests.uid('y1')) $$, 'P0001',
  'You do not have permission to activate academic years', 'registrar cannot activate a year');
reset role;

select tests.act_as('principal');
set local role authenticated;
select lives_ok($$ insert into public.academic_years (name, starts_on, ends_on) values ('Year Two', '2027-09-01', '2028-07-15') $$,
  'principal creates a planned year');
select throws_ok($$ select public.activate_academic_year((select id from public.academic_years where name = 'Year Two')) $$, 'P0001',
  'Add at least one term before activating the academic year', 'a year without terms cannot be activated');
select lives_ok($$ insert into public.terms (academic_year_id, name, kind, sequence, starts_on, ends_on)
                   select id, 'Term 1', 'term', 1, '2027-09-01', '2027-12-20' from public.academic_years where name = 'Year Two' $$,
  'add a term');
select throws_ok($$ insert into public.terms (academic_year_id, name, kind, sequence, starts_on, ends_on)
                    select id, 'Term X', 'term', 2, '2027-09-01', '2029-01-01' from public.academic_years where name = 'Year Two' $$,
  'P0001', 'Term dates must fall within the academic year', 'terms outside the year are refused');
select lives_ok($$ select public.activate_academic_year((select id from public.academic_years where name = 'Year Two')) $$,
  'principal activates the new year');
select is((select status from public.academic_years where id = tests.uid('y1')), 'closed', 'the previous year is closed');
select is((select count(*)::int from public.academic_years where status = 'active'), 1, 'exactly one year is active');
select ok(exists (select 1 from public.audit_log where action = 'academic_year.activate'), 'activation is audited');
select throws_ok($$ select public.activate_academic_year(tests.uid('y1')) $$, 'P0001',
  'Only a planned year can be activated (this one is closed)', 'a closed year cannot be re-activated');
reset role;

-- ================================================ school settings
select tests.act_as('admin');
set local role authenticated;
select throws_ok($$ insert into public.school_settings (key, value) values ('unknown.key', '1') $$, 'P0001',
  'Unknown school setting: unknown.key', 'unknown setting keys are refused');
select throws_ok($$ insert into public.school_settings (key, value) values ('attendance.mode', '"hourly"') $$, 'P0001',
  'attendance.mode must be "daily" or "per_period"', 'invalid setting values are refused');
select lives_ok($$ insert into public.school_settings (key, value) values ('attendance.mode', '"per_period"') $$,
  'valid settings are stored');
reset role;

select tests.act_as('teacher_a');
set local role authenticated;
select throws_ok($$ insert into public.school_settings (key, value) values ('communication.parent_teacher_messaging', 'true') $$,
  '42501', null, 'a teacher cannot change school settings');
reset role;

-- ================================================ activation codes
select tests.act_as('registrar');
set local role authenticated;
insert into code_holder select 'first', public.issue_activation_code(tests.uid('student_2')) ->> 'code';
select is((select length(code) from code_holder where label = 'first'), 11, 'a code is issued and shown once');
select throws_ok($$ select public.issue_activation_code(tests.uid('admin')) $$, 'P0001',
  'You do not have permission to issue codes for this account', 'registrar cannot issue codes for staff accounts');
select throws_ok($$ select public.redeem_activation_code(tests.uid('student_2'), 'X') $$, '42501', null,
  'browsers cannot redeem codes directly');
reset role;

set local role service_role;
select is(public.redeem_activation_code(tests.uid('student_2'), 'WRONG-CODE0'), false, 'a wrong code is rejected');
select is(public.redeem_activation_code(tests.uid('student_2'), (select code from code_holder where label = 'first')), true,
  'the correct code is accepted');
select is(public.redeem_activation_code(tests.uid('student_2'), (select code from code_holder where label = 'first')), false,
  'a code cannot be reused');
select is(public.resolve_student_login(' s-002 '), tests.uid('student_2'), 'student number resolves to the login (server side)');
reset role;

select tests.act_as('registrar');
set local role authenticated;
insert into code_holder select 'second', public.issue_activation_code(tests.uid('student_2'), 'recovery', 24) ->> 'code';
reset role;
set local role service_role;
do $$ begin
  for i in 1..5 loop
    perform public.redeem_activation_code(md5('innosysedu-test-student_2')::uuid, 'BADBA-DCODE');
  end loop;
end $$;
select is(public.redeem_activation_code(tests.uid('student_2'), (select code from code_holder where label = 'second')), false,
  'five wrong attempts lock the outstanding code');

-- per-identifier sign-in throttle
select ok(public.sign_in_allowed('S-001', 'student_sign_in'), 'sign-in is allowed before any failures');
do $$ begin
  for i in 1..10 loop
    perform public.record_sign_in_attempt('s-001 ', 'student_sign_in', false);
  end loop;
end $$;
select ok(not public.sign_in_allowed('S-001', 'student_sign_in'), 'ten failures lock the identifier (case/space-insensitive)');
select ok(public.sign_in_allowed('S-002', 'student_sign_in'), 'other identifiers are not affected');
reset role;

-- ================================================ account disabling
select tests.act_as('principal');
set local role authenticated;
select throws_ok($$ select public.set_account_status(tests.uid('admin'), 'disabled', 'x') $$, 'P0001',
  'Only a school administrator can change an administrator''s account', 'principal cannot disable the school admin');
select throws_ok($$ select public.set_account_status(tests.uid('teacher_b'), 'disabled') $$, 'P0001',
  'A reason is required to disable an account', 'disabling requires a reason');
select lives_ok($$ select public.set_account_status(tests.uid('teacher_b'), 'disabled', 'Left the school') $$,
  'principal disables a teacher account');
reset role;

select is((select count(*)::int from auth.sessions where user_id = tests.uid('teacher_b')), 0,
  'disabling revokes all sessions');

select tests.act_as('teacher_b');
set local role authenticated;
select is(public.get_my_access() -> 'permissions', '[]'::jsonb, 'a disabled account has no permissions');
select is((select count(*)::int from public.students), 0, 'a disabled account sees no students');
reset role;

-- ============================== auth metadata → profile (two-step admin create)
insert into auth.users (id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
values (tests.uid('two_step'), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
        'two-step@test.invalid', '{"provider":"email"}', '{}', now(), now());
update auth.users
   set raw_app_meta_data = raw_app_meta_data || '{"account_type":"student","display_name":"Two Step","status":"invited"}'
 where id = tests.uid('two_step');
select is((select account_type || '/' || status || '/' || display_name from public.profiles where id = tests.uid('two_step')),
  'student/invited/Two Step', 'metadata written after insert sets the type of an unclaimed profile');

insert into public.students (student_no, first_name, last_name, profile_id)
values ('S-TWO', 'Two', 'Step', tests.uid('two_step'));
update auth.users set raw_app_meta_data = raw_app_meta_data || '{"account_type":"staff"}' where id = tests.uid('two_step');
select is((select account_type from public.profiles where id = tests.uid('two_step')), 'student',
  'once linked to a record, metadata can no longer change the account type');

update auth.users set raw_app_meta_data = raw_app_meta_data || '{"account_type":"guardian"}' where id = tests.uid('teacher_a');
select is((select account_type from public.profiles where id = tests.uid('teacher_a')), 'staff',
  'an account holding roles keeps its type');

select * from finish();
rollback;

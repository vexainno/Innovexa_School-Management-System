-- Academic structure: permissions, closed-year protection, staff who left, copying sections.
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

-- A closed earlier year with one section and assignment, and a planned next year.
insert into public.academic_years (id, name, starts_on, ends_on, status, closed_at)
  values (tests.uid('y0'), 'Year Zero', '2025-09-01', '2026-07-15', 'planned', null);
insert into public.class_sections (id, academic_year_id, grade_level_id, name) values (tests.uid('sec_old'), tests.uid('y0'), tests.uid('g1'), 'A');
insert into public.teaching_assignments (academic_year_id, class_section_id, subject_id, staff_id)
  values (tests.uid('y0'), tests.uid('sec_old'), tests.uid('math'), tests.uid('st_a'));
update public.academic_years set status = 'closed', closed_at = now() where id = tests.uid('y0');
insert into public.academic_years (id, name, starts_on, ends_on) values (tests.uid('y2'), 'Year Two', '2027-09-01', '2028-07-15');
insert into public.staff (id, staff_no, first_name, last_name, employment_status, left_on) values (tests.uid('st_left'), 'T-LEFT', 'Gone', 'Teacher', 'left', '2026-01-31');

select plan(17);

-- permissions
select tests.act_as('teacher_a');
set local role authenticated;
select throws_ok($$ insert into public.subjects (code, name) values ('ART', 'Art') $$, '42501', null, 'a teacher cannot create subjects');
select throws_ok($$ insert into public.class_sections (academic_year_id, grade_level_id, name) values (tests.uid('y1'), tests.uid('g1'), 'C') $$,
  '42501', null, 'a teacher cannot create sections');
select throws_ok($$ insert into public.teaching_assignments (academic_year_id, class_section_id, subject_id, staff_id) values (tests.uid('y1'), tests.uid('sec_b'), tests.uid('math'), tests.uid('st_a')) $$,
  '42501', null, 'a teacher cannot assign themselves to a class');
select throws_ok($$ select public.copy_class_sections(tests.uid('y1'), tests.uid('y2')) $$, 'P0001',
  'You do not have permission to manage classes and sections', 'a teacher cannot copy sections');
select is((select count(*)::int from public.subjects), 2, 'a teacher can read the subject list');
reset role;

select tests.act_as('admin');
set local role authenticated;
select lives_ok($$ insert into public.subjects (code, name) values ('ART', 'Art') $$, 'the administrator creates a subject');
select throws_ok($$ insert into public.subjects (code, name) values ('ART', 'Art again') $$, '23505', null, 'subject codes are unique');
select throws_ok($$ delete from public.grade_levels where id = tests.uid('g1') $$, '23503', null, 'a grade level in use cannot be deleted');
select lives_ok($$ insert into public.teaching_assignments (academic_year_id, class_section_id, subject_id, staff_id) values (tests.uid('y1'), tests.uid('sec_b'), tests.uid('math'), tests.uid('st_a')) $$,
  'the administrator assigns a teacher to a class');

-- closed year is read-only
select throws_ok($$ update public.class_sections set name = 'Z' where id = tests.uid('sec_old') $$, 'P0001',
  'This academic year is closed; its records can no longer be changed', 'sections of a closed year cannot be changed');
select throws_ok($$ insert into public.class_sections (academic_year_id, grade_level_id, name) values (tests.uid('y0'), tests.uid('g1'), 'B') $$, 'P0001',
  'This academic year is closed; its records can no longer be changed', 'no sections can be added to a closed year');
select throws_ok($$ delete from public.teaching_assignments where academic_year_id = tests.uid('y0') $$, 'P0001',
  'This academic year is closed; its records can no longer be changed', 'assignments of a closed year cannot be deleted');
select throws_ok($$ insert into public.terms (academic_year_id, name, kind, sequence, starts_on, ends_on) values (tests.uid('y0'), 'Late term', 'term', 9, '2026-01-05', '2026-03-31') $$, 'P0001',
  'This academic year is closed; its records can no longer be changed', 'no terms can be added to a closed year');

-- staff who left
select throws_ok($$ insert into public.teaching_assignments (academic_year_id, class_section_id, subject_id, staff_id) values (tests.uid('y1'), tests.uid('sec_a'), tests.uid('eng'), tests.uid('st_left')) $$, 'P0001',
  'This staff member has left the school and cannot be assigned', 'staff who left cannot be assigned');

-- copying
select is(public.copy_class_sections(tests.uid('y1'), tests.uid('y2')), 2, 'sections are copied into the new year');
select is(public.copy_class_sections(tests.uid('y1'), tests.uid('y2')), 0, 'copying again adds nothing (idempotent)');
select throws_ok($$ select public.copy_class_sections(tests.uid('y1'), tests.uid('y0')) $$, 'P0001',
  'This academic year is closed; its records can no longer be changed', 'nothing can be copied into a closed year');
reset role;

select * from finish();
rollback;

-- Storage: private buckets and path-based object policies.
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

-- Objects (inserted as the owner, bypassing policies).
insert into storage.objects (bucket_id, name) values
  ('student-documents', tests.uid('s1') || '/birth-certificate.pdf'),
  ('student-documents', tests.uid('s2') || '/birth-certificate.pdf'),
  ('report-cards', tests.uid('s1') || '/' || tests.uid('y1') || '/term1.pdf'),
  ('assignment-submissions', 'task-1/' || tests.uid('s1') || '/answer.pdf'),
  ('learning-resources', 'general/syllabus.pdf'),
  ('staff-documents', tests.uid('st_a') || '/contract.pdf'),
  ('staff-documents', tests.uid('st_b') || '/contract.pdf');

select plan(13);

select is((select string_agg(id, ',' order by id) from storage.buckets where public), 'branding',
  'only the branding bucket is public');
select is((select count(*)::int from storage.buckets where file_size_limit is null or allowed_mime_types is null), 0,
  'every bucket has a size limit and allowed file types');

select tests.act_as('student_1');
set local role authenticated;
select results_eq($$ select name from storage.objects where bucket_id = 'student-documents' $$,
  array[tests.uid('s1') || '/birth-certificate.pdf'], 'a student sees only their own documents');
select is((select count(*)::int from storage.objects where bucket_id = 'report-cards'), 0,
  'students cannot read report cards before the release module exists');
select is((select count(*)::int from storage.objects where bucket_id = 'learning-resources'), 1,
  'students can read learning resources');
select throws_ok($$ insert into storage.objects (bucket_id, name) values ('student-documents', tests.uid('s1') || '/forged.pdf') $$,
  '42501', null, 'a student cannot upload into student documents');
reset role;

select tests.act_as('guardian_1');
set local role authenticated;
select is((select count(*)::int from storage.objects where bucket_id = 'student-documents'), 1,
  'a verified guardian sees only their child''s documents');
reset role;

select tests.act_as('teacher_a');
set local role authenticated;
select is((select count(*)::int from storage.objects where bucket_id = 'student-documents'), 0,
  'teachers cannot read student documents');
select results_eq($$ select name from storage.objects where bucket_id = 'staff-documents' $$,
  array[tests.uid('st_a') || '/contract.pdf'], 'a staff member sees only their own staff documents');
reset role;

select tests.act_as('registrar');
set local role authenticated;
select is((select count(*)::int from storage.objects where bucket_id = 'student-documents'), 2,
  'the registrar sees all student documents');
select lives_ok($$ insert into storage.objects (bucket_id, name) values ('student-documents', tests.uid('s2') || '/transfer-letter.pdf') $$,
  'the registrar can upload a student document');
select throws_ok($$ insert into storage.objects (bucket_id, name) values ('student-documents', gen_random_uuid() || '/orphan.pdf') $$,
  '42501', null, 'uploads must belong to an existing student');
select is((select count(*)::int from storage.objects where bucket_id = 'assignment-submissions'), 0,
  'assignment submissions are closed to clients until the assessment module defines access');
reset role;

select * from finish();
rollback;

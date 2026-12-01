-- =====================================================================
-- LOCAL DEVELOPMENT SEED — synthetic data only.
--
-- Loaded by `supabase db reset` on a developer machine (config.toml
-- [db.seed]). It is NEVER pushed by `supabase db push`, and must never be
-- run against demo, staging or production projects. Every person below
-- is fictional; every account uses the local-only password below.
--
--   Local password for all seeded accounts:  DevOnly-Password-1
--
--   Staff sign in by email:  admin@dev.invalid, principal@dev.invalid,
--     registrar@dev.invalid, teacher1@dev.invalid, teacher2@dev.invalid,
--     counselor@dev.invalid, finance@dev.invalid, librarian@dev.invalid
--   Guardian:                guardian1@dev.invalid
--   Students sign in with their student number (DEV-0001 …) through the
--   student sign-in Edge Function; their auth emails are internal.
-- =====================================================================

do $$
declare
  v_password text := extensions.crypt('DevOnly-Password-1', extensions.gen_salt('bf'));
  r record;
begin
  for r in
    select * from (values
      ('11111111-0000-0000-0000-000000000001'::uuid, 'admin@dev.invalid',      'staff',    'Dev Administrator'),
      ('11111111-0000-0000-0000-000000000002'::uuid, 'principal@dev.invalid',  'staff',    'Dev Principal'),
      ('11111111-0000-0000-0000-000000000003'::uuid, 'registrar@dev.invalid',  'staff',    'Dev Registrar'),
      ('11111111-0000-0000-0000-000000000004'::uuid, 'teacher1@dev.invalid',   'staff',    'Dev Teacher One'),
      ('11111111-0000-0000-0000-000000000005'::uuid, 'teacher2@dev.invalid',   'staff',    'Dev Teacher Two'),
      ('11111111-0000-0000-0000-000000000006'::uuid, 'counselor@dev.invalid',  'staff',    'Dev Counselor'),
      ('11111111-0000-0000-0000-000000000007'::uuid, 'finance@dev.invalid',    'staff',    'Dev Finance Officer'),
      ('11111111-0000-0000-0000-000000000008'::uuid, 'librarian@dev.invalid',  'staff',    'Dev Librarian'),
      ('11111111-0000-0000-0000-000000000009'::uuid, 'guardian1@dev.invalid',  'guardian', 'Dev Guardian One'),
      ('11111111-0000-0000-0000-000000000101'::uuid, '11111111-0000-0000-0000-000000000101@students.internal.invalid', 'student', 'Dev Student One'),
      ('11111111-0000-0000-0000-000000000102'::uuid, '11111111-0000-0000-0000-000000000102@students.internal.invalid', 'student', 'Dev Student Two')
    ) as t(id, email, account_type, display_name)
  loop
    insert into auth.users (
      instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
      raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
      confirmation_token, recovery_token, email_change, email_change_token_new
    ) values (
      '00000000-0000-0000-0000-000000000000', r.id, 'authenticated', 'authenticated', r.email, v_password, now(),
      jsonb_build_object('provider', 'email', 'providers', jsonb_build_array('email'),
                         'account_type', r.account_type, 'display_name', r.display_name),
      '{}'::jsonb, now(), now(), '', '', '', ''
    );
    insert into auth.identities (id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
    values (gen_random_uuid(), r.id, r.id::text,
            jsonb_build_object('sub', r.id::text, 'email', r.email, 'email_verified', true),
            'email', now(), now(), now());
  end loop;
end $$;

-- Role grants ---------------------------------------------------------
insert into public.user_roles (profile_id, role_id)
select v.id, r.id
from (values
  ('11111111-0000-0000-0000-000000000001'::uuid, 'school_admin'),
  ('11111111-0000-0000-0000-000000000002'::uuid, 'principal'),
  ('11111111-0000-0000-0000-000000000003'::uuid, 'registrar'),
  ('11111111-0000-0000-0000-000000000004'::uuid, 'teacher'),
  ('11111111-0000-0000-0000-000000000005'::uuid, 'teacher'),
  ('11111111-0000-0000-0000-000000000006'::uuid, 'counselor'),
  ('11111111-0000-0000-0000-000000000007'::uuid, 'finance'),
  ('11111111-0000-0000-0000-000000000008'::uuid, 'librarian'),
  ('11111111-0000-0000-0000-000000000009'::uuid, 'parent'),
  ('11111111-0000-0000-0000-000000000101'::uuid, 'student'),
  ('11111111-0000-0000-0000-000000000102'::uuid, 'student')
) as v(id, role_key)
join public.roles r on r.key = v.role_key;

-- School configuration (synthetic) -----------------------------------
insert into public.school_profile (name, short_name, motto, address, phone, email, timezone, currency_code)
values ('Development School (synthetic data)', 'DevSchool', 'Synthetic data only', '1 Example Road',
        '+000 000 0000', 'office@dev.invalid', 'UTC', 'USD');

insert into public.school_settings (key, value) values
  ('attendance.mode', '"daily"'),
  ('communication.parent_teacher_messaging', 'true'),
  ('communication.channels', '["in_app"]');

insert into public.grade_levels (id, code, name, stage, sort_order) values
  ('22222222-0000-0000-0000-000000000001', 'KG',  'Kindergarten', 'early_years', 1),
  ('22222222-0000-0000-0000-000000000002', 'G1',  'Grade 1',      'primary',     2),
  ('22222222-0000-0000-0000-000000000003', 'G2',  'Grade 2',      'primary',     3);

insert into public.academic_years (id, name, starts_on, ends_on, status, activated_at) values
  ('33333333-0000-0000-0000-000000000001', 'Dev Year A', current_date - 90, current_date + 240, 'active', now());

insert into public.terms (academic_year_id, name, kind, sequence, starts_on, ends_on) values
  ('33333333-0000-0000-0000-000000000001', 'Semester 1', 'semester', 1, current_date - 90, current_date + 60),
  ('33333333-0000-0000-0000-000000000001', 'Semester 2', 'semester', 2, current_date + 61, current_date + 240);

insert into public.rooms (id, code, name, capacity) values
  ('44444444-0000-0000-0000-000000000001', 'R101', 'Room 101', 35),
  ('44444444-0000-0000-0000-000000000002', 'R102', 'Room 102', 35);

insert into public.subjects (id, code, name) values
  ('55555555-0000-0000-0000-000000000001', 'MATH', 'Mathematics'),
  ('55555555-0000-0000-0000-000000000002', 'ENG',  'English'),
  ('55555555-0000-0000-0000-000000000003', 'SCI',  'Science');

insert into public.staff (id, profile_id, staff_no, first_name, last_name, staff_category, position) values
  ('66666666-0000-0000-0000-000000000001', '11111111-0000-0000-0000-000000000001', 'DEV-S01', 'Dev', 'Administrator', 'administration', 'School administrator'),
  ('66666666-0000-0000-0000-000000000002', '11111111-0000-0000-0000-000000000002', 'DEV-S02', 'Dev', 'Principal',     'administration', 'Principal'),
  ('66666666-0000-0000-0000-000000000003', '11111111-0000-0000-0000-000000000003', 'DEV-S03', 'Dev', 'Registrar',     'administration', 'Registrar'),
  ('66666666-0000-0000-0000-000000000004', '11111111-0000-0000-0000-000000000004', 'DEV-T01', 'Dev', 'Teacher One',   'teaching',       'Teacher'),
  ('66666666-0000-0000-0000-000000000005', '11111111-0000-0000-0000-000000000005', 'DEV-T02', 'Dev', 'Teacher Two',   'teaching',       'Teacher'),
  ('66666666-0000-0000-0000-000000000006', '11111111-0000-0000-0000-000000000006', 'DEV-S04', 'Dev', 'Counselor',     'administration', 'Counselor'),
  ('66666666-0000-0000-0000-000000000007', '11111111-0000-0000-0000-000000000007', 'DEV-S05', 'Dev', 'Finance',       'administration', 'Finance officer'),
  ('66666666-0000-0000-0000-000000000008', '11111111-0000-0000-0000-000000000008', 'DEV-S06', 'Dev', 'Librarian',     'support',        'Librarian');

insert into public.class_sections (id, academic_year_id, grade_level_id, name, room_id, homeroom_staff_id) values
  ('77777777-0000-0000-0000-000000000001', '33333333-0000-0000-0000-000000000001', '22222222-0000-0000-0000-000000000002', 'A',
   '44444444-0000-0000-0000-000000000001', '66666666-0000-0000-0000-000000000004'),
  ('77777777-0000-0000-0000-000000000002', '33333333-0000-0000-0000-000000000001', '22222222-0000-0000-0000-000000000002', 'B',
   '44444444-0000-0000-0000-000000000002', '66666666-0000-0000-0000-000000000005');

insert into public.students (id, profile_id, student_no, first_name, last_name, gender, date_of_birth, admission_date) values
  ('88888888-0000-0000-0000-000000000001', '11111111-0000-0000-0000-000000000101', 'DEV-0001', 'Dev', 'Student One', 'F', '2019-03-01', current_date - 90),
  ('88888888-0000-0000-0000-000000000002', '11111111-0000-0000-0000-000000000102', 'DEV-0002', 'Dev', 'Student Two', 'M', '2019-06-15', current_date - 90),
  ('88888888-0000-0000-0000-000000000003', null,                                    'DEV-0003', 'Dev', 'Student Three', 'F', '2019-09-30', current_date - 90);

insert into public.guardians (id, profile_id, first_name, last_name, phone, email) values
  ('99999999-0000-0000-0000-000000000001', '11111111-0000-0000-0000-000000000009', 'Dev', 'Guardian One', '+000 000 0001', 'guardian1@dev.invalid');

insert into public.guardian_links (guardian_id, student_id, relationship, is_primary, status, verified_at) values
  ('99999999-0000-0000-0000-000000000001', '88888888-0000-0000-0000-000000000001', 'Parent', true, 'verified', now());

insert into public.enrollments (student_id, academic_year_id, class_section_id, enrolled_on) values
  ('88888888-0000-0000-0000-000000000001', '33333333-0000-0000-0000-000000000001', '77777777-0000-0000-0000-000000000001', current_date - 90),
  ('88888888-0000-0000-0000-000000000002', '33333333-0000-0000-0000-000000000001', '77777777-0000-0000-0000-000000000002', current_date - 90),
  ('88888888-0000-0000-0000-000000000003', '33333333-0000-0000-0000-000000000001', '77777777-0000-0000-0000-000000000001', current_date - 90);

insert into public.teaching_assignments (academic_year_id, class_section_id, subject_id, staff_id) values
  ('33333333-0000-0000-0000-000000000001', '77777777-0000-0000-0000-000000000001', '55555555-0000-0000-0000-000000000001', '66666666-0000-0000-0000-000000000004'),
  ('33333333-0000-0000-0000-000000000001', '77777777-0000-0000-0000-000000000001', '55555555-0000-0000-0000-000000000002', '66666666-0000-0000-0000-000000000005'),
  ('33333333-0000-0000-0000-000000000001', '77777777-0000-0000-0000-000000000002', '55555555-0000-0000-0000-000000000003', '66666666-0000-0000-0000-000000000005');

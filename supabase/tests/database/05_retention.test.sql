-- Data retention: authorization, legal holds, preview/run matching, retries,
-- de-identification, audit integrity, tombstones and leftover files.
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

-- Independent of earlier runs on this database (all rolled back at the end).
delete from public.retention_holds;
delete from public.retention_runs;
update public.retention_policies set retention_months = null, basis = null, approved_by = null, approved_at = null where not is_technical;

-- s1 (has a login and a verified guardian) withdrew about three years ago.
update public.students set status = 'withdrawn', left_on = current_date - 1100 where id = tests.uid('s1');
-- teacher_b's login was disabled long ago; their staff record stays.
update public.profiles set status = 'disabled', disabled_at = now() - interval '3 years', disabled_reason = 'Left post'
 where id = tests.uid('teacher_b');
create temp table t (k text primary key, v jsonb);
grant all on t to authenticated;
insert into t values ('s1_audit_before', to_jsonb((select count(*) from public.audit_log where entity_table = 'students' and entity_id = tests.uid('s1'))));

select plan(52);

select is((select count(*)::int from public.retention_policies where not is_technical and retention_months is not null), 0,
  'no personal-data retention period is configured by default');

-- ------------------------------------------------ unauthorized management
select tests.act_as('registrar');
set local role authenticated;
select throws_ok($$ select public.retention_preview() $$, 'P0001', 'You do not have permission to manage data retention',
  'a registrar cannot preview retention');
select throws_ok($$ select public.place_retention_hold('students', 'S-001', 'x') $$, 'P0001', 'You do not have permission to manage data retention',
  'a registrar cannot place a hold (and learns nothing about the number)');
select throws_ok($$ select public.place_retention_hold('students', 'NO-SUCH', 'x') $$, 'P0001', 'You do not have permission to manage data retention',
  'unknown numbers give the same refusal to unauthorized users (no lookup oracle)');
select throws_ok($$ select public.list_retention_holds() $$, 'P0001', 'You do not have permission to manage data retention',
  'a registrar cannot list holds');
select throws_ok($$ insert into public.retention_holds (subject_table, subject_id, reason) values ('students', gen_random_uuid(), 'x') $$,
  '42501', null, 'holds cannot be written directly');
select is((select count(*)::int from public.retention_policies) + (select count(*)::int from public.retention_runs), 0,
  'retention tables are not readable without permission');
reset role;

-- ------------------------------------------------ configuration
select tests.act_as('admin');
set local role authenticated;
select is((select (e ->> 'due')::int from jsonb_array_elements(public.retention_preview()) e where e ->> 'category' = 'former_students'), 0,
  'an unconfigured category never has records due');
select throws_ok($$ select public.apply_retention('former_students', 0) $$, 'P0001',
  'This category has no retention period and basis; nothing can be processed', 'an unconfigured category cannot run');
select throws_ok($$ select public.set_retention_policy('former_students', 24, '  ') $$, 'P0001',
  'Record the school policy or legal basis for this period', 'a period needs a recorded basis');
select throws_ok($$ select public.set_retention_policy('former_students', 0, 'x') $$, 'P0001',
  'The retention period must be between 1 and 1200 months', 'invalid periods are refused');
select throws_ok($$ update public.retention_policies set retention_months = 1 $$, '42501', null,
  'policies cannot be changed by direct update');
select lives_ok($$ select public.set_retention_policy('former_students', 24, 'Test policy reference') $$, 'admin sets a period with a basis');
select is((select (e ->> 'due')::int from jsonb_array_elements(public.retention_preview()) e where e ->> 'category' = 'former_students'), 1,
  'the former student past the period is due; active students are not');

-- ------------------------------------------------ legal holds
select throws_ok($$ select public.place_retention_hold('students', 'NO-SUCH', 'Records request') $$, 'P0001', 'No record has that number',
  'an unknown number is reported to the retention manager');
select throws_ok($$ select public.place_retention_hold('students', 's-001', ' ') $$, 'P0001', 'A reason is required for a hold',
  'a hold needs a reason');
select lives_ok($$ select public.place_retention_hold('students', ' s-001 ', 'Pending records request') $$, 'admin places a hold by student number');
select throws_ok($$ select public.place_retention_hold('students', 'S-001', 'Again') $$, 'P0001', 'This record is already on hold',
  'a record cannot be held twice');
select is((select (e ->> 'due')::int from jsonb_array_elements(public.retention_preview()) e where e ->> 'category' = 'former_students'), 0,
  'a held record is excluded from retention');
select throws_like($$ select public.apply_retention('former_students', 1) $$, 'The number of records changed since the preview (now 0)%',
  'a run prepared before the hold stops and requires a new preview');
select throws_ok($$ select public.release_retention_hold((select id from public.retention_holds limit 1), '') $$, 'P0001',
  'A reason is required to release a hold', 'releasing a hold needs a reason');
select lives_ok($$ select public.release_retention_hold((select id from public.retention_holds limit 1), 'Request closed') $$, 'admin releases the hold');
select is((select placed_by::text || '|' || released_by::text || '|' || release_reason || '|' || (placed_at <= released_at)::text from public.retention_holds),
  tests.uid('admin')::text || '|' || tests.uid('admin')::text || '|Request closed|true', 'who placed and released the hold, when and why is recorded');
select ok((select public.list_retention_holds(true) -> 0 ->> 'label' like '%(S-001)'), 'holds are listed with a readable label');
select ok(exists (select 1 from public.audit_log where entity_table = 'retention_holds' and action = 'update'), 'hold changes are audited');

-- ------------------------------------------------ run
select throws_like($$ select public.apply_retention('former_students', 5) $$, 'The number of records changed since the preview%',
  'a run must match the previewed count');
insert into t select 'run', public.apply_retention('former_students', 1);
reset role;

select is((select first_name || ' ' || last_name || '|' || coalesce(date_of_birth::text, '-') || '|' || coalesce(address, '-')
           from public.students where id = tests.uid('s1')), 'Former student|-|-', 'personal details are de-identified');
select ok((select student_no like 'ANON-%' from public.students where id = tests.uid('s1')), 'the student number is replaced');
select is((select count(*)::int from auth.users where id = tests.uid('student_1')), 0, 'the login is deleted');
select is((select p.status || '|' || p.display_name from public.students s join public.profiles p on p.id = s.profile_id where s.id = tests.uid('s1')),
  'deleted|Former account', 'the record still points to a non-personal tombstone of the login');
select is((select count(*)::int from public.guardian_links where student_id = tests.uid('s1')), 0, 'guardian links are removed');
select is((select count(*)::int from public.enrollments where student_id = tests.uid('s1')), 1, 'de-identified academic history is kept');

-- audit integrity
select is((select count(*)::int from public.audit_log where after_data::text ilike '%S-001%' or before_data::text ilike '%S-001%'
             or (entity_table = 'students' and entity_id = tests.uid('s1') and (before_data ->> 'first_name' = 'Student' or after_data ->> 'first_name' = 'Student'))), 0,
  'no personal value about the student remains in the audit log');
select ok((select count(*) from public.audit_log where entity_table = 'students' and entity_id = tests.uid('s1')) > (select (v #>> '{}')::int from t where k = 's1_audit_before'),
  'no audit entry was deleted (the run only adds entries)');
select ok(exists (select 1 from public.audit_log where entity_table = 'students' and entity_id = tests.uid('s1') and action = 'insert'
                  and after_data ->> 'first_name' = '[redacted]' and after_data ->> 'status' = 'active' and after_data ? 'id'),
  'redacted entries keep the event, the non-personal fields and which fields were set');
select ok(not exists (select 1 from public.audit_log where entity_table = 'students' and entity_id = tests.uid('s1') and not details ? 'redacted'
                      and action <> 'update'), 'every pre-run entry about the student is marked as redacted');
select ok(exists (select 1 from public.audit_log where action = 'retention.applied' and entity_id = ((select v from t where k = 'run') ->> 'run_id')::uuid
                  and actor_id = tests.uid('admin')), 'the run is audited with the administrator as actor');
select is((select status || '|' || processed || '|' || policy_basis || '|' || (audit_entries_redacted > 0)::text from public.retention_runs),
  'records_done|1|Test policy reference|true', 'the run history records the policy basis, counts and the pending file step');
select ok((select v -> 'storage_paths' @> jsonb_build_array(jsonb_build_object('bucket', 'student-documents', 'prefix', tests.uid('s1')::text)) from t where k = 'run'),
  'the run returns the document folders to remove through the Storage API');

-- retries and partial failures
select tests.act_as('admin');
set local role authenticated;
select is((public.apply_retention('former_students', 0) ->> 'processed')::int, 0, 'running again processes nothing (idempotent)');
reset role;
insert into storage.objects (bucket_id, name) values ('student-documents', tests.uid('s1') || '/left-behind.pdf');
select tests.act_as('admin');
set local role authenticated;
select ok(public.retention_pending_files() @> jsonb_build_array(jsonb_build_object('bucket', 'student-documents', 'prefix', tests.uid('s1')::text)),
  'files left behind by a failed file step are found for retry');
select is(public.reconcile_retention_runs(), 0, 'runs are not marked complete while files remain');
select lives_ok($$ select public.complete_retention_run((select id from public.retention_runs where processed = 1), 0, '["student-documents/x"]') $$,
  'a failed file step is recorded');
select is((select status from public.retention_runs where processed = 1), 'files_failed', 'the run shows the file failure for retry');

-- tombstones
select throws_ok($$ select public.set_account_status(tests.uid('student_1'), 'active') $$, 'P0001',
  'This login was deleted and cannot be restored', 'a deleted login cannot be reactivated');
select throws_ok($$ select public.assign_role(tests.uid('student_1'), 'student') $$, 'P0001',
  'This login was deleted', 'a deleted login cannot be given roles');

-- disabled accounts: login deleted, school record untouched
select lives_ok($$ select public.set_retention_policy('disabled_accounts', 12, 'Test policy reference') $$, 'admin configures disabled accounts');
select lives_ok($$ select public.apply_retention('disabled_accounts', 1) $$, 'the long-disabled login is deleted');
reset role;
select is((select s.first_name || ' ' || s.last_name || '|' || p.status from public.staff s join public.profiles p on p.id = s.profile_id where s.id = tests.uid('st_b')),
  'Teacher Beta|deleted', 'the staff record keeps its name and points to the tombstone');

-- audit log category: redact, never delete
update public.audit_log set occurred_at = now() - interval '3 years' where entity_table = 'students' and entity_id = tests.uid('s2');
insert into t values ('audit_total', to_jsonb((select count(*) from public.audit_log)));
select tests.act_as('admin');
set local role authenticated;
select lives_ok($$ select public.set_retention_policy('audit_log', 24, 'Test policy reference') $$, 'admin configures audit-log redaction');
select lives_ok($$ select public.apply_retention('audit_log', (select (e ->> 'due')::int from jsonb_array_elements(public.retention_preview()) e where e ->> 'category' = 'audit_log')) $$,
  'old audit entries are processed');
reset role;
select ok((select count(*) from public.audit_log) > (select (v #>> '{}')::int from t where k = 'audit_total')
          and exists (select 1 from public.audit_log where entity_table = 'students' and entity_id = tests.uid('s2') and after_data ->> 'last_name' = '[redacted]'
                      and after_data ->> 'status' = 'active'),
  'audit-log retention redacts personal values and deletes no entries');

select * from finish();
rollback;

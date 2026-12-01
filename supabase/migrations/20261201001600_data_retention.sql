-- =====================================================================
-- Configurable data retention, legal holds and login deletion.
-- Design and limitations: docs/backend/data-retention.md
--
--  * No retention period is invented: every personal-data category starts
--    NOT CONFIGURED and nothing is processed until the school records a
--    period AND its basis (school policy / legal reference).
--  * Former students', staff members' and guardians' records are
--    de-identified, not deleted, so academic and employment history and
--    every reference to them stay intact.
--  * Deleting a login keeps a TOMBSTONE profile (same id, no personal data)
--    so audit entries and "verified by / granted by" references keep
--    pointing at an identity.
--  * The audit log is never deleted by retention. Personal VALUES in its
--    before/after snapshots are replaced by "[redacted]"; the events,
--    actors, ids, statuses and timestamps remain as evidence.
--  * Legal holds stop processing. Runs are previewed, must match the
--    previewed count, are serialized per category, recorded in
--    retention_runs and audited.
--  * Stored files are removed by the apply-retention Edge Function through
--    the Storage API (SQL deletes are blocked by Storage); failures are
--    recorded and safely retried.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Tombstone profiles: deleting an auth user no longer deletes the
--    profile row; it is reduced to a non-personal tombstone.
-- ---------------------------------------------------------------------
alter table public.profiles drop constraint profiles_id_fkey;
alter table public.profiles drop constraint profiles_status_check;
alter table public.profiles drop constraint profiles_disabled_consistency;
alter table public.profiles add column deleted_at timestamptz;
alter table public.profiles add constraint profiles_status_check
  check (status in ('invited', 'active', 'disabled', 'deleted'));
alter table public.profiles add constraint profiles_status_dates check (
  ((status = 'disabled') = (disabled_at is not null) or status = 'deleted')
  and ((status = 'deleted') = (deleted_at is not null)));

comment on column public.profiles.id is
  'Equals auth.users.id while the login exists. After the login is deleted the row remains as a tombstone (status deleted) so references and audit entries keep their identity.';

create or replace function private.tombstone_profile()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.profiles
     set status = 'deleted', deleted_at = now(), display_name = 'Former account',
         phone = null, avatar_path = null, disabled_reason = null
   where id = old.id;
  update public.user_roles set revoked_at = now() where profile_id = old.id and revoked_at is null;
  update public.delegations set revoked_at = now() where (delegator_id = old.id or delegate_id = old.id) and revoked_at is null;
  update public.account_activations set revoked_at = now() where profile_id = old.id and used_at is null and revoked_at is null;
  return old;
end;
$$;

create trigger on_auth_user_deleted
  after delete on auth.users
  for each row execute function private.tombstone_profile();

-- A tombstone can never be reactivated or given roles.
create or replace function private.protect_tombstone()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.status = 'deleted' and new.status <> 'deleted' then
    perform private.fail('account_deleted', 'This login was deleted and cannot be restored');
  end if;
  return new;
end;
$$;

create trigger profiles_protect_tombstone
  before update on public.profiles
  for each row execute function private.protect_tombstone();

create or replace function private.no_roles_for_tombstones()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if exists (select 1 from public.profiles where id = new.profile_id and status = 'deleted') then
    perform private.fail('account_deleted', 'This login was deleted');
  end if;
  return new;
end;
$$;

create trigger user_roles_no_tombstones
  before insert on public.user_roles
  for each row execute function private.no_roles_for_tombstones();

-- ---------------------------------------------------------------------
-- 2. Retention clocks
-- ---------------------------------------------------------------------
alter table public.students add column left_on date;
alter table public.students add column anonymized_at timestamptz;
alter table public.staff add column anonymized_at timestamptz;
alter table public.guardians add column anonymized_at timestamptz;

update public.students s
   set left_on = (select max(e.ended_on) from public.enrollments e where e.student_id = s.id)
 where s.status in ('transferred', 'withdrawn', 'graduated') and s.left_on is null;

-- end_enrollment records when a student left (otherwise unchanged).
create or replace function public.end_enrollment(
  p_enrollment_id uuid,
  p_outcome text,
  p_ended_on date default current_date,
  p_reason text default null
)
returns public.enrollments
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.enrollments;
begin
  if not private.has_permission('enrollment.manage') then
    perform private.fail('forbidden', 'You do not have permission to end enrollments');
  end if;
  if p_outcome not in ('completed', 'transferred', 'withdrawn', 'graduated') then
    perform private.fail('invalid_outcome', 'Outcome must be completed, transferred, withdrawn or graduated');
  end if;
  if p_outcome in ('transferred', 'withdrawn') and nullif(btrim(p_reason), '') is null then
    perform private.fail('reason_required', 'A reason is required for transfers and withdrawals');
  end if;

  select * into v_row from public.enrollments where id = p_enrollment_id for update;
  if not found or v_row.status <> 'active' then
    perform private.fail('invalid_state', 'Only an active enrollment can be ended');
  end if;

  update public.enrollments
     set status = p_outcome, ended_on = coalesce(p_ended_on, current_date), end_reason = p_reason
   where id = v_row.id
  returning * into v_row;

  if p_outcome in ('transferred', 'withdrawn', 'graduated') then
    update public.students
       set status = p_outcome, status_note = p_reason, left_on = v_row.ended_on
     where id = v_row.student_id;
  end if;

  return v_row;
end;
$$;

-- ---------------------------------------------------------------------
-- 3. Permission, policies, holds, run history
-- ---------------------------------------------------------------------
insert into public.permissions (key, category, description, delegable)
values ('retention.manage', 'administration', 'Configure data retention, manage legal holds and run retention', false);

insert into public.role_permissions (role_id, permission_id)
select r.id, p.id from public.roles r, public.permissions p
where r.key = 'school_admin' and p.key = 'retention.manage';

create table public.retention_policies (
  id                uuid primary key default gen_random_uuid(),
  category          text not null unique,
  description       text not null,
  action            text not null check (action in ('anonymize', 'redact', 'delete')),
  -- NULL = not configured: nothing in this category is processed.
  retention_months  integer check (retention_months is null or retention_months between 1 and 1200),
  basis             text,
  is_technical      boolean not null default false,
  approved_by       uuid references public.profiles (id) on delete set null,
  approved_at       timestamptz,
  updated_at        timestamptz not null default now(),
  constraint retention_policies_basis_required
    check (retention_months is null or (basis is not null and length(btrim(basis)) > 0))
);

create trigger retention_policies_set_updated_at
  before update on public.retention_policies
  for each row execute function private.set_updated_at();

create trigger retention_policies_audit
  after insert or update or delete on public.retention_policies
  for each row execute function private.audit_row_change();

insert into public.retention_policies (category, description, action, retention_months, basis, is_technical) values
  ('former_students',
   'Students who transferred, withdrew or graduated: personal details are de-identified; login, guardian links and stored documents are removed. De-identified enrollment and academic history is kept. Clock: date the student left.',
   'anonymize', null, null, false),
  ('former_staff',
   'Staff who left: personal details are de-identified; login and staff documents are removed. Clock: leaving date.',
   'anonymize', null, null, false),
  ('former_guardians',
   'Guardians with no verified link to a current student: personal details are de-identified and the login removed. Clock: last link revoked or child de-identified.',
   'anonymize', null, null, false),
  ('disabled_accounts',
   'Logins that stayed disabled: the login is deleted (a non-personal tombstone remains for accountability). The person''s school record is unaffected. Clock: date disabled.',
   'delete', null, null, false),
  ('audit_log',
   'Personal values inside older audit entries are replaced by "[redacted]". The entries themselves (who, what, when) are kept. Clock: date of the entry.',
   'redact', null, null, false),
  ('used_access_codes',
   'Hashes of used, revoked or expired activation and recovery codes (security data, no personal details). Clock: expiry date.',
   'delete', 3, 'Technical default (security housekeeping); adjust if school policy requires.', true);

create table public.retention_holds (
  id              uuid primary key default gen_random_uuid(),
  subject_table   text not null check (subject_table in ('students', 'staff', 'guardians')),
  subject_id      uuid not null,
  reason          text not null check (length(btrim(reason)) > 0),
  placed_by       uuid references public.profiles (id) on delete set null,
  placed_at       timestamptz not null default now(),
  released_at     timestamptz,
  released_by     uuid references public.profiles (id) on delete set null,
  release_reason  text,
  constraint retention_holds_release_consistency
    check ((released_at is null) = (release_reason is null)
           and (release_reason is null or length(btrim(release_reason)) > 0))
);

create unique index retention_holds_one_active_idx
  on public.retention_holds (subject_table, subject_id) where released_at is null;

create trigger retention_holds_audit
  after insert or update or delete on public.retention_holds
  for each row execute function private.audit_row_change();

create table public.retention_runs (
  id              uuid primary key default gen_random_uuid(),
  category        text not null,
  expected        integer not null,
  processed       integer not null,
  policy_months   integer,
  policy_basis    text,
  audit_entries_redacted integer not null default 0,
  status          text not null check (status in ('records_done', 'completed', 'files_failed')),
  files_removed   integer not null default 0,
  file_errors     jsonb not null default '[]'::jsonb,
  run_by          uuid references public.profiles (id) on delete set null,
  started_at      timestamptz not null default now(),
  completed_at    timestamptz
);

create index retention_runs_started_idx on public.retention_runs (started_at desc);

do $$
declare t text;
begin
  foreach t in array array['retention_policies', 'retention_holds', 'retention_runs'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('create policy %1$s_select on public.%1$I for select to authenticated using ((select private.has_permission(''retention.manage'')))', t);
  end loop;
end $$;
-- All writes go through the functions below.

-- ---------------------------------------------------------------------
-- 4. Field-level audit redaction
-- ---------------------------------------------------------------------
create or replace function private.personal_keys(p_table text)
returns text[]
language sql
immutable
set search_path = ''
as $$
  select case p_table
    when 'students'       then array['first_name', 'last_name', 'middle_name', 'gender', 'date_of_birth', 'address', 'status_note', 'student_no']
    when 'staff'          then array['first_name', 'last_name', 'other_names', 'gender', 'email', 'phone', 'staff_no']
    when 'guardians'      then array['first_name', 'last_name', 'phone', 'email', 'address', 'occupation']
    when 'profiles'       then array['display_name', 'phone', 'avatar_path', 'disabled_reason']
    when 'guardian_links' then array['relationship', 'revoked_reason']
    when 'enrollments'    then array['end_reason']
    else array[]::text[]
  end;
$$;

-- Replaces present, non-null personal values with "[redacted]"; keeps keys
-- so it stays visible which fields an event touched.
create or replace function private.redact_personal(p_table text, p_row jsonb)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  k text;
begin
  if p_row is null then return null; end if;
  foreach k in array private.personal_keys(p_table) loop
    if p_row ? k and p_row -> k <> 'null'::jsonb then
      p_row := jsonb_set(p_row, array[k], '"[redacted]"'::jsonb);
    end if;
  end loop;
  return p_row;
end;
$$;

-- Redacts audit entries about one person. Returns the number of entries changed.
create or replace function private.redact_audit_for(p_table text, p_id uuid, p_profile_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_n integer;
  v_key text := case p_table when 'students' then 'student_id' when 'guardians' then 'guardian_id' end;
begin
  update public.audit_log a
     set before_data = private.redact_personal(a.entity_table, a.before_data),
         after_data  = private.redact_personal(a.entity_table, a.after_data),
         details     = a.details || jsonb_build_object('redacted', 'retention', 'redacted_at', now())
   where (a.entity_table = p_table and a.entity_id = p_id)
      or (p_profile_id is not null and a.entity_table = 'profiles' and a.entity_id = p_profile_id)
      or (v_key is not null and a.entity_table in ('guardian_links', 'enrollments')
          and (a.before_data ->> v_key = p_id::text or a.after_data ->> v_key = p_id::text));
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

-- ---------------------------------------------------------------------
-- 5. Eligibility
-- ---------------------------------------------------------------------
create or replace function private.is_on_hold(p_table text, p_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.retention_holds
                 where subject_table = p_table and subject_id = p_id and released_at is null);
$$;

-- Records past their retention period, holds excluded. Empty when the
-- category has no configured period and basis.
create or replace function private.retention_due(p_category text)
returns table (subject_id uuid, clock_date date)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_policy public.retention_policies;
  v_cutoff date;
begin
  select * into v_policy from public.retention_policies where category = p_category;
  if v_policy.retention_months is null or nullif(btrim(v_policy.basis), '') is null then
    return;
  end if;
  v_cutoff := (current_date - make_interval(months => v_policy.retention_months))::date;

  if p_category = 'former_students' then
    return query
      select s.id, s.left_on from public.students s
      where s.status in ('transferred', 'withdrawn', 'graduated') and s.anonymized_at is null
        and s.left_on is not null and s.left_on <= v_cutoff
        and not private.is_on_hold('students', s.id);
  elsif p_category = 'former_staff' then
    return query
      select s.id, s.left_on from public.staff s
      where s.employment_status = 'left' and s.anonymized_at is null
        and s.left_on is not null and s.left_on <= v_cutoff
        and not private.is_on_hold('staff', s.id);
  elsif p_category = 'former_guardians' then
    return query
      select g.id, x.clock::date from public.guardians g
      cross join lateral (
        select max(coalesce(st.anonymized_at, gl.revoked_at, gl.updated_at)) as clock
        from public.guardian_links gl join public.students st on st.id = gl.student_id
        where gl.guardian_id = g.id
      ) x
      where g.anonymized_at is null
        and not exists (
          select 1 from public.guardian_links gl join public.students st on st.id = gl.student_id
          where gl.guardian_id = g.id and gl.status <> 'revoked' and st.anonymized_at is null and st.status = 'active')
        and x.clock is not null and x.clock::date <= v_cutoff
        and not private.is_on_hold('guardians', g.id);
  elsif p_category = 'disabled_accounts' then
    return query
      select p.id, p.disabled_at::date from public.profiles p
      where p.status = 'disabled' and p.disabled_at::date <= v_cutoff
        and not exists (select 1 from public.staff s where s.profile_id = p.id and private.is_on_hold('staff', s.id))
        and not exists (select 1 from public.students s where s.profile_id = p.id and private.is_on_hold('students', s.id))
        and not exists (select 1 from public.guardians g where g.profile_id = p.id and private.is_on_hold('guardians', g.id));
  elsif p_category = 'audit_log' then
    return query
      select a.id, a.occurred_at::date from public.audit_log a
      where a.occurred_at::date <= v_cutoff
        and not (a.details ? 'redacted')
        and cardinality(private.personal_keys(a.entity_table)) > 0
        and (a.before_data is not null or a.after_data is not null);
  elsif p_category = 'used_access_codes' then
    return query
      select a.id, a.expires_at::date from public.account_activations a
      where (a.used_at is not null or a.revoked_at is not null or a.expires_at < now())
        and a.expires_at::date <= v_cutoff;
  end if;
end;
$$;

create or replace function private.require_retention_manager()
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not private.has_permission('retention.manage') then
    perform private.fail('forbidden', 'You do not have permission to manage data retention');
  end if;
end;
$$;

-- Deleting the auth user tombstones the profile (trigger above).
create or replace function private.delete_login(p_profile_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_profile_id is not null then
    delete from auth.users where id = p_profile_id;
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- 6. Public functions (all check retention.manage in the database)
-- ---------------------------------------------------------------------
create or replace function public.retention_preview()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_retention_manager();
  return (
    select jsonb_agg(jsonb_build_object(
      'category', p.category, 'description', p.description, 'action', p.action,
      'retention_months', p.retention_months, 'basis', p.basis, 'is_technical', p.is_technical,
      'configured', p.retention_months is not null,
      'approved_at', p.approved_at,
      'approved_by', (select display_name from public.profiles where id = p.approved_by),
      'due', (select count(*) from private.retention_due(p.category)),
      'held', (select count(*) from public.retention_holds h where h.released_at is null
               and h.subject_table = case p.category when 'former_students' then 'students'
                 when 'former_staff' then 'staff' when 'former_guardians' then 'guardians' end)
    ) order by p.is_technical, p.category)
    from public.retention_policies p
  );
end;
$$;

create or replace function public.set_retention_policy(p_category text, p_retention_months integer, p_basis text)
returns public.retention_policies
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.retention_policies;
begin
  perform private.require_retention_manager();
  if p_retention_months is not null and (p_retention_months < 1 or p_retention_months > 1200) then
    perform private.fail('invalid_period', 'The retention period must be between 1 and 1200 months');
  end if;
  if p_retention_months is not null and nullif(btrim(p_basis), '') is null then
    perform private.fail('basis_required', 'Record the school policy or legal basis for this period');
  end if;
  update public.retention_policies
     set retention_months = p_retention_months,
         basis = case when p_retention_months is null then null else btrim(p_basis) end,
         approved_by = case when p_retention_months is null then null else auth.uid() end,
         approved_at = case when p_retention_months is null then null else now() end
   where category = p_category
  returning * into v_row;
  if not found then
    perform private.fail('not_found', 'Unknown retention category');
  end if;
  return v_row;
end;
$$;

-- Holds are placed by student or staff number (or guardian id). Only
-- retention managers can call this, so the lookup reveals nothing to others.
create or replace function public.place_retention_hold(p_kind text, p_identifier text, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_hold public.retention_holds;
begin
  perform private.require_retention_manager();
  if nullif(btrim(p_reason), '') is null then
    perform private.fail('reason_required', 'A reason is required for a hold');
  end if;
  if p_kind = 'students' then
    select id into v_id from public.students where upper(student_no) = upper(btrim(p_identifier));
  elsif p_kind = 'staff' then
    select id into v_id from public.staff where upper(staff_no) = upper(btrim(p_identifier));
  elsif p_kind = 'guardians' then
    select id into v_id from public.guardians where id = private.try_uuid(btrim(p_identifier));
  else
    perform private.fail('invalid_kind', 'Holds are for students, staff or guardians');
  end if;
  if v_id is null then
    perform private.fail('not_found', 'No record has that number');
  end if;
  if private.is_on_hold(p_kind, v_id) then
    perform private.fail('already_held', 'This record is already on hold');
  end if;
  insert into public.retention_holds (subject_table, subject_id, reason, placed_by)
  values (p_kind, v_id, btrim(p_reason), auth.uid())
  returning * into v_hold;
  return jsonb_build_object('id', v_hold.id, 'subject_table', v_hold.subject_table, 'subject_id', v_hold.subject_id);
end;
$$;

create or replace function public.release_retention_hold(p_hold_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_retention_manager();
  if nullif(btrim(p_reason), '') is null then
    perform private.fail('reason_required', 'A reason is required to release a hold');
  end if;
  update public.retention_holds
     set released_at = now(), released_by = auth.uid(), release_reason = btrim(p_reason)
   where id = p_hold_id and released_at is null;
  if not found then
    perform private.fail('invalid_state', 'Hold not found or already released');
  end if;
end;
$$;

-- Holds with a readable label, so administrators do not need access to
-- every student record to manage them.
create or replace function public.list_retention_holds(p_include_released boolean default false)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_retention_manager();
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', h.id, 'subject_table', h.subject_table, 'reason', h.reason,
      'placed_at', h.placed_at, 'placed_by', (select display_name from public.profiles where id = h.placed_by),
      'released_at', h.released_at, 'released_by', (select display_name from public.profiles where id = h.released_by),
      'release_reason', h.release_reason,
      'label', coalesce(
        (select s.first_name || ' ' || s.last_name || ' (' || s.student_no || ')' from public.students s where h.subject_table = 'students' and s.id = h.subject_id),
        (select s.first_name || ' ' || s.last_name || ' (' || s.staff_no || ')' from public.staff s where h.subject_table = 'staff' and s.id = h.subject_id),
        (select g.first_name || ' ' || g.last_name from public.guardians g where h.subject_table = 'guardians' and g.id = h.subject_id),
        'Record ' || h.subject_id)
    ) order by h.released_at nulls first, h.placed_at desc)
    from public.retention_holds h
    where p_include_released or h.released_at is null
  ), '[]'::jsonb);
end;
$$;

-- Runs one category. p_expected must equal the previewed count. One
-- transaction: either every record is processed or none is.
create or replace function public.apply_retention(p_category text, p_expected integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_policy public.retention_policies;
  v_ids uuid[];
  v_paths jsonb := '[]'::jsonb;
  v_profile uuid;
  v_id uuid;
  v_redacted integer := 0;
  v_run public.retention_runs;
begin
  perform private.require_retention_manager();
  -- One run per category at a time; a concurrent run waits, then sees the new state.
  perform pg_advisory_xact_lock(hashtext('innosysedu.retention.' || p_category));

  select * into v_policy from public.retention_policies where category = p_category;
  if not found then
    perform private.fail('not_found', 'Unknown retention category');
  end if;
  if v_policy.retention_months is null or nullif(btrim(v_policy.basis), '') is null then
    perform private.fail('not_configured', 'This category has no retention period and basis; nothing can be processed');
  end if;

  select coalesce(array_agg(subject_id order by subject_id), '{}') into v_ids from private.retention_due(p_category);
  if cardinality(v_ids) <> coalesce(p_expected, -1) then
    perform private.fail('count_changed', format('The number of records changed since the preview (now %s). Preview again before running.', cardinality(v_ids)));
  end if;

  foreach v_id in array v_ids loop
    if p_category = 'former_students' then
      select profile_id into v_profile from public.students where id = v_id;
      delete from public.guardian_links where student_id = v_id;
      update public.students
         set first_name = 'Former', last_name = 'student', middle_name = null, gender = null,
             date_of_birth = null, address = null, status_note = null,
             student_no = 'ANON-' || replace(id::text, '-', ''), anonymized_at = now()
       where id = v_id;
      perform private.delete_login(v_profile);
      v_redacted := v_redacted + private.redact_audit_for('students', v_id, v_profile);
      v_paths := v_paths || jsonb_build_array(
        jsonb_build_object('bucket', 'student-documents', 'prefix', v_id::text),
        jsonb_build_object('bucket', 'report-cards', 'prefix', v_id::text));
    elsif p_category = 'former_staff' then
      select profile_id into v_profile from public.staff where id = v_id;
      update public.staff
         set first_name = 'Former', last_name = 'staff member', other_names = null, gender = null,
             email = null, phone = null, staff_no = 'ANON-' || replace(id::text, '-', ''), anonymized_at = now()
       where id = v_id;
      perform private.delete_login(v_profile);
      v_redacted := v_redacted + private.redact_audit_for('staff', v_id, v_profile);
      v_paths := v_paths || jsonb_build_array(jsonb_build_object('bucket', 'staff-documents', 'prefix', v_id::text));
    elsif p_category = 'former_guardians' then
      select profile_id into v_profile from public.guardians where id = v_id;
      delete from public.guardian_links where guardian_id = v_id;
      update public.guardians
         set first_name = 'Former', last_name = 'guardian', phone = null, email = null,
             address = null, occupation = null, anonymized_at = now()
       where id = v_id;
      perform private.delete_login(v_profile);
      v_redacted := v_redacted + private.redact_audit_for('guardians', v_id, v_profile);
    elsif p_category = 'disabled_accounts' then
      perform private.delete_login(v_id);
      v_redacted := v_redacted + private.redact_audit_for('profiles', v_id, v_id);
    elsif p_category = 'audit_log' then
      update public.audit_log a
         set before_data = private.redact_personal(a.entity_table, a.before_data),
             after_data  = private.redact_personal(a.entity_table, a.after_data),
             details     = a.details || jsonb_build_object('redacted', 'retention', 'redacted_at', now())
       where a.id = v_id;
      v_redacted := v_redacted + 1;
    elsif p_category = 'used_access_codes' then
      delete from public.account_activations where id = v_id;
    end if;
  end loop;

  insert into public.retention_runs (category, expected, processed, policy_months, policy_basis,
                                     audit_entries_redacted, status, run_by, completed_at)
  values (p_category, p_expected, cardinality(v_ids), v_policy.retention_months, v_policy.basis, v_redacted,
          case when jsonb_array_length(v_paths) > 0 then 'records_done' else 'completed' end, auth.uid(),
          case when jsonb_array_length(v_paths) > 0 then null else now() end)
  returning * into v_run;

  perform private.write_audit('retention.applied', 'retention_runs', v_run.id, null, null,
    jsonb_build_object('category', p_category, 'processed', cardinality(v_ids),
                       'audit_entries_redacted', v_redacted, 'policy_months', v_policy.retention_months));

  return jsonb_build_object('run_id', v_run.id, 'category', p_category, 'processed', cardinality(v_ids),
                            'audit_entries_redacted', v_redacted, 'storage_paths', v_paths);
end;
$$;

-- Document folders that still exist for de-identified people (a file
-- removal failed or never ran). apply-retention sweeps them.
create or replace function public.retention_pending_files()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_retention_manager();
  return coalesce((
    select jsonb_agg(distinct jsonb_build_object('bucket', o.bucket_id, 'prefix', (storage.foldername(o.name))[1]))
    from storage.objects o
    where (o.bucket_id in ('student-documents', 'report-cards') and exists (
             select 1 from public.students s where s.anonymized_at is not null and s.id::text = (storage.foldername(o.name))[1]))
       or (o.bucket_id = 'staff-documents' and exists (
             select 1 from public.staff s where s.anonymized_at is not null and s.id::text = (storage.foldername(o.name))[1]))
  ), '[]'::jsonb);
end;
$$;

-- Records the file step of a run.
create or replace function public.complete_retention_run(p_run_id uuid, p_files_removed integer, p_file_errors jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_retention_manager();
  update public.retention_runs
     set files_removed = files_removed + greatest(coalesce(p_files_removed, 0), 0),
         file_errors = coalesce(p_file_errors, '[]'::jsonb),
         status = case when jsonb_array_length(coalesce(p_file_errors, '[]'::jsonb)) = 0 then 'completed' else 'files_failed' end,
         completed_at = case when jsonb_array_length(coalesce(p_file_errors, '[]'::jsonb)) = 0 then now() else null end
   where id = p_run_id;
end;
$$;

-- After a successful retry: once no leftover files remain, every unfinished
-- run is complete.
create or replace function public.reconcile_retention_runs()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_n integer;
begin
  perform private.require_retention_manager();
  if jsonb_array_length(public.retention_pending_files()) > 0 then
    return 0;
  end if;
  update public.retention_runs
     set status = 'completed', file_errors = '[]'::jsonb, completed_at = now()
   where status in ('records_done', 'files_failed');
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

-- ---------------------------------------------------------------------
-- 7. Grants
-- ---------------------------------------------------------------------
revoke all on function
  private.is_on_hold(text, uuid), private.retention_due(text), private.delete_login(uuid),
  private.redact_audit_for(text, uuid, uuid), private.redact_personal(text, jsonb), private.personal_keys(text),
  private.require_retention_manager(), private.tombstone_profile()
from public, anon, authenticated;

revoke execute on function
  public.retention_preview(), public.set_retention_policy(text, integer, text),
  public.place_retention_hold(text, text, text), public.release_retention_hold(uuid, text),
  public.list_retention_holds(boolean), public.apply_retention(text, integer),
  public.retention_pending_files(), public.complete_retention_run(uuid, integer, jsonb),
  public.reconcile_retention_runs()
from public, anon;

grant execute on function
  public.retention_preview(), public.set_retention_policy(text, integer, text),
  public.place_retention_hold(text, text, text), public.release_retention_hold(uuid, text),
  public.list_retention_holds(boolean), public.apply_retention(text, integer),
  public.retention_pending_files(), public.complete_retention_run(uuid, integer, jsonb),
  public.reconcile_retention_runs()
to authenticated;

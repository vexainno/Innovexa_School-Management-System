-- =====================================================================
-- Access control: permissions catalogue, configurable roles, role
-- grants per user and time-boxed delegations.
--
-- The permission catalogue is product-level: the database code checks
-- these keys. Roles and their permission sets are school configuration;
-- the defaults below mirror the existing frontend roles and can be
-- changed per school without code changes.
-- =====================================================================

create table public.permissions (
  id           uuid primary key default gen_random_uuid(),
  key          text not null unique check (key ~ '^[a-z_]+\.[a-z_]+$'),
  category     text not null,
  description  text not null,
  -- Delegable permissions may be lent temporarily to another staff member.
  delegable    boolean not null default true,
  created_at   timestamptz not null default now()
);

insert into public.permissions (key, category, description, delegable) values
  ('school.configure',            'administration', 'Edit school profile, settings and enabled modules', false),
  ('users.manage',                'administration', 'Create, invite, disable and recover user accounts', false),
  ('roles.manage',                'administration', 'Assign roles and edit role permissions', false),
  ('delegation.manage',           'administration', 'Revoke delegations created by other staff', false),
  ('audit.view',                  'administration', 'Read the audit log', false),
  ('academic_year.manage',        'academics',      'Create academic years and terms, and activate a year', false),
  ('academic_structure.manage',   'academics',      'Manage grade levels, sections, subjects and rooms', true),
  ('teaching_assignment.manage',  'academics',      'Assign teachers to sections and subjects', true),
  ('timetable.manage',            'academics',      'Build and publish timetables', true),
  ('staff.view',                  'people',         'View staff directory details', true),
  ('staff.manage',                'people',         'Create and edit staff records', false),
  ('student.view_all',            'people',         'View every student record', true),
  ('student.register',            'people',         'Create and edit student records', true),
  ('enrollment.manage',           'people',         'Enroll, move, transfer and withdraw students', true),
  ('guardian.manage',             'people',         'Create and edit guardian records and links', true),
  ('guardian.verify',             'people',         'Verify or revoke guardian-student relationships', true),
  ('attendance.record',           'attendance',     'Record attendance for assigned classes', true),
  ('attendance.view_all',         'attendance',     'View attendance across the school', true),
  ('gradebook.review',            'assessment',     'Review submitted gradebooks', true),
  ('gradebook.approve',           'assessment',     'Approve or return gradebooks', true),
  ('results.process',             'assessment',     'Process report-card batches', true),
  ('results.publish',             'assessment',     'Authorize and release results', false),
  ('finance.manage',              'finance',        'Manage fees, invoices and payments', true),
  ('finance.approve_adjustment',  'finance',        'Approve concessions, waivers and refunds', false),
  ('discipline.manage',           'student_affairs','Record and resolve discipline incidents', true),
  ('counseling.manage',           'student_affairs','Read and write confidential counseling records', false),
  ('library.manage',              'library',        'Manage catalogue, loans and requests', true),
  ('communication.send',          'communication',  'Send school announcements', true),
  ('learning_resources.manage',   'academics',      'Upload and manage learning resources', true);

-- ---------------------------------------------------------------------
create table public.roles (
  id            uuid primary key default gen_random_uuid(),
  key           text not null unique check (key ~ '^[a-z][a-z0-9_]*$'),
  name          text not null,
  description   text,
  account_type  text not null check (account_type in ('staff', 'student', 'guardian')),
  is_system     boolean not null default false,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create trigger roles_set_updated_at
  before update on public.roles
  for each row execute function private.set_updated_at();

create trigger roles_audit
  after insert or update or delete on public.roles
  for each row execute function private.audit_row_change();

create or replace function private.protect_system_role()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.is_system then
    if tg_op = 'DELETE' then
      perform private.fail('system_role', 'System roles cannot be deleted');
    elsif new.key <> old.key or new.account_type <> old.account_type or not new.is_system then
      perform private.fail('system_role', 'The key, account type and system flag of a system role cannot change');
    end if;
  end if;
  return coalesce(new, old);
end;
$$;

create trigger roles_protect_system
  before update or delete on public.roles
  for each row execute function private.protect_system_role();

insert into public.roles (key, name, account_type, is_system) values
  ('school_admin',     'School administrator', 'staff',    true),
  ('principal',        'Principal',            'staff',    true),
  ('vice_principal',   'Vice principal',       'staff',    false),
  ('dean',             'Dean of students',     'staff',    false),
  ('registrar',        'Registrar',            'staff',    false),
  ('academic_officer', 'Academic officer',     'staff',    false),
  ('teacher',          'Teacher',              'staff',    true),
  ('counselor',        'Counselor',            'staff',    false),
  ('finance',          'Finance officer',      'staff',    false),
  ('librarian',        'Librarian',            'staff',    false),
  ('student',          'Student',              'student',  true),
  ('parent',           'Parent / guardian',    'guardian', true);

-- ---------------------------------------------------------------------
create table public.role_permissions (
  id             uuid primary key default gen_random_uuid(),
  role_id        uuid not null references public.roles (id) on delete cascade,
  permission_id  uuid not null references public.permissions (id) on delete cascade,
  created_at     timestamptz not null default now(),
  constraint role_permissions_unique unique (role_id, permission_id)
);

create index role_permissions_permission_idx on public.role_permissions (permission_id);

create trigger role_permissions_audit
  after insert or update or delete on public.role_permissions
  for each row execute function private.audit_row_change();

-- Default permission sets (editable per school afterwards).
insert into public.role_permissions (role_id, permission_id)
select r.id, p.id
from (values
  ('school_admin', array['school.configure','users.manage','roles.manage','delegation.manage','audit.view',
                         'academic_year.manage','academic_structure.manage','teaching_assignment.manage',
                         'staff.view','staff.manage']),
  ('principal',    array['school.configure','users.manage','delegation.manage','audit.view','academic_year.manage',
                         'academic_structure.manage','teaching_assignment.manage','timetable.manage',
                         'staff.view','staff.manage','student.view_all','student.register','enrollment.manage',
                         'guardian.manage','guardian.verify','attendance.view_all','gradebook.review',
                         'gradebook.approve','results.process','results.publish','finance.approve_adjustment',
                         'discipline.manage','communication.send']),
  ('vice_principal', array['timetable.manage','teaching_assignment.manage','staff.view','student.view_all',
                         'attendance.record','attendance.view_all','discipline.manage','communication.send']),
  ('dean',         array['student.view_all','attendance.record','attendance.view_all','discipline.manage',
                         'communication.send']),
  ('registrar',    array['student.view_all','student.register','enrollment.manage','guardian.manage',
                         'guardian.verify','staff.view','academic_structure.manage']),
  ('academic_officer', array['student.view_all','gradebook.review','results.process','attendance.view_all',
                         'timetable.manage','teaching_assignment.manage','learning_resources.manage']),
  ('teacher',      array['attendance.record','learning_resources.manage']),
  ('counselor',    array['student.view_all','counseling.manage']),
  ('finance',      array['student.view_all','finance.manage']),
  ('librarian',    array['library.manage'])
) as d(role_key, perms)
join public.roles r on r.key = d.role_key
cross join lateral unnest(d.perms) as k(key)
join public.permissions p on p.key = k.key;

-- ---------------------------------------------------------------------
-- user_roles: role grants. Revoked grants are kept for history.
-- ---------------------------------------------------------------------
create table public.user_roles (
  id           uuid primary key default gen_random_uuid(),
  profile_id   uuid not null references public.profiles (id) on delete cascade,
  role_id      uuid not null references public.roles (id) on delete restrict,
  granted_by   uuid references public.profiles (id) on delete set null,
  granted_at   timestamptz not null default now(),
  expires_at   timestamptz,
  revoked_at   timestamptz,
  revoked_by   uuid references public.profiles (id) on delete set null,
  constraint user_roles_expiry check (expires_at is null or expires_at > granted_at)
);

create unique index user_roles_one_live_grant_idx
  on public.user_roles (profile_id, role_id) where revoked_at is null;
create index user_roles_profile_idx on public.user_roles (profile_id) where revoked_at is null;

create trigger user_roles_audit
  after insert or update or delete on public.user_roles
  for each row execute function private.audit_row_change();

-- A role may only be granted to an account of the matching type.
create or replace function private.check_user_role_account_type()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (select account_type from public.profiles where id = new.profile_id)
     is distinct from (select account_type from public.roles where id = new.role_id) then
    perform private.fail('role_account_type', 'This role cannot be given to this type of account');
  end if;
  return new;
end;
$$;

create trigger user_roles_account_type
  before insert or update of profile_id, role_id on public.user_roles
  for each row execute function private.check_user_role_account_type();

-- ---------------------------------------------------------------------
-- delegations: lend one permission to another staff member for a
-- bounded period (e.g. principal on leave delegates results approval).
-- ---------------------------------------------------------------------
create table public.delegations (
  id              uuid primary key default gen_random_uuid(),
  delegator_id    uuid not null references public.profiles (id) on delete cascade,
  delegate_id     uuid not null references public.profiles (id) on delete cascade,
  permission_id   uuid not null references public.permissions (id) on delete cascade,
  starts_at       timestamptz not null default now(),
  ends_at         timestamptz not null,
  reason          text not null check (length(btrim(reason)) > 0),
  revoked_at      timestamptz,
  revoked_by      uuid references public.profiles (id) on delete set null,
  created_at      timestamptz not null default now(),
  constraint delegations_window check (ends_at > starts_at),
  constraint delegations_max_window check (ends_at <= starts_at + interval '180 days'),
  constraint delegations_not_self check (delegator_id <> delegate_id)
);

create index delegations_delegate_idx on public.delegations (delegate_id) where revoked_at is null;

create trigger delegations_audit
  after insert or update or delete on public.delegations
  for each row execute function private.audit_row_change();

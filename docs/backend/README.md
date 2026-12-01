# InnosysEdu backend

Supabase (PostgreSQL, Auth, Storage, Edge Functions) is the backend. **One school = one Supabase project = one database.** There is no `school_id` column and no shared multi-tenant database; schools are isolated because they run in separate projects.

```
supabase/
  config.toml                 local stack + auth settings (no secrets)
  migrations/                 schema, security and RPCs, applied in filename order
  seed/dev.sql                synthetic LOCAL data only (never pushed)
  tests/database/*.test.sql   pgTAP tests (run in a transaction, rolled back)
  functions/                  Edge Functions (Deno)
    _shared/                  http helpers, Supabase clients, provider interfaces
scripts/
  db-test.sh                  runs the pgTAP tests through psql (no pg_prove image needed)
  check-secrets.sh            scans tracked files for leaked keys
docs/backend/                 this guide + authentication design
docs/deployment/              per-school deployment runbook
```

## Status

| Area | State |
|---|---|
| School configuration, identity, access control, academic structure tables | Implemented, migrated, tested |
| Row Level Security on every table, deny-by-default grants | Implemented, tested |
| Workflow RPCs (access, year activation, enrollment, roles, guardian verification, delegation, timetable publishing, account disabling) | Implemented, tested |
| Activation / recovery codes, sign-in throttle, Auth email suppression | Implemented, tested (database and HTTP) |
| Data retention and legal holds | Implemented, tested (database, HTTP with real file removal, browser); periods not configured until the school decides |
| Storage buckets and policies | Implemented, tested at the database level (not yet through the Storage HTTP API) |
| Edge Functions `student-sign-in`, `invite-user`, `activate-account` | Implemented; exercised end to end by `scripts/integration/auth-lifecycle.mjs` |
| Edge Functions `bulk-import`, `send-notification`, `payment-initiate`, `payment-webhook` | Structure only (return 501/503) |
| Attendance, assessment/gradebooks, results release, finance ledger, counseling, discipline, library, communication tables | **Not started** (next stages) |
| Frontend connection | Live sign-in, school administration and the student directory are connected; other modules follow the roadmap in `docs/architecture.md` |

This is a foundation, not a production-ready backend.

## Migrations

| File | Contents |
|---|---|
| `…0100_foundation` | `private` schema (not exposed by the API), pgcrypto, revokes Supabase's default grants so every table opts in |
| `…0200_profiles_and_audit` | `profiles` (1:1 with `auth.users`, created by trigger from **app** metadata), append-only `audit_log`, generic audit trigger |
| `…0300_school_configuration` | `school_profile` (singleton), validated `school_settings`, `modules`, `grade_levels`, `academic_years`, `terms`, `subjects`, `rooms`, `class_sections` |
| `…0400_identity` | `staff`, `students`, `guardians`, `guardian_links` (pending → verified → revoked), `enrollments` (year-scoped, history kept) |
| `…0500_access_control` | `permissions` catalogue, `roles` (default set mirrors the frontend roles), `role_permissions`, `user_roles`, `delegations` |
| `…0600_academic_structure` | `teaching_assignments`, `timetable_versions` (draft → published → archived), `timetable_slots` (no double-booking of section/teacher/room) |
| `…0700_authorization_functions` | `private.has_permission`, `can_view_student`, `teaches_student`, `is_verified_guardian_of`, … |
| `…0800_row_level_security` | RLS policies and table/column grants |
| `…0900_workflow_functions` | Public RPCs for sensitive workflows |
| `…1000_account_activation` | Hashed, expiring, single-use activation/recovery codes; student-number resolution (service role) |
| `…1100_storage` | Private buckets with size/MIME limits and path-based policies |
| `…1200_sign_in_throttle` | Per-identifier throttle; email resolution and session revocation (service role) |
| `…1300_service_role_grants` | Explicit DML for `service_role` (Supabase no longer grants API roles DML by default) |
| `…1400_profile_metadata_sync` | Applies app_metadata written after user creation to unclaimed profiles only |
| `…1500_auth_email_hook` | Send Email hook: every Auth email is suppressed and audited (school-managed activation/recovery) |
| `…1800_unassigned_accounts` | Logins without a school-issued account type (self-registration, dashboard users without metadata) become `unassigned`: never active, no roles, no record links, no codes; user metadata is ignored |
| `…1700_academic_structure_rules` | Closed academic years are read-only (terms, sections, assignments, timetables); staff who left cannot be assigned; `copy_class_sections` |
| `…1600_data_retention` | Retention policies (unconfigured by default), legal holds, previewed runs, de-identification, field-level audit redaction, login tombstones, run history ([design](data-retention.md)) |

### Design rules the schema follows

- **UUID primary keys, timestamps, FKs with explicit `on delete`.** Academic records use `restrict` so history cannot be deleted by accident.
- **Time-dependent data references `academic_year_id`.** Sections are per year; enrollments and teaching assignments carry the year and a composite FK guarantees the section belongs to that year. Creating next year's classes never rewrites last year's.
- **No school-specific values in migrations.** Only product-level catalogues are inserted (modules, permissions, default roles). The first school's real configuration is entered through the app or a per-deployment script.
- **Status fields are not client-writable.** Column privileges stop direct updates to `academic_years.status`, `students.status`, `guardian_links.status`, enrollments, role grants and delegations; RPCs change them with validation and an audit entry.
- **Person records cannot be linked to a login by clients** (`profile_id` is not writable), so nobody can attach a student or staff record to their own account.

## Security model

1. `anon` has **no table privileges**. The only anonymous RPC is `get_school_branding()` (name, motto, logo for the sign-in page).
2. `authenticated` receives the minimum table/column grants; **RLS decides rows**. A table with no matching policy returns nothing.
3. Every check starts from `auth.uid()` and requires an **active** profile. Disabling an account (`set_account_status`) blocks all data access at once and deletes the user's sessions.
4. Permissions come from live role grants plus time-boxed **delegations**. Only delegable permissions can be lent, only by someone who holds them through a role, never re-delegated, at most 180 days.
5. **Students** see only their own record; **guardians** only children with a *verified* link; **teachers** only students actively enrolled in sections they teach or are homeroom teacher of, in the active year.
6. **Role assignment cannot escalate**: a `users.manage` holder may only grant roles whose permissions they already hold, and nobody can change their own roles. `roles.manage` (school administrator) is the top permission; grant it sparingly.
7. **Counseling**: `counseling.manage` is held only by the counselor role and is non-delegable; the principal does not receive it by default. The counseling tables themselves arrive with the student-affairs stage.
8. All `SECURITY DEFINER` functions pin `search_path = ''` (a test enforces this). Internal helpers live in `private`, which the API does not expose.

## Local development

Prerequisites: Docker Desktop, Supabase CLI ≥ 2.100, Node 18+.

```bash
supabase start            # whole local stack (first run downloads images)
supabase db reset         # rebuild from migrations + supabase/seed/dev.sql
supabase test db          # pgTAP tests (pg_prove image)
scripts/db-test.sh        # same tests through psql in the db container
```

Seeded logins (local only, synthetic) are listed at the top of `supabase/seed/dev.sql`.

If images cannot be downloaded, `scripts/offline-stack/start.sh` (`npm run stack:offline`) provides the full local API from cached images plus the PostgREST release binary. The database, Auth and Storage alone are enough for migrations and database tests:

```bash
supabase start -x kong,postgrest,studio,imgproxy,mailpit,postgres-meta,vector,logflare,supavisor,realtime,edge-runtime
```

## Migration workflow

1. `supabase migration new <domain_change>` creates `supabase/migrations/<timestamp>_<name>.sql`.
2. Write the change. Keep one domain per migration; add RLS, grants and tests in the same change.
3. `supabase db reset` → `scripts/db-test.sh` (or `supabase test db`). Both must pass.
4. Commit. **Never edit a migration that has been applied to any remote project**; add a new one.
5. Remote projects are migrated only through the deployment runbook (`scripts/hosted/release.mjs`, owner-approved; see `docs/deployment/production-release.md`). `db push` never runs the seed.

## Testing

- `01_structure` — RLS on every table, no anon privileges, only branding callable anonymously, service-role-only functions, `search_path` pinned, status columns not writable, audit append-only.
- `02_access_isolation` — allowed **and** denied reads/writes for anon, student, verified/unverified guardian, teacher, registrar, admin, counselor, disabled account.
- `04_storage` — only `branding` is public, every bucket has size/type limits, student/guardian/teacher/registrar/staff document access, uploads must target an existing record, report cards and submissions closed to students for now.
- `07_unassigned_accounts` — self-registration with forged user metadata, invalid types, no access on every table and storage, no role/activation/code/link even by an administrator or direct update, trusted assignment path, documented first-administrator bootstrap.
- `06_academic_structure` — structure permissions, unique codes, in-use grade levels, closed-year protection, staff who left, copying sections (idempotent).
- `05_retention` — unauthorized hold/retention management, holds by number, hold exclusion, preview/run mismatch, idempotent reruns, leftover files and failed file steps, de-identification, tombstones, audit integrity (nothing deleted, personal values redacted), audit-log and disabled-account categories.
- `03_workflows` — enrollment, guardian verification/revocation, role assignment (escalation, self-grant, account type), delegation, timetable publishing and freezing, year activation, settings validation, activation codes (single use, lockout), sign-in throttle, account disabling with session revocation.

Each file truncates the school tables inside its own transaction and rolls back, so the suite runs on an empty or a seeded database.

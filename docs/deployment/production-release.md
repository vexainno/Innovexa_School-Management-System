# Releasing to the school's Supabase project

Audience: the engineer performing a release and the project owner who authorizes it.

The school's Supabase project (`dbrekedwehjqbikfbhhy`, registered in `supabase/environments.json`) is the **live**
database. There is no hosted staging project: every change is developed and tested on **local Supabase** first,
then released here under this procedure. Nothing is ever reset, seeded with demo data or tested destructively on it.

## Roles

- **Owner** (school / product owner): holds the Supabase account; links the repository by typing the database
  password at the CLI prompt; confirms backups; **approves each release by its tag**; completes dashboard settings.
- **Engineer**: prepares the release, runs the scripts, verifies, reports. Never asks for passwords or keys in chat.

## Tooling and its guards (`scripts/hosted/`)

| Script | Effect on the hosted project |
|---|---|
| `inspect.mjs` | none: read-only listing of Auth settings, tables (counts only), buckets, functions, secret names |
| `release.mjs` (plan mode, default) | none: local gates, link check, schema backup, migration dry-run |
| `release.mjs --approved-release=<ref>:<tag> …` | applies migrations, deploys finished Edge Functions, sets `ALLOWED_ORIGINS`, runs the smoke test |
| `smoke.mjs` | none: health and refusal checks only (no sign-in, no writes) |

`scripts/hosted/lib.mjs` refuses: `db reset`, seeding, `test db`, deletes; any write command without a release approval
for exactly this project; and any project other than the registered one. The browser app refuses any non-production
build that points at this project (`src/app/config.ts`), so local and demo builds cannot connect to it by mistake.

## One-time preparation

1. **CLI login with the owner's account** (opens a browser; the token stays on the computer):
   `supabase logout` then `supabase login`.
2. **Read-only inspection:** `node scripts/hosted/inspect.mjs`. Review the report: existing tables, Auth providers,
   buckets, functions. If the project contains anything not created by this repository, decide what to do with it
   before the first release (nothing is deleted automatically).
3. **Backups:** Dashboard → Database → Backups. Confirm daily backups exist; consider point-in-time recovery
   (a paid add-on: owner's decision).

## Release procedure

1. **Freeze:** the release commit is on the reviewed branch; the working tree is clean; tag it, e.g. `release-2026-12-a`.
2. **Plan** (changes nothing):
   ```bash
   supabase link --project-ref dbrekedwehjqbikfbhhy     # owner types the DB password at the prompt
   node scripts/hosted/release.mjs
   ```
   Runs typecheck, lint, unit tests, build, a fresh local database with all pgTAP tests and the integration tests,
   checks that the hosted migration history contains nothing unknown, writes a schema backup to `.innosys/backups/`
   (local, git-ignored) and shows the migration dry-run.
3. **Review:** owner and engineer read the dry-run (which migrations will run) and the release notes. Migrations are
   forward-only and were applied to a fresh local database in step 2.
4. **Approve:** the owner approves the tag in writing (e.g. in the project chat): "Approve release-2026-12-a to
   dbrekedwehjqbikfbhhy".
5. **Apply:**
   ```bash
   node scripts/hosted/release.mjs --approved-release=dbrekedwehjqbikfbhhy:release-2026-12-a \
     --backup-confirmed --allowed-origins=https://<school app domain>
   ```
   Order: migrations → Edge Functions (`student-sign-in`, `activate-account`, `invite-user`, `apply-retention`;
   scaffolds are never deployed) → `ALLOWED_ORIGINS` → smoke test.
6. **Dashboard checklist** (first release, then whenever it changes):
   - Authentication → Sign In / Providers: email on; **allow new users to sign up: off**; anonymous sign-ins off;
     confirm email off (accounts are created by the school).
   - Authentication → Hooks → **Send Email hook**: Postgres function `public.hook_send_email`.
   - Authentication → URL configuration: Site URL and redirect URLs = the school app's domain only.
   - Authentication → Rate limits: sign-ins per 5 min per IP sized for the student body
     (`docs/backend/authentication.md`, limitation 3). Passwords: minimum 10, letters and digits.
   - Storage: buckets and policies come from migrations; confirm only `branding` is public.
7. **Frontend:** Vercel production environment variables `VITE_APP_ENV=production`,
   `VITE_SUPABASE_URL=https://dbrekedwehjqbikfbhhy.supabase.co`, `VITE_SUPABASE_ANON_KEY=<publishable key>`.
   The publishable key is public by design; the service-role key never goes to Vercel.
8. **First administrator** (first release only): see `docs/deployment/new-school.md` → *First administrator*.
9. **Verify:** `node scripts/hosted/smoke.mjs`; then the owner signs in as administrator and checks the
   administration overview. Do not create test records in the live project.
10. **Close:** `supabase unlink`, so that no later command can reach the live database by accident. Keep the
    release record (`.innosys/release-<tag>.json`).

## Go-live gate (before real school records are entered)

- [ ] Inspection reviewed; nothing unexpected in the project.
- [ ] Backups confirmed (and restore tested on a scratch database from a dump, or with Supabase support).
- [ ] Dashboard checklist complete; smoke test passes.
- [ ] Data retention periods set with their basis for every personal-data category (`docs/backend/data-retention.md`).
- [ ] Secret scan clean (`scripts/check-secrets.sh`); no service keys anywhere in the frontend bundle.

## Rollback

| What went wrong | Action |
|---|---|
| Frontend release | Vercel → Deployments → *Promote* the previous deployment (instant). |
| Edge Function | Redeploy the function from the previous release tag (`git checkout <tag> -- supabase/functions` in a scratch worktree, then `functions deploy`). |
| Migration failed while applying | `db push` runs each migration in a transaction; a failed migration is not applied. Fix forward with a new migration, through this procedure. |
| Migration applied but wrong | Write a corrective forward migration (never edit an applied migration), release it through this procedure. |
| Data damaged | Restore from Supabase backup / point-in-time recovery (owner, dashboard). After any restore, **re-run data retention** before reopening (backups contain data removed later). |

Migrations are not rolled back by down-scripts: in a live school database, reverting schema can lose data entered
since the release. Forward fixes are reviewed and released like any other change.

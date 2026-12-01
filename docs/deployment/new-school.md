# Deploying InnosysEdu for a school

Each school gets its **own** Supabase project and its **own** Vercel project, built from the same repository. Nothing is shared between schools.

## Environments

| Environment | Supabase project | Vercel project | Data |
|---|---|---|---|
| Local | `supabase start` (Docker) | `npm run dev` | `supabase/seed/dev.sql` (synthetic) |
| Demo | separate project | separate deployment | demo accounts and synthetic data only |
| Staging (optional) | separate project | preview deployment | synthetic test data only |
| Production (per school) | the school's project | the school's deployment | real school records only |

Never copy production records into local, demo or staging. Never put demo accounts into a production project.

## What you need per school

- A Supabase organization/project **owned by or held for that school**, in a region close to it.
- A Vercel project linked to this repository.
- The school's confirmed configuration: name, logo, contacts, timezone, currency, grade levels, academic year and terms, subjects, sections, grading, fee categories, attendance mode, report-card header.
- The first administrator's name and email.

## One-time setup

```bash
# 1. Create the Supabase project in the dashboard. Save the database password in a password manager.
# 2. Link this repository to it (stores the project ref locally in supabase/.temp, which is git-ignored)
supabase link --project-ref <project-ref>

# 3. Review what will change, then apply migrations (no seed data is pushed)
supabase db push --dry-run
supabase db push

# 4. Deploy Edge Functions and set their secrets
supabase functions deploy
supabase secrets set ALLOWED_ORIGINS=https://<school-app-domain>
#    Later, when providers are chosen: PAYMENT_PROVIDER=…, EMAIL_PROVIDER=…, SMS_PROVIDER=… and their keys
```

In the Supabase dashboard:

- **Authentication → Sign In / Providers**: email enabled; **Allow new users to sign up: off**; anonymous sign-ins off; confirm email off (accounts are created by staff).
- **Authentication → URL configuration**: Site URL = the school's app URL; add it to the redirect allow-list.
- **Authentication → Rate limits**: raise *sign-ins per 5 min per IP* to suit the number of students (see `docs/backend/authentication.md`, limitation 3).
- **Authentication → Hooks → Send Email hook**: enable, type *Postgres function*, function `public.hook_send_email`. All Auth emails are then suppressed and audited; activation and recovery are school-managed (see `docs/backend/authentication.md`). Verify with a password-reset request for a test address: it must return 200 and create an `auth_email.suppressed` audit entry.
- **Authentication → Passwords**: minimum length 10, letters and digits.
- **Database → Backups**: confirm the plan's backups and enable point-in-time recovery if the school's plan allows.

## First administrator (bootstrap)

The first account cannot be invited through the app because nobody can sign in yet. Do this once:

1. **Authentication → Users → Add user**: the administrator's email and a temporary password, auto-confirm on.
2. In the **SQL editor** (runs as the project owner), set the account type and grant the administrator role:

```sql
-- A user added in the dashboard starts as 'unassigned' (no access). Give it the staff type and name:
update auth.users
   set raw_app_meta_data = raw_app_meta_data || '{"account_type":"staff","display_name":"<Full name>"}'
 where email = '<admin email>';
-- Activate it and grant the school administrator role:
update public.profiles set status = 'active' where id = (select id from auth.users where email = '<admin email>');
insert into public.user_roles (profile_id, role_id)
select u.id, r.id from auth.users u, public.roles r
 where u.email = '<admin email>' and r.key = 'school_admin';
```

These exact statements are exercised by `supabase/tests/database/07_unassigned_accounts.test.sql`.

3. The administrator signs in, changes the password, and enters the school's configuration and staff through the app. All later accounts are created by invitation.

## Vercel

| Variable | Value |
|---|---|
| `VITE_SUPABASE_URL` | `https://<project-ref>.supabase.co` |
| `VITE_SUPABASE_ANON_KEY` | the project's **publishable / anon** key |
| `VITE_APP_ENV` | `production`, `staging` or `demo` |

Never put the service-role key, database password or provider secrets in Vercel environment variables that start with `VITE_`: anything prefixed `VITE_` is compiled into the public JavaScript bundle.

Build command `npm run build`, output directory `dist`.

## Updating a school

1. Merge to `main` after CI passes (typecheck, lint, build, database tests).
2. Release through `docs/deployment/production-release.md` (plan → owner approval → apply → smoke test). Where a school also runs a staging project, release there first.
3. Repeat for each school's production project during a quiet period. Vercel redeploys the frontend from `main`.

Because every school runs the same migrations, schools stay on the same schema version; school differences live in data (settings, roles, grade levels…), not in code.

## Checklist before go-live

- [ ] `scripts/check-secrets.sh` passes; no keys in the repository.
- [ ] Sign-up disabled; Site URL and redirect URLs set to the school's domain only.
- [ ] `ALLOWED_ORIGINS` set for Edge Functions.
- [ ] First administrator works; demo/seed accounts absent (`select count(*) from auth.users` matches real staff).
- [ ] School profile, settings, grade levels, academic year and terms entered; year activated.
- [ ] Send Email hook enabled and verified.
- [ ] Data retention periods set for every personal-data category from the school's records policy, each with its basis (Administration → Data Retention). See `docs/backend/data-retention.md`.
- [ ] Backups confirmed and a restore tested on a scratch project; the restore procedure includes re-running retention.

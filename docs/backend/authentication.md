# Authentication design

Supabase Auth holds credentials and sessions. Application identity (account type, status, roles) lives in `public.profiles` and the access-control tables, and the database enforces it on every request.

## Account types

| Type | Signs in with | Account created by |
|---|---|---|
| Staff | Email + password | `invite-user` Edge Function (needs `users.manage`) |
| Guardian | Email + password | `invite-user` (`users.manage` or `student.register`) |
| Student | **Student number** + password, no email needed | `invite-user` (`users.manage` or `student.register`) |

Public sign-up is disabled (`[auth] enable_signup = false`). Anonymous sign-in is disabled.

## Lifecycle

1. **Record first.** Staff create the staff/student/guardian record. No login exists yet.
2. **Invite.** `invite-user` creates the auth user with `app_metadata.account_type` and `status: invited`, links the record's `profile_id`, grants the default role (student → `student`, guardian → `parent`; staff roles are assigned by an administrator), and issues a one-time **activation code** through the caller's own session (so the database re-checks permission and audits it).
3. **Hand over.** The staff member gives the code to the person (printed slip, in person, or via the guardian). It is shown once and stored only as a SHA-256 hash.
4. **Activate.** The person opens the activation page and enters their student number or email, the code and a new password. `activate-account` redeems the code and sets the password through the Auth admin API, then revokes every existing session.
5. **Recover.** If a student forgets their password, staff issue a **recovery** code (`issue_activation_code(profile, 'recovery')`), and the same activation page is used. Issuing a code revokes any outstanding code.
6. **Disable.** `set_account_status(profile, 'disabled', reason)` blocks all data access immediately (every RLS check requires an active profile) and deletes the user's sessions and refresh tokens.

### Code rules

- 10 characters from an unambiguous alphabet (no 0/O/1/I), shown as `ABCDE-FGHJK`; about 50 bits of entropy.
- Valid 1–336 hours (default 72), single use, revocable, superseded by a newer code.
- 5 wrong attempts lock the outstanding code; the identifier is also throttled (10 failures / 15 min).
- Only service-role code (Edge Functions) can redeem; browsers cannot call `redeem_activation_code`.

## Student-number sign-in

`student-sign-in` receives `{ student_no, password }`:

1. checks the per-student-number throttle (`sign_in_allowed`);
2. resolves the number to the auth user **on the server** (`resolve_student_login`, service role only);
3. reads that user's internal email with the admin API and calls `signInWithPassword`;
4. returns only the session tokens; the browser calls `supabase.auth.setSession()`.

Every failure returns the same message, so the endpoint does not reveal which student numbers exist. Each attempt is recorded for throttling.

## Limitations: decisions needed before production

1. **The internal student email appears inside the access token.** Supabase access tokens always carry an `email` claim, and a custom access-token hook cannot remove it. A student who decodes their own token can see their internal address (`<random-uuid>@students.internal.invalid`). It reveals no personal data and is not a secret, but it lets that student call Supabase Auth's password endpoint directly, bypassing our per-student throttle (Supabase Auth's own per-IP limits still apply). The alternatives are a fully custom token issuer, which is more code and more risk, or accepting this. **Recommendation: accept it**, keep the per-IP limits, and monitor the audit log.
2. **Auth's per-IP rate limit sees the Edge Function, not the student.** Student sign-ins reach Auth from the function's address, so the project's *sign-in per IP* limit (30 per 5 minutes in `config.toml`) applies to the whole school at once, and a class signing in together could hit it. In each hosted project, raise **Authentication → Rate limits → sign-ins per 5 min per IP** to match the school's size. The per-student-number throttle in the database is the protection against guessing.
3. **Activation codes are bearer secrets.** Anyone holding a valid code and the identifier can set the password. Hand codes over in person or to verified guardians only, and keep validity short.
4. **Already-issued access tokens stay valid until they expire** (`jwt_expiry = 3600`). Disabling an account still blocks all data access immediately, because RLS checks the profile status on every query. Only calls that do not touch the database could continue for up to an hour.
5. **Guardian self-service sign-up is not supported.** Guardians are invited after the school verifies the relationship. This is deliberate.
6. **Email delivery is not configured.** Invitations return a code for staff to hand over; nothing is emailed. An SMTP or email provider can be added per school later.

## Frontend integration

- Staff and guardians: `supabase.auth.signInWithPassword({ email, password })`.
- Students: `POST /functions/v1/student-sign-in`, then `supabase.auth.setSession(tokens)`.
- After sign-in: `rpc('get_my_access')` returns the profile, roles, effective permissions, linked records and enabled modules (`src/features/auth`). Navigation and buttons follow it; route guards remain UX only.
- Implemented in `src/context/AuthContext.tsx` (sessions, workspace choice, disabled/invited handling) and covered by `scripts/e2e/live.e2e.mjs`.
- Only the project URL and the **publishable (anon) key** go into the frontend (`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`). The service-role key exists only as an Edge Function secret.

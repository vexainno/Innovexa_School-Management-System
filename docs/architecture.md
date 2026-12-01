# InnosysEdu architecture and engineering roadmap

Audience: engineers working on InnosysEdu. Last updated 2026-12-01.

## 1. Deployment model (fixed)

One codebase → per school: one Vercel project + one Supabase project. No shared database, no tenant column, no
cross-school administrator. Schools differ by **data** (settings, roles, grade levels, terms…), never by code.
Environments for this school: **local** (Docker, synthetic seed: all development and automated tests) and the school's **hosted project** `dbrekedwehjqbikfbhhy` (live; read-only inspection, owner-approved releases only — `docs/deployment/production-release.md`). The owner decided on 2026-12-01 not to run a hosted staging project; the tooling supports adding one later (`supabase/environments.json`).
A separate demo deployment uses its own Supabase project with synthetic data.

## 2. Current state (verified in code, not from earlier summaries)

### Backend (`supabase/`)
- 14 migrations: configuration, identity, access control, academic structure, RLS on every table, workflow RPCs,
  activation codes, storage, sign-in throttle, service-role grants, auth-metadata sync.
- 130 pgTAP assertions (structure, allowed/denied access per role, workflows, storage).
- Edge Functions `invite-user`, `activate-account`, `student-sign-in` run end to end (23-step integration test);
  `bulk-import`, `send-notification`, `payment-initiate`, `payment-webhook` are honest scaffolds (501/503).
- Running the lifecycle over real HTTP found three defects that unit-level SQL tests missed (see the commit
  "Fix server-side data access and invited account types"); all fixed with regression tests.

### Frontend (`src/`)
| Area | State | Decision |
|---|---|---|
| `app/`, `lib/`, `features/`, `services/live/` | New: live architecture | Retain and grow |
| `context/AuthContext.tsx` | Rewritten: Supabase sessions in live mode, sample accounts in demo mode | Retain |
| `store/` (`useSchool` + `actions`, ~1,000 lines) | Browser-only sample school; the data source of every original workspace | Replace module by module with `services/live/*`, then delete |
| `portals/*` (role workspaces) | UI is useful; data comes from the sample store | Keep the UI; reconnect each screen to live services |
| `pages/*` + `data/mockData.ts`, `data/workflow.ts`, `data/counselorWorkflow.ts`, … | A second, older mock system, disconnected from the store | Replace when the matching module is built (student portal, counseling) |
| `portals/platform.tsx`, multi-school store state | Multi-tenant super-admin (contradicts the deployment model) | **Removed** |
| `services/authorization.ts`, `contracts.ts`, `mockServices.ts` | Imported by nothing | **Removed** |
| `VITE_START_FRESH` mode | Kept a real school's records in browser storage | **Removed**; real schools use live mode |
| `services/paymentGateway.ts`, parent card/mobile-money screens | Simulated payments | Keep off in live mode until a provider is authorized |

## 3. Decisions

### D1. Two build modes, and production can never fall back to sample data
- **Problem:** the app had to keep working while modules move to the database, without ever showing sample data as real.
- **Decision:** `src/app/config.ts` resolves *live* (Supabase configured) or *demo* (local/demo build without a backend).
  A staging/production build without backend settings, a half-configured backend, plain HTTP in production, or a
  secret key in the bundle shows a configuration error instead of the app. In live mode only connected screens are
  routable (`app/liveNavigation.ts`); the sample store starts empty and is never persisted.
- **Alternatives:** a per-screen fallback to the store (rejected: silently shows fake data); a big-bang migration of every
  screen (rejected: months without a working app).
- **Trade-off:** in live mode many workspaces show only *Home*, *Student directory* and *My account* until their modules
  are connected. That is accurate.

### D2. Navigation follows database permissions, not role names
Live navigation is computed from the user's effective permissions returned by `get_my_access` (roles + delegations).
A principal holding `audit.view` sees the audit log; a delegated permission shows up immediately. It is UX only:
RLS and the RPCs enforce every request. Multi-role staff switch workspaces from the account menu.

### D3. Data access through typed domain services and two small hooks
Screens call `services/live/<domain>.ts` and never build queries. `useQuery` / `useMutation` (`lib/useQuery.ts`) give
explicit loading, error and success states with retry, and ignore stale responses. Errors pass through
`lib/errors.ts`, which keeps the database's client-safe workflow messages (P0001 + stable code) and hides internals.
- **Alternative:** TanStack Query. Reasonable later (caching, invalidation); not added now because the screens do
  not need it yet and the package registry was unreachable. The hook API is deliberately similar.

### D4. Figures are shown only when the user may see every counted row
RLS applies to counts, so a count over rows the user cannot see would display as "0". Dashboard statistics are
requested only for permissions that cover the whole table (`AdminOverview`).

### D5. Testing without new dependencies
- Unit: Node 24's built-in test runner runs TypeScript directly (`npm run test:unit`). Testable logic lives in modules
  with no `@/` imports (config, errors, access, navigation, validation, format).
- Database: pgTAP (`npm run db:test`).
- Integration: `scripts/integration/auth-lifecycle.mjs` drives Auth, PostgREST and Edge Functions over HTTP.
- End to end: `scripts/e2e/*.mjs` drive the installed Chrome/Edge through the DevTools protocol (Node's built-in
  WebSocket). Vitest/Playwright can replace these runners later without changing the scenarios.

### D6. Offline local stack
Container registries are often unreachable from the development machine. `scripts/offline-stack/start.sh` runs
PostgREST from its GitHub release binary and a small Deno gateway (in the cached edge-runtime image) that routes
`/auth/v1`, `/rest/v1`, `/storage/v1` and `/functions/v1` like Kong. Edge Functions run with a locally bundled copy
of the pinned supabase-js. Local development only; `supabase start` remains the standard path.

### D7. One school administrator role inside each school
`school_admin` replaces the removed platform super admin. It configures the school and manages accounts and roles.
`roles.manage` is the highest permission (it can change any role's permissions); grant it to very few people.
Counseling records stay counselor-only: the principal and administrator do not receive `counseling.manage`.

## 4. Roadmap (dependency order)

Each stage ships database migration + RLS + RPCs + pgTAP tests + live services + reconnected screens + e2e scenarios,
and removes the sample-store code it replaces.

| # | Stage | Depends on | Notes |
|---|---|---|---|
| ✅ 1 | Foundation: schema, RLS, auth, storage | — | done |
| ✅ 2 | Live authentication + school administration | 1 | done |
| ✅ 2b | Data retention, legal holds, Auth email suppression | 2 | done; periods await the school's records policy |
| ✅ 3 | Academic structure: grade levels, subjects, rooms, class sections (per year, copy from an earlier year), teaching assignments; closed years read-only | 2 | done |
| 4 | Student records: registration, guardians and verification, enrollment, promotion, transfers, withdrawals, bulk import | 3 | registrar workspace; `bulk-import` Edge Function |
| 5 | Timetable builder on `timetable_versions/slots` | 3 | VP workspace |
| 6 | Student attendance (daily and per-period) and staff attendance | 4, 5 | new tables + RPC `submit_attendance`; teacher/VP/dean screens; parent/student views |
| 7 | Assessment: categories/weights, gradebooks, exams, approval workflow | 4 | gradebook status via RPCs only |
| 8 | Results processing, controlled release, report cards (storage) | 7 | release gate for student/guardian access; report-card bucket policies |
| 9 | Assignments and online assessments | 4, 7 | answer keys never readable by students before release; submissions bucket policies |
| 10 | Fees, invoices, payments (manual), receipts, reconciliation, expenses | 4 | ledger via RPCs; salaries as expense records only |
| 11 | Discipline/incidents; counseling (counselor-only notes) | 4 | |
| 12 | Library | 4 | |
| 13 | Announcements, notifications (in-app), parent-teacher messaging (setting-gated), admissions register | 4 | email/SMS only after a provider is authorized |
| 14 | Dashboards and reports on real data | 6–13 | |
| 15 | Backup/restore drill, first release to the hosted project, production readiness review | all | includes self-hosting the web fonts (they already load without blocking start-up; self-hosting removes the external request entirely) |

Not before explicit authorization: real payment processing, live email/SMS, public online admissions, production
infrastructure that costs money.

## 5. Open items requiring the product owner

- Confirm: accept the internal student email inside the access token (docs/backend/authentication.md, limitation 1).
- First school's configuration: grade levels, terms, subjects, grading scale and weights, fee categories, attendance mode.
- Retention periods and their basis for each personal-data category (screen ready: Administration → Data Retention).
- Log the Supabase CLI into the account that owns `dbrekedwehjqbikfbhhy` so the read-only inspection can run (`npm run hosted:inspect`).
- Optional: approve Auth CAPTCHA (Cloudflare Turnstile) to close the magic-link existence check (docs/backend/authentication.md, limitation 2).

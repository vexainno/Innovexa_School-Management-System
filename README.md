# InnosysEdu — School Management System

School management system by Innovexa TechHub. One reusable codebase; **each school gets its own deployment and its own
Supabase project** (no shared multi-tenant database).

- Frontend: React 18 · TypeScript · Vite · Tailwind CSS (navy design system)
- Backend: Supabase — PostgreSQL with Row Level Security, Auth, Storage, Edge Functions (`supabase/`)
- Docs: [architecture and roadmap](docs/architecture.md) · [backend](docs/backend/README.md) ·
  [authentication](docs/backend/authentication.md) · [deploying a school](docs/deployment/new-school.md)

## Run

```bash
npm install
npm run dev               # http://localhost:5173
npm run typecheck
npm run lint
npm run build             # production build in dist/
npm run test:unit         # unit tests (Node's built-in runner)
npm run db:test           # database security tests (pgTAP) against the local stack
npm run test:integration  # account lifecycle over the real local API
npm run test:e2e          # browser tests of the live and demo builds (local Chrome/Edge)
```

## Two modes, chosen at build time (see `.env.example`)

| | Live | Demo |
|---|---|---|
| When | `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` are set | no backend on a local or demo build |
| Data | the school's Supabase database, authorized by RLS | a sample school stored only in this browser, clearly labelled |
| Sign-in | Supabase Auth: staff/parents by email, students by student number | demonstration accounts |

A **staging or production build without backend settings refuses to start**: it can never show sample data as
real school information. In live mode, only screens connected to the database are offered; the rest stay switched off
until they are connected (see the roadmap).

**Connected in live mode today:** sign-in for every account type, account activation and staff-controlled recovery,
School administration (school profile and settings, modules, academic years and terms, staff records, user accounts
and roles, role permissions, audit log), the student directory (scoped by the database to all students, a teacher's
classes, a guardian's verified children, or the student themself), and *My account*.

To run live locally: `supabase start` (or `npm run stack:offline` when container images cannot be downloaded),
`supabase db reset`, then put `API_URL` and `ANON_KEY` from `supabase status -o env` into `.env.local`.
Seeded synthetic accounts are listed at the top of `supabase/seed/dev.sql`.

## Demo mode (sample school)

The rest of this README describes the original workspaces, which today run on the browser-only sample school in demo
mode. They are being connected to the database module by module.

The demonstration accounts are **not listed on the login screen**.

## Workspaces (sidebars)

| Role | Modules |
|---|---|
| Principal | Overview · School Information · Student Management · Teacher and Staff Management · Academic Overview · Attendance Reports · Financial Overview · Discipline Reports · Examination and Results · Report Card Approvals · Announcements · Administrative Reports · Settings |
| Vice Principal | Overview · Teacher Attendance · Student Attendance · Class Monitoring · Teacher Timetables · Class Schedules · Daily Activities · Substitute Teacher Management · Student Movement and Supervision · Incident Reports · Staff Reports · Announcements (+ School Calendar from the dashboard) |
| Academic Officer | Overview · Academic Structure · Academic Calendar · Classes and Sections · Subjects and Courses · Teacher Academic Assignments · Examination Management · Gradebook Processing · Grading Configuration · Report Card Management · Student Academic Records · Academic Performance · Academic Reports · Notifications · Settings |
| Registrar | Overview · Student Registration · Admission Applications · Student Profiles · Parent and Guardian Records · Class Assignment · Student Promotion · Student Transfers · Withdrawals · Student Identification Numbers · Enrollment Reports · Academic Records Archive |
| Finance Director | Overview · School Fee Structure · Student Fee Accounts · Record Payments · Generate Receipts · Outstanding Balances · Payment History · Discounts and Scholarships · Expenditure Management · Staff Salaries · Budget Management · Financial Reports · Reconciliation |
| Dean of Students | Overview · Student Conduct · Disciplinary Cases · Incident Reports · Student Attendance Monitoring · Student Complaints · Student Leadership · Parent Notifications · Welfare Reports · Follow-up Actions |
| Teacher | Overview · My Classes · My Subjects · My Timetable · Student Lists · Attendance · Assignments · Online Assessments · Assessment Questions · Submissions · Marking and Grading · Gradebook · Learning Materials · Academic Progress · Student Performance · Notifications · Communication |
| Guidance Counselor | Existing counselor workspace; Student Support Notifications are delivered privately to the one selected student |
| Librarian | Overview · Book Inventory · Add New Books · Book Categories · Student Borrowing · Book Returns · Overdue Books · Damaged and Missing Books · Student Library Accounts · Library Reports |
| Parent / Guardian | Overview · My Children · Attendance · Academic Performance · Examination Results · Report Cards · Class Timetable · School Announcements · Teacher Communication · Fee Statement and Payment · Payment History · School Calendar · Notifications · Profile and Settings |
| Student | Dashboard · Classes · Subjects · Timetable · My Assignments · Online Assessments · Resources · Attendance · Results · Report Card · Library · Counseling · Announcements · Notifications |
| School Administrator (live) | Administration Overview · Staff Records · School Profile and Settings · Academic Years and Terms · User Accounts · Roles and Permissions · Audit Log · My Account |

Every dashboard card is clickable and opens the matching sidebar page.

## The results workflow

Teacher submits gradebook (Excel) → Principal opens and approves it → Academic Officer is notified, validates it
(matching by student ID) and generates one gradesheet per student → Academic Officer reviews and submits the class
batch (blocked while any gradesheet is outstanding) → Principal previews each gradesheet and authorizes release for the
class section → Academic Officer releases → each student and their linked guardian see only their own report card.

All counters (Pending, Approved, Awaiting Release, Released, etc.) are calculated from the same workflow state,
so they always agree across workspaces.

## Other connected flows

- Registrar registers a student → unique student ID + fee account created from the fee structure → Finance and teachers notified.
- Finance records a payment → balance, payment history and receipt update → guardian notified → Principal's financial overview updates.
- Teacher files an incident → Dean notified → investigation, outcome, referral to Principal/Counselor, full case history.
- VP marks a teacher absent → arranges substitutes for that teacher's lessons → substitute and students notified → Class Monitoring updates.
- Librarian looks up students by ID; borrowing and returns update availability automatically.

## More features

- **Weekly class schedule (VP):** define the school day (assembly, lesson periods, breaks, lunch, activities, dismissal, with times and school days), build each class's timetable with teacher/room conflict checks, copy days, then publish. Every timetable in the platform follows it.
- **School's own report card (Academic Officer):** upload a Word (.docx) design containing placeholders such as `{student_name}` and `{#subjects}…{/subjects}`; every report card is then produced in that design (single download or a .zip per class). A starter template is provided.
- **Assignments and online assessments:** teachers create assignments (typed answers and/or files and photos) and timed online quizzes (multiple choice, true/false, short answer, essay, file upload) for their own classes, reuse questions from their question bank, and publish. Students are notified, take quizzes with a timer (auto-submitted when time runs out) or submit assignments, objective questions are marked automatically, teachers mark the rest with feedback and release results; students and parents then see the marks.
- **Library booking:** students browse covers and details and book a copy; requests go to the Librarian to approve, then issue.
- **Private counselor messages:** students open, read and reply; the counselor sees replies and answers. Parents and other staff cannot see them.
- **Parent payments:** card form (Luhn/expiry validation, bank one-time code step) and MTN / Orange mobile money (payment request to the parent's phone, plus a one-tap link to the phone's mobile money menu when the school sets its dial code). Finance sets the school's bank and merchant wallets under *School Fee Structure → How parents pay*.

## Code map

```
src/app/              build configuration (live/demo), live navigation rules
src/lib/              Supabase client, error mapping, query/mutation hooks, formatting
src/features/         live feature modules: auth, admin, people, account, home, school branding
src/services/live/    data access for live screens (one module per domain)
src/components/       app shell, login, UI kit (kit.tsx), live state components (components/live)
src/store/ portals/ pages/   the sample-school store and the original workspaces (demo mode)
supabase/             migrations, RLS, RPCs, Edge Functions, pgTAP tests, dev seed
scripts/              database tests, secret scan, integration and browser tests, offline local stack
```

Each workspace loads on demand (code-split per role).

## Known limitations

- Demo mode stores the sample school in the browser (`localStorage`); it is per device and per browser.
- Modules not yet connected to the database are unavailable in live mode (see the roadmap in docs/architecture.md).
- Online card and mobile-money payments are not connected; real payment processing stays off until a provider is chosen,
  configured, tested and authorized.
- No email or SMS provider is connected; activation and recovery codes are handed over by the school.

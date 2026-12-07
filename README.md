# InnosysEdu — School Management Platform (Frontend)

School management platform for Liberian schools, built by Innovexa TechHub.
React 18 · TypeScript · Vite · Tailwind CSS · Lucide icons.

This is the **production frontend**. Every deployment starts **empty**: no sample school, no sample people,
no demonstration accounts. A school's own staff enter everything. Until the backend is connected, records are
kept in the browser (see *Known limitations*). No payments, emails or SMS are sent yet.

## Run

```bash
npm install
npm run test-accounts   # once: creates your private developer test accounts (see below)
npm run dev             # http://localhost:5173
npm run typecheck
npm run lint
npm test                # analytics parity tests
npm run build           # build in dist/ (includes your test accounts from .env.local)
npm run build:school    # a school's production build: test accounts always excluded
npm run preview         # serve the production build
```

`dist/` is a static site and can be hosted anywhere (Vercel, Netlify, Cloudflare Pages, S3). Routing uses
`#/page` URLs, so no server rewrite rules are needed.

## Build settings

All settings are read at build time (see `.env.example`). None are needed for a school's production build
except the school name.

| Setting | Development / staging | A school's production deployment |
|---|---|---|
| `VITE_SCHOOL_NAME` | optional | the school's name |
| `VITE_TEST_ACCOUNTS` | from `npm run test-accounts` | **leave empty** — no test account can sign in |

## Developer test accounts

Innovexa's developers test with one **private** account per role (Platform Admin, Principal, Vice Principal,
Academic Officer, Registrar, Finance Director, Dean, Counselor, Librarian, Teacher, Student, Parent).

- `npm run test-accounts` generates them with strong random passwords and writes two files that git ignores:
  `.env.local` (password **hashes** only, read by `npm run dev` and `npm run build`) and
  `TEST-ACCOUNTS.private.md` (the emails and passwords — keep it in the team's password manager).
  Running it again replaces every password.
- Test emails use the reserved `.test` domain (for example `principal@innosysedu.test`), so they can never belong
  to a real person.
- They are never listed or hinted at anywhere in the product.
- For a staging site, copy the two `VITE_` values from `.env.local` into the host's environment settings.
- A school's production build leaves `VITE_TEST_ACCOUNTS` empty, so these accounts do not exist there. Hosted
  builds never see `.env.local`; on your own machine use `npm run build:school` for a school's build.
- Staff test accounts appear in the staff list after their first sign-in, so the Academic Officer can give the
  test teacher classes. To give the test student or parent records, register a student with the same emails
  (Registrar → Student Registration).

When the backend is connected, the same accounts are created in the development database only.

## Setting up a school

Every school runs the same codebase with its own configuration. There is no self-service setup screen.

1. **Platform administrator.** Innovexa creates the school's first platform administrator account when it
   configures the deployment (once the backend is connected, directly in that school's database).
2. **Staff accounts.** Platform Admin → Platform Users → *School staff accounts*: create each staff member
   (Principal, VP, Registrar, Teachers…) with the email they will use.
3. Each person opens the portal, chooses *First time here? Create your password*, enters their registered email
   and **creates their own password**. From then on they sign in with that email and password.
4. **Structure.** Academic Officer: academic year and periods, classes and sections, subjects and teacher
   assignments, grading. Finance: fee structures and how parents pay. Vice Principal: the school day and timetable.
5. **Students and parents.** Registrar → Student Registration → *Bulk import from Excel* (the template has headings
   only). Student IDs, fee accounts and student/parent logins are created; print the sign-in instructions if useful.
6. Students and parents create their passwords the same way. Forgotten password: the Registrar (students and
   parents) or the Platform Admin (staff) chooses *Reset password*, and the person creates a new one. Passwords are stored only as salted PBKDF2 hashes and are never
   visible to the school.

There is no switch-user option: each person sees only their own workspace and can sign out.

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
| Innovexa Super Admin | Platform Overview · School Management · Create New School · School Configurations · Subscription Management · Platform Users · System Roles and Permissions · Platform Analytics · System Monitoring · Storage Management · Backup Management · Security and Audit Logs · Platform Settings · Support and Maintenance |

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
src/store/        data model (types.ts), empty-school defaults (defaults.ts), state + actions (store.ts), file export (files.ts)
src/portals/      one module per workspace (principal, academic, vicePrincipal, registrar, finance, parent, dean,
                  librarian, platform, teacher, student) + shared pages (notifications, announcements, calendar)
src/components/   app shell, login, UI kit (kit.tsx), printable report card
src/analytics/    features, model scoring with reasons, descriptive analytics and forecasts (Insights module)
src/pages/        student attendance calendar, counselor support notifications
scripts/          create-test-accounts.mjs (private developer accounts)
data-science/     model training, evaluation, fairness checks, model cards, Postgres analytics schema
```

Each workspace loads on demand (code-split per role).

## Insights and predictive analytics

Every staff workspace has an **Insights** item (Class Insights for teachers, Collection Insights for Finance,
Enrollment Forecast for the Registrar, Reading Insights for the Librarian, Model Governance for Innovexa). Each
role sees only the tabs it needs:

- **Early warning** (risk of failing the period) and **non-return risk**: a High / Watch / Low band for every
  student, the three facts that drive it, and a review log (conversation, referral to the counselor, guardian
  contacted). Teachers see only the classes they teach; students and parents never see a score.
- **Attendance, academic results, question analysis, fees (with month-end forecast and who to remind first),
  enrollment forecast, staff punctuality and library circulation.**
- **How the models work**: accuracy against a simple rule, fairness by gender and grade, what each model looks
  at, the school's on/off switch, and the feature-table export used to retrain on the school's own records.

The models are trained in `data-science/` (see `data-science/README.md`). Until a school has a full year of its
own records they are trained on simulated history, and the app says so. Run `npm test` to check that the app scores
students exactly as the training pipeline does.

## Connecting a backend later

The UI reads from `useSchool()` and changes data only through `actions.*` in `src/store/store.ts`.
Replace those functions with API calls (e.g. Supabase) and keep the same shapes in `src/store/types.ts`;
screens do not need to change. Sign-in is behind `AuthService` in `src/services/authService.ts`.

Before going live with real school data, the backend must enforce: authentication, school (tenant) isolation,
role permissions, guardian verification, audit history, secure document storage, server-side report-card release,
payment-provider checkout (no card details in the app), and a real notification provider.

## Known limitations

- Data is stored in the browser (`localStorage`); it is per device and per browser.
- Uploaded gradebook files are kept for the current browser session only.
- Online card and mobile money payment is **switched off** until a payment provider and the backend are connected
  (`src/services/paymentGateway.ts`); parents pay at the bank (pre-filled deposit slip) or the Finance Office, and
  Finance records it. Nothing is ever simulated. Going live needs a merchant account (e.g. Flutterwave, MTN MoMo or
  Orange Money merchant APIs) and a backend that holds the keys and confirms payments by webhook.
- Attendance comes only from registers teachers take; days without a register show as "not recorded".
- Accounts, the uploaded report-card template and book covers are stored in the browser until the backend exists,
  so they are per device. First-time password creation is not yet
  confirmed by email: anyone who knows a registered email that has no password yet could set it. The backend must
  send a confirmation link to the email before the password takes effect.
- PDF output uses the browser's "Print / Save as PDF"; spreadsheets download as `.csv` / `.xlsx`.

# Data retention and deletion

Audience: engineers and the school's data-protection lead. Implementation: migration
`20261201001600_data_retention.sql`, Edge Function `apply-retention`, screen *Administration → Data Retention*.

## Principles

1. **No invented periods.** Every personal-data category ships *not configured*. Nothing is processed until the school
   records a period **and** its basis (records policy section, legal reference). The database enforces this: a period
   without a basis is rejected, and a category without both cannot run.
2. **Not configured is visible.** The administration overview and the retention screen warn while any personal-data
   category is unconfigured; the production release procedure treats it as a go-live blocker. Personal data is not
   meant to be kept indefinitely by default.
3. **De-identify where history matters.** Former students, staff and guardians are *de-identified*, not deleted:
   names, numbers, contact details, dates of birth and addresses are removed; enrollments, academic and employment
   history and every reference to the record stay intact.
4. **Legal holds win.** A record on hold is never processed, whatever its period.
5. **Preview, confirm, record.** A run must match the count the administrator reviewed; if anything changed (a new
   hold, a new leaver, another run) the database stops the run and asks for a new preview. Runs are serialized per
   category, executed in one transaction, recorded in `retention_runs` with the policy and basis applied, and audited.
6. **Authorization lives in the database.** Every function checks `retention.manage` (non-delegable, school
   administrator by default). The screen and the Edge Function add nothing to security.

## Categories

| Category | Action | Clock starts | Effect |
|---|---|---|---|
| `former_students` | de-identify | date the student left (`left_on`, set by the withdrawal/transfer/graduation workflow) | personal fields replaced, student number → `ANON-…`, guardian links removed, login deleted (tombstone), documents and report cards removed, audit values redacted |
| `former_staff` | de-identify | leaving date | personal fields replaced, staff number → `ANON-…`, login deleted, staff documents removed, audit values redacted |
| `former_guardians` | de-identify | last link revoked or child de-identified | personal fields replaced, links removed, login deleted, audit values redacted |
| `disabled_accounts` | delete login | date disabled | login deleted (tombstone); the person's school record is untouched |
| `audit_log` | redact | date of the entry | personal **values** in old entries replaced by `"[redacted]"`; entries are never deleted |
| `used_access_codes` | delete | code expiry | hashes of used/expired codes (technical; default 3 months, editable) |

## Legal holds

Placed by student number or staff number (or guardian id) with a mandatory reason; released with a mandatory reason.
The hold records who placed and released it and when; every change is also in the audit log. The lookup by number
runs only after the caller's `retention.manage` permission is confirmed, so unauthorized users get the same refusal
for existing and unknown numbers (no lookup oracle). Administrators do not need access to student records to manage
holds: holds are listed with a label (name and number) by a permission-checked function.

## Audit-log design review

The audit log stores before/after snapshots of changed rows, so personal data also lives there.

- **Kept:** every entry, its action, timestamp, actor id, table, record id, and every non-personal field
  (status, dates, foreign keys). Keys of redacted fields remain, so it stays visible *which* fields an event touched.
- **Removed:** personal values only (`private.personal_keys` lists them per table), replaced by `"[redacted]"`.
  Redacted entries carry `details.redacted = "retention"` and `redacted_at`.
- **Accountability:** deleting a login keeps a **tombstone profile** (same id, status `deleted`, name
  "Former account", no contact details). The 18 foreign keys that reference profiles (audit actor, "verified by",
  "granted by", …) therefore keep pointing at an identity, and that identity still links to the de-identified
  staff/student record. A tombstone can never be reactivated or given roles.
- **Evidence of the redaction itself:** each run writes a `retention.applied` audit entry and a `retention_runs`
  row with the number of entries redacted, the policy period and its basis.
- **Not done, deliberately:** hashing the original values to "prove" them later. Hashes of names and dates of birth
  can be reversed by guessing, so they would still be personal data.

## Partial failures and retries

- The database step is one transaction: either every due record is processed or none is.
- Stored files can only be removed through the Storage API (Storage blocks SQL deletes), so the Edge Function removes
  them after the database step. If that fails or never runs, the records are already de-identified and the run is
  recorded as `records_done` / `files_failed`. `retention_pending_files()` finds every folder that still holds files
  of a de-identified person; **Retry file removal** (or any later run) removes them and marks the runs complete.
  Removal is idempotent; retrying is always safe.
- Running a category again only processes records that are newly due; de-identified records are never touched twice.

## Limitations to know before setting periods

1. **Database backups keep earlier copies.** Supabase database backups (daily backups and point-in-time recovery,
   depending on the plan) contain the data as it was. De-identified personal data remains in those backups until they
   expire under the project's backup retention. **After any restore, run retention again** before reopening the system.
2. **Stored files are not in database backups.** Supabase's database backups do not include Storage objects, so
   removed files cannot be restored from them — removal is final for the project. Whether the underlying storage
   provider keeps deleted objects for a period is not visible to us; confirm with Supabase (data-processing terms) if
   the school's policy requires a deletion certificate.
3. **Copies outside the system** (downloaded documents, printed report cards, exported spreadsheets, emails) are not
   reachable by retention and need the school's own procedures.
4. **Platform logs** (API, Auth and Edge Function logs kept by Supabase for a plan-dependent period) can contain IP
   addresses and account identifiers; they expire on Supabase's schedule, not ours.
5. **Retention runs are started by an administrator.** No scheduler is enabled yet; scheduling is a later decision once
   periods are approved.
6. **De-identified records can still be linked** to the person by someone who already knows facts about them (class,
   dates). This is de-identification, not full anonymization; it is why enrollment history is kept only where the
   school needs it.

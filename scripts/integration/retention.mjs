// Integration test: data retention end to end through the real local API,
// Storage and the apply-retention Edge Function.
//
//   supabase db reset && (supabase start | scripts/offline-stack/start.sh)
//   node scripts/integration/retention.mjs
//
// Creates its own synthetic former students, so it can be repeated. The
// service-role key is read from the LOCAL stack only to set up a report-card
// file and to verify storage independently of the code under test.
// LOCAL ONLY: refuses any URL other than 127.0.0.1/localhost.
import { execSync } from 'node:child_process';

const BASE = process.env.SUPABASE_URL ?? 'http://127.0.0.1:54321';
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(BASE)) throw new Error('Local stack only');
const status = execSync('supabase status -o env', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
const ANON = status.match(/^ANON_KEY="([^"]+)"/m)?.[1];
const SERVICE = status.match(/^SERVICE_ROLE_KEY="([^"]+)"/m)?.[1];
if (!ANON || !SERVICE) throw new Error('Local stack not running');
const PASSWORD = 'DevOnly-Password-1';
const SECTION = '77777777-0000-0000-0000-000000000001'; // dev seed, active year
const BASIS = 'Integration test only (local synthetic data)';

let passes = 0;
let failures = 0;
const check = (cond, name, detail) => {
  if (cond) { passes++; console.log(`ok   ${name}`); }
  else { failures++; console.log(`FAIL ${name}${detail === undefined ? '' : ` — ${JSON.stringify(detail).slice(0, 300)}`}`); }
};

async function call(path, { method = 'POST', token, body, headers = {}, raw } = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: { apikey: ANON, ...(raw ? {} : { 'Content-Type': 'application/json' }), ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
    body: raw ?? (body === undefined ? undefined : JSON.stringify(body)),
  });
  const text = await res.text();
  let json; try { json = text ? JSON.parse(text) : null; } catch { json = text; }
  return { status: res.status, json };
}
const rpc = (name, args, token) => call(`/rest/v1/rpc/${name}`, { token, body: args ?? {} });
const fn = (name, body, token) => call(`/functions/v1/${name}`, { token, body });
const signIn = async (email) => (await call('/auth/v1/token?grant_type=password', { body: { email, password: PASSWORD } })).json?.access_token;
const daysAgo = (n) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);

/** Lists object names under a folder with the service key (independent check). */
async function objectsUnder(bucket, prefix) {
  const out = [];
  const walk = async (p) => {
    const r = await call(`/storage/v1/object/list/${bucket}`, { token: SERVICE, body: { prefix: p, limit: 1000 } });
    for (const item of r.json ?? []) {
      if (item.id === null) await walk(`${p}/${item.name}`); else out.push(`${p}/${item.name}`);
    }
  };
  await walk(prefix);
  return out;
}

async function upload(bucket, path, token) {
  return call(`/storage/v1/object/${bucket}/${path}`, { token, raw: new Blob(['%PDF-1.4 synthetic test file']), headers: { 'Content-Type': 'application/pdf' } });
}

const dueFor = async (category, token) =>
  (await rpc('retention_preview', {}, token)).json?.find((c) => c.category === category)?.due;

/** A synthetic student who left 400 days ago, with a login and three documents. */
async function formerStudent(registrar, label) {
  const no = `RT-${label}-${Date.now().toString(36).toUpperCase()}`;
  const created = await call('/rest/v1/students', {
    token: registrar, headers: { Prefer: 'return=representation' },
    body: { student_no: no, first_name: 'Retention', last_name: `Subject ${label}`, date_of_birth: '2012-04-01', address: '1 Synthetic Road' },
  });
  const id = created.json?.[0]?.id;
  const invite = await fn('invite-user', { account_type: 'student', record_id: id }, registrar);
  await fn('activate-account', { identifier: no, code: invite.json?.activation?.code, new_password: 'Former-pass9' });
  const enroll = await rpc('enroll_student', { p_student_id: id, p_class_section_id: SECTION, p_enrolled_on: daysAgo(800) }, registrar);
  const ended = await rpc('end_enrollment', { p_enrollment_id: enroll.json?.id, p_outcome: 'withdrawn', p_ended_on: daysAgo(400), p_reason: 'Family moved' }, registrar);
  const up1 = await upload('student-documents', `${id}/birth-certificate.pdf`, registrar);
  const up2 = await upload('student-documents', `${id}/letters/transfer.pdf`, registrar);
  const up3 = await upload('report-cards', `${id}/2025/term1.pdf`, SERVICE);
  const ok = id && invite.status === 201 && enroll.status === 200 && ended.status === 200 && [up1, up2, up3].every((u) => u.status === 200);
  return { id, no, ok, detail: { created: created.status, invite: invite.status, enroll: enroll.status, ended: ended.status, uploads: [up1.status, up2.status, up3.status] } };
}

// ----------------------------------------------------------------------------
const admin = await signIn('admin@dev.invalid');
const registrar = await signIn('registrar@dev.invalid');
check(admin && registrar, 'administrator and registrar sign in');

try {
  const a = await formerStudent(registrar, 'A');
  check(a.ok, 'setup: former student A with a login, a withdrawal 400 days ago and three private files', a.detail);
  check((await objectsUnder('student-documents', a.id)).length === 2 && (await objectsUnder('report-cards', a.id)).length === 1,
    'setup: the files exist in private storage');

  // Authorization is enforced by the database, not the screen.
  const regPreview = await rpc('retention_preview', {}, registrar);
  check(regPreview.status >= 400, 'a registrar cannot preview retention', regPreview);
  const regRun = await fn('apply-retention', { category: 'former_students', expected: 1 }, registrar);
  check(regRun.status === 403, 'a registrar cannot run retention through the Edge Function', regRun);
  const regHold = await rpc('place_retention_hold', { p_kind: 'students', p_identifier: a.no, p_reason: 'x' }, registrar);
  check(regHold.status >= 400 && regHold.json?.hint === 'forbidden', 'a registrar cannot place holds', regHold);

  const unconfigured = await fn('apply-retention', { category: 'former_students', expected: 0 }, admin);
  check(unconfigured.status === 409 && unconfigured.json?.error?.code === 'not_configured', 'nothing runs without a configured period and basis', unconfigured);

  const set = await rpc('set_retention_policy', { p_category: 'former_students', p_retention_months: 12, p_basis: BASIS }, admin);
  check(set.status === 200, 'administrator configures former students: 12 months, with basis', set);

  const due1 = await dueFor('former_students', admin);
  check(due1 >= 1, 'the former student is due', due1);

  const hold = await rpc('place_retention_hold', { p_kind: 'students', p_identifier: a.no.toLowerCase(), p_reason: 'Records request (test)' }, admin);
  check(hold.status === 200, 'administrator places a legal hold by student number', hold);
  const dueHeld = await dueFor('former_students', admin);
  check(dueHeld === due1 - 1, 'the held student is excluded from the preview', { due1, dueHeld });
  const stale = await fn('apply-retention', { category: 'former_students', expected: due1 }, admin);
  check(stale.status === 409 && stale.json?.error?.code === 'count_changed', 'a run with a stale preview stops and asks for a new preview', stale);
  check((await objectsUnder('student-documents', a.id)).length === 2, 'the stopped run removed no files');
  const release = await rpc('release_retention_hold', { p_hold_id: hold.json?.id, p_reason: 'Request closed (test)' }, admin);
  check(release.status === 204 || release.status === 200, 'administrator releases the hold with a reason', release);

  // Simulated crash: the database step runs but the file step never does.
  const due2 = await dueFor('former_students', admin);
  const dbOnly = await rpc('apply_retention', { p_category: 'former_students', p_expected: due2 }, admin);
  check(dbOnly.status === 200 && dbOnly.json?.processed === due2, 'database step processes exactly the previewed records', dbOnly);
  check((await objectsUnder('student-documents', a.id)).length === 2, 'simulated failure: files are still in storage after the database step');
  const pending = await rpc('retention_pending_files', {}, admin);
  check(pending.json?.some((f) => f.prefix === a.id && f.bucket === 'student-documents')
        && pending.json?.some((f) => f.prefix === a.id && f.bucket === 'report-cards'), 'the leftover folders are detected', pending);
  const runsBefore = await call(`/rest/v1/retention_runs?select=status&id=eq.${dbOnly.json?.run_id}`, { method: 'GET', token: admin });
  check(runsBefore.json?.[0]?.status === 'records_done', 'the run history shows the file step as outstanding', runsBefore);

  const signInGone = await fn('student-sign-in', { student_no: a.no, password: 'Former-pass9' });
  check(signInGone.status === 401, 'the de-identified student can no longer sign in', signInGone);

  const studentA = await call(`/rest/v1/students?select=first_name,last_name,date_of_birth,address,student_no,profile_id&id=eq.${a.id}`, { method: 'GET', token: SERVICE });
  const s = studentA.json?.[0];
  check(s?.first_name === 'Former' && s?.date_of_birth === null && s?.address === null && s?.student_no.startsWith('ANON-') && s?.profile_id,
    'the student record is de-identified and still references the login tombstone', s);
  const enrollA = await call(`/rest/v1/enrollments?select=status,ended_on&student_id=eq.${a.id}`, { method: 'GET', token: SERVICE });
  check(enrollA.json?.length === 1 && enrollA.json[0].status === 'withdrawn', 'enrollment history is preserved', enrollA);

  // Retry: remove leftovers only.
  const retry = await fn('apply-retention', { category: 'pending_files' }, admin);
  check(retry.status === 200 && retry.json?.files_removed >= 3 && retry.json?.file_errors?.length === 0, 'the retry removes the leftover files', retry);
  check((await objectsUnder('student-documents', a.id)).length === 0 && (await objectsUnder('report-cards', a.id)).length === 0,
    'storage (checked independently) no longer holds the files, including nested folders');
  const afterRetry = await rpc('retention_pending_files', {}, admin);
  check(Array.isArray(afterRetry.json) && !afterRetry.json.some((f) => f.prefix === a.id), 'no database references to the removed files remain', afterRetry);
  const runsAfter = await call(`/rest/v1/retention_runs?select=status,completed_at&id=eq.${dbOnly.json?.run_id}`, { method: 'GET', token: admin });
  check(runsAfter.json?.[0]?.status === 'completed' && runsAfter.json[0].completed_at, 'the retried run is marked complete', runsAfter);
  const retryAgain = await fn('apply-retention', { category: 'pending_files' }, admin);
  check(retryAgain.status === 200 && retryAgain.json?.files_removed === 0, 'retrying again is harmless', retryAgain);

  // Normal one-shot run through the Edge Function.
  const b = await formerStudent(registrar, 'B');
  check(b.ok, 'setup: former student B', b.detail);
  const due3 = await dueFor('former_students', admin);
  const run = await fn('apply-retention', { category: 'former_students', expected: due3 }, admin);
  check(run.status === 200 && run.json?.processed === due3 && run.json?.files_removed >= 3 && run.json?.file_errors?.length === 0,
    'a normal run de-identifies records and removes their files in one call', run);
  check((await objectsUnder('student-documents', b.id)).length === 0 && (await objectsUnder('report-cards', b.id)).length === 0, 'student B\'s files are gone');
  const runB = await call(`/rest/v1/retention_runs?select=status,policy_basis,processed&id=eq.${run.json?.run_id}`, { method: 'GET', token: admin });
  check(runB.json?.[0]?.status === 'completed' && runB.json[0].policy_basis === BASIS, 'run history records completion and the policy basis', runB);

  // Audit integrity through the API.
  const audit = await call(`/rest/v1/audit_log?select=action,after_data,details&entity_table=eq.students&entity_id=eq.${b.id}&order=occurred_at`, { method: 'GET', token: admin });
  const insertEntry = audit.json?.find((e) => e.action === 'insert');
  check(insertEntry && insertEntry.after_data.first_name === '[redacted]' && insertEntry.after_data.date_of_birth === '[redacted]'
        && insertEntry.after_data.id === b.id && insertEntry.details?.redacted === 'retention',
    'the audit history of student B is kept, with personal values redacted', insertEntry);
  check(!JSON.stringify(audit.json).includes(b.no) && !JSON.stringify(audit.json).includes('Synthetic Road'), 'no personal value of student B remains in its audit history');
  const runAudit = await call(`/rest/v1/audit_log?select=actor_id,details&action=eq.retention.applied&entity_id=eq.${run.json?.run_id}`, { method: 'GET', token: admin });
  check(runAudit.json?.length === 1 && runAudit.json[0].details.processed === due3, 'the run itself is in the audit log', runAudit);
} finally {
  const reset = await rpc('set_retention_policy', { p_category: 'former_students', p_retention_months: null, p_basis: null }, admin);
  check(reset.status === 200, 'cleanup: the test policy is removed again', reset);
}

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);

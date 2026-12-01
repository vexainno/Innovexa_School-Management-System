// Integration test: account lifecycle through the real local API
// (Auth + PostgREST + Edge Functions), as the browser app will use it.
//
//   supabase db reset            # dev seed provides the staff accounts used here
//   supabase start               # or scripts/offline-stack/start.sh when offline
//   node scripts/integration/auth-lifecycle.mjs
//
// Each run creates a fresh synthetic student, so it can be repeated.
// LOCAL ONLY: refuses to run against anything other than 127.0.0.1/localhost.
import { execSync } from 'node:child_process';

const BASE = process.env.SUPABASE_URL ?? 'http://127.0.0.1:54321';
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(BASE)) throw new Error('Local stack only');
const ANON = process.env.SUPABASE_ANON_KEY ??
  execSync('supabase status -o env', { encoding: 'utf8' }).match(/^ANON_KEY="([^"]+)"/m)?.[1];
if (!ANON) throw new Error('Could not read ANON_KEY from `supabase status`');
const PASSWORD = 'DevOnly-Password-1';

let failures = 0;
let passes = 0;
function check(cond, name, detail) {
  if (cond) { passes++; console.log(`ok   ${name}`); }
  else { failures++; console.log(`FAIL ${name}${detail ? ` — ${JSON.stringify(detail).slice(0, 300)}` : ''}`); }
}

async function call(path, { method = 'POST', token, body, headers = {} } = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: { apikey: ANON, 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json; try { json = text ? JSON.parse(text) : null; } catch { json = text; }
  return { status: res.status, json };
}

const fn = (name, body, token) => call(`/functions/v1/${name}`, { body, token });
const staffToken = async (email) =>
  (await call('/auth/v1/token?grant_type=password', { body: { email, password: PASSWORD } })).json?.access_token;

// ----------------------------------------------------------------------------
const registrar = await staffToken('registrar@dev.invalid');
const teacher = await staffToken('teacher1@dev.invalid');
check(registrar && teacher, 'staff sign in with email and password');

const signup = await call('/auth/v1/signup', { body: { email: `self-${Date.now()}@example.org`, password: 'Self-signup-pass9', data: { account_type: 'staff' } } });
check(signup.status >= 400 && !signup.json?.access_token, 'public self-registration is refused by Auth (and the database would give such a login no access)', signup);

const bad = await call('/auth/v1/token?grant_type=password', { body: { email: 'registrar@dev.invalid', password: 'wrong-password-1' } });
check(bad.status === 400, 'wrong staff password is rejected', bad);

const studentNo = `IT-${Date.now().toString(36).toUpperCase()}`;
const created = await call('/rest/v1/students', {
  token: registrar, headers: { Prefer: 'return=representation' },
  body: { student_no: studentNo, first_name: 'Integration', last_name: 'Student' },
});
check(created.status === 201, 'registrar creates a student record', created);
const studentId = created.json?.[0]?.id;

const denied = await call('/rest/v1/students', { token: teacher, body: { student_no: `${studentNo}-X`, first_name: 'No', last_name: 'Access' } });
check(denied.status === 403 || denied.status === 401, 'teacher cannot create a student record (RLS)', denied);

const teacherInvite = await fn('invite-user', { account_type: 'student', record_id: studentId }, teacher);
check(teacherInvite.status === 403, 'teacher cannot invite accounts', teacherInvite);

const anonInvite = await fn('invite-user', { account_type: 'student', record_id: studentId });
check(anonInvite.status === 401, 'invitation requires a signed-in user', anonInvite);

const invite = await fn('invite-user', { account_type: 'student', record_id: studentId }, registrar);
check(invite.status === 201 && /^[A-Z0-9]{5}-[A-Z0-9]{5}$/.test(invite.json?.activation?.code ?? ''), 'registrar invites the student and receives a one-time code', invite);
const code = invite.json?.activation?.code;

const again = await fn('invite-user', { account_type: 'student', record_id: studentId }, registrar);
check(again.status === 409, 'a record cannot be invited twice', again);

const early = await fn('student-sign-in', { student_no: studentNo, password: 'Brand-new-pass9' });
check(early.status === 401, 'invited student cannot sign in before activation', early);

const weak = await fn('activate-account', { identifier: studentNo, code, new_password: 'short' });
check(weak.status === 400 && weak.json?.error?.code === 'weak_password', 'weak passwords are refused', weak);

const wrong = await fn('activate-account', { identifier: studentNo, code: 'AAAAA-BBBBB', new_password: 'Brand-new-pass9' });
check(wrong.status === 400 && wrong.json?.error?.code === 'invalid_code', 'a wrong code is refused', wrong);

const ghost = await fn('activate-account', { identifier: 'NO-SUCH-STUDENT', code, new_password: 'Brand-new-pass9' });
check(ghost.status === 400 && ghost.json?.error?.code === 'invalid_code', 'unknown identifiers get the same answer as wrong codes', ghost);

const activated = await fn('activate-account', { identifier: studentNo.toLowerCase(), code, new_password: 'Brand-new-pass9' });
check(activated.status === 200 && activated.json?.activated === true, 'student activates with the code (identifier case-insensitive)', activated);

const reuse = await fn('activate-account', { identifier: studentNo, code, new_password: 'Another-pass9' });
check(reuse.status === 400, 'an activation code cannot be reused', reuse);

const wrongPw = await fn('student-sign-in', { student_no: studentNo, password: 'Wrong-pass99' });
const unknown = await fn('student-sign-in', { student_no: 'NO-SUCH-STUDENT', password: 'Wrong-pass99' });
check(wrongPw.status === 401 && unknown.status === 401 && JSON.stringify(wrongPw.json) === JSON.stringify(unknown.json),
  'wrong password and unknown student number are indistinguishable', { wrongPw, unknown });

const signIn = await fn('student-sign-in', { student_no: studentNo, password: 'Brand-new-pass9' });
check(signIn.status === 200 && signIn.json?.session?.access_token, 'student signs in with student number', signIn);
check(!JSON.stringify(signIn.json ?? {}).includes('@students.internal'), 'sign-in response does not include the internal email');
const studentToken = signIn.json?.session?.access_token;

const access = await call('/rest/v1/rpc/get_my_access', { token: studentToken, body: {} });
check(access.json?.student_id === studentId && access.json?.profile?.account_type === 'student', 'get_my_access resolves the student', access);

const visible = await call(`/rest/v1/students?select=id`, { method: 'GET', token: studentToken });
check(visible.status === 200 && visible.json.length === 1 && visible.json[0].id === studentId, 'the student sees only their own record', visible);

// --- Security review of internal student auth emails (docs/backend/authentication.md) ---
const jwtPayload = (t) => JSON.parse(Buffer.from(t.split('.')[1], 'base64url').toString());
const internalEmail = jwtPayload(studentToken).email ?? '';
check(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}@students\.internal\.invalid$/.test(internalEmail),
  'internal email is a random UUIDv4 at a reserved, undeliverable domain', internalEmail);
check(!internalEmail.toLowerCase().includes(studentNo.toLowerCase()) && !/integration|student/i.test(internalEmail.split('@')[0]),
  'internal email contains no student number or name');

const authTable = await call('/rest/v1/users?select=email', { method: 'GET', token: studentToken });
check(authTable.status >= 400, 'the auth schema (other users\' emails) is not reachable through the API', authTable);
const profileEmail = await call('/rest/v1/profiles?select=email', { method: 'GET', token: registrar });
check(profileEmail.status >= 400, 'profiles expose no email column, even to staff', profileEmail);

const wrongInternal = await call('/auth/v1/token?grant_type=password', { body: { email: internalEmail, password: 'Wrong-pass99' } });
const wrongRandom = await call('/auth/v1/token?grant_type=password', { body: { email: `${crypto.randomUUID()}@students.internal.invalid`, password: 'Wrong-pass99' } });
check(wrongInternal.status === wrongRandom.status && wrongInternal.json?.error_code === wrongRandom.json?.error_code,
  'direct password attempts cannot tell an existing internal email from a random one', { wrongInternal, wrongRandom });

const emailChange = await call('/auth/v1/user', { method: 'PUT', token: studentToken, body: { email: 'attacker@example.org' } });
const afterChange = await fn('student-sign-in', { student_no: studentNo, password: 'Brand-new-pass9' });
check(afterChange.status === 200 && jwtPayload(afterChange.json.session.access_token).email === internalEmail,
  'a student cannot move the login to an address they control (email change never completes)', { emailChange: emailChange.status });

const recoverExisting = await call('/auth/v1/recover', { body: { email: internalEmail } });
const recoverRandom = await call('/auth/v1/recover', { body: { email: `${crypto.randomUUID()}@students.internal.invalid` } });
check(recoverExisting.status === recoverRandom.status,
  'email-based password recovery does not reveal whether an internal email exists', { recoverExisting, recoverRandom });

// --- Auth emails are suppressed by the send-email hook; approved workflows must still work ---
const admin = await staffToken('admin@dev.invalid');
const auditBefore = await call('/rest/v1/audit_log?select=id&action=eq.auth_email.suppressed', { method: 'GET', token: admin });
const otpExisting = await call('/auth/v1/otp', { body: { email: 'teacher1@dev.invalid', create_user: false } });
const otpUnknown = await call('/auth/v1/otp', { body: { email: `nobody-${Date.now()}@example.org`, create_user: false } });
check(otpExisting.status === 200, 'magic-link requests are accepted but nothing is sent (suppressed)', otpExisting);
// Known platform limitation (docs/backend/authentication.md): for a real email address, Supabase Auth's
// magic-link endpoint answers 200 for an existing account and 422 for an unknown one. Nothing is ever
// sent (hook), so it confirms existence only; it is rate limited per IP. Reported, not hidden.
check(otpUnknown.status === 422 || otpUnknown.status === 200, 'magic-link requests for unknown addresses send nothing', otpUnknown);
if (otpUnknown.status !== otpExisting.status) {
  console.log(`note KNOWN LIMITATION: magic-link endpoint distinguishes existing (${otpExisting.status}) from unknown (${otpUnknown.status}) email addresses`);
}
const auditAfter = await call('/rest/v1/audit_log?select=id,details&action=eq.auth_email.suppressed', { method: 'GET', token: admin });
check(auditAfter.json?.length > (auditBefore.json?.length ?? 0) && auditAfter.json.some((e) => e.details?.email_action_type),
  'every suppressed Auth email is recorded in the audit log', { before: auditBefore.json?.length, after: auditAfter.json?.length });

// Staff onboarding with emails suppressed: record → invitation → activation by email → sign-in.
const staffEmail = `staff-${Date.now().toString(36)}@dev.invalid`;
const staffRecord = await call('/rest/v1/staff', {
  token: admin, headers: { Prefer: 'return=representation' },
  body: { staff_no: `IT-S-${Date.now().toString(36).toUpperCase()}`, first_name: 'Onboarding', last_name: 'Teacher', email: staffEmail },
});
check(staffRecord.status === 201, 'administrator creates a staff record', staffRecord);
const staffInvite = await fn('invite-user', { account_type: 'staff', record_id: staffRecord.json?.[0]?.id }, admin);
check(staffInvite.status === 201 && staffInvite.json?.activation?.code, 'administrator invites the staff member (no email needed)', staffInvite);
const staffActivate = await fn('activate-account', { identifier: staffEmail.toUpperCase(), code: staffInvite.json?.activation?.code, new_password: 'Staff-pass99' });
check(staffActivate.status === 200, 'the staff member activates with email and code', staffActivate);
const staffLogin = await call('/auth/v1/token?grant_type=password', { body: { email: staffEmail, password: 'Staff-pass99' } });
check(staffLogin.status === 200 && staffLogin.json?.access_token, 'the staff member signs in with email and password', staffLogin);
const staffNoRole = await call('/rest/v1/rpc/get_my_access', { token: staffLogin.json?.access_token, body: {} });
check(staffNoRole.json?.profile?.account_type === 'staff' && staffNoRole.json?.roles?.length === 0,
  'a new staff account has no role until an administrator assigns one', staffNoRole);
const staffRecovery = await call('/rest/v1/rpc/issue_activation_code', { token: admin, body: { p_profile_id: staffInvite.json?.profile_id, p_purpose: 'recovery' } });
const staffRecovered = await fn('activate-account', { identifier: staffEmail, code: staffRecovery.json?.code, new_password: 'Staff-pass100' });
const staffNewLogin = await call('/auth/v1/token?grant_type=password', { body: { email: staffEmail, password: 'Staff-pass100' } });
check(staffRecovered.status === 200 && staffNewLogin.status === 200, 'staff password recovery by school-issued code works', { staffRecovered, staffNewLogin: staffNewLogin.status });

const recovery = await call('/rest/v1/rpc/issue_activation_code', { token: registrar, body: { p_profile_id: access.json?.profile?.id, p_purpose: 'recovery' } });
check(recovery.status === 200 && recovery.json?.code, 'registrar issues a recovery code', recovery);
const recovered = await fn('activate-account', { identifier: studentNo, code: recovery.json?.code, new_password: 'Recovered-pass9' });
check(recovered.status === 200, 'student resets the password with the recovery code', recovered);
const oldSession = await call('/auth/v1/token?grant_type=refresh_token', { body: { refresh_token: signIn.json?.session?.refresh_token } });
check(oldSession.status >= 400, 'recovery revokes the previous session', oldSession);
const newSignIn = await fn('student-sign-in', { student_no: studentNo, password: 'Recovered-pass9' });
check(newSignIn.status === 200, 'student signs in with the new password', newSignIn);

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);

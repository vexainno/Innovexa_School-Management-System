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

// NON-DESTRUCTIVE smoke test of the hosted project after a release.
//
//   node scripts/hosted/smoke.mjs
//
// Sends only requests that cannot change data: health checks, anonymous
// requests that must be refused, and invalid requests that functions must
// reject before doing anything. No sign-in, no writes, no test data.
import { apiKeys, hostedRef, requireAccountAccess, step } from './lib.mjs';

const ref = hostedRef();
requireAccountAccess(ref);
const { url, anon } = apiKeys(ref);
let failures = 0;
const check = (cond, name, detail) => {
  console.log(`${cond ? 'ok  ' : 'FAIL'} ${name}${cond || detail === undefined ? '' : ` — ${JSON.stringify(detail).slice(0, 200)}`}`);
  if (!cond) failures++;
};
const req = async (path, { method = 'GET', body } = {}) => {
  const res = await fetch(url + path, { method, headers: { apikey: anon, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  let json = null; try { json = await res.json(); } catch { /* empty */ }
  return { status: res.status, json };
};

step(`Smoke test ${ref} (read-only)`);
check((await req('/auth/v1/health')).status === 200, 'Auth is healthy');
const settings = await req('/auth/v1/settings');
check(settings.json?.disable_signup === true, 'public sign-up is disabled', settings.json?.disable_signup);
check(settings.json?.external?.anonymous_users !== true, 'anonymous sign-in is disabled');

for (const table of ['students', 'staff', 'guardians', 'profiles', 'audit_log', 'retention_policies']) {
  const r = await req(`/rest/v1/${table}?select=id&limit=1`);
  check(r.status === 401 || r.status === 403 || (r.status === 200 && Array.isArray(r.json) && r.json.length === 0), `anonymous visitors cannot read ${table}`, r);
}
const branding = await req('/rest/v1/rpc/get_school_branding', { method: 'POST', body: {} });
check(branding.status === 200, 'public branding RPC answers', branding.status);
const access = await req('/rest/v1/rpc/get_my_access', { method: 'POST', body: {} });
check(access.status >= 400, 'get_my_access requires a signed-in user', access.status);

for (const [fn, body, expected] of [
  ['student-sign-in', { student_no: '' }, 400],
  ['activate-account', { identifier: '' }, 400],
  ['invite-user', {}, 401],
  ['apply-retention', {}, 401],
]) {
  const r = await req(`/functions/v1/${fn}`, { method: 'POST', body });
  check(r.status === expected, `${fn} is deployed and rejects an invalid request (${expected})`, r);
}

console.log(`\n${failures ? `${failures} check(s) FAILED` : 'All smoke checks passed'}.`);
process.exit(failures ? 1 : 0);

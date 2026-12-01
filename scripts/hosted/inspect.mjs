// READ-ONLY inspection of the hosted Supabase project.
//
//   node scripts/hosted/inspect.mjs
//
// Changes nothing. Uses GET/HEAD requests and read-only CLI listings. Reports
// counts and names only: no personal data, user emails or secrets are printed.
// A JSON copy of the report is kept locally in .innosys/ (git-ignored).
import { apiKeys, cli, hostedRef, linkedRef, requireAccountAccess, step, visibleProjects, writeLocalState } from './lib.mjs';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './lib.mjs';

const ref = hostedRef();
const report = { inspected_at: new Date().toISOString(), ref };

step(`Project ${ref}`);
const project = requireAccountAccess(ref);
report.project = { name: project.name, region: project.region, status: project.status, created_at: project.created_at, postgres: project.database?.version };
console.log(`  ${project.name} · ${project.region} · ${project.status} · Postgres ${project.database?.version ?? '?'} · created ${project.created_at?.slice(0, 10)}`);
const others = visibleProjects().filter((p) => (p.ref ?? p.id) !== ref);
console.log(`  other projects visible to this CLI account: ${others.length}`);
const linked = linkedRef();
console.log(linked ? `  local repository linked to: ${linked}` : '  local repository: not linked (good: development uses local Supabase)');

const { url, anon, service } = apiKeys(ref);
const get = async (path, key = service, extra = {}) => {
  const res = await fetch(url + path, { method: extra.method ?? 'GET', headers: { apikey: key, Authorization: `Bearer ${key}`, ...extra.headers } });
  return { status: res.status, headers: res.headers, json: res.status === 204 || extra.method === 'HEAD' ? null : await res.json().catch(() => null) };
};

step('Auth');
const health = await get('/auth/v1/health', anon);
const settings = await get('/auth/v1/settings', anon);
const users = await get('/auth/v1/admin/users?page=1&per_page=1');
const userCount = Number(users.headers.get('x-total-count') ?? (users.json?.users?.length ?? NaN));
report.auth = {
  healthy: health.status === 200,
  signup_disabled: settings.json?.disable_signup,
  email_provider: settings.json?.external?.email,
  phone_provider: settings.json?.external?.phone,
  anonymous_users: settings.json?.external?.anonymous_users,
  other_providers: Object.entries(settings.json?.external ?? {}).filter(([k, v]) => v && !['email', 'phone', 'anonymous_users'].includes(k)).map(([k]) => k),
  mailer_autoconfirm: settings.json?.mailer_autoconfirm,
  users: userCount,
};
console.log(`  health ${health.status} · public sign-up ${report.auth.signup_disabled ? 'DISABLED' : 'ENABLED'} · email ${report.auth.email_provider} · phone ${report.auth.phone_provider} · anonymous ${report.auth.anonymous_users}`);
console.log(`  other providers enabled: ${report.auth.other_providers.join(', ') || 'none'} · users: ${Number.isNaN(userCount) ? 'unknown' : userCount}`);

step('Database (public schema, through the API)');
const spec = await get('/rest/v1/', service, { headers: { Accept: 'application/openapi+json' } });
const paths = Object.keys(spec.json?.paths ?? {});
const tables = paths.filter((p) => p !== '/' && !p.startsWith('/rpc/')).map((p) => p.slice(1)).sort();
const rpcs = paths.filter((p) => p.startsWith('/rpc/')).map((p) => p.slice(5)).sort();
report.database = { tables: {}, rpcs };
for (const t of tables) {
  const r = await get(`/rest/v1/${t}?select=*`, service, { method: 'HEAD', headers: { Prefer: 'count=exact', Range: '0-0' } });
  report.database.tables[t] = Number((r.headers.get('content-range') ?? '*/?').split('/')[1]);
}
console.log(tables.length ? `  ${tables.length} tables exposed: ${tables.map((t) => `${t}(${report.database.tables[t]})`).join(', ')}` : '  no tables in the public schema');
console.log(`  ${rpcs.length} RPC functions${rpcs.length ? `: ${rpcs.slice(0, 20).join(', ')}${rpcs.length > 20 ? ', …' : ''}` : ''}`);

const localMigrations = readdirSync(join(ROOT, 'supabase', 'migrations')).filter((f) => f.endsWith('.sql'));
const ours = ['school_profile', 'students', 'retention_policies'];
report.database.innosysedu_schema_present = ours.every((t) => tables.includes(t));
console.log(`  InnosysEdu schema present: ${report.database.innosysedu_schema_present ? 'yes' : 'no'} (repository has ${localMigrations.length} migrations)`);

step('Storage');
const buckets = await get('/storage/v1/bucket');
report.storage = (buckets.json ?? []).map((b) => ({ id: b.id, public: b.public, file_size_limit: b.file_size_limit }));
console.log(report.storage.length ? `  ${report.storage.map((b) => `${b.id}${b.public ? ' (PUBLIC)' : ''}`).join(', ')}` : '  no buckets');

step('Edge Functions and secrets (names only)');
try {
  const fns = cli(['functions', 'list', '--project-ref', ref]);
  report.functions = [...fns.matchAll(/^\s*[0-9a-f-]{36}\s*\|\s*([\w-]+)\s*\|/gm)].map((m) => m[1]);
} catch { report.functions = 'unavailable'; }
try {
  const secrets = cli(['secrets', 'list', '--project-ref', ref]);
  report.secret_names = [...secrets.matchAll(/^\s*([A-Z][A-Z0-9_]+)\s*\|/gm)].map((m) => m[1]).filter((n) => n !== 'NAME');
} catch { report.secret_names = 'unavailable'; }
console.log(`  functions: ${Array.isArray(report.functions) ? report.functions.join(', ') || 'none' : report.functions}`);
console.log(`  secret names: ${Array.isArray(report.secret_names) ? report.secret_names.join(', ') || 'none' : report.secret_names}`);

writeLocalState(`hosted-inspection-${report.inspected_at.slice(0, 10)}.json`, report);
console.log(`\nRead-only inspection complete. Report saved to .innosys/ (local, not committed).`);

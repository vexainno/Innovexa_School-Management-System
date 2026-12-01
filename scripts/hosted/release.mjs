// Controlled release to the hosted (live) Supabase project.
//
//   node scripts/hosted/release.mjs                      # PLAN: gates, backup, dry-run. Changes nothing.
//   node scripts/hosted/release.mjs --approved-release=<ref>:<tag> --allowed-origins=https://app.example.org
//                                                        # APPLY, only after the owner approved <tag>.
//
// Procedure and rollback: docs/deployment/production-release.md.
// Before running, the OWNER links the repository (typing the database password
// at the prompt, never in chat):  supabase link --project-ref <ref>
// After the release:              supabase unlink
import { execSync } from 'node:child_process';
import { mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  LOCAL_STATE_DIR, ROOT, cli, fail, hostedRef, linkedRef, releaseApproval, requireAccountAccess, step, writeLocalState,
} from './lib.mjs';

const ref = hostedRef();
const tag = releaseApproval(ref);
const apply = !!tag;
const originsArg = process.argv.find((a) => a.startsWith('--allowed-origins='));
const origins = originsArg ? originsArg.slice('--allowed-origins='.length).split(',').map((o) => o.trim()).filter(Boolean) : [];
const skipLocalGates = process.argv.includes('--gates-already-run');

/** Finished functions only. Scaffolds (bulk-import, send-notification, payment-*) are never deployed. */
const FUNCTIONS = ['student-sign-in', 'activate-account', 'invite-user', 'apply-retention'];

const run = (cmd) => {
  console.log(`  $ ${cmd}`);
  try { execSync(cmd, { cwd: ROOT, stdio: 'inherit' }); } catch { fail(`Gate failed: ${cmd}`); }
};
const record = { ref, tag: tag ?? null, mode: apply ? 'apply' : 'plan', started_at: new Date().toISOString(), steps: [] };

console.log(apply ? `RELEASE ${tag} → ${ref} (owner-approved)` : `PLAN for ${ref} (no changes will be made)`);

step('1. Repository state');
const dirty = execSync('git status --porcelain', { cwd: ROOT, encoding: 'utf8' }).trim();
const commit = execSync('git rev-parse --short HEAD', { cwd: ROOT, encoding: 'utf8' }).trim();
if (apply && dirty) fail('The working tree has uncommitted changes. Releases are made from a committed state.');
record.commit = commit;
console.log(`  commit ${commit}${dirty ? ' (uncommitted changes present: plan only)' : ''}`);

step('2. Local quality gates (fresh local database)');
if (skipLocalGates && !apply) {
  console.log('  skipped (--gates-already-run)');
} else {
  run('npm run -s typecheck');
  run('npm run -s lint');
  run('npm run -s test:unit');
  run('npm run -s build');
  run('supabase db reset --local');
  run('bash scripts/db-test.sh');
  run('npm run -s test:integration');
}
record.steps.push('local gates passed');

step('3. Account and link');
const project = requireAccountAccess(ref);
console.log(`  ${project.name} · ${project.region} · ${project.status}`);
const linked = linkedRef();
if (linked !== ref) fail(`Link the repository to ${ref} first (you type the database password at the prompt): supabase link --project-ref ${ref}`);
console.log(`  ✓ linked to ${ref}`);

step('4. Migrations: remote history vs repository');
const listing = cli(['migration', 'list', '--linked']);
const local = readdirSync(join(ROOT, 'supabase', 'migrations')).filter((f) => f.endsWith('.sql')).map((f) => f.split('_')[0]);
const remote = [...listing.matchAll(/^\s*(\d{14})?\s*\|\s*(\d{14})?\s*\|/gm)].map((m) => m[2]).filter(Boolean);
const unknown = remote.filter((v) => !local.includes(v));
if (unknown.length) fail(`The hosted database has migrations that are not in this repository (${unknown.join(', ')}). Investigate before releasing.`);
const pending = local.filter((v) => !remote.includes(v)).sort();
record.pending_migrations = pending;
console.log(`  applied: ${remote.length}; pending: ${pending.length}${pending.length ? ` (${pending[0]} … ${pending.at(-1)})` : ''}`);

step('5. Backup before change');
const backupDir = join(LOCAL_STATE_DIR, 'backups');
mkdirSync(backupDir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
cli(['db', 'dump', '--linked', '-f', join(backupDir, `${stamp}-schema.sql`)], { inherit: true });
console.log(`  ✓ schema dump: .innosys/backups/${stamp}-schema.sql`);
console.log('  Data: rely on Supabase backups (confirm in Dashboard → Database → Backups that a recent backup exists,');
console.log('  or enable point-in-time recovery). A full data dump would put school records on this computer, so it is');
console.log('  only taken when the owner requests it and stores it encrypted outside the repository.');
if (apply && !process.argv.includes('--backup-confirmed')) fail('Add --backup-confirmed once the owner has confirmed a recent Supabase backup exists.');
record.steps.push('schema backup taken');

step('6. Dry run');
cli(['db', 'push', '--linked', '--dry-run'], { inherit: true });

if (!apply) {
  writeLocalState(`release-plan-${stamp}.json`, record);
  console.log('\nPLAN complete. Nothing was changed. To apply, the owner approves this release; then run with');
  console.log(`  --approved-release=${ref}:<release-tag> --backup-confirmed --allowed-origins=<app URL(s)>`);
  process.exit(0);
}

if (origins.length === 0 || origins.some((o) => !/^https:\/\/[^\s/]+$/.test(o))) fail('--allowed-origins must list the app URL(s), https only, comma-separated.');

step('7. Apply migrations');
cli(['db', 'push', '--linked', '--yes'], { mode: 'write', approval: tag, inherit: true });
record.steps.push('migrations applied');

step('8. Edge Functions (finished functions only)');
for (const fn of FUNCTIONS) {
  cli(['functions', 'deploy', fn, '--project-ref', ref, '--use-api'], { mode: 'write', approval: tag, inherit: true });
}
cli(['secrets', 'set', `ALLOWED_ORIGINS=${origins.join(',')}`, '--project-ref', ref], { mode: 'write', approval: tag, inherit: true });
record.steps.push(`functions deployed: ${FUNCTIONS.join(', ')}`);

step('9. Smoke test (non-destructive)');
run('node scripts/hosted/smoke.mjs');
record.steps.push('smoke test passed');

record.finished_at = new Date().toISOString();
writeLocalState(`release-${tag}.json`, record);
console.log(`\nRelease ${tag} applied to ${ref}. Complete the dashboard checklist in docs/deployment/production-release.md, then: supabase unlink`);

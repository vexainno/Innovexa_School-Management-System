// The hosted-project guards refuse dangerous commands before anything runs.
// Each case runs in a child process (the guard exits the process) and never
// contacts Supabase: the refusals happen before the CLI is invoked.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';

const lib = pathToFileURL(join(dirname(fileURLToPath(import.meta.url)), 'lib.mjs')).href;
const attempt = (code, args = []) => spawnSync(process.execPath, ['--input-type=module', '-e', `import * as L from '${lib}'; ${code}`, '--', ...args], { encoding: 'utf8' });

test('destructive commands are never run against the hosted project', () => {
  for (const cmd of [['db', 'reset', '--linked'], ['db', 'seed'], ['test', 'db'], ['projects', 'delete', 'x'], ['secrets', 'unset', 'X']]) {
    const r = attempt(`L.cli(${JSON.stringify(cmd)})`);
    assert.equal(r.status, 1, cmd.join(' '));
    assert.match(r.stderr, /never run against the hosted project/);
  }
});

test('write commands need a release approval', () => {
  for (const cmd of [['db', 'push', '--linked'], ['functions', 'deploy', 'invite-user'], ['secrets', 'set', 'A=1'], ['config', 'push'], ['link', '--project-ref', 'x'], ['migration', 'repair']]) {
    const r = attempt(`L.cli(${JSON.stringify(cmd)})`);
    assert.equal(r.status, 1, cmd.join(' '));
    assert.match(r.stderr, /only runs inside an approved release/);
    const w = attempt(`L.cli(${JSON.stringify(cmd)}, { mode: 'write' })`);
    assert.equal(w.status, 1);
    assert.match(w.stderr, /without release approval/);
  }
});

test('a release approval must name this project and a release tag', () => {
  const ok = attempt(`console.log(L.releaseApproval(L.hostedRef()))`, ['--approved-release=dbrekedwehjqbikfbhhy:release-2026-12-a']);
  assert.equal(ok.stdout.trim(), 'release-2026-12-a');
  const none = attempt(`console.log(L.releaseApproval(L.hostedRef()))`);
  assert.equal(none.stdout.trim(), 'null');
  for (const bad of ['--approved-release=abcdefghijklmnopqrst:release-1', '--approved-release=dbrekedwehjqbikfbhhy:', '--approved-release=dbrekedwehjqbikfbhhy']) {
    const r = attempt(`L.releaseApproval(L.hostedRef())`, [bad]);
    assert.equal(r.status, 1, bad);
  }
});

test('the registry names exactly one hosted production project', () => {
  const r = attempt(`console.log(L.hostedRef())`);
  assert.equal(r.stdout.trim(), 'dbrekedwehjqbikfbhhy');
});

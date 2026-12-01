// Guards for every command that touches the hosted (live) Supabase project.
//
//  * The only hosted target is the project registered in supabase/environments.json.
//  * READ operations (inspection) are allowed.
//  * WRITE operations (migrations, config, functions, secrets) are allowed only from
//    scripts/hosted/release.mjs, and only with --approved-release=<ref>:<release-tag>,
//    which the owner authorizes for that specific release. There is no other path.
//  * Destructive commands (db reset, seeding, test runs) are never issued against it.
//  * Secrets (service-role key, DB password, access token) are never printed or
//    written to the repository; keys are fetched from the CLI into memory only.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const LOCAL_STATE_DIR = join(ROOT, '.innosys'); // git-ignored
export const REF_PATTERN = /^[a-z0-9]{20}$/;

const FORBIDDEN = [
  ['db', 'reset'], ['db', 'seed'], ['test', 'db'], ['projects', 'delete'], ['storage', 'rm'],
  ['branches', 'delete'], ['secrets', 'unset'],
];

export function loadRegistry() {
  return JSON.parse(readFileSync(join(ROOT, 'supabase', 'environments.json'), 'utf8'));
}

export function fail(message) {
  console.error(`\nSTOP: ${message}\n`);
  process.exit(1);
}

export const step = (title) => console.log(`\n▶ ${title}`);

/** The hosted project ref (the registered production project). */
export function hostedRef() {
  const registry = loadRegistry();
  const prod = registry.protected.filter((p) => p.role === 'production');
  if (prod.length !== 1 || !REF_PATTERN.test(prod[0].ref)) fail('supabase/environments.json must register exactly one production project.');
  return prod[0].ref;
}

/**
 * Runs the Supabase CLI against the hosted project.
 * mode 'read' is always allowed; mode 'write' requires the release approval.
 */
export function cli(args, { mode = 'read', approval = null, inherit = false } = {}) {
  if (FORBIDDEN.some(([a, b]) => args[0] === a && args[1] === b)) fail(`"supabase ${args.slice(0, 2).join(' ')}" is never run against the hosted project.`);
  if (mode === 'write' && !approval) fail(`Write operation without release approval: supabase ${args.join(' ')}`);
  const isWrite = args[0] === 'link' || WRITE_COMMANDS.some(([a, b]) => args[0] === a && args[1] === b);
  if (mode === 'read' && isWrite) fail(`"supabase ${args.slice(0, 2).join(' ')}" changes the hosted project; it only runs inside an approved release.`);
  const opts = { cwd: ROOT, shell: process.platform === 'win32' };
  if (inherit) {
    const r = spawnSync('supabase', args, { ...opts, stdio: 'inherit' });
    if (r.status !== 0) fail(`supabase ${args.slice(0, 2).join(' ')} failed (exit ${r.status}).`);
    return '';
  }
  return execFileSync('supabase', args, { ...opts, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

const WRITE_COMMANDS = [
  ['db', 'push'], ['config', 'push'], ['functions', 'deploy'], ['functions', 'delete'], ['secrets', 'set'],
  ['migration', 'repair'], ['migration', 'up'],
];

const parseJson = (out) => JSON.parse(out.slice(out.search(/[[{]/)));

export function visibleProjects() {
  try {
    const out = parseJson(cli(['projects', 'list', '-o', 'json']));
    return Array.isArray(out) ? out : out.projects ?? [];
  } catch (err) {
    fail(`The Supabase CLI is not logged in or cannot reach Supabase (${String(err.message).split('\n')[0]}). Run: supabase login`);
  }
}

/** The hosted project as seen by the logged-in CLI account; stops if it is not visible. */
export function requireAccountAccess(ref) {
  const project = visibleProjects().find((p) => (p.ref ?? p.id) === ref);
  if (!project) fail(`The logged-in CLI account cannot see project ${ref}. Log in with the account that owns it: supabase logout, then supabase login`);
  return project;
}

export function linkedRef() {
  const p = join(ROOT, 'supabase', '.temp', 'project-ref');
  return existsSync(p) ? readFileSync(p, 'utf8').trim() : null;
}

/** API URL and keys, in memory only. Never print the service key. */
export function apiKeys(ref) {
  const out = parseJson(cli(['projects', 'api-keys', '--project-ref', ref, '-o', 'json']));
  const list = Array.isArray(out) ? out : out.keys ?? [];
  const pick = (...names) => list.find((k) => names.includes(k.name) || names.includes(k.type))?.api_key;
  const anon = pick('anon', 'publishable');
  const service = pick('service_role', 'secret');
  if (!anon || !service) fail('Could not read the project API keys through the CLI.');
  return { url: `https://${ref}.supabase.co`, anon, service };
}

export function writeLocalState(name, data) {
  mkdirSync(LOCAL_STATE_DIR, { recursive: true });
  writeFileSync(join(LOCAL_STATE_DIR, name), typeof data === 'string' ? data : JSON.stringify(data, null, 2) + '\n', { mode: 0o600 });
}

/** Parses --approved-release=<ref>:<tag>; returns the tag only if the ref matches. */
export function releaseApproval(ref) {
  const arg = process.argv.find((a) => a.startsWith('--approved-release='));
  if (!arg) return null;
  const [approvedRef, tag] = arg.slice('--approved-release='.length).split(':');
  if (approvedRef !== ref || !tag || !/^[\w.-]{3,64}$/.test(tag)) fail('--approved-release must be <project-ref>:<release-tag> for this project.');
  return tag;
}

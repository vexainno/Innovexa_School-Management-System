#!/usr/bin/env node
/**
 * Creates Innovexa's private developer test accounts (one per role) and a setup code.
 *
 *   npm run test-accounts
 *
 * Writes two files, both ignored by git:
 *   .env.local                  VITE_TEST_ACCOUNTS (hashes only) and VITE_SETUP_CODE_HASH, read by `npm run dev`
 *   TEST-ACCOUNTS.private.md    the emails, passwords and setup code — keep it in the team's password manager
 *
 * Running it again replaces every password. For a staging deployment, copy the two VITE_ values
 * into that host's environment settings. Never set VITE_TEST_ACCOUNTS for a school's production
 * deployment: without it, none of these accounts can sign in.
 */
import { pbkdf2Sync, randomBytes, randomInt } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const DOMAIN = process.env.TEST_EMAIL_DOMAIN || 'innosysedu.test';   // .test is reserved: never a real mailbox

const ROLES = [
  ['super_admin', 'Platform Admin'], ['principal', 'Principal'], ['vice_principal', 'Vice Principal'],
  ['academic_officer', 'Academic Officer'], ['registrar', 'Registrar'], ['finance', 'Finance Director'],
  ['dean', 'Dean of Students'], ['counselor', 'Guidance Counselor'], ['librarian', 'Librarian'],
  ['teacher', 'Teacher'], ['student', 'Student'], ['parent', 'Parent'],
];

// Same scheme as src/services/passwords.ts: PBKDF2-SHA-256, 120,000 iterations, 16-byte hex salt.
const hash = (password, salt) => pbkdf2Sync(password, salt, 120_000, 32, 'sha256').toString('hex');
const salt = () => randomBytes(16).toString('hex');
const ALPHA = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz';
const DIGITS = '23456789';
function password(len = 16) {
  const all = ALPHA + DIGITS;
  const chars = Array.from({ length: len }, () => all[randomInt(all.length)]);
  chars[randomInt(len)] = DIGITS[randomInt(DIGITS.length)];   // at least one digit
  chars[randomInt(len)] = ALPHA[randomInt(ALPHA.length)];
  return chars.join('');
}

const rows = ROLES.map(([role, title]) => {
  const pw = password();
  const s = salt();
  return { role, name: `Test ${title}`, email: `${role.replace('_', '.')}@${DOMAIN}`, password: pw, salt: s, hash: hash(pw, s) };
});
const setupCode = `${password(5)}-${password(5)}-${password(5)}`.toUpperCase();
const setupSalt = salt();

const accountsJson = JSON.stringify(rows.map(({ email, name, role, salt: s, hash: h }) => ({ email, name, role, salt: s, hash: h })));
const envPath = join(root, '.env.local');
const keep = existsSync(envPath)
  ? readFileSync(envPath, 'utf8').split('\n').filter((l) => l.trim() && !/^VITE_TEST_ACCOUNTS=|^VITE_SETUP_CODE_HASH=/.test(l))
  : [];
writeFileSync(envPath, [...keep, `VITE_TEST_ACCOUNTS='${accountsJson}'`, `VITE_SETUP_CODE_HASH=${setupSalt}:${hash(setupCode, setupSalt)}`, ''].join('\n'));

const md = [
  '# InnosysEdu developer test accounts — PRIVATE',
  '',
  `Generated ${new Date().toISOString().slice(0, 10)}. Do not commit, share in chat, or put in the product.`,
  'They work only in builds that have the VITE_TEST_ACCOUNTS value from `.env.local` (development or staging).',
  "A school's production deployment does not have it, so these accounts cannot sign in there.",
  '',
  '| Role | Email | Password |',
  '| --- | --- | --- |',
  ...rows.map((r) => `| ${r.name.replace('Test ', '')} | ${r.email} | \`${r.password}\` |`),
  '',
  `**Setup code** (creates a deployment's first platform administrator, once): \`${setupCode}\``,
  '',
  'Staff test accounts appear in the staff list after their first sign-in, so the Academic Officer can give the test teacher classes.',
  'To give the test student or parent records, register a student (or parent) in the Registrar workspace with the same email address.',
  '',
].join('\n');
writeFileSync(join(root, 'TEST-ACCOUNTS.private.md'), md);

console.log(`Created ${rows.length} test accounts and a setup code.`);
console.log('  .env.local                (hashes; used by npm run dev and npm run build)');
console.log('  TEST-ACCOUNTS.private.md  (passwords; keep private)');

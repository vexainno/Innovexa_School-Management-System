// End-to-end browser tests of the LIVE build against the local Supabase stack.
//
//   supabase db reset                      # dev seed accounts
//   supabase start  (or scripts/offline-stack/start.sh)
//   node scripts/e2e/live.e2e.mjs          # builds, serves and tests
//
// Screenshots go to $E2E_ARTIFACTS (default: <tmp>/innosys-e2e-shots).
import { execSync, spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launch } from './browser.mjs';

const API = 'http://127.0.0.1:54321';
const PORT = 4179;
const APP = `http://127.0.0.1:${PORT}`;
const PASSWORD = 'DevOnly-Password-1';
const SHOTS = process.env.E2E_ARTIFACTS ?? join(tmpdir(), 'innosys-e2e-shots');
const OUT = join(tmpdir(), 'innosys-e2e-dist');
mkdirSync(SHOTS, { recursive: true });

const anon = execSync('supabase status -o env', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).match(/^ANON_KEY="([^"]+)"/m)?.[1];
if (!anon) throw new Error('Local stack not running (no ANON_KEY)');

if (!process.env.E2E_SKIP_BUILD) {
  execSync(`npx vite build --outDir "${OUT}" --emptyOutDir`, {
    stdio: 'ignore', env: { ...process.env, VITE_SUPABASE_URL: API, VITE_SUPABASE_ANON_KEY: anon, VITE_APP_ENV: 'local' },
  });
}
const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--outDir', OUT, '--port', String(PORT), '--strictPort', '--host', '127.0.0.1'], { stdio: 'ignore' });
for (let i = 0; i < 100; i++) { try { await fetch(APP); break; } catch { await new Promise((r) => setTimeout(r, 200)); } }

let passed = 0;
let failed = 0;
async function step(name, fn) {
  try { await fn(); passed++; console.log(`ok   ${name}`); }
  catch (err) {
    failed++;
    console.log(`FAIL ${name} — ${err.message}`);
    try {
      const slug = name.replace(/[^a-z0-9]+/gi, '-').slice(0, 40);
      await page.screenshot(join(SHOTS, `fail-${slug}.png`));
      console.log(`     page: ${(await page.text()).replace(/s+/g, ' ').slice(0, 300)}`);
      if (page.failedRequests.length) console.log(`     failed requests: ${page.failedRequests.slice(-5).join(' | ')}`);
    } catch { /* page unavailable */ }
  }
}
const assert = (cond, msg) => { if (!cond) throw new Error(msg); };

const browser = await launch();
const page = await browser.newPage();

async function signIn(identifier, { student = false } = {}) {
  await page.goto(`${APP}/#/`);
  await page.waitFor('document.querySelector("#signin-id")', { message: 'sign-in form' });
  if (student) { await page.click('Students'); await page.waitFor('document.querySelector("#signin-id").type === "text"'); }
  await page.fill('#signin-id', identifier);
  await page.fill('#signin-password', PASSWORD);
  await page.click('button[type=submit]');
  await page.waitFor('document.querySelector("aside nav")', { message: `workspace for ${identifier}` });
}
async function signOut() {
  await page.click('Sign Out');
  await page.waitFor('document.querySelector("#signin-id")', { message: 'back to sign-in' });
}
const navLabels = () => page.evaluate('[...document.querySelectorAll("aside nav button")].map((b) => b.innerText.trim())');
const goTo = async (hash, readyText) => {
  await page.evaluate(`window.location.hash = ${JSON.stringify(hash)}`);
  await page.waitFor(`document.querySelector("main")?.innerText.includes(${JSON.stringify(readyText)})`, { message: readyText });
};
const tableRows = () => page.evaluate('[...document.querySelectorAll("main tbody tr")].map((r) => r.innerText)');

try {
  await step('sign-in page shows the school name from the database', async () => {
    await page.goto(`${APP}/#/`);
    await page.waitFor('document.body.innerText.includes("Development School (synthetic data)")', { message: 'branding' });
    assert(!(await page.text()).includes('Demonstration mode'), 'live build must not show the demo label');
    await page.screenshot(join(SHOTS, '01-sign-in.png'));
  });

  await step('a wrong password is refused with a generic message', async () => {
    await page.fill('#signin-id', 'admin@dev.invalid');
    await page.fill('#signin-password', 'Wrong-password-1');
    await page.click('button[type=submit]');
    await page.waitFor('document.querySelector("[role=alert]")');
    assert((await page.text('[role=alert]')).includes('The email or password is incorrect.'), 'unexpected error text');
  });

  await step('school administrator lands on the administration overview with real counts', async () => {
    await signIn('admin@dev.invalid');
    await page.waitFor('document.querySelector("main")?.innerText.includes("Staff records")', { message: 'overview stats' });
    const labels = await navLabels();
    for (const l of ['User Accounts', 'Roles and Permissions', 'Audit Log', 'School Profile and Settings']) assert(labels.includes(l), `missing nav ${l}`);
    await page.screenshot(join(SHOTS, '02-admin-overview.png'));
  });

  await step('accounts page lists real accounts from the database', async () => {
    await goTo('#/accounts', 'User accounts');
    await page.waitFor('document.querySelectorAll("main tbody tr").length > 3');
    const rows = (await tableRows()).join('\n');
    assert(rows.includes('Dev Teacher One') && rows.includes('Dev Guardian One'), 'expected seeded accounts');
    await page.screenshot(join(SHOTS, '03-accounts.png'));
  });

  await step('administrator creates a staff record through the form (validated, saved, listed)', async () => {
    await goTo('#/staff', 'Staff records');
    await page.click('New staff record');
    await page.waitFor('document.querySelector("[role=dialog]")');
    await page.click('Create record');
    await page.waitFor('document.querySelector("[role=dialog] [role=alert]")?.innerText.includes("staff number")', { message: 'validation message' });
    const no = `E2E-${Date.now().toString(36).toUpperCase()}`;
    const inputs = '[role=dialog] input';
    await page.evaluate(`(() => { const i = document.querySelectorAll(${JSON.stringify(inputs)}); i[0].dataset.e2e = 'no'; i[2].dataset.e2e = 'first'; i[3].dataset.e2e = 'last'; })()`);
    await page.fill('[data-e2e=no]', no);
    await page.fill('[data-e2e=first]', 'Endto');
    await page.fill('[data-e2e=last]', 'End');
    await page.click('Create record');
    await page.waitFor(`!document.querySelector("[role=dialog]") && document.querySelector("main").innerText.includes(${JSON.stringify(no)})`, { message: 'new staff row' });
  });

  await step('audit log shows recorded changes', async () => {
    await goTo('#/audit', 'Audit log');
    await page.waitFor('document.querySelectorAll("main tbody tr").length > 0');
    assert((await tableRows()).some((r) => r.includes('Dev Administrator')), 'expected an entry by the administrator');
  });

  await step('administrator signs out', signOut);

  await step('teacher sees only their own students and no administration', async () => {
    await signIn('teacher1@dev.invalid');
    const labels = await navLabels();
    assert(labels.includes('My Students'), 'missing My Students');
    assert(!labels.includes('User Accounts') && !labels.includes('Audit Log'), `admin pages visible: ${labels}`);
    await goTo('#/students', 'My students');
    await page.waitFor('document.querySelectorAll("main tbody tr").length > 0');
    const rows = (await tableRows()).join('\n');
    assert(rows.includes('DEV-0001') && rows.includes('DEV-0003') && !rows.includes('DEV-0002'), `wrong students: ${rows}`);
  });

  await step('teacher cannot open administration pages by URL', async () => {
    await page.evaluate('window.location.hash = "#/accounts"');
    await page.waitFor('document.querySelector("main")?.innerText.includes("Page not found")');
    await signOut();
  });

  await step('guardian sees only their verified child', async () => {
    await signIn('guardian1@dev.invalid');
    await goTo('#/students', 'My children');
    await page.waitFor('document.querySelectorAll("main tbody tr").length > 0');
    const rows = await tableRows();
    assert(rows.length === 1 && rows[0].includes('DEV-0001'), `wrong children: ${rows}`);
    await signOut();
  });

  await step('student signs in with a student number and sees only their own record', async () => {
    await signIn('DEV-0001', { student: true });
    await goTo('#/students', 'My student record');
    await page.waitFor('document.querySelectorAll("main tbody tr").length > 0');
    const rows = await tableRows();
    assert(rows.length === 1 && rows[0].includes('DEV-0001'), `wrong record: ${rows}`);
    assert(!(await page.text()).includes('internal.invalid'), 'internal email visible');
  });

  await step('session survives a reload and sign-out clears it', async () => {
    await page.goto(`${APP}/#/dashboard`);
    await page.waitFor('document.querySelector("aside nav")', { message: 'restored session' });
    await signOut();
    await page.goto(`${APP}/#/dashboard`);
    await page.waitFor('document.querySelector("#signin-id")', { message: 'signed-out after reload' });
  });

  await step('shared computer: users can sign out and the next user sign in immediately', async () => {
    for (const who of ['teacher1@dev.invalid', 'guardian1@dev.invalid', 'registrar@dev.invalid']) {
      await page.waitFor('document.querySelector("#signin-id")');
      await page.fill('#signin-id', who);
      await page.fill('#signin-password', PASSWORD);
      await page.click('button[type=submit]');
      await page.waitFor('document.querySelector("aside nav")', { message: `workspace for ${who}` });
      await page.click('Sign Out');
    }
    await page.waitFor('document.querySelector("#signin-id")');
  });

  await step('mobile layout has no horizontal scrolling', async () => {
    await page.viewport(390, 844, true);
    await page.goto(`${APP}/#/`);
    await page.waitFor('document.querySelector("#signin-id")');
    assert(await page.evaluate('document.documentElement.scrollWidth <= window.innerWidth + 1'), 'sign-in overflows on mobile');
    await page.screenshot(join(SHOTS, '04-mobile-sign-in.png'));
    await signIn('admin@dev.invalid');
    await goTo('#/accounts', 'User accounts');
    assert(await page.evaluate('document.documentElement.scrollWidth <= window.innerWidth + 1'), 'accounts page overflows on mobile');
    await page.screenshot(join(SHOTS, '05-mobile-accounts.png'));
    await signOut();
  });

  await step('no uncaught errors in the browser console', async () => {
    const errs = page.consoleErrors.filter((e) => !/Failed to load resource/.test(e));
    assert(errs.length === 0, errs.slice(0, 3).join(' | '));
  });
} finally {
  await browser.close();
  server.kill();
  if (process.platform === 'win32') { try { execSync(`for /f "tokens=5" %a in ('netstat -ano ^| findstr :${PORT} ^| findstr LISTENING') do taskkill /F /PID %a`, { stdio: 'ignore', shell: 'cmd.exe' }); } catch { /* already stopped */ } }
}

console.log(`\n${passed} passed, ${failed} failed. Screenshots: ${SHOTS}`);
process.exit(failed ? 1 : 0);

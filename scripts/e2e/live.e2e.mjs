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

  // ------------------------------------------------------------ data retention
  // Setup through the real API: a former student (left 400 days ago) with a private document.
  const api = async (path, token, body, method = 'POST', headers = {}) => {
    const r = await fetch(API + path, { method, headers: { apikey: anon, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await r.text();
    try { return { status: r.status, json: JSON.parse(text) }; } catch { return { status: r.status, json: text }; }
  };
  const tokenFor = async (email) => (await (await fetch(`${API}/auth/v1/token?grant_type=password`, {
    method: 'POST', headers: { apikey: anon, 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: PASSWORD }),
  })).json()).access_token;
  const daysAgo = (n) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
  const formerNo = `E2E-RT-${Date.now().toString(36).toUpperCase()}`;
  let formerId;

  await step('setup: a former student with a private document exists', async () => {
    const reg = await tokenFor('registrar@dev.invalid');
    const created = await api('/rest/v1/students', reg, { student_no: formerNo, first_name: 'Browser', last_name: 'Retention' }, 'POST', { Prefer: 'return=representation' });
    formerId = created.json?.[0]?.id;
    const enroll = await api('/rest/v1/rpc/enroll_student', reg, { p_student_id: formerId, p_class_section_id: '77777777-0000-0000-0000-000000000001', p_enrolled_on: daysAgo(800) });
    const ended = await api('/rest/v1/rpc/end_enrollment', reg, { p_enrollment_id: enroll.json?.id, p_outcome: 'withdrawn', p_ended_on: daysAgo(400), p_reason: 'Moved' });
    const up = await fetch(`${API}/storage/v1/object/student-documents/${formerId}/record.pdf`, {
      method: 'POST', headers: { apikey: anon, Authorization: `Bearer ${reg}`, 'Content-Type': 'application/pdf' }, body: '%PDF-1.4 e2e',
    });
    assert(formerId && enroll.status === 200 && ended.status === 200 && up.status === 200, `setup failed: ${created.status}/${enroll.status}/${ended.status}/${up.status}`);
    // Release holds left by an interrupted earlier run (through the real API, with a recorded reason).
    const adminToken = await tokenFor('admin@dev.invalid');
    const holds = await api('/rest/v1/rpc/list_retention_holds', adminToken, {});
    for (const h of holds.json ?? []) {
      if (h.reason === 'Records request (e2e)') await api('/rest/v1/rpc/release_retention_hold', adminToken, { p_hold_id: h.id, p_reason: 'Cleanup of interrupted e2e run' });
    }
  });

  await step('retention screen shows unconfigured categories and refuses a period without a basis', async () => {
    await goTo('#/retention', 'Data retention');
    await page.waitFor('document.querySelector("main")?.innerText.includes("Not configured")', { message: 'policies table' });
    assert((await page.text('main')).includes('personal-data categories have no retention period'), 'missing go-live warning');
    await page.evaluate('[...document.querySelectorAll("main tbody tr")].find((r) => r.innerText.startsWith("Former students")).querySelector("button").click()');
    await page.waitFor('document.querySelector("[role=dialog]")');
    await page.fill('[role=dialog] input', '12');
    await page.click('Save');
    await page.waitFor('document.querySelector("[role=dialog] [role=alert]")?.innerText.includes("basis")', { message: 'basis required message' });
    await page.fill('[role=dialog] textarea', 'E2E test only (local synthetic data)');
    await page.click('Save');
    await page.waitFor('!document.querySelector("[role=dialog]") && [...document.querySelectorAll("main tbody tr")].find((r) => r.innerText.startsWith("Former students"))?.innerText.includes("12 months")',
      { message: 'saved policy' });
    await page.screenshot(join(SHOTS, '06-retention.png'));
  });

  const formerRow = '[...document.querySelectorAll("main tbody tr")].find((r) => r.innerText.startsWith("Former students"))';
  const dueAndHeld = async () => {
    const cell = await page.evaluate(`${formerRow}.children[3].innerText`);
    return { due: parseInt(cell, 10), held: Number(cell.match(/(\d+) on hold/)?.[1] ?? 0) };
  };

  await step('administrator places and releases a legal hold by student number, with reasons recorded', async () => {
    const before = await dueAndHeld();
    await page.fill('main form input', formerNo.toLowerCase());
    await page.evaluate('document.querySelectorAll("main form input")[1].dataset.e2e = "reason"');
    await page.fill('[data-e2e=reason]', 'Records request (e2e)');
    await page.click('Place hold');
    await page.waitFor(`document.querySelector("main")?.innerText.includes(${JSON.stringify(`(${formerNo})`)}) && document.querySelector("main").innerText.includes("Legal hold placed")`, { message: 'hold listed' });
    await page.waitFor(`(() => { const c = ${formerRow}.children[3].innerText; return parseInt(c, 10) === ${before.due - 1} && c.includes("${before.held + 1} on hold"); })()`,
      { message: `held record excluded (before: ${JSON.stringify(before)})` });
    await page.click('Release');
    await page.waitFor('document.querySelector("[role=dialog] textarea")');
    await page.fill('[role=dialog] textarea', 'Request closed (e2e)');
    await page.click('Release hold');
    await page.waitFor(`!document.querySelector("main")?.innerText.includes(${JSON.stringify(`(${formerNo})`)})`, { message: 'hold released' });
    await page.click('History');
    await page.waitFor('document.querySelector("main")?.innerText.includes("Request closed (e2e)")', { message: 'release reason in history' });
  });

  await step('administrator runs retention after confirming the previewed count; files are removed', async () => {
    await goTo('#/dashboard', 'Administration');
    await goTo('#/retention', 'Data retention');
    await page.waitFor('[...document.querySelectorAll("main tbody tr")].find((r) => r.innerText.startsWith("Former students"))?.querySelectorAll("button")[1]?.disabled === false', { message: 'run enabled' });
    const due = Number(await page.evaluate('[...document.querySelectorAll("main tbody tr")].find((r) => r.innerText.startsWith("Former students")).children[3].innerText.split("\\n")[0]'));
    await page.evaluate('[...document.querySelectorAll("main tbody tr")].find((r) => r.innerText.startsWith("Former students")).querySelectorAll("button")[1].click()');
    await page.waitFor('document.querySelector("[role=dialog] input")');
    const runButton = 'document.querySelector("[role=dialog] .btn-danger")';
    await page.fill('[role=dialog] input', String(due + 1));
    assert(await page.evaluate(`${runButton}.disabled`), 'run must stay disabled until the exact count is typed');
    await page.fill('[role=dialog] input', String(due));
    await page.click('[role=dialog] .btn-danger');
    await page.waitFor('document.querySelector("[role=dialog]")?.innerText.includes("processed")', { message: 'run result', timeout: 30000 });
    const text = await page.text('[role=dialog]');
    assert(text.includes(`${due} record`) && /[1-9]\d* files? removed/.test(text), `unexpected result: ${text}`);
    await page.click('Close');
    await page.waitFor('document.querySelector("main")?.innerText.includes("Completed")', { message: 'run history' });
    const svc = execSync('supabase status -o env', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).match(/^SERVICE_ROLE_KEY="([^"]+)"/m)?.[1];
    const left = await api(`/storage/v1/object/list/student-documents`, svc, { prefix: formerId });
    assert(Array.isArray(left.json) && left.json.length === 0, `files remain: ${JSON.stringify(left.json)}`);
  });

  await step('cleanup: the test policy is cleared through the screen', async () => {
    await page.evaluate('[...document.querySelectorAll("main tbody tr")].find((r) => r.innerText.startsWith("Former students")).querySelector("button").click()');
    await page.waitFor('document.querySelector("[role=dialog] input")');
    await page.fill('[role=dialog] input', '');
    await page.click('Save');
    await page.waitFor('!document.querySelector("[role=dialog]") && [...document.querySelectorAll("main tbody tr")].find((r) => r.innerText.startsWith("Former students"))?.innerText.includes("Not configured")', { message: 'cleared' });
  });

  // ------------------------------------------------------------ academic structure
  const subjectCode = `E2E${Date.now().toString(36).toUpperCase().slice(-5)}`;
  const teacherSeesDev2 = async () => {
    const t = await tokenFor('teacher1@dev.invalid');
    const r = await api('/rest/v1/students?select=student_no', t, undefined, 'GET');
    return Array.isArray(r.json) && r.json.some((s) => s.student_no === 'DEV-0002');
  };

  await step('administrator adds a subject (validated) through the structure screen', async () => {
    await goTo('#/academic-structure', 'Grade levels, subjects and rooms');
    await page.click('Subjects');
    await page.waitFor('document.querySelector("main")?.innerText.includes("New subject")');
    await page.click('New subject');
    await page.waitFor('document.querySelector("[role=dialog] input")');
    await page.click('Save');
    await page.waitFor('document.querySelector("[role=dialog] [role=alert]")?.innerText.includes("code")', { message: 'validation' });
    await page.evaluate('document.querySelectorAll("[role=dialog] input").forEach((el, i) => { el.dataset.e2e = "f" + i; })');
    await page.fill('[data-e2e=f0]', subjectCode);
    await page.fill('[data-e2e=f1]', `E2E Subject ${subjectCode}`);
    await page.click('Save');
    await page.waitFor(`!document.querySelector("[role=dialog]") && document.querySelector("main").innerText.includes(${JSON.stringify(subjectCode)})`, { message: 'subject listed' });
  });

  await step('a grade level in use cannot be deleted (clear message, nothing removed)', async () => {
    await page.click('Grade levels');
    await page.waitFor('document.querySelector("main")?.innerText.includes("Grade 1")');
    await page.click('button[aria-label="Delete Grade 1"]');
    await page.waitFor('document.querySelector("main [role=alert]")?.innerText.includes("Mark it inactive")', { message: 'in-use message' });
    assert((await page.text('main')).includes('Grade 1'), 'grade level must remain');
  });

  await step('administrator assigns a teacher; the database then lets that teacher see the class', async () => {
    assert(!(await teacherSeesDev2()), 'precondition: teacher 1 does not teach section B');
    await goTo('#/teaching-assignments', 'Teaching assignments');
    await page.waitFor('document.querySelectorAll("main tbody tr").length > 0', { message: 'assignments listed' });
    await page.click('Assign teacher');
    await page.waitFor('document.querySelectorAll("[role=dialog] select").length === 4', { message: 'assign dialog' });
    await page.evaluate(`(() => {
      const [section, subject, teacher] = document.querySelectorAll('[role=dialog] select');
      section.dataset.e2e = 'sec'; subject.dataset.e2e = 'sub'; teacher.dataset.e2e = 'tea';
      return true; })()`);
    const pick = (sel, text) => page.evaluate(`(() => { const s = document.querySelector('${sel}'); const o = [...s.options].find((x) => x.text.includes(${JSON.stringify(text)})); return o ? o.value : ''; })()`);
    await page.fill('[data-e2e=sec]', await pick('[data-e2e=sec]', 'Grade 1 B'));
    await page.fill('[data-e2e=sub]', await pick('[data-e2e=sub]', subjectCode));
    await page.fill('[data-e2e=tea]', await pick('[data-e2e=tea]', 'Teacher One'));
    await page.click('Assign');
    await page.waitFor(`!document.querySelector("[role=dialog]") && document.querySelector("main").innerText.includes(${JSON.stringify(`E2E Subject ${subjectCode}`)})`, { message: 'assignment listed' });
    assert(await teacherSeesDev2(), 'teacher 1 should now see DEV-0002 (section B)');
  });

  await step('removing the assignment takes the access away again', async () => {
    await page.click(`button[aria-label="Remove Dev from E2E Subject ${subjectCode}"]`);
    await page.waitFor(`!document.querySelector("main").innerText.includes(${JSON.stringify(`E2E Subject ${subjectCode}`)})`, { message: 'assignment removed' });
    assert(!(await teacherSeesDev2()), 'teacher 1 must no longer see DEV-0002');
  });

  await step('classes and sections lists the active year\'s sections', async () => {
    await goTo('#/class-sections', 'Classes and sections');
    await page.waitFor('document.querySelector("main")?.innerText.includes("Grade 1 A") && document.querySelector("main").innerText.includes("Grade 1 B")', { message: 'sections' });
    await page.screenshot(join(SHOTS, '07-sections.png'));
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

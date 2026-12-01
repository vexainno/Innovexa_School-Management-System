// End-to-end checks of builds WITHOUT a backend:
//  - a local/demo build runs the labelled browser-only sample school, and the
//    existing role workspaces still open (regression check);
//  - a production build without a backend refuses to run (never shows sample data).
//
//   node scripts/e2e/demo.e2e.mjs
import { execSync, spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launch } from './browser.mjs';

let PORT = 4180;
let APP = `http://127.0.0.1:${PORT}`;
let passed = 0;
let failed = 0;
const assert = (c, m) => { if (!c) throw new Error(m); };

function build(outDir, env) {
  const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('VITE_')));
  execSync(`npx vite build --outDir "${outDir}" --emptyOutDir`, { stdio: 'ignore', env: { ...clean, ...env } });
}
async function serve(outDir) {
  const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--outDir', outDir, '--port', String(PORT), '--strictPort', '--host', '127.0.0.1'], { stdio: 'ignore' });
  for (let i = 0; i < 100; i++) { try { await fetch(APP); break; } catch { await new Promise((r) => setTimeout(r, 200)); } }
  return server;
}

const browser = await launch({ port: 9334 });
const page = await browser.newPage();
async function step(name, fn) {
  try { await fn(); passed++; console.log(`ok   ${name}`); }
  catch (err) { failed++; console.log(`FAIL ${name} — ${err.message}`); }
}

try {
  const demoOut = join(tmpdir(), 'innosys-e2e-demo');
  build(demoOut, { VITE_APP_ENV: 'demo' });
  let server = await serve(demoOut);

  await step('demo build is labelled as demonstration data', async () => {
    await page.goto(`${APP}/#/`);
    await page.waitFor('document.querySelector("#signin-id")');
    assert((await page.text()).includes('Demonstration mode'), 'demo label missing');
    assert(!(await page.text()).includes('Students\n'), 'student-number tab should not appear without a backend');
  });

  for (const [email, page1, text] of [
    ['principal@innosys.edu', '#/student-management', 'Student'],
    ['teacher@innosys.edu', '#/attendance', 'ttendance'],
    ['finance@innosys.edu', '#/record-payments', 'ayment'],
    ['parent@innosys.edu', '#/children', 'hildren'],
    ['student@innosys.edu', '#/timetable', 'imetable'],
  ]) {
    await step(`demo workspace opens for ${email}`, async () => {
      await page.goto(`${APP}/#/`);
      await page.waitFor('document.querySelector("#signin-id")');
      await page.fill('#signin-id', email);
      await page.fill('#signin-password', 'test1234');
      await page.click('button[type=submit]');
      await page.waitFor('document.querySelector("aside nav")', { message: 'workspace' });
      assert((await page.text()).includes('Demonstration mode'), 'demo banner missing in workspace');
      await page.evaluate(`window.location.hash = ${JSON.stringify(page1)}`);
      await page.waitFor(`document.querySelector("main")?.innerText.includes(${JSON.stringify(text)})`, { message: page1 });
      assert(!(await page.text()).includes('Something went wrong'), 'page crashed');
      await page.click('Sign Out');
      await page.waitFor('document.querySelector("#signin-id")');
    });
  }

  await step('the removed multi-school admin account no longer exists', async () => {
    await page.fill('#signin-id', 'admin@innosys.edu');
    await page.fill('#signin-password', 'test1234');
    await page.click('button[type=submit]');
    await page.waitFor('document.querySelector("[role=alert]")');
  });

  await step('no uncaught errors in demo mode', async () => {
    const errs = page.consoleErrors.filter((e) => !/Failed to load resource/.test(e));
    assert(errs.length === 0, errs.slice(0, 3).join(' | '));
  });
  server.kill();

  const prodOut = join(tmpdir(), 'innosys-e2e-prod');
  build(prodOut, { VITE_APP_ENV: 'production' });
  PORT = 4181; APP = `http://127.0.0.1:${PORT}`; // fresh port: never test against the previous server
  server = await serve(prodOut);
  await step('a production build without a backend refuses to run', async () => {
    await page.goto(`${APP}/#/`);
    await page.waitFor('document.body.innerText.includes("not configured")', { message: 'configuration error screen' });
    assert(!(await page.evaluate('!!document.querySelector("#signin-id")')), 'sign-in must not be offered');
  });
  server.kill();
} finally {
  await browser.close();
}
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

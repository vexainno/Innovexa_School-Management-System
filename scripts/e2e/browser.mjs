// Minimal Chrome DevTools Protocol driver for end-to-end tests.
// Uses the locally installed Chrome/Edge and Node's built-in WebSocket,
// so the tests need no browser download (Playwright can replace this
// later without changing the scenarios' intent).
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CANDIDATES = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].filter(Boolean);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function launch({ port = 9333 } = {}) {
  const exe = CANDIDATES.find((p) => existsSync(p));
  if (!exe) throw new Error('No Chrome/Edge found; set CHROME_PATH');
  const profile = mkdtempSync(join(tmpdir(), 'innosys-e2e-'));
  const proc = spawn(exe, [
    '--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`,
    '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--window-size=1366,900',
  ], { stdio: 'ignore' });

  let wsUrl;
  for (let i = 0; i < 100 && !wsUrl; i++) {
    try { wsUrl = (await (await fetch(`http://127.0.0.1:${port}/json/version`)).json()).webSocketDebuggerUrl; } catch { await sleep(100); }
  }
  if (!wsUrl) throw new Error('Browser did not start');

  const ws = new WebSocket(wsUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let id = 0;
  const pending = new Map();
  const listeners = new Set();
  ws.onmessage = (e) => {
    const msg = JSON.parse(e.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result);
    } else listeners.forEach((l) => l(msg));
  };
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    const mid = ++id;
    pending.set(mid, { resolve, reject });
    ws.send(JSON.stringify({ id: mid, method, params, sessionId }));
  });

  async function newPage() {
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    const call = (method, params) => send(method, params, sessionId);
    const consoleErrors = [];
    const failedRequests = [];
    const requestUrls = new Map();
    listeners.add((m) => {
      if (m.sessionId !== sessionId) return;
      if (m.method === 'Runtime.exceptionThrown') consoleErrors.push(m.params.exceptionDetails?.exception?.description ?? 'exception');
      if (m.method === 'Network.requestWillBeSent') requestUrls.set(m.params.requestId, `${m.params.request.method} ${m.params.request.url}`);
      if (m.method === 'Network.responseReceived' && m.params.response.status >= 400) failedRequests.push(`${m.params.response.status} ${requestUrls.get(m.params.requestId) ?? m.params.response.url}`);
      if (m.method === 'Network.loadingFailed' && !m.params.canceled) failedRequests.push(`FAILED (${m.params.errorText}) ${requestUrls.get(m.params.requestId) ?? ''}`);
      if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') consoleErrors.push(m.params.args.map((a) => a.value ?? a.description).join(' '));
    });
    await call('Page.enable');
    await call('Runtime.enable');
    await call('Network.enable');

    const evaluate = async (expression) => {
      const r = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error(`evaluate failed: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`);
      return r.result.value;
    };

    const page = {
      consoleErrors,
      failedRequests,
      evaluate,
      async goto(url) { await call('Page.navigate', { url }); await page.waitFor('document.readyState !== "loading"'); },
      async waitFor(expression, { timeout = 15000, message } = {}) {
        const end = Date.now() + timeout;
        let last;
        while (Date.now() < end) {
          try { last = await evaluate(`(() => { try { return !!(${expression}); } catch { return false; } })()`); if (last) return; } catch { /* navigating */ }
          await sleep(100);
        }
        throw new Error(`Timed out waiting for: ${message ?? expression}`);
      },
      /** Visible text of the page (or of the first element matching selector). */
      text: (selector = 'body') => evaluate(`document.querySelector(${JSON.stringify(selector)})?.innerText ?? ''`),
      /** Sets a React-controlled input's value and fires the events React listens to. */
      async fill(selector, value) {
        const ok = await evaluate(`(() => {
          const el = document.querySelector(${JSON.stringify(selector)});
          if (!el) return false;
          const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
          Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(value)});
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
          return true;
        })()`);
        if (!ok) throw new Error(`No element for ${selector}`);
      },
      /** Clicks the first button/link whose visible text matches (exact, trimmed) or a CSS selector. */
      async click(target) {
        const ok = await evaluate(`(() => {
          const t = ${JSON.stringify(target)};
          let el = null;
          try { el = document.querySelector(t); } catch { /* not a selector */ }
          if (!el) el = [...document.querySelectorAll('button, a, [role=tab], [role=option]')].find((b) => b.innerText.trim() === t && !b.disabled);
          if (!el) return false;
          el.click();
          return true;
        })()`);
        if (!ok) throw new Error(`Nothing clickable for "${target}"`);
      },
      async viewport(width, height, mobile = false) {
        await call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
      },
      async screenshot(path) {
        const { data } = await call('Page.captureScreenshot', { format: 'png' });
        writeFileSync(path, Buffer.from(data, 'base64'));
      },
      dialogs: { accept: true },
    };
    // window.confirm() → accept by default.
    listeners.add((m) => {
      if (m.sessionId === sessionId && m.method === 'Page.javascriptDialogOpening') {
        void call('Page.handleJavaScriptDialog', { accept: page.dialogs.accept });
      }
    });
    return page;
  }

  async function close() {
    try { await send('Browser.close'); } catch { /* already closed */ }
    ws.close();
    proc.kill();
    await sleep(300);
    try { rmSync(profile, { recursive: true, force: true }); } catch { /* locked on Windows; temp dir */ }
  }

  return { newPage, close };
}

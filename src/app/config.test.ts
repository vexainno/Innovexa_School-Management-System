import { test } from 'node:test';
import assert from 'node:assert/strict';
import { looksLikeSecretKey, projectRefOf, resolveConfig } from './config.ts';

const jwt = (payload: object) => `x.${btoa(JSON.stringify(payload)).replace(/=+$/, '')}.y`;

test('no backend on a local build runs the labelled demo', () => {
  const c = resolveConfig({});
  assert.equal(c.mode, 'demo');
  assert.equal(c.env, 'local');
  assert.equal(c.problem, null);
});

test('a production build without a backend is blocked, never demo data', () => {
  for (const env of [{ PROD: true }, { VITE_APP_ENV: 'production' }, { VITE_APP_ENV: 'staging' }]) {
    const c = resolveConfig(env);
    assert.ok(c.problem, `expected a problem for ${JSON.stringify(env)}`);
  }
});

test('a configured backend runs live', () => {
  const ref = 'prodprodprodprodprod';
  const c = resolveConfig(
    { VITE_SUPABASE_URL: `https://${ref}.supabase.co`, VITE_SUPABASE_ANON_KEY: jwt({ role: 'anon' }), VITE_APP_ENV: 'production' },
    { staging: { ref: null }, protected: [{ ref, role: 'production' }] },
  );
  assert.equal(c.mode, 'live');
  assert.equal(c.problem, null);
});

test('half-configured, invalid or insecure backends are refused', () => {
  assert.ok(resolveConfig({ VITE_SUPABASE_URL: 'https://abc.supabase.co' }).problem);
  assert.ok(resolveConfig({ VITE_SUPABASE_ANON_KEY: 'k' }).problem);
  assert.ok(resolveConfig({ VITE_SUPABASE_URL: 'not a url', VITE_SUPABASE_ANON_KEY: 'k' }).problem);
  assert.ok(resolveConfig({ VITE_SUPABASE_URL: 'http://abc.example', VITE_SUPABASE_ANON_KEY: 'k', VITE_APP_ENV: 'production' }).problem);
  assert.equal(resolveConfig({ VITE_SUPABASE_URL: 'http://127.0.0.1:54321', VITE_SUPABASE_ANON_KEY: 'k' }).problem, null);
});

test('secret keys in the browser build are refused', () => {
  assert.equal(looksLikeSecretKey('sb_secret_abc123'), true);
  assert.equal(looksLikeSecretKey(jwt({ role: 'service_role' })), true);
  assert.equal(looksLikeSecretKey(jwt({ role: 'anon' })), false);
  assert.equal(looksLikeSecretKey('sb_publishable_abc'), false);
  assert.ok(resolveConfig({ VITE_SUPABASE_URL: 'https://a.supabase.co', VITE_SUPABASE_ANON_KEY: 'sb_secret_x' }).problem);
});

const PROD = 'dbrekedwehjqbikfbhhy';
const STAGING = 'abcdefghijklmnopqrst';
const registry = { staging: { ref: STAGING }, protected: [{ ref: PROD, role: 'production' }] };
const live = (url: string, env: string) => resolveConfig({ VITE_SUPABASE_URL: url, VITE_SUPABASE_ANON_KEY: jwt({ role: 'anon' }), VITE_APP_ENV: env }, registry);

test('project refs are read from hosted Supabase URLs only', () => {
  assert.equal(projectRefOf(`https://${PROD}.supabase.co`), PROD);
  assert.equal(projectRefOf('http://127.0.0.1:54321'), null);
  assert.equal(projectRefOf('https://example.org'), null);
});

test('development, staging and demo builds can never point at production', () => {
  for (const env of ['local', 'staging', 'demo']) {
    assert.match(live(`https://${PROD}.supabase.co`, env).problem ?? '', /protected production project/, env);
  }
});

test('a production build may only use a registered production project', () => {
  assert.equal(live(`https://${PROD}.supabase.co`, 'production').problem, null);
  assert.ok(live(`https://${STAGING}.supabase.co`, 'production').problem);
  assert.ok(live('https://zzzzzzzzzzzzzzzzzzzz.supabase.co', 'production').problem);
});

test('a staging build must use the registered staging project', () => {
  assert.equal(live(`https://${STAGING}.supabase.co`, 'staging').problem, null);
  assert.ok(live('https://zzzzzzzzzzzzzzzzzzzz.supabase.co', 'staging').problem);
  assert.ok(resolveConfig({ VITE_SUPABASE_URL: `https://${STAGING}.supabase.co`, VITE_SUPABASE_ANON_KEY: jwt({ role: 'anon' }), VITE_APP_ENV: 'staging' }).problem,
    'without a registered staging project, staging builds are refused');
});

test('local builds may use the local stack or the staging project', () => {
  assert.equal(live('http://127.0.0.1:54321', 'local').problem, null);
  assert.equal(live(`https://${STAGING}.supabase.co`, 'local').problem, null);
});

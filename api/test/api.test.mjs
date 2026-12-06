import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { PGlite } from '@electric-sql/pglite';
import { createApp } from '../lib/app.mjs';
import { createStore, pgliteAdapter } from '../lib/store.mjs';
import { sanitizeSnapshot, cleanText } from '../lib/sanitize.mjs';
import { loadConfig } from '../lib/config.mjs';

// Made-up fixtures only. No real tracker rows.
const ORIGIN = 'https://ragi.example.test';
let server; let base; let db; let store; let clock = Date.parse('2026-12-06T10:00:00Z');

const app = (i, extra = {}) => ({ company: `Test Co ${i}`, role: `Role ${i}`, location: 'Remote', board: 'Board', applied: '2026-11-0' + ((i % 9) + 1), updated: '2026-11-10', status: 'applied', ...extra });
const snapshot = (n = 10, extra = {}) => ({ version: 1, applications: Array.from({ length: n }, (_, i) => app(i)), events: [{ date: '2026-11-10', company: 'Test Co 1', role: 'Role 1', type: 'rejected', text: 'Rejection email' }], ...extra });

before(async () => {
  db = await PGlite.create();
  store = createStore(pgliteAdapter(db));
  await store.migrate();
  const cfg = { allowedOrigin: ORIGIN, trustProxy: false, requireHttps: false };
  server = createServer(createApp({ store, cfg, now: () => clock }));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { server.close(); await db.close(); });

const get = (path = '/v1/jobs', headers = {}) => fetch(base + path, { headers });

test('health is public and carries no data', async () => {
  const res = await get('/health');
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true });
});

test('GET /v1/jobs is public and returns the snapshot, including when the origin is the allowed site', async () => {
  await store.sync(sanitizeSnapshot(snapshot()));
  const anon = await get();
  assert.equal(anon.status, 200);
  const body = await anon.json();
  assert.equal(body.version, 1);
  assert.equal(body.applications.length, 10);
  const ok = await get('/v1/jobs', { origin: ORIGIN });
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get('access-control-allow-origin'), ORIGIN);
  assert.equal(ok.headers.get('cache-control'), 'no-store');
});

test('CORS: a foreign origin is refused; preflight from the site is allowed; there is no write endpoint', async () => {
  const evil = await get('/v1/jobs', { origin: 'https://evil.example' });
  assert.equal(evil.status, 403);
  assert.equal(evil.headers.get('access-control-allow-origin'), null);
  const pre = await fetch(base + '/v1/jobs', { method: 'OPTIONS', headers: { origin: ORIGIN } });
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get('access-control-allow-origin'), ORIGIN);
  const preBad = await fetch(base + '/v1/jobs', { method: 'OPTIONS', headers: { origin: 'https://evil.example' } });
  assert.equal(preBad.status, 403);
  const sync = await fetch(base + '/v1/sync', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  assert.equal(sync.status, 404);
});

test('sync is idempotent and text is sanitized', async () => {
  const first = snapshot(10);
  first.applications[0] = { ...first.applications[0], gmail_link: 'https://mail.google.com/x', account: 'me@example.com', next_action: 'salary 10000 PLN', notes: 'x', role: 'Role 0 contact jane@corp.example' };
  first.events.push({ date: '2026-11-11', company: 'Test Co 0', role: 'Role 0', type: 'interview', text: 'Call jane.doe@corp.example at +48 600 100 200, see https://cal.example/x, salary 12 000 PLN gross' });
  await store.sync(sanitizeSnapshot({ version: 1, applications: [], events: [], force: true }));
  const one = await store.sync(sanitizeSnapshot(first));
  assert.equal(one.applications.inserted, 10);
  const two = await store.sync(sanitizeSnapshot(first));
  assert.deepEqual(two.applications, { inserted: 0, updated: 0, deleted: 0, unchanged: 10 });
  assert.equal(two.events.inserted, 0);
  const text = JSON.stringify(await store.read());
  for (const bad of ['@', 'mail.google', 'https://', '600 100 200', 'PLN', '12 000', 'gmail_link', 'next_action', 'account', 'notes']) {
    assert.ok(!text.includes(bad), `stored ${bad}`);
  }
  assert.equal(cleanText('a jane@x.test b', 100), 'a b');
});

test('a sync that would drop more than a quarter of the rows is refused unless force is set', async () => {
  await store.sync(sanitizeSnapshot(snapshot(10)));
  await assert.rejects(() => store.sync(sanitizeSnapshot(snapshot(2))), (e) => e.status === 409 && /REFUSE_DELETE/.test(e.message));
  const forced = await store.sync(sanitizeSnapshot({ ...snapshot(2), force: true }));
  assert.equal(forced.applications.deleted, 8);
  assert.equal(forced.applications.inserted, 0);
});

test('methods and unknown paths are rejected; rate limits recover', async () => {
  assert.equal((await fetch(base + '/v1/jobs', { method: 'POST' })).status, 405);
  assert.equal((await get('/nope')).status, 404);
  const cfg = { allowedOrigin: ORIGIN, trustProxy: false, requireHttps: false };
  const db2 = await PGlite.create();
  const st = createStore(pgliteAdapter(db2));
  await st.migrate();
  let t = 0;
  const s2 = createServer(createApp({ store: st, cfg, now: () => t }));
  await new Promise((r) => s2.listen(0, '127.0.0.1', r));
  const u = `http://127.0.0.1:${s2.address().port}/v1/jobs`;
  const codes = [];
  for (let i = 0; i < 121; i++) codes.push((await fetch(u)).status);
  assert.ok(codes.slice(0, 120).every((c) => c === 200));
  assert.equal(codes[120], 429);
  t += 5 * 60 * 1000 + 1;
  assert.equal((await fetch(u)).status, 200);
  s2.close();
  await db2.close();
});

test('config refuses a missing or non-https origin in production; production mode refuses plain HTTP except health', async () => {
  assert.ok(loadConfig({ NODE_ENV: 'production', ALLOWED_ORIGIN: '' }).problems.length);
  assert.ok(loadConfig({ NODE_ENV: 'production', ALLOWED_ORIGIN: 'http://x.example' }).problems.some((p) => /https/.test(p)));
  assert.equal(loadConfig({ ALLOWED_ORIGIN: 'https://arnova-ragi-live.onrender.com' }).problems.length, 0);
  const cfg = { allowedOrigin: ORIGIN, trustProxy: true, requireHttps: true };
  const s2 = createServer(createApp({ store, cfg }));
  await new Promise((r) => s2.listen(0, '127.0.0.1', r));
  const u = `http://127.0.0.1:${s2.address().port}`;
  assert.equal((await fetch(u + '/v1/jobs', { headers: { 'x-forwarded-proto': 'http' } })).status, 403);
  const tls = await fetch(u + '/v1/jobs', { headers: { 'x-forwarded-proto': 'https' } });
  assert.equal(tls.status, 200);
  assert.ok(tls.headers.get('strict-transport-security'));
  const health = await fetch(u + '/health');
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), { ok: true });
  s2.close();
});

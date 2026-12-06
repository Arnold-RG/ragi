import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { hashKey, parseSpec, verifyKey } from '../lib/auth.mjs';
import { createApp } from '../lib/app.mjs';
import { createStore, pgliteAdapter } from '../lib/store.mjs';
import { sanitizeSnapshot, cleanText } from '../lib/sanitize.mjs';
import { loadConfig } from '../lib/config.mjs';

// Made-up fixtures only. Keys are random per run and never written anywhere.
const READ = randomBytes(32).toString('base64url');
const WRITE = randomBytes(32).toString('base64url');
const ORIGIN = 'https://ragi.example.test';
let server; let base; let db; let store; let clock = Date.parse('2026-12-06T10:00:00Z');

const app = (i, extra = {}) => ({ company: `Test Co ${i}`, role: `Role ${i}`, location: 'Remote', board: 'Board', applied: '2026-11-0' + ((i % 9) + 1), updated: '2026-11-10', status: 'applied', ...extra });
const snapshot = (n = 10, extra = {}) => ({ version: 1, applications: Array.from({ length: n }, (_, i) => app(i)), events: [{ date: '2026-11-10', company: 'Test Co 1', role: 'Role 1', type: 'rejected', text: 'Rejection email' }], ...extra });

before(async () => {
  db = await PGlite.create();
  store = createStore(pgliteAdapter(db));
  await store.migrate();
  const cfg = { allowedOrigin: ORIGIN, readSpec: parseSpec(await hashKey(READ)), writeSpec: parseSpec(await hashKey(WRITE)), trustProxy: false, requireHttps: false };
  server = createServer(createApp({ store, cfg, now: () => clock }));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { server.close(); await db.close(); });

const get = (headers = {}) => fetch(base + '/v1/jobs', { headers });
const sync = (body, headers = {}) => fetch(base + '/v1/sync', { method: 'POST', headers: { 'content-type': 'application/json', 'x-ragi-key': WRITE, ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) });

test('health answers without a key and without data', async () => {
  const r = await fetch(base + '/health');
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { ok: true });
});

test('sync needs the write key; the read key cannot write', async () => {
  assert.equal((await sync(snapshot(), { 'x-ragi-key': '' })).status, 401);
  assert.equal((await sync(snapshot(), { 'x-ragi-key': READ })).status, 401);
  const r = await sync(snapshot());
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.result.applications.inserted, 10);
});

test('no data without the read key; the write key cannot read', async () => {
  for (const key of [undefined, '', 'x'.repeat(40), WRITE, READ.slice(0, -1) + (READ.endsWith('A') ? 'B' : 'A')]) {
    const r = await get(key === undefined ? {} : { 'x-ragi-key': key });
    assert.equal(r.status, 401);
    const text = await r.text();
    assert.ok(!/Test Co/.test(text), 'leaked data');
  }
});

test('the read key returns the data', async () => {
  const r = await get({ 'x-ragi-key': READ, origin: ORIGIN });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('access-control-allow-origin'), ORIGIN);
  assert.equal(r.headers.get('cache-control'), 'no-store');
  const j = await r.json();
  assert.equal(j.applications.length, 10);
  assert.equal(j.events.length, 1);
  assert.ok(j.generatedAt);
});

test('CORS: only the RAGI origin, preflight allows just GET and the key header', async () => {
  const bad = await get({ 'x-ragi-key': READ, origin: 'https://evil.example' });
  assert.equal(bad.status, 403);
  assert.equal(bad.headers.get('access-control-allow-origin'), null);
  assert.ok(!/Test Co/.test(await bad.text()));
  const pre = await fetch(base + '/v1/jobs', { method: 'OPTIONS', headers: { origin: ORIGIN, 'access-control-request-method': 'GET', 'access-control-request-headers': 'x-ragi-key' } });
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get('access-control-allow-origin'), ORIGIN);
  assert.equal(pre.headers.get('access-control-allow-methods'), 'GET');
  const preBad = await fetch(base + '/v1/jobs', { method: 'OPTIONS', headers: { origin: 'https://evil.example' } });
  assert.equal(preBad.status, 403);
  assert.equal((await sync(snapshot(), { origin: ORIGIN })).status, 403, 'sync must refuse browsers');
});

test('sync is idempotent and reports real changes only', async () => {
  const again = await (await sync(snapshot())).json();
  assert.deepEqual(again.result.applications, { inserted: 0, updated: 0, deleted: 0, unchanged: 10 });
  assert.deepEqual(again.result.events, { inserted: 0, deleted: 0, unchanged: 1 });
  const s = snapshot(); s.applications[2].status = 'rejected'; s.applications[2].updated = '2026-12-01';
  const changed = await (await sync(s)).json();
  assert.equal(changed.result.applications.updated, 1);
  const third = await (await sync(s)).json();
  assert.equal(third.result.applications.updated, 0);
  const rows = (await (await get({ 'x-ragi-key': READ })).json()).applications;
  assert.equal(rows.find((a) => a.company === 'Test Co 2').status, 'rejected');
});

test('a sync that would delete most rows is refused unless forced', async () => {
  const r = await sync(snapshot(2));
  assert.equal(r.status, 409);
  assert.equal((await (await get({ 'x-ragi-key': READ })).json()).applications.length, 10);
});

test('stored data is sanitized: unknown fields, e-mails, links and pay are dropped', async () => {
  const s = snapshot();
  s.applications[0] = { ...s.applications[0], gmail_link: 'https://mail.google.com/x', account: 'me@example.com', next_action: 'salary 10000 PLN', notes: 'x', role: 'Role 0 contact jane@corp.example' };
  s.events.push({ date: '2026-11-11', company: 'Test Co 0', role: 'Role 0', type: 'interview', text: 'Call jane.doe@corp.example at +48 600 100 200, see https://cal.example/x, salary 12 000 PLN gross' });
  assert.equal((await sync(s)).status, 200);
  const text = JSON.stringify(await (await get({ 'x-ragi-key': READ })).json());
  for (const bad of ['@', 'mail.google', 'https://', '600 100 200', 'PLN', '12 000', 'gmail_link', 'next_action', 'account', 'notes']) assert.ok(!text.includes(bad), `stored ${bad}`);
  assert.equal(cleanText('Rejection email', 50), 'Rejection email');
});

test('bad input is rejected', async () => {
  assert.equal((await sync('{nope')).status, 400);
  assert.equal((await sync({ version: 2, applications: [] })).status, 422);
  assert.equal((await sync(snapshot(), { 'content-type': 'text/plain' })).status, 415);
  assert.equal((await sync('x'.repeat(3 * 1024 * 1024))).status, 413);
  assert.equal((await fetch(base + '/v1/jobs', { method: 'DELETE', headers: { 'x-ragi-key': READ } })).status, 405);
  assert.equal((await fetch(base + '/nothing')).status, 404);
  assert.deepEqual(sanitizeSnapshot(null).errors.length, 1);
});

test('repeated wrong keys are rate limited, also for the right key afterwards', async () => {
  const headers = { 'x-ragi-key': 'z'.repeat(40) };
  let last;
  for (let i = 0; i < 11; i++) last = await get(headers);
  assert.equal(last.status, 429);
  assert.ok(Number(last.headers.get('retry-after')) > 0);
  assert.equal((await get({ 'x-ragi-key': READ })).status, 429);
  clock += 16 * 60 * 1000; // window passes
  assert.equal((await get({ 'x-ragi-key': READ })).status, 200);
});

test('key hashing: salted, verifies only the right key, refuses short keys', async () => {
  const a = await hashKey(READ); const b = await hashKey(READ);
  assert.notEqual(a, b);
  assert.ok(await verifyKey(READ, parseSpec(a)));
  assert.ok(!(await verifyKey(WRITE, parseSpec(a))));
  assert.ok(!(await verifyKey(undefined, parseSpec(a))));
  await assert.rejects(hashKey('short'));
  assert.equal(parseSpec('sha256$abc'), null);
  assert.equal(parseSpec('scrypt$1024$8$1$AAAAAAAAAAAAAAAAAAAAAA==$' + Buffer.alloc(32).toString('base64')), null, 'weak cost refused');
});

test('config refuses to start without hashes, with equal keys, or with a non-https origin in production', async () => {
  const h = await hashKey(READ);
  assert.ok(loadConfig({}).problems.length >= 3);
  assert.ok(loadConfig({ RAGI_JOBS_READ_KEY_HASH: h, RAGI_JOBS_WRITE_KEY_HASH: h, ALLOWED_ORIGIN: ORIGIN }).problems.some((p) => /different/.test(p)));
  assert.ok(loadConfig({ NODE_ENV: 'production', RAGI_JOBS_READ_KEY_HASH: h, RAGI_JOBS_WRITE_KEY_HASH: await hashKey(WRITE), ALLOWED_ORIGIN: 'http://x.example' }).problems.some((p) => /https/.test(p)));
});

test('production mode refuses plain HTTP', async () => {
  const cfg = { allowedOrigin: ORIGIN, readSpec: parseSpec(await hashKey(READ)), writeSpec: parseSpec(await hashKey(WRITE)), trustProxy: true, requireHttps: true };
  const s2 = createServer(createApp({ store, cfg }));
  await new Promise((r) => s2.listen(0, '127.0.0.1', r));
  const u = `http://127.0.0.1:${s2.address().port}/v1/jobs`;
  const plain = await fetch(u, { headers: { 'x-ragi-key': READ, 'x-forwarded-proto': 'http' } });
  assert.equal(plain.status, 403);
  const tls = await fetch(u, { headers: { 'x-ragi-key': READ, 'x-forwarded-proto': 'https' } });
  assert.equal(tls.status, 200);
  assert.ok(tls.headers.get('strict-transport-security'));
  const health = await fetch(`http://127.0.0.1:${s2.address().port}/health`);
  assert.equal(health.status, 200, 'Render health checks arrive without the proxy header');
  assert.deepEqual(await health.json(), { ok: true });
  s2.close();
});

test('only a few key checks run at once; extra parallel attempts get 503, not extra scrypt work', async () => {
  const cfg = { allowedOrigin: ORIGIN, readSpec: parseSpec(await hashKey(READ)), writeSpec: parseSpec(await hashKey(WRITE)), trustProxy: true, requireHttps: false };
  const s3 = createServer(createApp({ store, cfg }));
  await new Promise((r) => s3.listen(0, '127.0.0.1', r));
  const u = `http://127.0.0.1:${s3.address().port}/v1/jobs`;
  const codes = await Promise.all(Array.from({ length: 12 }, (_, i) => fetch(u, { headers: { 'x-ragi-key': 'x'.repeat(40), 'x-forwarded-for': `10.0.0.${i}` } }).then((r) => r.status)));
  assert.ok(codes.includes(503), `expected some 503s, got ${codes}`);
  assert.ok(codes.every((c) => c === 401 || c === 503));
  s3.close();
});

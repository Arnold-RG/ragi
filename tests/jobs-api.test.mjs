import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

const mem = new Map();
globalThis.localStorage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
const api = await import('../site/js/jobs-api.js');
const KEY = 'k'.repeat(40);
beforeEach(() => mem.clear());

const fake = (status, body) => { const calls = []; const f = async (url, init) => { calls.push({ url, init }); return { status, ok: status >= 200 && status < 300, json: async () => body }; }; f.calls = calls; return f; };
const sample = { version: 1, generatedAt: '2026-12-06T10:00:00Z', lastChangeAt: '2026-12-06T09:00:00Z', applications: [{ id: 'a', company: 'Example Company A', role: 'Role', applied: '2026-11-01', status: 'rejected' }], events: [] };

test('apiBase accepts only https or a local preview address', () => {
  assert.equal(api.apiBase({ jobsApi: 'https://jobs.example.test/' }), 'https://jobs.example.test');
  assert.equal(api.apiBase({ jobsApi: 'http://127.0.0.1:8787' }), 'http://127.0.0.1:8787');
  assert.equal(api.apiBase({ jobsApi: 'http://jobs.example.test' }), '');
  assert.equal(api.apiBase({ jobsApi: 'https://u:p@jobs.example.test' }), '');
  assert.equal(api.apiBase({ jobsApi: 'javascript:alert(1)' }), '');
  assert.equal(api.apiBase({}), '');
});

test('without a key nothing is fetched', async () => {
  const f = fake(200, sample);
  const out = await api.fetchLive('https://jobs.example.test', api.getKey(), { fetchImpl: f });
  assert.equal(out.ok, false);
  assert.equal(f.calls.length, 0);
});

test('short keys are refused; a good key is kept on the device and sent only as a header', async () => {
  assert.equal(api.setKey('short'), false);
  assert.equal(api.setKey(KEY), true);
  const f = fake(200, sample);
  const out = await api.fetchLive('https://jobs.example.test', api.getKey(), { fetchImpl: f });
  assert.equal(out.ok, true);
  assert.equal(out.data.applications.length, 1);
  assert.equal(f.calls[0].url, 'https://jobs.example.test/v1/jobs');
  assert.equal(f.calls[0].init.headers['X-RAGI-Key'], KEY);
  assert.equal(f.calls[0].init.credentials, 'omit');
  assert.ok(!f.calls[0].url.includes(KEY));
  assert.equal(api.cachedLive().data.applications[0].company, 'Example Company A');
});

test('a refused key and a rate limit are reported; forget() removes key and copy', async () => {
  api.setKey(KEY);
  assert.equal((await api.fetchLive('https://jobs.example.test', KEY, { fetchImpl: fake(401, {}) })).reason, 'key');
  assert.equal((await api.fetchLive('https://jobs.example.test', KEY, { fetchImpl: fake(429, {}) })).reason, 'busy');
  assert.equal((await api.fetchLive('https://jobs.example.test', KEY, { fetchImpl: async () => { throw new Error('down'); } })).reason, 'offline');
  assert.equal((await api.fetchLive('https://jobs.example.test', KEY, { fetchImpl: fake(200, { ...sample, demo: true }) })).reason, 'bad');
  await api.fetchLive('https://jobs.example.test', KEY, { fetchImpl: fake(200, sample) });
  api.forget();
  assert.equal(api.getKey(), '');
  assert.equal(api.cachedLive(), null);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGitHub } from '../site/js/github.js';
import { LIMIT_KEY } from '../site/js/core.js';

function memStorage() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), m };
}
function res(status, body, headers = {}) {
  const h = new Map(Object.entries(headers));
  return { ok: status < 400, status, headers: { get: (k) => h.get(k.toLowerCase()) ?? null }, json: async () => body, text: async () => JSON.stringify(body) };
}

test('calls only public, unauthenticated endpoints', async () => {
  const calls = [];
  const fetchImpl = async (url, opts) => {
    calls.push({ url, opts });
    if (url.includes('/users/Arnold-RG/repos')) return res(200, [{ name: 'a', full_name: 'Arnold-RG/a', private: false, html_url: 'https://github.com/Arnold-RG/a' }], { 'x-ratelimit-remaining': '50' });
    return res(200, { items: [] });
  };
  const g = createGitHub({ fetchImpl, storage: memStorage(), now: () => 1000 });
  const out = await g.refreshList({ repos: [] }, { force: true });
  assert.equal(out.data.repos.length, 1);
  for (const c of calls) {
    assert.ok(!('Authorization' in c.opts.headers), 'no auth header');
    assert.ok(!c.url.includes('/user/repos'), 'never /user/repos');
  }
});

test('rate limit stores a block and stops further calls', async () => {
  const storage = memStorage();
  let n = 0;
  const fetchImpl = async () => { n++; return res(403, { message: 'API rate limit exceeded' }, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '5000' }); };
  const g = createGitHub({ fetchImpl, storage, now: () => 1000 });
  await assert.rejects(g.refreshList({ repos: [] }, { force: true }), (e) => e.rateLimited && e.until === 5000 * 1000);
  assert.ok(storage.getItem(LIMIT_KEY));
  await assert.rejects(g.refreshList({ repos: [] }, { force: true }), (e) => e.rateLimited);
  assert.equal(n, 1, 'second refresh used no request');
});

test('fresh cache means no network call', async () => {
  const storage = memStorage();
  let n = 0;
  const fetchImpl = async (url) => { n++; return url.includes('/repos?') ? res(200, []) : res(200, { items: [] }); };
  const g = createGitHub({ fetchImpl, storage, now: () => 1_000_000 });
  await g.refreshList({ repos: [] }, { force: true });
  const used = n;
  const again = await g.refreshList({ repos: [] });
  assert.equal(again.live, false);
  assert.equal(n, used);
});

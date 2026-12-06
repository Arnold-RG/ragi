import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { PGlite } from '@electric-sql/pglite';
import { createApp } from '../lib/app.mjs';
import { createStore, pgliteAdapter } from '../lib/store.mjs';
import { sanitizeTeam, teamSyncStatements } from '../lib/team.mjs';

// Made-up fixtures only.
const ORIGIN = 'https://ragi.example.test';
let server; let base; let db; let store;
const agents = [{ id: 'alpha', name: 'Alpha', role: 'Builder', about: 'Builds things.', focus: 'Test focus', sort: 1 }, { id: 'beta', name: 'Beta', role: 'Reviewer', sort: 2 }];
const work = (n) => Array.from({ length: n }, (_, i) => ({ agent: i % 2 ? 'beta' : 'alpha', project: 'Demo', title: `Task ${i}`, summary: 'Did a thing.', status: ['open', 'in_progress', 'review', 'blocked', 'done'][i % 5], started: '2026-12-0' + ((i % 5) + 1), updated: '2026-12-05', source: 'test' }));
const snap = (n = 10, extra = {}) => ({ version: 1, agents, work: work(n), reports: [{ agent: 'alpha', date: '2026-12-05', title: 'Daily report', summary: 'All good.' }], ...extra });

before(async () => {
  db = await PGlite.create();
  store = createStore(pgliteAdapter(db));
  await store.migrate();
  server = createServer(createApp({ store, cfg: { allowedOrigin: ORIGIN, trustProxy: false, requireHttps: false } }));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { server.close(); await db.close(); });

test('sanitizeTeam drops money, contact and private rows whole and cleans links', () => {
  const s = sanitizeTeam(snap(2, { work: [
    ...work(2),
    { agent: 'alpha', project: 'X', title: 'Agree the salary', status: 'done', started: '2026-12-01' },
    { agent: 'alpha', project: 'X', title: 'Send invoice', status: 'done', started: '2026-12-01' },
    { agent: 'alpha', project: 'X', title: 'Call recruiter', summary: 'phone them', status: 'done', started: '2026-12-01' },
    { agent: 'ghost', project: 'X', title: 'Unknown agent', status: 'done', started: '2026-12-01' },
    { agent: 'alpha', project: 'X', title: 'Ship site', summary: 'See https://x.example/page for it', status: 'weird', started: '2026-12-01' },
    { agent: 'alpha', project: 'X', title: 'Leaky', summary: 'https://x.example/?token=abc', status: 'done', started: '2026-12-01' },
  ] }));
  assert.deepEqual(s.errors, []);
  assert.equal(s.work.length, 3);
  assert.equal(s.excluded.work, 5);
  const ship = s.work.find((w) => w.title === 'Ship site');
  assert.equal(ship.status, 'open');
  assert.ok(!ship.summary.includes('http'));
  assert.deepEqual(sanitizeTeam({ version: 2, agents: [], work: [], reports: [] }).errors, ['version must be 1']);
});

test('sync is idempotent and GET /v1/team serves it read-only with the same CORS rules', async () => {
  const first = await store.syncTeam(sanitizeTeam(snap(10)));
  assert.equal(first.work.inserted, 10);
  assert.equal(first.agents.inserted, 2);
  const again = await store.syncTeam(sanitizeTeam(snap(10)));
  assert.deepEqual(again.work, { inserted: 0, updated: 0, deleted: 0, unchanged: 10 });
  assert.deepEqual(again.agents, { inserted: 0, updated: 0, deleted: 0, unchanged: 2 });
  const changed = await store.syncTeam(sanitizeTeam(snap(10, { work: work(10).map((w, i) => (i === 0 ? { ...w, status: 'done' } : w)) })));
  assert.equal(changed.work.updated, 1);

  const res = await fetch(base + '/v1/team', { headers: { origin: ORIGIN } });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('access-control-allow-origin'), ORIGIN);
  const body = await res.json();
  assert.equal(body.agents.length, 2);
  assert.equal(body.work.length, 10);
  assert.match(body.work[0].updated, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(body.reports[0].date, '2026-12-05');
  assert.ok(body.generatedAt);
  assert.equal((await fetch(base + '/v1/team', { headers: { origin: 'https://evil.example' } })).status, 403);
  assert.equal((await fetch(base + '/v1/team', { method: 'POST', headers: { origin: ORIGIN } })).status, 405);
});

test('deletion guard refuses to wipe most of the log unless forced', async () => {
  await assert.rejects(store.syncTeam(sanitizeTeam(snap(2))), (e) => e.status === 409);
  const body = await (await fetch(base + '/v1/team')).json();
  assert.equal(body.work.length, 10);
  const forced = await store.syncTeam(sanitizeTeam(snap(2, { force: true })));
  assert.equal(forced.work.deleted, 8);
  await assert.rejects(store.syncTeam(sanitizeTeam(snap(2, { agents: [] }))), (e) => e.status === 409);
});

test('generated SQL carries no BEGIN/COMMIT and ends with the result select', () => {
  const st = teamSyncStatements(sanitizeTeam(snap(3)));
  assert.ok(!st.some((s) => /^\s*(BEGIN|COMMIT)\b/i.test(s)));
  assert.match(st.at(-1), /^SELECT tbl/);
});

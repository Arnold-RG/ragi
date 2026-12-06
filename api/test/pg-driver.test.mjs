// The production driver (pg) through a local socket, in a UTC+ zone, so date handling is checked the way Neon runs.
process.env.TZ = 'Europe/Warsaw';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { createStore, pgAdapter } from '../lib/store.mjs';

test('pg driver: dates come back unchanged and a repeat sync changes nothing', async () => {
  const db = await PGlite.create();
  const port = 54000 + Math.floor(Math.random() * 900);
  const sock = new PGLiteSocketServer({ db, port, host: '127.0.0.1' });
  await sock.start();
  const pool = new pg.Pool({ connectionString: `postgresql://postgres:postgres@127.0.0.1:${port}/postgres`, max: 1 });
  try {
    const store = createStore(pgAdapter(pool));
    await store.migrate();
    const snap = { applications: [{ company: 'Test Co', role: 'Role', location: '', board: '', applied: '2026-11-01', updated: '2026-11-30', status: 'rejected', stage: '', verified: '' }], events: [{ date: '2026-11-30', company: 'Test Co', role: 'Role', type: 'rejected', text: '', source: 'tracker' }] };
    const one = await store.sync(snap);
    assert.equal(one.applications.inserted, 1);
    const two = await store.sync(snap);
    assert.deepEqual(two.applications, { inserted: 0, updated: 0, deleted: 0, unchanged: 1 });
    assert.deepEqual(two.events, { inserted: 0, deleted: 0, unchanged: 1 });
    const r = await store.read();
    assert.equal(r.applications[0].applied, '2026-11-01');
    assert.equal(r.applications[0].updated, '2026-11-30');
    assert.equal(r.events[0].date, '2026-11-30');
  } finally { await pool.end(); await sock.stop(); await db.close(); }
});

// Postgres storage. Works with `pg` (Neon in production) and with PGlite (tests, local preview).
import { formatResult, syncStatements } from './sync-sql.mjs';
import { APP_COLS, DATE_COLS, EV_COLS, SCHEMA } from './schema.mjs';
import { TEAM_SCHEMA, readTeam, syncTeam } from './team.mjs';
export { appKey, eventKey, APP_COLS, EV_COLS, SCHEMA, SCHEMA_STATEMENTS } from './schema.mjs';

const sel = (cols) => cols.map((c) => (DATE_COLS.has(c) ? `to_char(${c}, 'YYYY-MM-DD') AS ${c}` : c)).join(', ');
const iso = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : d ? String(d).slice(0, 10) : null);

/** db adapter: { query(sql, params) -> {rows}, tx(fn) } */
export function pgAdapter(pool) {
  return {
    query: (sql, params) => pool.query(sql, params),
    async tx(fn) {
      const c = await pool.connect();
      try { await c.query('BEGIN'); const r = await fn({ query: (s, p) => c.query(s, p) }); await c.query('COMMIT'); return r; }
      catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; } finally { c.release(); }
    },
    exec: async (sql) => { for (const s of sql.split(';').map((x) => x.trim()).filter(Boolean)) await pool.query(s); },
    end: () => pool.end(),
  };
}
export function pgliteAdapter(db) {
  return {
    query: (sql, params) => db.query(sql, params),
    tx: (fn) => db.transaction((t) => fn({ query: (s, p) => t.query(s, p) })),
    exec: (sql) => db.exec(sql),
    end: () => db.close(),
  };
}

export function createStore(db) {
  return {
    migrate: () => db.exec(SCHEMA + TEAM_SCHEMA),
    readTeam: () => readTeam(db),
    syncTeam: (snap, now) => syncTeam(db, snap, now),
    async read() {
      const apps = (await db.query(`SELECT ${sel(APP_COLS)} FROM jobs_applications ORDER BY applied DESC NULLS LAST, company`)).rows;
      const events = (await db.query(`SELECT ${sel(EV_COLS)} FROM jobs_events ORDER BY date DESC, company`)).rows;
      const meta = Object.fromEntries((await db.query('SELECT k, v FROM jobs_meta')).rows.map((r) => [r.k, r.v]));
      return {
        version: 1, generatedAt: meta.last_sync_at || null, lastChangeAt: meta.last_change_at || null,
        applications: apps.map((a, i) => ({ id: String(i + 1), ...a, applied: iso(a.applied) || '', updated: iso(a.updated) || '' })),
        events: events.map((e) => ({ ...e, date: iso(e.date) })),
      };
    },
    /** Full snapshot sync: the tracker is the source of truth. Same input twice changes nothing. */
    async sync({ applications, events, force = false }, now = new Date()) {
      try {
        return await db.tx(async (q) => {
          let last;
          for (const s of syncStatements({ applications, events, force }, now)) {
            last = await q.query(s);
          }
          return formatResult(last.rows[0]);
        });
      } catch (e) {
        const m = String(e?.message || e);
        if (m.includes('REFUSE_DELETE')) {
          const err = new Error(m);
          err.status = 409;
          throw err;
        }
        throw e;
      }
    },
  };
}

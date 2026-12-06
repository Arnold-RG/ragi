// Postgres storage. Works with `pg` (Neon in production) and with PGlite (tests, local preview).
import { createHash } from 'node:crypto';

const sha = (s) => createHash('sha256').update(s).digest('hex').slice(0, 32);
export const appKey = (a) => sha(['a', a.company.toLowerCase(), a.role.toLowerCase(), a.applied || ''].join('|'));
export const eventKey = (e) => sha(['e', e.company.toLowerCase(), e.role.toLowerCase(), e.date, e.type, e.text].join('|'));

const SCHEMA = `
CREATE TABLE IF NOT EXISTS jobs_applications (
  key text PRIMARY KEY, company text NOT NULL, role text NOT NULL DEFAULT '', location text NOT NULL DEFAULT '',
  board text NOT NULL DEFAULT '', applied date, updated date, status text NOT NULL, stage text NOT NULL DEFAULT '',
  verified text NOT NULL DEFAULT '', changed_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS jobs_events (
  key text PRIMARY KEY, company text NOT NULL, role text NOT NULL DEFAULT '', date date NOT NULL, type text NOT NULL,
  text text NOT NULL DEFAULT '', source text NOT NULL DEFAULT 'tracker', changed_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS jobs_meta (k text PRIMARY KEY, v text NOT NULL);
`;
const APP_COLS = ['company', 'role', 'location', 'board', 'applied', 'updated', 'status', 'stage', 'verified'];
const EV_COLS = ['company', 'role', 'date', 'type', 'text', 'source'];
// Dates are read back as text so no driver turns them into local-midnight Date objects (which can shift a day).
const DATE_COLS = new Set(['applied', 'updated', 'date']);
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
    migrate: () => db.exec(SCHEMA),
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
      return db.tx(async (q) => {
        const out = { applications: { inserted: 0, updated: 0, deleted: 0, unchanged: 0 }, events: { inserted: 0, deleted: 0, unchanged: 0 } };
        const existing = new Map((await q.query(`SELECT key, ${sel(APP_COLS)} FROM jobs_applications`)).rows.map((r) => [r.key, r]));
        const incoming = new Map();
        for (const a of applications) incoming.set(appKey(a), a); // a later duplicate row replaces an earlier one
        const toDelete = [...existing.keys()].filter((k) => !incoming.has(k));
        if (!force && existing.size >= 8 && toDelete.length > existing.size * 0.25) {
          const err = new Error(`Refusing to delete ${toDelete.length} of ${existing.size} applications in one sync. Send force: true if this is intended.`);
          err.status = 409; throw err;
        }
        for (const [key, a] of incoming) {
          const old = existing.get(key);
          const vals = APP_COLS.map((c) => a[c] ?? null);
          if (!old) {
            await q.query(`INSERT INTO jobs_applications (key, ${APP_COLS.join(', ')}, changed_at) VALUES ($1, ${APP_COLS.map((_, i) => `$${i + 2}`).join(', ')}, $${APP_COLS.length + 2})`, [key, ...vals, now]);
            out.applications.inserted++;
          } else if (APP_COLS.some((c) => String((c === 'applied' || c === 'updated' ? iso(old[c]) : old[c]) ?? '') !== String(a[c] ?? ''))) {
            await q.query(`UPDATE jobs_applications SET ${APP_COLS.map((c, i) => `${c} = $${i + 2}`).join(', ')}, changed_at = $${APP_COLS.length + 2} WHERE key = $1`, [key, ...vals, now]);
            out.applications.updated++;
          } else out.applications.unchanged++;
        }
        for (const k of toDelete) await q.query('DELETE FROM jobs_applications WHERE key = $1', [k]);
        out.applications.deleted = toDelete.length;
        const exEv = new Set((await q.query('SELECT key FROM jobs_events')).rows.map((r) => r.key));
        const inEv = new Map(events.map((e) => [eventKey(e), e]));
        for (const [key, e] of inEv) {
          if (exEv.has(key)) { out.events.unchanged++; continue; }
          await q.query(`INSERT INTO jobs_events (key, ${EV_COLS.join(', ')}, changed_at) VALUES ($1, ${EV_COLS.map((_, i) => `$${i + 2}`).join(', ')}, $${EV_COLS.length + 2})`, [key, ...EV_COLS.map((c) => e[c]), now]);
          out.events.inserted++;
        }
        for (const k of exEv) if (!inEv.has(k)) { await q.query('DELETE FROM jobs_events WHERE key = $1', [k]); out.events.deleted++; }
        const changed = out.applications.inserted + out.applications.updated + out.applications.deleted + out.events.inserted + out.events.deleted;
        const setMeta = (k, v) => q.query('INSERT INTO jobs_meta (k, v) VALUES ($1, $2) ON CONFLICT (k) DO UPDATE SET v = EXCLUDED.v', [k, v]);
        await setMeta('last_sync_at', now.toISOString());
        if (changed) await setMeta('last_change_at', now.toISOString());
        return out;
      });
    },
  };
}

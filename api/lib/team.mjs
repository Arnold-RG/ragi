// Team work log: agents, work items and agent reports. Read-only over HTTP; written only by the
// connector sync (scripts/sync-team.mjs builds the SQL). Same idempotency and deletion guard as the jobs sync.
import { createHash } from 'node:crypto';
import { cleanText } from './sanitize.mjs';

const sha = (s) => createHash('sha256').update(s).digest('hex').slice(0, 32);
export const workKey = (w) => sha(['w', w.agent, w.title.toLowerCase(), w.started || ''].join('|'));
export const reportKey = (r) => sha(['r', r.agent, r.date, r.title.toLowerCase()].join('|'));

export const TEAM_SCHEMA = `
CREATE TABLE IF NOT EXISTS team_agents (
  id text PRIMARY KEY, name text NOT NULL, role text NOT NULL DEFAULT '', about text NOT NULL DEFAULT '',
  focus text NOT NULL DEFAULT '', sort int NOT NULL DEFAULT 0, changed_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS team_work (
  key text PRIMARY KEY, agent text NOT NULL, project text NOT NULL DEFAULT '', title text NOT NULL,
  summary text NOT NULL DEFAULT '', status text NOT NULL, started date, updated date,
  source text NOT NULL DEFAULT '', changed_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS team_reports (
  key text PRIMARY KEY, agent text NOT NULL, date date NOT NULL, title text NOT NULL,
  summary text NOT NULL DEFAULT '', changed_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS team_meta (k text PRIMARY KEY, v text NOT NULL);
`;
export const TEAM_SCHEMA_STATEMENTS = TEAM_SCHEMA.split(';').map((s) => s.trim()).filter(Boolean);

export const TEAM_STATUSES = ['open', 'in_progress', 'review', 'blocked', 'done'];
export const TEAM_LIMITS = { agents: 50, work: 5000, reports: 5000 };
const AGENT_COLS = ['name', 'role', 'about', 'focus', 'sort'];
const WORK_COLS = ['agent', 'project', 'title', 'summary', 'status', 'started', 'updated', 'source'];
const REP_COLS = ['agent', 'date', 'title', 'summary'];
const DATES = new Set(['started', 'updated', 'date']);

// Anything about money, private life or contact details is dropped as a whole row, never half-cleaned.
const BLOCK = /\b(salar(y|ies)|wages?|invoices?|pric(e|es|ing)|budgets?|payments?|paid|pay|refunds?|costs?|bank|billing|fees?|pln|rwf|eur|usd|gbp|zł|password|passwords|tokens?|secrets?|api key|vault|addresses|address|phone|e-?mail|gmail|recruiter|ateck)\b|[$€£]\s?\d/i;
export const blocked = (...texts) => texts.some((t) => BLOCK.test(String(t || '')));
const day = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) && !Number.isNaN(Date.parse(v)) ? v : null);
const slug = (v) => (/^[a-z][a-z0-9-]{0,31}$/.test(String(v || '')) ? v : null);

/** Whitelists and cleans a team snapshot. Returns { agents, work, reports, excluded, errors, force }. */
export function sanitizeTeam(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { errors: ['Body must be a JSON object.'] };
  const errors = [];
  if (body.version !== 1) errors.push('version must be 1');
  for (const k of ['agents', 'work', 'reports']) if (!Array.isArray(body[k])) errors.push(`${k} must be an array`);
  if (errors.length) return { errors };
  for (const k of Object.keys(TEAM_LIMITS)) if (body[k].length > TEAM_LIMITS[k]) return { errors: ['too many rows'] };
  const excluded = { agents: 0, work: 0, reports: 0 };
  const agents = [];
  for (const a of body.agents) {
    const id = slug(a?.id); const name = cleanText(a?.name, 40);
    if (!id || !name || blocked(a.name, a.role, a.about, a.focus)) { excluded.agents++; continue; }
    agents.push({ id, name, role: cleanText(a.role, 60), about: cleanText(a.about, 240), focus: cleanText(a.focus, 160), sort: Number.isInteger(a.sort) ? a.sort : 0 });
  }
  const ids = new Set(agents.map((a) => a.id));
  const work = [];
  for (const w of body.work) {
    const title = cleanText(w?.title, 140);
    if (!w || !ids.has(w.agent) || !title || !day(w.started) || blocked(w.title, w.summary, w.project, w.source)) { excluded.work++; continue; }
    work.push({ agent: w.agent, project: cleanText(w.project, 40), title, summary: cleanText(w.summary, 300), status: TEAM_STATUSES.includes(w.status) ? w.status : 'open', started: day(w.started), updated: day(w.updated) || day(w.started), source: cleanText(w.source, 60) });
  }
  const reports = [];
  for (const r of body.reports) {
    const title = cleanText(r?.title, 140);
    if (!r || !ids.has(r.agent) || !title || !day(r.date) || blocked(r.title, r.summary)) { excluded.reports++; continue; }
    reports.push({ agent: r.agent, date: day(r.date), title, summary: cleanText(r.summary, 300) });
  }
  return { agents, work, reports, excluded, force: body.force === true, errors: [] };
}

const lit = (v, asDate = false) => {
  if (v == null || v === '') return asDate ? 'NULL' : "''";
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  return "'" + String(v).replace(/'/g, "''") + "'";
};
const row = (key, cols, obj) => `(${[lit(key), ...cols.map((c) => lit(obj[c], DATES.has(c)))].join(', ')})`;
const colType = (c) => (DATES.has(c) ? `${c} date` : c === 'sort' ? `${c} int` : `${c} text`);
const diff = (t, cols) => cols.map((c) => `${t}.${c} IS DISTINCT FROM EXCLUDED.${c}`).join(' OR ');

/** SQL statements for one transaction. A final SELECT returns the counts. Same input twice changes nothing. */
export function teamSyncStatements({ agents = [], work = [], reports = [], force = false } = {}, now = new Date()) {
  const ts = now instanceof Date ? now.toISOString() : String(now);
  const A = new Map(agents.map((a) => [a.id, a]));
  const W = new Map(work.map((w) => [workKey(w), w]));
  const R = new Map(reports.map((r) => [reportKey(r), r]));
  const ins = (t, cols, m) => (m.size ? `INSERT INTO ${t} (key, ${cols.join(', ')}) VALUES\n${[...m].map(([k, o]) => row(k, cols, o)).join(',\n')}` : 'SELECT 0');
  const guard = (t, inc) => (force ? '' : `
  SELECT count(*) INTO n FROM ${t};
  SELECT count(*) INTO doomed FROM ${t} x WHERE NOT EXISTS (SELECT 1 FROM ${inc} i WHERE i.key = x.key);
  IF n >= 8 AND doomed > n * 0.25 THEN RAISE EXCEPTION 'REFUSE_DELETE:${t}:%:%', doomed, n; END IF;`);
  const upsert = (t, inc, cols, pk = 'key') => `
  SELECT count(*) FILTER (WHERE x.${pk} IS NULL) INTO c_ins FROM ${inc} i LEFT JOIN ${t} x ON x.${pk} = i.key;
  INSERT INTO ${t} (${pk}, ${cols.join(', ')}, changed_at) SELECT key, ${cols.join(', ')}, ${lit(ts)}::timestamptz FROM ${inc}
    ON CONFLICT (${pk}) DO UPDATE SET ${cols.map((c) => `${c} = EXCLUDED.${c}`).join(', ')}, changed_at = EXCLUDED.changed_at
    WHERE ${diff(t, cols)};
  GET DIAGNOSTICS c_up = ROW_COUNT;
  c_up := c_up - c_ins;
  DELETE FROM ${t} x WHERE NOT EXISTS (SELECT 1 FROM ${inc} i WHERE i.key = x.${pk});
  GET DIAGNOSTICS c_del = ROW_COUNT;
  INSERT INTO team_sync_result VALUES ('${t}', c_ins, c_up, c_del, (SELECT count(*) FROM ${inc}) - c_ins - c_up);
  total := total + c_ins + c_up + c_del;`;
  return [
    ...TEAM_SCHEMA_STATEMENTS,
    `CREATE TEMP TABLE IF NOT EXISTS in_agents (key text PRIMARY KEY, ${AGENT_COLS.map(colType).join(', ')}) ON COMMIT DROP`,
    `CREATE TEMP TABLE IF NOT EXISTS in_work (key text PRIMARY KEY, ${WORK_COLS.map(colType).join(', ')}) ON COMMIT DROP`,
    `CREATE TEMP TABLE IF NOT EXISTS in_reports (key text PRIMARY KEY, ${REP_COLS.map(colType).join(', ')}) ON COMMIT DROP`,
    'DELETE FROM in_agents', 'DELETE FROM in_work', 'DELETE FROM in_reports',
    ins('in_agents', AGENT_COLS, A), ins('in_work', WORK_COLS, W), ins('in_reports', REP_COLS, R),
    `DO $team$
DECLARE n int; doomed int; c_ins int; c_up int; c_del int; total int := 0;
BEGIN
  ${force ? '-- force: deletion guard skipped' : ''}${guard('team_work', 'in_work')}${guard('team_reports', 'in_reports')}
  IF (SELECT count(*) FROM in_agents) = 0 AND (SELECT count(*) FROM team_agents) > 0 ${force ? 'AND false' : ''} THEN
    RAISE EXCEPTION 'REFUSE_DELETE:team_agents:all';
  END IF;
  DROP TABLE IF EXISTS team_sync_result;
  CREATE TEMP TABLE team_sync_result (tbl text, inserted int, updated int, deleted int, unchanged int) ON COMMIT DROP;
  ${upsert('team_agents', 'in_agents', AGENT_COLS, 'id')}
  ${upsert('team_work', 'in_work', WORK_COLS)}
  ${upsert('team_reports', 'in_reports', REP_COLS)}
  INSERT INTO team_meta (k, v) VALUES ('last_sync_at', ${lit(ts)}) ON CONFLICT (k) DO UPDATE SET v = EXCLUDED.v;
  IF total > 0 THEN
    INSERT INTO team_meta (k, v) VALUES ('last_change_at', ${lit(ts)}) ON CONFLICT (k) DO UPDATE SET v = EXCLUDED.v;
  END IF;
END
$team$`,
    'SELECT tbl, inserted, updated, deleted, unchanged FROM team_sync_result ORDER BY tbl',
  ];
}

export function formatTeamResult(rows = []) {
  return Object.fromEntries(rows.map((r) => [r.tbl.replace('team_', ''), { inserted: +r.inserted, updated: +r.updated, deleted: +r.deleted, unchanged: +r.unchanged }]));
}

const sel = (cols) => cols.map((c) => (DATES.has(c) ? `to_char(${c}, 'YYYY-MM-DD') AS ${c}` : c)).join(', ');
export async function readTeam(db) {
  const agents = (await db.query(`SELECT id, ${AGENT_COLS.join(', ')} FROM team_agents ORDER BY sort, name`)).rows;
  const work = (await db.query(`SELECT key AS id, ${sel(WORK_COLS)} FROM team_work ORDER BY updated DESC NULLS LAST, started DESC, title`)).rows;
  const reports = (await db.query(`SELECT key AS id, ${sel(REP_COLS)} FROM team_reports ORDER BY date DESC, agent`)).rows;
  const meta = Object.fromEntries((await db.query('SELECT k, v FROM team_meta')).rows.map((r) => [r.k, r.v]));
  return { version: 1, generatedAt: meta.last_sync_at || null, lastChangeAt: meta.last_change_at || null, agents: agents.map((a) => ({ ...a, sort: +a.sort })), work, reports };
}

export async function syncTeam(db, snap, now = new Date()) {
  try {
    return await db.tx(async (q) => { let last; for (const s of teamSyncStatements(snap, now)) last = await q.query(s); return formatTeamResult(last.rows); });
  } catch (e) {
    const m = String(e?.message || e);
    if (m.includes('REFUSE_DELETE')) { const err = new Error(m); err.status = 409; throw err; }
    throw e;
  }
}

// Builds the SQL for a full snapshot sync (idempotent, with a deletion guard).
// Applied through the Neon connector in one transaction; never over HTTP.
import { APP_COLS, DATE_COLS, EV_COLS, appKey, eventKey } from './schema.mjs';

const lit = (v, asDate = false) => {
  if (v == null || v === '') return asDate ? 'NULL' : "''";
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  return "'" + String(v).replace(/'/g, "''") + "'";
};
const row = (key, cols, obj) => `(${[lit(key), ...cols.map((c) => lit(obj[c], DATE_COLS.has(c)))].join(', ')})`;

/**
 * Returns SQL statements to run in one transaction (no BEGIN/COMMIT).
 * A following `SELECT * FROM sync_result` returns the counts.
 */
export function syncStatements({ applications = [], events = [], force = false } = {}, now = new Date()) {
  const ts = now instanceof Date ? now.toISOString() : String(now);
  const apps = new Map();
  for (const a of applications) apps.set(appKey(a), a);
  const evs = new Map();
  for (const e of events) evs.set(eventKey(e), e);
  const appCols = ['key', ...APP_COLS];
  const evCols = ['key', ...EV_COLS];
  const appValues = [...apps].map(([k, a]) => row(k, APP_COLS, a)).join(',\n') || null;
  const evValues = [...evs].map(([k, e]) => row(k, EV_COLS, e)).join(',\n') || null;
  const appSet = APP_COLS.map((c) => `${c} = EXCLUDED.${c}`).join(', ');
  const appDiff = APP_COLS.map((c) => `a.${c} IS DISTINCT FROM i.${c}`).join(' OR ');
  const guard = force
    ? 'NULL; -- force: deletion guard skipped'
    : `IF existing_n >= 8 AND doomed > existing_n * 0.25 THEN
      RAISE EXCEPTION 'REFUSE_DELETE:%:%', doomed, existing_n;
    END IF;`;
  return [
    `CREATE TEMP TABLE IF NOT EXISTS incoming_apps (key text PRIMARY KEY, ${APP_COLS.map((c) => DATE_COLS.has(c) ? `${c} date` : `${c} text`).join(', ')}) ON COMMIT DROP`,
    `CREATE TEMP TABLE IF NOT EXISTS incoming_events (key text PRIMARY KEY, ${EV_COLS.map((c) => DATE_COLS.has(c) ? `${c} date` : `${c} text`).join(', ')}) ON COMMIT DROP`,
    'DELETE FROM incoming_apps',
    'DELETE FROM incoming_events',
    appValues ? `INSERT INTO incoming_apps (${appCols.join(', ')}) VALUES\n${appValues}` : 'SELECT 0',
    evValues ? `INSERT INTO incoming_events (${evCols.join(', ')}) VALUES\n${evValues}` : 'SELECT 0',
    `DO $ragi$
DECLARE
  existing_n int;
  doomed int;
  apps_ins int;
  apps_upd int;
  apps_unch int;
  apps_del int;
  ev_ins int;
  ev_unch int;
  ev_del int;
BEGIN
  SELECT count(*) INTO existing_n FROM jobs_applications;
  SELECT count(*) INTO doomed FROM jobs_applications a
    WHERE NOT EXISTS (SELECT 1 FROM incoming_apps i WHERE i.key = a.key);
  ${guard}

  SELECT count(*) FILTER (WHERE a.key IS NULL),
         count(*) FILTER (WHERE a.key IS NOT NULL AND (${appDiff})),
         count(*) FILTER (WHERE a.key IS NOT NULL AND NOT (${appDiff}))
    INTO apps_ins, apps_upd, apps_unch
    FROM incoming_apps i
    LEFT JOIN jobs_applications a ON a.key = i.key;

  INSERT INTO jobs_applications (${appCols.join(', ')}, changed_at)
    SELECT ${appCols.join(', ')}, ${lit(ts)}::timestamptz FROM incoming_apps
    ON CONFLICT (key) DO UPDATE SET ${appSet}, changed_at = EXCLUDED.changed_at
    WHERE ${APP_COLS.map((c) => `jobs_applications.${c} IS DISTINCT FROM EXCLUDED.${c}`).join(' OR ')};

  DELETE FROM jobs_applications a WHERE NOT EXISTS (SELECT 1 FROM incoming_apps i WHERE i.key = a.key);
  GET DIAGNOSTICS apps_del = ROW_COUNT;

  SELECT count(*) FILTER (WHERE e.key IS NULL),
         count(*) FILTER (WHERE e.key IS NOT NULL)
    INTO ev_ins, ev_unch
    FROM incoming_events i
    LEFT JOIN jobs_events e ON e.key = i.key;

  INSERT INTO jobs_events (${evCols.join(', ')}, changed_at)
    SELECT ${evCols.join(', ')}, ${lit(ts)}::timestamptz FROM incoming_events
    ON CONFLICT (key) DO NOTHING;

  DELETE FROM jobs_events e WHERE NOT EXISTS (SELECT 1 FROM incoming_events i WHERE i.key = e.key);
  GET DIAGNOSTICS ev_del = ROW_COUNT;

  INSERT INTO jobs_meta (k, v) VALUES ('last_sync_at', ${lit(ts)})
    ON CONFLICT (k) DO UPDATE SET v = EXCLUDED.v;
  IF apps_ins + apps_upd + apps_del + ev_ins + ev_del > 0 THEN
    INSERT INTO jobs_meta (k, v) VALUES ('last_change_at', ${lit(ts)})
      ON CONFLICT (k) DO UPDATE SET v = EXCLUDED.v;
  END IF;

  DROP TABLE IF EXISTS sync_result;
  CREATE TEMP TABLE sync_result (
    apps_inserted int, apps_updated int, apps_deleted int, apps_unchanged int,
    ev_inserted int, ev_deleted int, ev_unchanged int
  ) ON COMMIT DROP;
  INSERT INTO sync_result VALUES (apps_ins, apps_upd, apps_del, apps_unch, ev_ins, ev_del, ev_unch);
END
$ragi$`,
    'SELECT * FROM sync_result',
  ];
}

export function formatResult(row) {
  if (!row) return null;
  return {
    applications: { inserted: +row.apps_inserted, updated: +row.apps_updated, deleted: +row.apps_deleted, unchanged: +row.apps_unchanged },
    events: { inserted: +row.ev_inserted, deleted: +row.ev_deleted, unchanged: +row.ev_unchanged },
  };
}

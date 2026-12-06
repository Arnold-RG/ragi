// Shared table layout and row keys for the read API and the sync SQL.
import { createHash } from 'node:crypto';

const sha = (s) => createHash('sha256').update(s).digest('hex').slice(0, 32);
export const appKey = (a) => sha(['a', a.company.toLowerCase(), a.role.toLowerCase(), a.applied || ''].join('|'));
export const eventKey = (e) => sha(['e', e.company.toLowerCase(), e.role.toLowerCase(), e.date, e.type, e.text].join('|'));

export const SCHEMA = `
CREATE TABLE IF NOT EXISTS jobs_applications (
  key text PRIMARY KEY, company text NOT NULL, role text NOT NULL DEFAULT '', location text NOT NULL DEFAULT '',
  board text NOT NULL DEFAULT '', applied date, updated date, status text NOT NULL, stage text NOT NULL DEFAULT '',
  verified text NOT NULL DEFAULT '', changed_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS jobs_events (
  key text PRIMARY KEY, company text NOT NULL, role text NOT NULL DEFAULT '', date date NOT NULL, type text NOT NULL,
  text text NOT NULL DEFAULT '', source text NOT NULL DEFAULT 'tracker', changed_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE IF NOT EXISTS jobs_meta (k text PRIMARY KEY, v text NOT NULL);
`;
export const SCHEMA_STATEMENTS = SCHEMA.split(';').map((s) => s.trim()).filter(Boolean);

export const APP_COLS = ['company', 'role', 'location', 'board', 'applied', 'updated', 'status', 'stage', 'verified'];
export const EV_COLS = ['company', 'role', 'date', 'type', 'text', 'source'];
export const DATE_COLS = new Set(['applied', 'updated', 'date']);

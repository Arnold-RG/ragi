#!/usr/bin/env node
// Sends the full, sanitized job list to the private RAGI Jobs API.
// Usage: RAGI_JOBS_WRITE_KEY=... node scripts/sync-jobs.mjs --csv <applications.csv> --api <https://...> [--overlay a.json ...] [--dry-run]
// The write key is read from the environment only and is never printed or saved.
import { readFile } from 'node:fs/promises';
import { buildJobs } from './jobs-export-lib.mjs';
import { mergeOverlays } from './jobs-gmail-lib.mjs';

const args = process.argv.slice(2);
const opt = { overlays: [] };
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--csv') opt.csv = args[++i];
  else if (a === '--api') opt.api = args[++i];
  else if (a === '--overlay') opt.overlays.push(args[++i]);
  else if (a === '--dry-run') opt.dry = true;
  else if (a === '--force') opt.force = true;
  else { console.error(`Unknown option ${a}`); process.exit(2); }
}
if (!opt.csv || (!opt.api && !opt.dry)) { console.error('Usage: node scripts/sync-jobs.mjs --csv <file> --api <url> [--overlay <file>]... [--dry-run]'); process.exit(2); }

const overlays = [];
for (const f of opt.overlays) overlays.push(JSON.parse(await readFile(f, 'utf8')));
const data = buildJobs(await readFile(opt.csv, 'utf8'), mergeOverlays(overlays));
const by = {}; for (const a of data.applications) by[a.status] = (by[a.status] || 0) + 1;
console.log(`Prepared ${data.applications.length} applications and ${data.events.length} events. By status: ${JSON.stringify(by)}`);
for (const n of data.notes) console.warn('note:', n);
if (opt.dry) process.exit(0);

let api;
try { api = new URL(opt.api); } catch { console.error('--api is not a URL'); process.exit(2); }
const local = ['127.0.0.1', 'localhost', '[::1]'].includes(api.hostname);
if (api.protocol !== 'https:' && !local) { console.error('Refusing to send job data over plain HTTP.'); process.exit(2); }
const key = process.env.RAGI_JOBS_WRITE_KEY || '';
if (key.length < 32) { console.error('RAGI_JOBS_WRITE_KEY is missing or too short.'); process.exit(2); }

const payload = { version: 1, generatedAt: data.generatedAt, applications: data.applications, events: data.events, ...(opt.force ? { force: true } : {}) };
const ctrl = new AbortController(); const timer = setTimeout(() => ctrl.abort(), 90000); // a free Render service can take a minute to wake
let res;
try {
  res = await fetch(new URL('/v1/sync', api), { method: 'POST', headers: { 'content-type': 'application/json', 'x-ragi-key': key }, body: JSON.stringify(payload), signal: ctrl.signal, redirect: 'error' });
} catch (e) { console.error('Sync failed:', e.name === 'AbortError' ? 'timed out' : e.message); process.exit(1); } finally { clearTimeout(timer); }
const body = await res.json().catch(() => ({}));
if (!res.ok) { console.error(`Sync refused (${res.status}): ${body.error || 'no details'}`); process.exit(1); }
console.log(`Synced. Applications ${JSON.stringify(body.result.applications)}; events ${JSON.stringify(body.result.events)}.`);

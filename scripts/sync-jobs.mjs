#!/usr/bin/env node
// Builds a sanitized, idempotent snapshot as SQL statements for the Neon connector.
// Usage: node scripts/sync-jobs.mjs --csv <applications.csv> --out <file.json> [--overlay a.json ...] [--dry-run] [--force]
// The output file must live outside the repository. It is never printed in full.
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { buildJobs } from './jobs-export-lib.mjs';
import { mergeOverlays } from './jobs-gmail-lib.mjs';
import { sanitizeSnapshot } from '../api/lib/sanitize.mjs';
import { SCHEMA_STATEMENTS } from '../api/lib/schema.mjs';
import { syncStatements } from '../api/lib/sync-sql.mjs';

const args = process.argv.slice(2);
const opt = { overlays: [] };
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--csv') opt.csv = args[++i];
  else if (a === '--out') opt.out = args[++i];
  else if (a === '--overlay') opt.overlays.push(args[++i]);
  else if (a === '--dry-run') opt.dry = true;
  else if (a === '--force') opt.force = true;
  else { console.error(`Unknown option ${a}`); process.exit(2); }
}
if (!opt.csv || (!opt.out && !opt.dry)) { console.error('Usage: node scripts/sync-jobs.mjs --csv <file> --out <file.json> [--overlay <file>]... [--dry-run] [--force]'); process.exit(2); }

const overlays = [];
for (const f of opt.overlays) overlays.push(JSON.parse(await readFile(f, 'utf8')));
const data = buildJobs(await readFile(opt.csv, 'utf8'), mergeOverlays(overlays));
const clean = sanitizeSnapshot({ version: 1, applications: data.applications, events: data.events, force: opt.force === true });
if (clean.errors.length) { console.error('Snapshot rejected:', clean.errors.join('; ')); process.exit(2); }
const by = {}; for (const a of clean.applications) by[a.status] = (by[a.status] || 0) + 1;
console.log(`Prepared ${clean.applications.length} applications and ${clean.events.length} events. By status: ${JSON.stringify(by)}`);
if (data.notes.length) console.warn(`notes: ${data.notes.length} overlay rows were skipped (details are not printed).`);
if (opt.dry) process.exit(0);

const outPath = resolve(opt.out);
const repoRoot = resolve(new URL('..', import.meta.url).pathname);
if (outPath.startsWith(repoRoot + '/')) { console.error('Refusing to write sync output inside the repository.'); process.exit(2); }
const statements = [...SCHEMA_STATEMENTS, ...syncStatements(clean, new Date())];
await writeFile(outPath, JSON.stringify({ version: 1, generatedAt: data.generatedAt, statements }, null, 0) + '\n', { mode: 0o600 });
console.log(`Wrote ${statements.length} SQL statements to the output file.`);

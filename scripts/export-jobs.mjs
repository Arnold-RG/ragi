#!/usr/bin/env node
// Private export for the RAGI Jobs page.
// Usage: node scripts/export-jobs.mjs <applications.csv> <out.json> [overlay.json]
// Keep <out.json> and the overlay OUTSIDE the repository; RAGI is a public repo.
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { buildJobs } from './jobs-export-lib.mjs';

const [csv, out, overlayPath] = process.argv.slice(2);
if (!csv || !out) { console.error('Usage: node scripts/export-jobs.mjs <applications.csv> <out.json> [overlay.json]'); process.exit(2); }
const repoRoot = resolve(new URL('..', import.meta.url).pathname);
if (resolve(out).startsWith(repoRoot + '/')) { console.error('Refusing to write job data inside the repository. Choose a folder outside it.'); process.exit(2); }
const overlay = overlayPath ? JSON.parse(await readFile(overlayPath, 'utf8')) : {};
const data = buildJobs(await readFile(csv, 'utf8'), overlay);
await writeFile(out, JSON.stringify(data, null, 1), { mode: 0o600 });
const by = {}; for (const a of data.applications) by[a.status] = (by[a.status] || 0) + 1;
console.log(`Wrote ${data.applications.length} applications and ${data.events.length} events to ${out}`);
console.log('By status:', JSON.stringify(by), 'Excluded:', JSON.stringify(data.excluded));
for (const n of data.notes) console.warn('note:', n);

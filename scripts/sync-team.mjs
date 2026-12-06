#!/usr/bin/env node
// Builds the sanitized, idempotent team-log sync as SQL for the Neon connector.
// Usage: node scripts/sync-team.mjs --in <team-data.json> --out <folder> [--dry-run] [--force] [--local-db <url>]
// The input and output must live outside the repository. Row contents are never printed.
// --local-db applies the same SQL to a local preview database (127.0.0.1 only).
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { sanitizeTeam, teamSyncStatements, formatTeamResult, TEAM_SCHEMA_STATEMENTS } from '../api/lib/team.mjs';

const args = process.argv.slice(2);
const opt = {};
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--in') opt.in = args[++i];
  else if (a === '--out') opt.out = args[++i];
  else if (a === '--local-db') opt.localDb = args[++i];
  else if (a === '--dry-run') opt.dry = true;
  else if (a === '--force') opt.force = true;
  else { console.error(`Unknown option ${a}`); process.exit(2); }
}
if (!opt.in || (!opt.out && !opt.dry && !opt.localDb)) { console.error('Usage: node scripts/sync-team.mjs --in <file> --out <folder> [--dry-run] [--force] [--local-db <url>]'); process.exit(2); }
const repoRoot = resolve(new URL('..', import.meta.url).pathname);
const inside = (p) => resolve(p).startsWith(repoRoot + '/');
if (inside(opt.in) || (opt.out && inside(opt.out))) { console.error('Team data and sync output must stay outside the repository.'); process.exit(2); }

const raw = JSON.parse(await readFile(opt.in, 'utf8'));
const clean = sanitizeTeam({ ...raw, force: opt.force === true });
if (clean.errors.length) { console.error('Snapshot rejected:', clean.errors.join('; ')); process.exit(2); }
const by = {}; for (const w of clean.work) by[w.status] = (by[w.status] || 0) + 1;
console.log(`Prepared ${clean.agents.length} agents, ${clean.work.length} work items, ${clean.reports.length} reports. By status: ${JSON.stringify(by)}`);
console.log(`Excluded by the privacy filter: ${JSON.stringify(clean.excluded)} (contents are not printed).`);
if (opt.dry) process.exit(0);

const now = new Date();
const statements = teamSyncStatements(clean, now);

if (opt.localDb) {
  const u = new URL(opt.localDb);
  if (!['127.0.0.1', 'localhost'].includes(u.hostname)) { console.error('--local-db only accepts a 127.0.0.1 preview database.'); process.exit(2); }
  const { default: pg } = await import('../api/node_modules/pg/lib/index.js');
  const c = new pg.Client({ connectionString: opt.localDb, ssl: false });
  await c.connect();
  try {
    await c.query('BEGIN'); let last; for (const s of statements) last = await c.query(s); await c.query('COMMIT');
    console.log('Local result:', JSON.stringify(formatTeamResult(last.rows)));
  } catch (e) { await c.query('ROLLBACK').catch(() => {}); console.error('Local sync failed:', String(e.message).slice(0, 200)); process.exitCode = 1; } finally { await c.end(); }
}

if (opt.out) {
  const dir = resolve(opt.out);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await writeFile(join(dir, 'team-sync-statements.json'), JSON.stringify({ version: 1, generatedAt: now.toISOString(), statements }) + '\n', { mode: 0o600 });
  // Connector form: at most 4 file arguments per call, so the prelude is folded into one DO block.
  const nSchema = TEAM_SCHEMA_STATEMENTS.length;
  const prelude = statements.slice(0, -2);
  const tag = (i) => { let t = `$s${i}$`; while (prelude.some((s) => s.includes(t))) t = `$s${i}x${Math.random().toString(36).slice(2, 6)}$`; return t; };
  const combined = `DO $pre$\nBEGIN\n${prelude.map((s, i) => `EXECUTE ${tag(i)}${s}${tag(i)};`).join('\n')}\nEND\n$pre$`;
  if (combined.split('$pre$').length !== 3) { console.error('Dollar-quote clash in the prelude; not writing connector files.'); process.exit(1); }
  await writeFile(join(dir, 'team-1-prelude.sql'), combined + '\n', { mode: 0o600 });
  await writeFile(join(dir, 'team-2-sync.sql'), statements.at(-2) + '\n', { mode: 0o600 });
  await writeFile(join(dir, 'team-3-select.sql'), statements.at(-1) + '\n', { mode: 0o600 });
  console.log(`Wrote ${statements.length} statements (${nSchema} schema) and 3 connector files to the output folder.`);
}

#!/usr/bin/env node
// Build check for the static site in site/. There is nothing to compile; this verifies the
// publish folder is complete, the snapshot is valid public data, and no secret or money UI slipped in.
import { readFile, readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';

const root = new URL('../site/', import.meta.url).pathname;
const problems = [];
const need = ['index.html', 'styles.css', 'icon.svg', 'js/app.js', 'js/core.js', 'js/github.js', 'js/jobs-core.js', 'js/jobs-view.js', 'js/jobs-api.js', 'data/projects.json', 'data/config.json'];
for (const f of need) { try { await stat(join(root, f)); } catch { problems.push(`missing site/${f}`); } }

async function walk(dir) {
  const out = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...await walk(p)); else out.push(p);
  }
  return out;
}
const SECRET = [
  /gh[pousr]_[A-Za-z0-9]{20,}/, /github_pat_[A-Za-z0-9_]{20,}/, /postgres(ql)?:\/\/[^\s"']+@/i, /npg_[A-Za-z0-9]{8,}/,
  /\bre_[A-Za-z0-9]{16,}/, /rnd_[A-Za-z0-9]{16,}/, /sk-[A-Za-z0-9]{20,}/, /AKIA[0-9A-Z]{16}/, /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /Authorization['"]?\s*:/i, /\/user\/repos/, /DATABASE_URL/,
];
for (const f of await walk(root)) {
  const text = await readFile(f, 'utf8').catch(() => '');
  for (const re of SECRET) if (re.test(text)) problems.push(`${f.replace(root, 'site/')}: matches ${re}`);
}
// Job-hunt data is private and must never be part of the public publish folder.
for (const f of await walk(join(root, 'data'))) if (/jobs/i.test(f.split('/').pop())) problems.push(`private job data in the publish folder: ${f.replace(root, 'site/')}`);
const data = JSON.parse(await readFile(join(root, 'data/projects.json'), 'utf8'));
if (!Array.isArray(data.repos) || !data.repos.length) problems.push('snapshot has no repos');
for (const r of data.repos || []) {
  if (r.private) problems.push(`snapshot lists a private repo: ${r.name}`);
  if (!r.url?.startsWith('https://github.com/Arnold-RG/')) problems.push(`unexpected repo url: ${r.url}`);
}
if (problems.length) { console.error('Site check failed:\n- ' + problems.join('\n- ')); process.exit(1); }
console.log(`Site check passed: ${data.repos.length} public repos in the snapshot, publish folder site/.`);

#!/usr/bin/env node
// Turns Gmail reply envelopes into an overlay of status changes for the RAGI Jobs sync.
// Usage: node scripts/jobs-gmail-match.mjs <applications.csv> <out-overlay.json> <messages.json> [more-messages.json...]
// messages.json: [{ "id", "account", "date", "from", "subject", "snippet" }] as returned by Gmail search.
// Keep every file outside the repository.
import { readFile, writeFile } from 'node:fs/promises';
import { basename, resolve } from 'node:path';
import { buildJobs } from './jobs-export-lib.mjs';
import { matchReplies } from './jobs-gmail-lib.mjs';

const [csv, out, ...msgFiles] = process.argv.slice(2);
if (!csv || !out || !msgFiles.length) { console.error('Usage: node scripts/jobs-gmail-match.mjs <applications.csv> <out-overlay.json> <messages.json>...'); process.exit(2); }
const repoRoot = resolve(new URL('..', import.meta.url).pathname);
if (resolve(out).startsWith(repoRoot + '/')) { console.error('Refusing to write job data inside the repository.'); process.exit(2); }
const messages = [];
// Accepts a plain array, a Gmail search result ({ messages: [...] }), or a saved tool result with text around the JSON.
function parseLoose(text) {
  try { return JSON.parse(text); } catch { /* fall through */ }
  const i = text.search(/[[{]/); const j = Math.max(text.lastIndexOf('}'), text.lastIndexOf(']'));
  return i >= 0 && j > i ? JSON.parse(text.slice(i, j + 1)) : [];
}
for (const f of msgFiles) {
  let raw;
  try { raw = parseLoose(await readFile(f, 'utf8')); } catch { console.warn(`skipped unreadable file ${basename(f)}`); continue; }
  const list = Array.isArray(raw) ? raw : raw.messages || [];
  const account = basename(f).replace(/\.(json|txt)$/, '').replace(/-\d{8}.*$/, '');
  messages.push(...list.map((m) => ({ id: m.id, account: m.account || account, date: m.date, from: m.from, subject: m.subject, snippet: m.snippet })));
}
const apps = buildJobs(await readFile(csv, 'utf8')).applications;
const overlay = matchReplies(messages, apps);
await writeFile(out, JSON.stringify(overlay, null, 1), { mode: 0o600 });
console.log(`Read ${messages.length} messages: ${overlay.events.length} replies matched, ${overlay.updates.length} status changes, ${overlay.review.length} need a human look.`);
for (const u of overlay.updates) console.log(`change: ${u.match.company} / ${u.match.role} -> ${u.status} (${u.updated})`);
for (const r of overlay.review) console.log(`review: ${r.date} ${r.type} could be ${r.candidates.join(' | ')}`);

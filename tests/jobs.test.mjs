import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { parseCsv, mapStatus, boardName, buildJobs } from '../scripts/jobs-export-lib.mjs';
import { validateJobs, jobStats, byWeek, filterJobs, filterEvents, demoJobs, ageDays } from '../site/js/jobs-core.js';

// Fixtures are made up on purpose: real job data never goes into this repository.
const CSV = `company,role,location/remote,date_applied,source/platform,latest_status,last_update_date,next_action,gmail_link,account
Acme Test,"Support, Level 1",Remote,2026-10-05,Sorce auto-apply relay (x),applied,2026-10-05,Wait,https://x,a@b.c
Beta Test,Analyst,,2026-10-06,Pracuj.pl,rejected,2026-10-20,None,,
Gamma Test,Tester,,2026-10-12,Workable,in review,2026-10-13,Wait,,
Delta Test,Engineer,,2026-10-13,Greenhouse,next step: AI interview,2026-10-14,Decide,,
Epsilon Test,Admin,,,LinkedIn message,recruiter outreach,2026-10-14,Reply,,
Zeta Test,Admin,,,Company form,skipped,2026-10-15,none,,
Eta Test,Role,,2026-10-14,Lever,pending email verification,2026-10-14,Click,,
Theta Test,Role,,2026-10-15,Ashby,applied (possible duplicate submit),2026-10-15,Wait,,
`;

test('CSV parser handles quotes and commas inside cells', () => {
  const rows = parseCsv(CSV);
  assert.equal(rows.length, 8);
  assert.equal(rows[0].role, 'Support, Level 1');
});

test('status and board mapping', () => {
  assert.equal(mapStatus('applied (possible duplicate submit)'), 'applied');
  assert.equal(mapStatus('rejected'), 'rejected');
  assert.equal(mapStatus('next step: Micro1 application + AI interview'), 'interview');
  assert.equal(mapStatus('application window closed (employer reviewing)'), 'in_review');
  assert.equal(mapStatus('skipped'), 'excluded');
  assert.equal(mapStatus('something new'), null);
  assert.equal(boardName('Sorce auto-apply relay (eprivatemail)'), 'Auto-apply relay');
  assert.equal(boardName('Workday / Sorce auto-apply relay (eprivatemail)'), 'Workday');
});

test('export keeps real rows only, drops skipped and outreach, and never exports notes, links or accounts', () => {
  const out = buildJobs(CSV, {}, new Date('2026-12-06T00:00:00Z'));
  assert.equal(out.applications.length, 6);
  assert.deepEqual(out.excluded, { skipped: 1, recruiter_outreach: 1, unknown_status: 0 });
  const text = JSON.stringify(out);
  assert.ok(!/gmail|https?:|a@b\.c|Decide|Click/.test(text));
  assert.ok(out.events.some((e) => e.type === 'rejected' && e.company === 'Beta Test'));
});

test('overlay corrects only a row the tracker already has, and unknown matches change nothing', () => {
  const out = buildJobs(CSV, {
    updates: [{ match: { company: 'Acme Test', role: 'Support' }, status: 'rejected', updated: '2026-11-01' }, { match: { company: 'Nobody', role: 'x' }, status: 'offer' }],
    events: [{ date: '2026-11-01', match: { company: 'Acme Test', role: 'Support' }, type: 'rejected', text: 'Test note' }],
  });
  assert.equal(out.applications.find((a) => a.company === 'Acme Test').status, 'rejected');
  assert.equal(out.applications.some((a) => a.status === 'offer'), false);
  assert.equal(out.notes.length, 1);
  assert.equal(out.events.filter((e) => e.company === 'Acme Test' && e.type === 'rejected').length, 1);
});

test('validateJobs accepts the export shape and rejects anything else', () => {
  const good = validateJobs(buildJobs(CSV));
  assert.equal(good.applications.length, 6);
  assert.equal(validateJobs({ version: 2, applications: [] }), null);
  assert.equal(validateJobs('nope'), null);
  assert.equal(validateJobs({ version: 1, applications: 'x' }), null);
  const odd = validateJobs({ version: 1, applications: [{ company: 'X'.repeat(500), status: 'hacked', applied: 'tomorrow' }] });
  assert.equal(odd.applications[0].company.length, 120);
  assert.equal(odd.applications[0].status, 'applied');
  assert.equal(odd.applications[0].applied, '');
});

test('stats: applied excludes unconfirmed, response rate counts replies', () => {
  const s = jobStats(validateJobs(buildJobs(CSV)).applications);
  assert.equal(s.total, 6);
  assert.equal(s.applied, 5);
  assert.equal(s.rejected, 1);
  assert.equal(s.inReview, 1);
  assert.equal(s.heardBack, 3);
  assert.equal(s.responseRate, 60);
  assert.equal(s.offers, 0);
  assert.equal(jobStats([]).responseRate, 0);
});

test('weekly counts, filters and timeline filters', () => {
  const apps = validateJobs(buildJobs(CSV)).applications;
  const weeks = byWeek(apps);
  assert.equal(weeks.reduce((n, w) => n + w.count, 0), 6);
  assert.deepEqual(byWeek([]), []);
  assert.equal(filterJobs(apps, { f: 'rejected' }).length, 1);
  assert.equal(filterJobs(apps, { q: 'gamma' }).length, 1);
  assert.equal(filterJobs(apps, { f: 'interview' }).length, 1);
  const ev = validateJobs(buildJobs(CSV)).events;
  assert.ok(filterEvents(ev, 'rejections').every((e) => e.type === 'rejected'));
  assert.equal(ageDays('2026-12-01T00:00:00Z', Date.parse('2026-12-04T00:00:00Z')), 3);
});

test('demo data is clearly fake and flagged', () => {
  const d = validateJobs(demoJobs());
  assert.equal(d.demo, true);
  assert.ok(d.applications.every((a) => /^Example Company/.test(a.company)));
});

// Privacy guards for the public repository and the public site.
async function walk(dir) {
  const out = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name === '.git') continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...await walk(p)); else out.push(p);
  }
  return out;
}
test('no job data file is inside the publish folder or the repository', async () => {
  const root = new URL('../', import.meta.url).pathname;
  for (const f of await walk(root)) {
    assert.ok(!/(^|\/)jobs[^/]*\.json$/i.test(f) && !/\.jobs\.json$/i.test(f), `job data file in repo tree: ${f}`);
  }
});
test('only jobs-api.js talks to the network, and only to the jobs service with the key header', async () => {
  const root = new URL('../site/js/', import.meta.url).pathname;
  for (const f of ['jobs-core.js', 'jobs-view.js']) {
    const t = await readFile(join(root, f), 'utf8');
    assert.ok(!/\bfetch\(|fetchImpl\(|XMLHttpRequest|WebSocket|sendBeacon/.test(t), `${f} talks to the network`);
  }
  const api = await readFile(join(root, 'jobs-api.js'), 'utf8');
  assert.equal((api.match(/fetchImpl\(/g) || []).length, 1);
  assert.match(api, /credentials: 'omit'/);
  assert.doesNotMatch(api, /XMLHttpRequest|WebSocket|sendBeacon|console\./);
});
test('the export script refuses to write inside the repository', async () => {
  const t = await readFile(new URL('../scripts/export-jobs.mjs', import.meta.url), 'utf8');
  assert.ok(/Refusing to write job data inside the repository/.test(t));
});

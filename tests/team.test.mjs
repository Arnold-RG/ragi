import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agentStats, feed, filterWork, projectsOf, teamKpis, teamToday, validateTeam, weekStart } from '../site/js/team-core.js';
import { fetchTeam } from '../site/js/team-api.js';
import { teamTodayPanel, viewAgent, viewTeam } from '../site/js/team-view.js';

// Made-up fixtures only.
const NOW = new Date(2026, 11, 6, 12); // Sunday 6 Dec 2026
const body = {
  version: 1, generatedAt: '2026-12-06T10:00:00Z',
  agents: [{ id: 'alpha', name: 'Alpha', role: 'Builder', focus: 'F', sort: 1 }, { id: 'beta', name: 'Beta', role: 'Reviewer', sort: 2 }, { id: 'Bad Id', name: 'x' }],
  work: [
    { id: '1', agent: 'alpha', project: 'P1', title: 'Done this week', status: 'done', started: '2026-12-01', updated: '2026-12-03' },
    { id: '2', agent: 'alpha', project: 'P2', title: 'Done last week', status: 'done', started: '2026-11-20', updated: '2026-11-25' },
    { id: '3', agent: 'beta', project: 'P1', title: 'Reviewing', status: 'review', started: '2026-12-05', updated: '2026-12-06' },
    { id: '4', agent: 'beta', project: 'P1', title: 'Stuck', status: 'blocked', started: '2026-12-02', updated: '2026-12-02' },
    { id: '5', agent: 'alpha', project: 'P2', title: 'Doing', status: 'in_progress', started: '2026-12-04', updated: '2026-12-04' },
    { id: '6', agent: 'alpha', project: 'P2', title: 'Todo', status: 'weird', started: '2026-12-04' },
    { id: '7', agent: 'ghost', project: 'P2', title: 'Unknown agent', status: 'done', started: '2026-12-04' },
    { id: '8', agent: 'alpha', title: 'No date', status: 'done' },
  ],
  reports: [{ id: 'r1', agent: 'beta', date: '2026-12-06', title: 'Daily', summary: 'ok' }, { agent: 'ghost', date: '2026-12-06', title: 'x' }],
};

test('validateTeam keeps only well-formed rows', () => {
  const t = validateTeam(body);
  assert.equal(t.agents.length, 2);
  assert.equal(t.work.length, 6);
  assert.equal(t.reports.length, 1);
  assert.equal(t.work.find((w) => w.id === '6').status, 'open');
  assert.equal(t.work.find((w) => w.id === '6').updated, '2026-12-04');
  assert.equal(validateTeam({ version: 2 }), null);
  assert.equal(validateTeam(null), null);
});

test('KPIs: open includes blocked; done this week starts Monday', () => {
  const t = validateTeam(body);
  assert.equal(weekStart(NOW), '2026-11-30');
  assert.deepEqual(teamKpis(t.work, NOW), { open: 2, blocked: 1, inProgress: 1, review: 1, doneWeek: 1, done: 2, total: 6 });
});

test('filters, projects, feed and agent stats', () => {
  const t = validateTeam(body);
  assert.equal(filterWork(t.work, { agent: 'beta' }).length, 2);
  assert.equal(filterWork(t.work, { status: 'open' }).length, 2);
  assert.equal(filterWork(t.work, { status: 'active' }).length, 4);
  assert.equal(filterWork(t.work, { project: 'P1', from: '2026-12-03' }).length, 2);
  assert.deepEqual(projectsOf(t.work), ['P1', 'P2']);
  const f = feed(t);
  assert.equal(f[0].kind, 'report');
  assert.equal(f.length, 7);
  const s = agentStats(t, 'beta', NOW);
  assert.equal(s.reports, 1);
  assert.equal(s.lastActive, '2026-12-06');
  assert.equal(teamToday(t, NOW).todayCount, 2);
});

test('views render, escape text and handle a missing log', () => {
  const t = validateTeam({ ...body, work: [...body.work, { agent: 'alpha', project: 'P', title: '<img src=x onerror=1>', status: 'open', started: '2026-12-01' }] });
  const head = (title, lede = '', extra = '') => `<h1>${title}</h1>${lede}${extra}`;
  const ctx = { team: t, head, params: new URLSearchParams('s=open'), icon: () => '', tile: () => '', expanded: new Set(), live: { from: 'live' }, now: NOW };
  const html = viewTeam(ctx);
  assert.ok(html.includes('Team') && html.includes('All tasks') && html.includes('Alpha'));
  assert.ok(!html.includes('<img src=x'));
  assert.ok(viewAgent(ctx, 'beta').includes('Reviewing'));
  assert.ok(viewAgent(ctx, 'nobody').includes('not found'));
  assert.ok(viewTeam({ ...ctx, team: null, live: { configured: true } }).includes('not available'));
  assert.ok(teamTodayPanel(t, ctx, NOW).includes('Team today'));
  assert.equal(teamTodayPanel(null, ctx, NOW), '');
});

test('fetchTeam sends no credentials and rejects bad bodies', async () => {
  let seen;
  const ok = await fetchTeam('https://api.example', { fetchImpl: async (url, opts) => { seen = { url, opts }; return { ok: true, status: 200, json: async () => body }; } });
  assert.equal(ok.ok, true);
  assert.equal(seen.url, 'https://api.example/v1/team');
  assert.equal(seen.opts.credentials, 'omit');
  const bad = await fetchTeam('https://api.example', { fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ version: 9 }) }) });
  assert.equal(bad.reason, 'bad');
  const busy = await fetchTeam('https://api.example', { fetchImpl: async () => ({ ok: false, status: 429 }) });
  assert.equal(busy.reason, 'busy');
});

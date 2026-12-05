import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  safeUrl, escapeHtml, ciState, siteState, kpis, columnFor, board, fromApiRepo, mergeRepos, applySearch,
  isRateLimited, resetTime, isFresh, pickNewest, frameableFromHeaders, timeAgo,
} from '../site/js/core.js';

const NOW = Date.parse('2026-12-02T22:00:00Z');
const repo = (o = {}) => ({ name: 'demo', openPRs: 0, openIssues: 0, pushedAt: '2026-11-01T00:00:00Z', ci: null, site: null, homepage: '', ...o });

test('safeUrl keeps http(s) only', () => {
  assert.equal(safeUrl('https://a.example/x'), 'https://a.example/x');
  assert.equal(safeUrl('a.example'), 'https://a.example/');
  assert.equal(safeUrl('javascript:alert(1)'), null);
  assert.equal(safeUrl('data:text/html,hi'), null);
  assert.equal(safeUrl('https://u:p@a.example'), null);
  assert.equal(safeUrl(''), null);
});

test('escapeHtml escapes markup', () => {
  assert.equal(escapeHtml('<img src=x onerror="a">'), '&lt;img src=x onerror=&quot;a&quot;&gt;');
});

test('ciState maps runs', () => {
  assert.equal(ciState(null), 'none');
  assert.equal(ciState({ status: 'in_progress' }), 'running');
  assert.equal(ciState({ status: 'completed', conclusion: 'success' }), 'success');
  assert.equal(ciState({ status: 'completed', conclusion: 'failure' }), 'failing');
});

test('kpis count repos, PRs, issues, failing CI and live sites', () => {
  const k = kpis([
    repo({ openPRs: 2, openIssues: 1, ci: { status: 'completed', conclusion: 'failure' }, homepage: 'https://x.example', site: { ok: true } }),
    repo({ openPRs: 1, homepage: 'https://y.example', site: { ok: false } }),
    repo({ archived: true, openPRs: 9 }),
  ]);
  assert.deepEqual(k, { repos: 2, openPRs: 3, openIssues: 1, failingCI: 1, liveSites: 1 });
});

test('board columns: attention, review, active, quiet', () => {
  assert.equal(columnFor(repo({ ci: { status: 'completed', conclusion: 'failure' } }), NOW), 'attention');
  assert.equal(columnFor(repo({ homepage: 'https://x.example', site: { ok: false } }), NOW), 'attention');
  assert.equal(columnFor(repo({ openPRs: 1 }), NOW), 'review');
  assert.equal(columnFor(repo({ pushedAt: '2026-11-30T00:00:00Z' }), NOW), 'active');
  assert.equal(columnFor(repo(), NOW), 'quiet');
  const b = board([repo({ name: 'a' }), repo({ name: 'b', archived: true })], NOW);
  assert.equal(b.quiet.length, 1);
});

test('fromApiRepo drops private repos', () => {
  assert.equal(fromApiRepo({ name: 'x', private: true }), null);
  assert.equal(fromApiRepo({ name: 'x', private: false, visibility: 'private' }), null);
  const r = fromApiRepo({ name: 'x', full_name: 'Arnold-RG/x', private: false, html_url: 'https://github.com/Arnold-RG/x', homepage: 'javascript:1', open_issues_count: 3 });
  assert.equal(r.homepage, '');
  assert.equal(r.openIssuesAndPRs, 3);
});

test('mergeRepos auto-detects new repos and keeps known details', () => {
  const existing = [repo({ name: 'old', ci: { status: 'completed', conclusion: 'success' }, pushedAt: '2026-11-01T00:00:00Z' })];
  const live = [
    { name: 'old', full_name: 'Arnold-RG/old', private: false, pushed_at: '2026-11-01T00:00:00Z', html_url: 'https://github.com/Arnold-RG/old' },
    { name: 'brand-new', full_name: 'Arnold-RG/brand-new', private: false, pushed_at: '2026-12-02T00:00:00Z', html_url: 'https://github.com/Arnold-RG/brand-new', open_issues_count: 2 },
    { name: 'secret', private: true },
    { name: 'hidden-one', full_name: 'Arnold-RG/hidden-one', private: false },
  ];
  const out = mergeRepos(existing, live, ['hidden-one']);
  assert.deepEqual(out.map((r) => r.name), ['brand-new', 'old']);
  assert.equal(out[0].isNew, true);
  assert.equal(out[1].ci.conclusion, 'success');
});

test('applySearch splits PRs and issues per repo', () => {
  const items = [
    { repository_url: 'https://api.github.com/repos/Arnold-RG/old', number: 4, title: 'Fix', html_url: 'https://github.com/Arnold-RG/old/pull/4', user: { login: 'a' } },
    { repository_url: 'https://api.github.com/repos/Arnold-RG/old', number: 5, title: 'More', html_url: 'https://github.com/Arnold-RG/old/pull/5', user: { login: 'a' } },
  ];
  const [r] = applySearch([repo({ name: 'old', openPRs: 9 })], items, 'pr');
  assert.equal(r.openPRs, 2);
  assert.equal(r.pulls[0].number, 4);
  const [z] = applySearch([repo({ name: 'old', openIssues: 3 })], [], 'issue');
  assert.equal(z.openIssues, 0);
});

test('rate-limit detection and reset time', () => {
  const h = new Map([['x-ratelimit-remaining', '0'], ['x-ratelimit-reset', '1800000000']]);
  assert.equal(isRateLimited(403, h), true);
  assert.equal(isRateLimited(429, new Map()), true);
  assert.equal(isRateLimited(403, new Map([['x-ratelimit-remaining', '12']]), 'Forbidden'), false);
  assert.equal(isRateLimited(403, new Map(), 'API rate limit exceeded for 1.2.3.4'), true);
  assert.equal(resetTime(h, NOW), 1800000000 * 1000);
  assert.equal(resetTime(new Map([['retry-after', '60']]), NOW), NOW + 60000);
});

test('cache freshness and newest data wins', () => {
  assert.equal(isFresh(NOW - 1000, 5000, NOW), true);
  assert.equal(isFresh(NOW - 10000, 5000, NOW), false);
  assert.equal(isFresh(undefined, 5000, NOW), false);
  const snap = { generatedAt: '2026-12-02T20:00:00Z' };
  const cache = { generatedAt: '2026-12-02T21:00:00Z' };
  assert.equal(pickNewest(snap, cache).from, 'cache');
  assert.equal(pickNewest(snap, { generatedAt: '2026-12-01T00:00:00Z' }).from, 'snapshot');
  assert.equal(pickNewest(null, null).from, 'none');
});

test('frameable from headers', () => {
  assert.equal(frameableFromHeaders('DENY', null), false);
  assert.equal(frameableFromHeaders('SAMEORIGIN', null), false);
  assert.equal(frameableFromHeaders(null, "default-src 'self'; frame-ancestors 'none'"), false);
  assert.equal(frameableFromHeaders(null, "frame-ancestors 'self'"), false);
  assert.equal(frameableFromHeaders(null, 'frame-ancestors *'), true);
  assert.equal(frameableFromHeaders(null, null), true);
});

test('siteState and timeAgo', () => {
  assert.equal(siteState(repo()), 'none');
  assert.equal(siteState(repo({ homepage: 'https://x.example' })), 'unknown');
  assert.equal(timeAgo('2026-12-02T21:00:00Z', NOW), '1 h ago');
  assert.equal(timeAgo(null, NOW), 'never');
});

test('bot authors show as "automation"', async () => {
  const { displayAuthor } = await import('../site/js/core.js');
  for (const bot of ['cursor[bot]', 'github-actions[bot]', 'dependabot[bot]', 'Renovate[BOT]']) assert.equal(displayAuthor(bot), 'automation');
  assert.equal(displayAuthor('Arnold-RG'), 'Arnold-RG');
  assert.equal(displayAuthor(''), '');
  const items = [{ repository_url: 'https://api.github.com/repos/Arnold-RG/x', number: 1, title: 'Bump', html_url: 'https://github.com/Arnold-RG/x/pull/1', user: { login: 'cursor[bot]' } }];
  const [r] = applySearch([repo({ name: 'x' })], items, 'pr');
  assert.equal(r.pulls[0].author, 'automation');
});

test('commitsByDay counts loaded commits into the last 14 days, oldest first', async () => {
  const { commitsByDay } = await import('../site/js/core.js');
  const now = Date.parse('2026-12-05T18:00:00');
  const repos = [
    { name: 'a', commits: [{ sha: '1', date: '2026-12-05T09:00:00' }, { sha: '2', date: '2026-12-05T10:00:00' }, { sha: '3', date: '2026-11-01T10:00:00' }] },
    { name: 'b', commits: [{ sha: '1', date: '2026-11-22T12:00:00' }, { sha: 'x', date: 'not a date' }] },
  ];
  const days = commitsByDay(repos, 14, now);
  assert.equal(days.length, 14);
  assert.equal(days[13].count, 2);
  assert.equal(days[0].count, 1);
  assert.equal(days.reduce((n, d) => n + d.count, 0), 3);
});

test('languageShare ranks languages and folds the rest into More', async () => {
  const { languageShare } = await import('../site/js/core.js');
  const repos = [{ language: 'Python' }, { language: 'Python' }, { language: 'HTML' }, { language: '' }, { language: 'Go', archived: true }];
  const out = languageShare(repos, 2);
  assert.deepEqual(out.map((l) => l.name), ['Python', 'HTML', 'More']);
  assert.equal(out[0].pct, 50);
});

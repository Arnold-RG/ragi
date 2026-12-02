#!/usr/bin/env node
// Collect public GitHub data for every public repo of the owner into site/data/projects.json.
// Runs in GitHub Actions with the built-in GITHUB_TOKEN (read-only use) or with no token at all.
// Only public endpoints are used: /users/:owner/repos never returns private repos, and anything
// marked private is dropped again as a second guard. The token is never written anywhere.
import { readFile, writeFile } from 'node:fs/promises';
import { OWNER, fromApiRepo, safeUrl, frameableFromHeaders, displayAuthor } from '../site/js/core.js';

const OUT = new URL('../site/data/projects.json', import.meta.url);
const CONFIG = new URL('../site/data/config.json', import.meta.url);
const token = process.env.GITHUB_TOKEN || '';
const headers = { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'ragi-collector' };
if (token) headers.Authorization = `Bearer ${token}`;

async function gh(path, { allow404 = false } = {}) {
  const res = await fetch('https://api.github.com' + path, { headers });
  if (allow404 && (res.status === 404 || res.status === 409 || res.status === 403)) return null;
  if (!res.ok) throw new Error(`${res.status} on ${path.split('?')[0]}`);
  return res.json();
}

async function checkSite(url) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 25000);
  try {
    const res = await fetch(url, { redirect: 'follow', signal: ctrl.signal, headers: { 'User-Agent': 'ragi-site-check' } });
    await res.body?.cancel();
    return {
      url, ok: res.status < 400, status: res.status,
      frameable: frameableFromHeaders(res.headers.get('x-frame-options'), res.headers.get('content-security-policy')),
      checkedAt: new Date().toISOString(),
    };
  } catch (e) {
    return { url, ok: false, status: 0, error: e.name === 'AbortError' ? 'timeout (may be asleep)' : 'unreachable', frameable: null, checkedAt: new Date().toISOString() };
  } finally { clearTimeout(t); }
}

function mapItem(it) {
  return { number: it.number, title: it.title, url: safeUrl(it.html_url), author: displayAuthor(it.user?.login || ''), createdAt: it.created_at, draft: !!it.draft };
}

async function repoDetail(base) {
  const n = encodeURIComponent(base.name);
  const [commits, pulls, issues, runs, pages, deploys] = await Promise.all([
    gh(`/repos/${OWNER}/${n}/commits?per_page=8`, { allow404: true }),
    gh(`/repos/${OWNER}/${n}/pulls?state=open&per_page=100`, { allow404: true }),
    gh(`/repos/${OWNER}/${n}/issues?state=open&per_page=100`, { allow404: true }),
    gh(`/repos/${OWNER}/${n}/actions/runs?per_page=1`, { allow404: true }),
    base.hasPages ? gh(`/repos/${OWNER}/${n}/pages`, { allow404: true }) : null,
    gh(`/repos/${OWNER}/${n}/deployments?per_page=1`, { allow404: true }),
  ]);
  let deploy = null;
  if (deploys && deploys[0]) {
    const d = deploys[0];
    const st = await gh(`/repos/${OWNER}/${n}/deployments/${d.id}/statuses?per_page=1`, { allow404: true });
    deploy = { environment: d.environment, state: st?.[0]?.state || 'unknown', url: safeUrl(st?.[0]?.environment_url) || null, createdAt: d.created_at };
  }
  const realIssues = (issues || []).filter((i) => !i.pull_request);
  const run = runs?.workflow_runs?.[0];
  return {
    ...base,
    openPRs: (pulls || []).length,
    pulls: (pulls || []).slice(0, 10).map(mapItem),
    openIssues: realIssues.length,
    issues: realIssues.slice(0, 10).map(mapItem),
    commits: (commits || []).map((x) => ({
      sha: (x.sha || '').slice(0, 7), message: (x.commit?.message || '').split('\n')[0],
      url: safeUrl(x.html_url), author: displayAuthor(x.author?.login || x.commit?.author?.name || ''), date: x.commit?.author?.date || null,
    })),
    ci: run ? { name: run.name, status: run.status, conclusion: run.conclusion, url: safeUrl(run.html_url), branch: run.head_branch, createdAt: run.created_at } : null,
    pages: pages ? { status: pages.status || 'built', url: safeUrl(pages.html_url), source: pages.build_type || '' } : null,
    deploy,
    site: base.homepage ? await checkSite(base.homepage) : null,
  };
}

const config = JSON.parse(await readFile(CONFIG, 'utf8'));
const hidden = new Set((config.hiddenRepos || []).map((s) => s.toLowerCase()));
let list = [];
for (let page = 1; page <= 10; page++) {
  const batch = await gh(`/users/${OWNER}/repos?type=owner&sort=pushed&per_page=100&page=${page}`);
  list = list.concat(batch);
  if (batch.length < 100) break;
}
const publicRepos = list.map(fromApiRepo).filter(Boolean).filter((r) => !hidden.has(r.name.toLowerCase()));
const repos = [];
for (const r of publicRepos) repos.push(await repoDetail(r));
for (const r of repos) delete r.openIssuesAndPRs;

const data = { schema: 1, owner: OWNER, generatedAt: new Date().toISOString(), source: 'snapshot', repos };
let previous = null;
try { previous = JSON.parse(await readFile(OUT, 'utf8')); } catch { /* first run */ }
const strip = (d) => JSON.stringify({ ...d, generatedAt: null, repos: d.repos.map((r) => ({ ...r, site: r.site ? { ...r.site, checkedAt: null } : null })) });
if (previous && strip(previous) === strip(data) && process.env.RAGI_FORCE_WRITE !== '1') {
  console.log(`No change across ${repos.length} public repos; snapshot left as is.`);
} else {
  await writeFile(OUT, JSON.stringify(data, null, 2) + '\n');
  console.log(`Wrote ${repos.length} public repos to site/data/projects.json`);
}

// Live GitHub layer: unauthenticated, public data only, cached, rate-limit aware.
// There is no token anywhere in the browser app, by design.
import {
  OWNER, CACHE_KEY, DETAIL_KEY, LIMIT_KEY, LIVE_TTL_MS, DETAIL_TTL_MS, MIN_REMAINING,
  isRateLimited, resetTime, displayAuthor, isFresh, mergeRepos, applySearch, fromApiRepo, safeUrl,
} from './core.js';

const API = 'https://api.github.com';

export function createGitHub({ fetchImpl = globalThis.fetch?.bind(globalThis), storage = globalThis.localStorage, now = () => Date.now() } = {}) {
  const read = (k) => { try { return JSON.parse(storage.getItem(k) || 'null'); } catch { return null; } };
  const write = (k, v) => { try { storage.setItem(k, JSON.stringify(v)); } catch { /* storage full or blocked: run without cache */ } };

  function limitState() {
    const l = read(LIMIT_KEY);
    if (l && l.until > now()) return l;
    return null;
  }

  async function get(path, { search = false } = {}) {
    const blocked = limitState();
    if (blocked && (!search || blocked.core === false)) {
      const err = new Error('rate-limited'); err.rateLimited = true; err.until = blocked.until; throw err;
    }
    const res = await fetchImpl(API + path, { headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' } });
    const remaining = res.headers.get('x-ratelimit-remaining');
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      if (isRateLimited(res.status, res.headers, body)) {
        const until = resetTime(res.headers, now());
        if (!search) write(LIMIT_KEY, { until, at: now(), core: true });
        const err = new Error('rate-limited'); err.rateLimited = true; err.until = until; throw err;
      }
      const err = new Error(`GitHub ${res.status}`); err.status = res.status; throw err;
    }
    if (!search && remaining !== null && Number(remaining) < MIN_REMAINING) {
      write(LIMIT_KEY, { until: resetTime(res.headers, now()), at: now(), core: true, reserve: true });
    }
    return res.json();
  }

  function cached() { return read(CACHE_KEY); }

  /** Refresh the repo list, open PRs and open issues: 1 core call + 2 search calls. */
  async function refreshList(base, { force = false, hidden = [] } = {}) {
    const c = read(CACHE_KEY);
    if (!force && c && isFresh(c.liveAt, LIVE_TTL_MS, now())) return { data: null, live: false, reason: 'fresh' };
    let repos = [];
    for (let page = 1; page <= 5; page++) {
      const batch = await get(`/users/${OWNER}/repos?type=owner&sort=pushed&per_page=100&page=${page}`);
      repos = repos.concat(batch.map(fromApiRepo).filter(Boolean));
      if (batch.length < 100) break;
    }
    let merged = mergeRepos(base?.repos || [], repos, hidden);
    const notes = [];
    try {
      const prs = await get(`/search/issues?q=${encodeURIComponent(`user:${OWNER} is:pr is:open`)}&per_page=100`, { search: true });
      merged = applySearch(merged, prs.items, 'pr');
    } catch (e) { notes.push(e.rateLimited ? 'pr-search-limited' : 'pr-search-failed'); }
    try {
      const iss = await get(`/search/issues?q=${encodeURIComponent(`user:${OWNER} is:issue is:open`)}&per_page=100`, { search: true });
      merged = applySearch(merged, iss.items, 'issue');
    } catch (e) { notes.push(e.rateLimited ? 'issue-search-limited' : 'issue-search-failed'); }
    const data = { ...(base || {}), owner: OWNER, repos: merged, generatedAt: new Date(now()).toISOString(), liveAt: now(), source: 'live' };
    write(CACHE_KEY, data);
    return { data, live: true, notes };
  }

  /** Commits, last CI run and deploy status for one repo, cached per repo. */
  async function refreshDetail(repo, { force = false } = {}) {
    const key = DETAIL_KEY + repo.name.toLowerCase();
    const c = read(key);
    if (!force && c && isFresh(c.at, DETAIL_TTL_MS, now()) && c.pushedAt === repo.pushedAt) return { detail: c, live: false };
    const n = encodeURIComponent(repo.name);
    const detail = { at: now(), pushedAt: repo.pushedAt };
    try {
      const commits = await get(`/repos/${OWNER}/${n}/commits?per_page=8`);
      detail.commits = commits.map((x) => ({
        sha: (x.sha || '').slice(0, 7), message: (x.commit?.message || '').split('\n')[0],
        url: safeUrl(x.html_url), author: displayAuthor(x.author?.login || x.commit?.author?.name || ''), date: x.commit?.author?.date || null,
      }));
    } catch (e) { if (e.rateLimited) throw e; detail.commits = []; }
    try {
      const runs = await get(`/repos/${OWNER}/${n}/actions/runs?per_page=1`);
      const r = runs.workflow_runs?.[0];
      detail.ci = r ? { name: r.name, status: r.status, conclusion: r.conclusion, url: safeUrl(r.html_url), branch: r.head_branch, createdAt: r.created_at } : null;
    } catch (e) { if (e.rateLimited) throw e; detail.ci = repo.ci ?? null; }
    write(key, detail);
    return { detail, live: true };
  }

  return { get, cached, refreshList, refreshDetail, limitState };
}

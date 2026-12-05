// RAGI core: pure functions shared by the browser app, the data collector and the tests.
// No DOM access and no network access here.

export const OWNER = 'Arnold-RG';
export const CACHE_KEY = 'ragi:data:v1';
export const DETAIL_KEY = 'ragi:detail:v1:';
export const LIMIT_KEY = 'ragi:ratelimit:v1';
export const LIVE_TTL_MS = 10 * 60 * 1000;     // refresh the repo list at most every 10 minutes
export const DETAIL_TTL_MS = 15 * 60 * 1000;   // per-project commits / CI at most every 15 minutes
export const MIN_REMAINING = 3;                // keep a few calls in reserve
export const DAY_MS = 24 * 60 * 60 * 1000;

/** Only http(s) links are ever rendered or opened. */
export function safeUrl(raw) {
  if (!raw || typeof raw !== 'string') return null;
  let s = raw.trim();
  if (!s) return null;
  if (!/^[a-z][a-z0-9+.-]*:/i.test(s)) s = 'https://' + s;
  try {
    const u = new URL(s);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    if (/^[a-z]+:\/\/[^/]*@/i.test(u.href)) return null; // no embedded credentials
    return u.href;
  } catch {
    return null;
  }
}

/** Bot accounts (any GitHub user name ending in [bot]) are shown as the generic word 'automation'. */
export function displayAuthor(name) {
  const v = String(name ?? '').trim();
  if (/\[bot\]$/i.test(v)) return 'automation';
  return v;
}

export function escapeHtml(v) {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function timeAgo(iso, now = Date.now()) {
  if (!iso) return 'never';
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return 'unknown';
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 60) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  if (d < 30) return `${d} d ago`;
  const mo = Math.round(d / 30);
  if (mo < 12) return `${mo} mo ago`;
  return `${Math.round(mo / 12)} y ago`;
}

/** CI state from a workflow run: success | failing | running | none */
export function ciState(ci) {
  if (!ci) return 'none';
  if (ci.status && ci.status !== 'completed') return 'running';
  if (ci.conclusion === 'success' || ci.conclusion === 'skipped' || ci.conclusion === 'neutral') return 'success';
  if (['failure', 'timed_out', 'startup_failure', 'action_required', 'cancelled'].includes(ci.conclusion)) return 'failing';
  return 'none';
}

/** Live-site state: up | down | unknown | none */
export function siteState(repo) {
  if (!safeUrl(repo.homepage)) return 'none';
  if (!repo.site) return 'unknown';
  return repo.site.ok ? 'up' : 'down';
}

export function kpis(repos) {
  const list = repos.filter((r) => !r.archived);
  return {
    repos: list.length,
    openPRs: list.reduce((n, r) => n + (r.openPRs || 0), 0),
    openIssues: list.reduce((n, r) => n + (r.openIssues || 0), 0),
    failingCI: list.filter((r) => ciState(r.ci) === 'failing').length,
    liveSites: list.filter((r) => siteState(r) === 'up' || (siteState(r) === 'unknown' && safeUrl(r.homepage))).length,
  };
}

export const COLUMNS = [
  { id: 'attention', title: 'Needs attention', hint: 'Failing CI or site down' },
  { id: 'review', title: 'In review', hint: 'Open pull requests' },
  { id: 'active', title: 'Active', hint: 'Pushed in the last 14 days' },
  { id: 'quiet', title: 'Quiet', hint: 'No recent pushes' },
];

export function columnFor(repo, now = Date.now()) {
  if (ciState(repo.ci) === 'failing' || siteState(repo) === 'down') return 'attention';
  if ((repo.openPRs || 0) > 0) return 'review';
  const pushed = Date.parse(repo.pushedAt || '');
  if (!Number.isNaN(pushed) && now - pushed <= 14 * DAY_MS) return 'active';
  return 'quiet';
}

export function board(repos, now = Date.now()) {
  const cols = Object.fromEntries(COLUMNS.map((c) => [c.id, []]));
  for (const r of repos) if (!r.archived) cols[columnFor(r, now)].push(r);
  for (const id of Object.keys(cols)) cols[id].sort((a, b) => Date.parse(b.pushedAt || 0) - Date.parse(a.pushedAt || 0));
  return cols;
}

/** Map a /users/:owner/repos item to the RAGI repo shape. Private repos are dropped. */
export function fromApiRepo(r) {
  if (!r || r.private || (r.visibility && r.visibility !== 'public')) return null;
  return {
    name: r.name,
    fullName: r.full_name,
    description: r.description || '',
    url: r.html_url,
    homepage: safeUrl(r.homepage) || '',
    language: r.language || '',
    topics: Array.isArray(r.topics) ? r.topics : [],
    stars: r.stargazers_count || 0,
    archived: !!r.archived,
    fork: !!r.fork,
    hasPages: !!r.has_pages,
    defaultBranch: r.default_branch || 'main',
    pushedAt: r.pushed_at || null,
    updatedAt: r.updated_at || null,
    createdAt: r.created_at || null,
    // open_issues_count counts issues and PRs together; split later when PR data arrives.
    openIssuesAndPRs: r.open_issues_count || 0,
  };
}

/**
 * Merge a live repo list into existing data. New repos are added (auto-detect);
 * repos that vanished from the public list are removed; known per-repo details are kept.
 */
export function mergeRepos(existing, liveRepos, hidden = []) {
  const byName = new Map((existing || []).map((r) => [r.name.toLowerCase(), r]));
  const hide = new Set(hidden.map((h) => h.toLowerCase()));
  const out = [];
  for (const raw of liveRepos) {
    const live = raw && raw.fullName ? raw : fromApiRepo(raw);
    if (!live || hide.has(live.name.toLowerCase())) continue;
    const old = byName.get(live.name.toLowerCase());
    const merged = { ...(old || { openPRs: 0, openIssues: 0, pulls: [], issues: [], commits: [], ci: null, pages: null, deploy: null, site: null, isNew: true }), ...live };
    if (old && old.pushedAt !== live.pushedAt) merged.detailStale = true; // commits / CI refresh on the project page
    if (old && !live.homepage) merged.site = null;
    if (old && old.homepage !== live.homepage) merged.site = null;
    if (!old) merged.openIssues = live.openIssuesAndPRs; // best guess until search data arrives
    out.push(merged);
  }
  return out.sort((a, b) => Date.parse(b.pushedAt || 0) - Date.parse(a.pushedAt || 0));
}

/** Apply /search/issues results (open PRs or open issues across the owner's repos). */
export function applySearch(repos, items, kind) {
  const per = new Map();
  for (const it of items || []) {
    const m = /\/repos\/[^/]+\/([^/]+)$/.exec(it.repository_url || '');
    if (!m) continue;
    const key = m[1].toLowerCase();
    if (!per.has(key)) per.set(key, []);
    per.get(key).push({
      number: it.number,
      title: it.title,
      url: safeUrl(it.html_url),
      author: displayAuthor(it.user?.login || ''),
      createdAt: it.created_at,
      draft: !!it.draft,
    });
  }
  return repos.map((r) => {
    const list = per.get(r.name.toLowerCase()) || [];
    return kind === 'pr'
      ? { ...r, openPRs: list.length, pulls: list.slice(0, 10) }
      : { ...r, openIssues: list.length, issues: list.slice(0, 10) };
  });
}

/** Decide whether a GitHub response means "rate limited". */
export function isRateLimited(status, headers, bodyText = '') {
  const remaining = headers?.get ? headers.get('x-ratelimit-remaining') : headers?.['x-ratelimit-remaining'];
  if (status === 429) return true;
  if (status === 403 && (remaining === '0' || /rate limit/i.test(bodyText))) return true;
  return false;
}

export function resetTime(headers, now = Date.now()) {
  const reset = headers?.get ? headers.get('x-ratelimit-reset') : headers?.['x-ratelimit-reset'];
  const retry = headers?.get ? headers.get('retry-after') : headers?.['retry-after'];
  if (reset && /^\d+$/.test(reset)) return Number(reset) * 1000;
  if (retry && /^\d+$/.test(retry)) return now + Number(retry) * 1000;
  return now + 15 * 60 * 1000;
}

export function isFresh(savedAt, ttl, now = Date.now()) {
  return typeof savedAt === 'number' && now - savedAt < ttl;
}

/** Pick the newer of the shipped snapshot and the browser cache. */
export function pickNewest(snapshot, cached) {
  const s = snapshot ? Date.parse(snapshot.generatedAt || 0) : -1;
  const c = cached ? Date.parse(cached.generatedAt || 0) : -1;
  if (c > s) return { data: cached, from: 'cache' };
  if (snapshot) return { data: snapshot, from: 'snapshot' };
  if (cached) return { data: cached, from: 'cache' };
  return { data: null, from: 'none' };
}

/**
 * Can this page be shown in an iframe? Reads X-Frame-Options and CSP frame-ancestors.
 * Returns true, false, or null (unknown).
 */
export function frameableFromHeaders(xfo, csp) {
  if (xfo && /deny|sameorigin/i.test(xfo)) return false;
  if (csp) {
    const m = /frame-ancestors\s+([^;]+)/i.exec(csp);
    if (m) {
      const v = m[1].trim();
      if (/'none'/.test(v)) return false;
      if (!/(^|\s)\*(\s|$)/.test(v) && !/https:(\s|$)/.test(v)) return false;
    }
  }
  return true;
}

/** Commits per day for the last `days` days (oldest first), from the commits RAGI has loaded. */
export function commitsByDay(repos, days = 14, now = Date.now()) {
  const end = new Date(now); end.setHours(0, 0, 0, 0);
  const start = end.getTime() - (days - 1) * DAY_MS;
  const out = Array.from({ length: days }, (_, i) => ({ day: new Date(start + i * DAY_MS).toISOString().slice(0, 10), date: start + i * DAY_MS, count: 0 }));
  const seen = new Set();
  for (const r of repos || []) {
    for (const c of r.commits || []) {
      const t = Date.parse(c.date || '');
      if (Number.isNaN(t) || t > now) continue;
      const key = (r.name || '') + ':' + (c.sha || c.url || t);
      if (seen.has(key)) continue;
      seen.add(key);
      const d = new Date(t); d.setHours(0, 0, 0, 0);
      const i = Math.round((d.getTime() - start) / DAY_MS);
      if (i >= 0 && i < days) out[i].count += 1;
    }
  }
  return out;
}

/** Most used languages across non-archived repos: [{ name, count, pct }], biggest first. */
export function languageShare(repos, top = 5) {
  const list = (repos || []).filter((r) => !r.archived);
  const counts = new Map();
  for (const r of list) { const l = r.language || 'Other'; counts.set(l, (counts.get(l) || 0) + 1); }
  const total = list.length || 1;
  const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const head = sorted.slice(0, top);
  const rest = sorted.slice(top).reduce((n, [, c]) => n + c, 0);
  if (rest) head.push(['More', rest]);
  return head.map(([name, count]) => ({ name, count, pct: Math.round((count / total) * 100) }));
}

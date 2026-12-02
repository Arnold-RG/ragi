// RAGI browser app: static, no accounts, public GitHub data only, never shows money.
import {
  COLUMNS, MONEY_HUB_URL, board, displayAuthor, ciState, escapeHtml as h, kpis, pickNewest, safeUrl, siteState, timeAgo,
  DETAIL_KEY, CACHE_KEY, LIMIT_KEY, OWNER,
} from './core.js';
import { createGitHub } from './github.js';

const gh = createGitHub();
const COL_LIMIT = 5;
const state = { expanded: new Set(), data: null, from: 'none', config: { hiddenRepos: [] }, banner: null, busy: false, snapshotAt: null };
const $view = document.getElementById('view');
const $banner = document.getElementById('banner');
const $status = document.getElementById('side-status');

const fmtTime = (ms) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const repos = () => (state.data?.repos || []);
const findRepo = (name) => repos().find((r) => r.name.toLowerCase() === String(name).toLowerCase());

function detailFor(repo) {
  try { return JSON.parse(localStorage.getItem(DETAIL_KEY + repo.name.toLowerCase()) || 'null'); } catch { return null; }
}
function withDetail(repo) {
  const d = detailFor(repo);
  if (!d) return repo;
  const newer = !repo.commits?.length || (d.commits?.[0]?.date && Date.parse(d.commits[0].date) >= Date.parse(repo.commits?.[0]?.date || 0));
  return { ...repo, commits: newer && d.commits?.length ? d.commits : repo.commits, ci: d.ci !== undefined && newer ? d.ci : repo.ci };
}

/* ---------- small render helpers ---------- */
function ciBadge(ci) {
  const s = ciState(ci);
  if (s === 'success') return '<span class="badge ok">CI passing</span>';
  if (s === 'failing') return '<span class="badge bad">CI failing</span>';
  if (s === 'running') return '<span class="badge warn">CI running</span>';
  return '<span class="badge">No CI</span>';
}
function siteBadge(repo) {
  const s = siteState(repo);
  if (s === 'up') return '<span class="badge ok">Site up</span>';
  if (s === 'down') return `<span class="badge bad">Site ${repo.site?.status ? h(repo.site.status) : 'down'}</span>`;
  if (s === 'unknown') return '<span class="badge sky">Site</span>';
  return '';
}
function countBadges(repo) {
  const out = [];
  if (repo.openPRs) out.push(`<span class="badge sky plain">${repo.openPRs} PR${repo.openPRs > 1 ? 's' : ''}</span>`);
  if (repo.openIssues) out.push(`<span class="badge warn plain">${repo.openIssues} issue${repo.openIssues > 1 ? 's' : ''}</span>`);
  return out.join('');
}
function openButtons(repo, { compact = false } = {}) {
  const site = safeUrl(repo.homepage);
  const btns = [];
  if (site) btns.push(`<a class="btn primary" href="#/view/${encodeURIComponent(repo.name)}">Open${compact ? '' : ' site'}</a>`);
  btns.push(`<a class="btn" href="#/project/${encodeURIComponent(repo.name)}">Details</a>`);
  return btns.join('');
}
function card(repo) {
  return `<li class="card">
    <a class="title" href="#/project/${encodeURIComponent(repo.name)}">${h(repo.name)}</a>${repo.isNew ? '<span class="new-tag">NEW</span>' : ''}
    <p>${h(repo.description || 'No description yet.')}</p>
    <div class="badges">${ciBadge(repo.ci)}${siteBadge(repo)}${countBadges(repo)}</div>
    <div class="row small muted">Pushed ${h(timeAgo(repo.pushedAt))}${repo.language ? ' · ' + h(repo.language) : ''}</div>
    <div class="row">${openButtons(repo, { compact: true })}</div>
  </li>`;
}
function head(title, lede, extra = '') {
  return `<div class="head"><div><h1>${h(title)}</h1>${lede ? `<p class="lede">${lede}</p>` : ''}</div><div class="row">${extra}</div></div>`;
}
const refreshBtn = () => `<button class="btn" type="button" data-action="refresh"${state.busy ? ' disabled' : ''}>${state.busy ? 'Refreshing…' : 'Refresh'}</button>`;
function updatedLine() {
  if (!state.data) return '';
  const src = { live: 'live from GitHub', snapshot: 'from the published snapshot', cache: 'from this browser’s cache' }[state.from] || '';
  return `${repos().length} public repos · updated ${h(timeAgo(state.data.generatedAt))} ${src}`;
}

/* ---------- views ---------- */
function viewDashboard() {
  const k = kpis(repos());
  const cols = board(repos());
  const commits = repos().map(withDetail).flatMap((r) => (r.commits || []).slice(0, 3).map((c) => ({ ...c, repo: r.name })))
    .sort((a, b) => Date.parse(b.date || 0) - Date.parse(a.date || 0)).slice(0, 8);
  return `${head('Dashboard', updatedLine(), refreshBtn())}
  <section class="kpis" aria-label="Key numbers">
    <a class="kpi" href="#/projects"><div class="label">Repos</div><div class="value">${k.repos}</div></a>
    <a class="kpi" href="#/projects?f=prs"><div class="label">Open PRs</div><div class="value">${k.openPRs}</div></a>
    <a class="kpi" href="#/projects?f=issues"><div class="label">Open issues</div><div class="value">${k.openIssues}</div></a>
    <a class="kpi ${k.failingCI ? 'bad' : 'good'}" href="#/projects?f=failing"><div class="label">Failing CI</div><div class="value">${k.failingCI}</div></a>
    <a class="kpi" href="#/sites"><div class="label">Live sites</div><div class="value">${k.liveSites}</div></a>
  </section>
  <section class="board" aria-label="Projects board">
    ${COLUMNS.map((c) => `<div class="col"><div class="col-head"><h2>${h(c.title)}</h2><span class="count">${cols[c.id].length}</span></div>
      <p class="col-hint">${h(c.hint)}</p>
      <ul class="cards">${(state.expanded.has(c.id) ? cols[c.id] : cols[c.id].slice(0, COL_LIMIT)).map(card).join('') || '<li class="empty">Nothing here.</li>'}</ul>
      ${cols[c.id].length > COL_LIMIT ? `<button class="btn more" type="button" data-action="toggle-col" data-col="${c.id}" aria-expanded="${state.expanded.has(c.id)}">${state.expanded.has(c.id) ? 'Show fewer' : `Show all ${cols[c.id].length}`}</button>` : ''}</div>`).join('')}
  </section>
  <section class="panel mt"  aria-label="Latest commits">
    <h2>Latest commits</h2>
    <ul class="list">${commits.map((c) => `<li><div class="main"><a href="${h(c.url || '#')}" target="_blank" rel="noopener noreferrer">${h(c.message)}</a>
      <div class="meta"><a href="#/project/${encodeURIComponent(c.repo)}">${h(c.repo)}</a> · <code>${h(c.sha)}</code> · ${h(timeAgo(c.date))}</div></div></li>`).join('') || '<li class="empty">No commits loaded yet.</li>'}</ul>
    <p class="small"><a href="#/activity">All activity</a></p>
  </section>`;
}

const FILTERS = { all: 'All repos', prs: 'With open PRs', issues: 'With open issues', failing: 'Failing CI', live: 'With a live site', archived: 'Archived' };
function viewProjects(params) {
  const f = FILTERS[params.get('f')] ? params.get('f') : 'all';
  const q = (params.get('q') || '').toLowerCase();
  let list = repos().filter((r) => (f === 'archived' ? r.archived : !r.archived));
  if (f === 'prs') list = list.filter((r) => r.openPRs > 0);
  if (f === 'issues') list = list.filter((r) => r.openIssues > 0);
  if (f === 'failing') list = list.filter((r) => ciState(r.ci) === 'failing');
  if (f === 'live') list = list.filter((r) => safeUrl(r.homepage));
  if (q) list = list.filter((r) => (r.name + ' ' + r.description + ' ' + r.language + ' ' + (r.topics || []).join(' ')).toLowerCase().includes(q));
  return `${head('Projects', updatedLine(), refreshBtn())}
  <form class="toolbar" role="search" data-form="projects">
    <input class="input" id="q" name="q" type="search" placeholder="Search projects" value="${h(params.get('q') || '')}" aria-label="Search projects">
    <select class="input" name="f" aria-label="Filter">${Object.entries(FILTERS).map(([v, t]) => `<option value="${v}"${v === f ? ' selected' : ''}>${t}</option>`).join('')}</select>
  </form>
  <div class="panel"><table class="repo-table"><thead><tr><th>Project</th><th>Status</th><th class="mobile-only-hide">Last push</th><th>Open</th></tr></thead><tbody>
  ${list.map((r) => `<tr><td><a href="#/project/${encodeURIComponent(r.name)}"><strong>${h(r.name)}</strong></a>${r.isNew ? '<span class="new-tag">NEW</span>' : ''}<div class="small muted">${h(r.description || '')}</div></td>
    <td><div class="badges">${ciBadge(r.ci)}${siteBadge(r)}${countBadges(r)}</div></td>
    <td class="small muted mobile-only-hide">${h(timeAgo(r.pushedAt))}</td>
    <td><div class="row">${openButtons(r, { compact: true })}</div></td></tr>`).join('') || '<tr><td colspan="4" class="empty">No projects match.</td></tr>'}
  </tbody></table></div>`;
}

function itemList(items, empty) {
  return `<ul class="list">${(items || []).map((i) => `<li><div class="main"><a href="${h(i.url || '#')}" target="_blank" rel="noopener noreferrer">#${h(i.number)} ${h(i.title)}</a>
    <div class="meta">${i.draft ? 'Draft · ' : ''}${h(displayAuthor(i.author))} · opened ${h(timeAgo(i.createdAt))}</div></div></li>`).join('') || `<li class="empty">${h(empty)}</li>`}</ul>`;
}
function viewProject(name) {
  const base = findRepo(name);
  if (!base) return `${head('Project not found', 'It may be private, renamed or hidden.')}<a class="btn" href="#/projects">All projects</a>`;
  const r = withDetail(base);
  const site = safeUrl(r.homepage);
  const ci = r.ci;
  queueDetail(base);
  return `<div class="crumbs"><a href="#/projects">← All projects</a></div>
  ${head(r.name, h(r.description || 'No description yet.'))}
  <div class="row">${site ? `<a class="btn primary" href="#/view/${encodeURIComponent(r.name)}">Open site in RAGI</a><a class="btn" href="${h(site)}" target="_blank" rel="noopener noreferrer">New tab ↗</a>` : ''}
    <a class="btn" href="${h(safeUrl(r.url) || '#')}" target="_blank" rel="noopener noreferrer">GitHub ↗</a></div>
  <div class="facts">
    <div class="fact"><div class="k">Build (CI)</div><div class="v">${ciBadge(ci)}</div>${ci?.url ? `<a class="small" href="${h(ci.url)}" target="_blank" rel="noopener noreferrer">${h(ci.name || 'Last run')} · ${h(timeAgo(ci.createdAt))}</a>` : ''}</div>
    <div class="fact"><div class="k">Live site</div><div class="v">${site ? siteBadge(r) || '—' : 'None'}</div>${r.site?.checkedAt ? `<div class="small muted">checked ${h(timeAgo(r.site.checkedAt))}</div>` : ''}</div>
    <div class="fact"><div class="k">GitHub Pages</div><div class="v">${r.pages ? h(r.pages.status || 'on') : (r.hasPages ? 'On' : 'Off')}</div></div>
    <div class="fact"><div class="k">Last deploy</div><div class="v">${r.deploy ? `${h(r.deploy.environment)}: ${h(r.deploy.state)}` : '—'}</div>${r.deploy?.createdAt ? `<div class="small muted">${h(timeAgo(r.deploy.createdAt))}</div>` : ''}</div>
    <div class="fact"><div class="k">Last push</div><div class="v">${h(timeAgo(r.pushedAt))}</div></div>
    <div class="fact"><div class="k">Language</div><div class="v">${h(r.language || '—')}</div></div>
  </div>
  <div class="grid-2">
    <section class="panel"><h2>Latest commits</h2><ul class="list">${(r.commits || []).map((c) => `<li><div class="main"><a href="${h(c.url || '#')}" target="_blank" rel="noopener noreferrer">${h(c.message)}</a>
      <div class="meta"><code>${h(c.sha)}</code> · ${h(displayAuthor(c.author))} · ${h(timeAgo(c.date))}</div></div></li>`).join('') || '<li class="empty">No commits loaded.</li>'}</ul></section>
    <section class="panel"><h2>Open pull requests (${r.openPRs || 0})</h2>${itemList(r.pulls, 'No open pull requests.')}
      <h2 class="mt">Open issues (${r.openIssues || 0})</h2>${itemList(r.issues, 'No open issues.')}</section>
  </div>`;
}

function viewActivity() {
  const all = repos().map(withDetail).flatMap((r) => (r.commits || []).map((c) => ({ ...c, repo: r.name })))
    .sort((a, b) => Date.parse(b.date || 0) - Date.parse(a.date || 0)).slice(0, 60);
  const prs = repos().flatMap((r) => (r.pulls || []).map((p) => ({ ...p, repo: r.name }))).sort((a, b) => Date.parse(b.createdAt || 0) - Date.parse(a.createdAt || 0)).slice(0, 20);
  return `${head('Activity', 'Latest commits and pull requests across every public repo.', refreshBtn())}
  <div class="grid-2">
  <section class="panel"><h2>Commits</h2><ul class="list">${all.map((c) => `<li><div class="main"><a href="${h(c.url || '#')}" target="_blank" rel="noopener noreferrer">${h(c.message)}</a>
    <div class="meta"><a href="#/project/${encodeURIComponent(c.repo)}">${h(c.repo)}</a> · <code>${h(c.sha)}</code> · ${h(timeAgo(c.date))}</div></div></li>`).join('') || '<li class="empty">No commits loaded yet.</li>'}</ul></section>
  <section class="panel"><h2>Open pull requests</h2><ul class="list">${prs.map((p) => `<li><div class="main"><a href="${h(p.url || '#')}" target="_blank" rel="noopener noreferrer">${h(p.title)}</a>
    <div class="meta"><a href="#/project/${encodeURIComponent(p.repo)}">${h(p.repo)}</a> · #${h(p.number)} · ${h(timeAgo(p.createdAt))}</div></div></li>`).join('') || '<li class="empty">No open pull requests.</li>'}</ul></section>
  </div>`;
}

function viewSites() {
  const list = repos().filter((r) => !r.archived && safeUrl(r.homepage));
  return `${head('Live sites', 'Every project with a website or demo. Open it inside RAGI or in a new tab.', refreshBtn())}
  <div class="sites">${list.map((r) => `<article class="card"><a class="title" href="#/project/${encodeURIComponent(r.name)}">${h(r.name)}</a>
    <div class="site-url">${h(safeUrl(r.homepage))}</div>
    <div class="badges">${siteBadge(r)}${r.site?.frameable === false ? '<span class="badge plain">Opens in new tab</span>' : ''}</div>
    <div class="row">${r.site?.frameable === false ? '' : `<a class="btn primary" href="#/view/${encodeURIComponent(r.name)}">Open in RAGI</a>`}
    <a class="btn" href="${h(safeUrl(r.homepage))}" target="_blank" rel="noopener noreferrer">New tab ↗</a></div></article>`).join('') || '<p class="empty">No live sites listed.</p>'}</div>`;
}

function viewViewer(name) {
  const r = findRepo(name);
  const url = r && safeUrl(r.homepage);
  if (!url) return `${head('Nothing to open', 'This project has no website link.')}<a class="btn" href="#/sites">Live sites</a>`;
  const bar = `<div class="viewer-bar"><a class="btn" href="#/project/${encodeURIComponent(r.name)}">← ${h(r.name)}</a>
    <span class="where">${h(url)}</span>
    <button class="btn" type="button" data-action="reload-frame">Reload</button>
    <a class="btn primary" href="${h(url)}" target="_blank" rel="noopener noreferrer">New tab ↗</a></div>`;
  if (r.site?.frameable === false) {
    return `<div class="viewer">${bar}<div class="fallback"><h2>This site can’t be shown inside RAGI</h2>
      <p class="muted">It tells browsers not to load it inside other pages, which is a normal security setting. Open it in a new tab instead.</p>
      <a class="btn primary" href="${h(url)}" target="_blank" rel="noopener noreferrer">Open ${h(r.name)} ↗</a></div></div>`;
  }
  return `<div class="viewer">${bar}
    <p class="small muted m0">Blank or slow? Some free hosts take up to a minute to wake, and some sites block embedding. Use “New tab” then.</p>
    <div class="frame-wrap"><iframe id="site-frame" src="${h(url)}" title="${h(r.name)} website" loading="eager" referrerpolicy="no-referrer"
      sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox"></iframe></div></div>`;
}

function viewData() {
  const limit = gh.limitState();
  let cache = null;
  try { cache = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null'); } catch { /* ignore */ }
  return `${head('Data', 'Where the numbers come from. RAGI reads public GitHub data only and needs no account.', refreshBtn())}
  <div class="grid-2">
    <section class="panel"><h2>Sources</h2><ul class="list">
      <li><div class="main"><strong>Published snapshot</strong><div class="meta">${state.snapshotAt ? 'Built ' + h(timeAgo(state.snapshotAt)) + ' by a scheduled GitHub Action, with no rate limit for visitors.' : 'Not available.'}</div></div></li>
      <li><div class="main"><strong>Live GitHub API</strong><div class="meta">Public, unauthenticated: new repos, open PRs and issues refresh every 10 minutes; commits and CI per project every 15 minutes.</div></div></li>
      <li><div class="main"><strong>This browser’s cache</strong><div class="meta">${cache?.generatedAt ? 'Saved ' + h(timeAgo(cache.generatedAt)) : 'Empty'}</div></div></li>
      <li><div class="main"><strong>GitHub rate limit</strong><div class="meta">${limit ? `Reached. Showing cached data. Live refresh resumes at ${h(fmtTime(limit.until))}.` : 'OK'}</div></div></li>
    </ul>
    <div class="row mt"><button class="btn" type="button" data-action="clear-cache">Clear this browser’s cache</button></div></section>
    <section class="panel"><h2>Account owner</h2><p class="muted">GitHub user <a href="https://github.com/${OWNER}" target="_blank" rel="noopener noreferrer">${OWNER}</a>. Only public repositories are listed. New public repos appear automatically.</p>
      <h2>Money</h2><p class="muted">RAGI never shows money. That lives in Our Money Hub.</p>
      <a class="btn" href="${MONEY_HUB_URL}" target="_blank" rel="noopener noreferrer">Open Our Money Hub ↗</a></section>
  </div>`;
}

/* ---------- router ---------- */
function parseHash() {
  const raw = location.hash.replace(/^#/, '') || '/';
  const [path, qs] = raw.split('?');
  const parts = path.split('/').filter(Boolean).map(decodeURIComponent);
  return { parts, params: new URLSearchParams(qs || '') };
}
function render() {
  const { parts, params } = parseHash();
  const route = parts[0] || 'dashboard';
  const nav = { dashboard: 'dashboard', projects: 'projects', project: 'projects', activity: 'activity', sites: 'sites', view: 'sites', data: 'data' }[route] || 'dashboard';
  document.querySelectorAll('#nav a').forEach((a) => { if (a.dataset.route === nav) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
  if (!state.data) { $view.innerHTML = head('Loading projects…', 'Reading the published snapshot.'); return; }
  const html = {
    dashboard: () => viewDashboard(),
    projects: () => viewProjects(params),
    project: () => viewProject(parts[1] || ''),
    activity: () => viewActivity(),
    sites: () => viewSites(),
    view: () => viewViewer(parts[1] || ''),
    data: () => viewData(),
  }[route] || (() => viewDashboard());
  $view.innerHTML = html();
  document.title = `RAGI · ${route === 'project' || route === 'view' ? parts[1] : nav[0].toUpperCase() + nav.slice(1)}`;
  $status.textContent = state.data ? `Updated ${timeAgo(state.data.generatedAt)}` : 'Loading…';
}
function showBanner(text, kind = '') {
  if (!text) { $banner.hidden = true; return; }
  $banner.hidden = false; $banner.className = 'banner ' + kind; $banner.textContent = text;
}

/* ---------- data loading ---------- */
async function loadSnapshot() {
  try {
    const [res, cfg] = await Promise.all([fetch('data/projects.json', { cache: 'no-cache' }), fetch('data/config.json', { cache: 'no-cache' })]);
    if (cfg.ok) state.config = await cfg.json();
    if (!res.ok) return null;
    const d = await res.json();
    state.snapshotAt = d.generatedAt;
    return d;
  } catch { return null; }
}
async function refreshLive(force = false) {
  state.busy = true; render();
  try {
    const out = await gh.refreshList(state.data, { force, hidden: state.config.hiddenRepos || [] });
    if (out.data) { state.data = out.data; state.from = 'live'; }
    showBanner(out.notes?.some((n) => n.endsWith('limited')) ? 'GitHub search is busy, so open PR and issue counts may be a little old.' : '', 'info');
  } catch (e) {
    if (e.rateLimited) showBanner(`GitHub rate limit reached, showing cached data from ${timeAgo(state.data?.generatedAt)}. Live refresh resumes at ${fmtTime(e.until)}.`);
    else showBanner(`Can’t reach GitHub right now, showing cached data from ${timeAgo(state.data?.generatedAt)}.`);
  } finally { state.busy = false; render(); }
}
const pendingDetail = new Set();
function queueDetail(repo) {
  if (pendingDetail.has(repo.name)) return;
  pendingDetail.add(repo.name);
  setTimeout(async () => {
    try {
      const out = await gh.refreshDetail(repo);
      if (out.live && parseHash().parts[1] === repo.name) render();
    } catch (e) {
      if (e.rateLimited) showBanner(`GitHub rate limit reached, showing cached project data. Live refresh resumes at ${fmtTime(e.until)}.`);
    } finally { setTimeout(() => pendingDetail.delete(repo.name), 60000); }
  }, 0);
}

document.addEventListener('click', (ev) => {
  const t = ev.target.closest('[data-action]');
  if (!t) return;
  const a = t.dataset.action;
  if (a === 'refresh') refreshLive(true);
  if (a === 'toggle-col') { const id = t.dataset.col; if (state.expanded.has(id)) state.expanded.delete(id); else state.expanded.add(id); render(); document.querySelector(`[data-col="${id}"]`)?.focus(); }
  if (a === 'reload-frame') { const f = document.getElementById('site-frame'); if (f) f.src = f.src; }
  if (a === 'clear-cache') {
    Object.keys(localStorage).filter((k) => k.startsWith('ragi:')).forEach((k) => localStorage.removeItem(k));
    showBanner('Cache cleared. Showing the published snapshot.', 'info');
    loadSnapshot().then((s) => { if (s) { state.data = s; state.from = 'snapshot'; } render(); });
  }
});
document.addEventListener('input', (ev) => {
  const form = ev.target.closest('form[data-form="projects"]');
  if (!form) return;
  const fd = new FormData(form);
  const p = new URLSearchParams();
  if (fd.get('q')) p.set('q', fd.get('q'));
  if (fd.get('f') && fd.get('f') !== 'all') p.set('f', fd.get('f'));
  const pos = ev.target.selectionStart;
  history.replaceState(null, '', '#/projects' + (p.toString() ? '?' + p : ''));
  render();
  const q = document.getElementById('q');
  if (q && ev.target.id === 'q') { q.focus(); try { q.setSelectionRange(pos, pos); } catch { /* ignore */ } }
});
document.addEventListener('submit', (ev) => { if (ev.target.matches('form[data-form]')) ev.preventDefault(); });
window.addEventListener('hashchange', () => { render(); document.getElementById('main').focus({ preventScroll: true }); window.scrollTo(0, 0); });

(async function start() {
  render();
  const snapshot = await loadSnapshot();
  const picked = pickNewest(snapshot, gh.cached());
  state.data = picked.data; state.from = picked.from;
  if (!state.data) state.data = { repos: [], generatedAt: null };
  const limit = gh.limitState();
  if (limit) showBanner(`GitHub rate limit reached, showing cached data. Live refresh resumes at ${fmtTime(limit.until)}.`);
  render();
  if (!limit) refreshLive(false);
})();

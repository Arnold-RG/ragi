// RAGI browser app: static, no accounts, public GitHub data only.
import {
  COLUMNS, board, commitsByDay, displayAuthor, ciState, escapeHtml as h, kpis, languageShare, pickNewest, safeUrl, siteState, timeAgo,
  DETAIL_KEY, CACHE_KEY, OWNER,
} from './core.js';
import { createGitHub } from './github.js';
import { JOBS_KEY, demoJobs, validateJobs } from './jobs-core.js';
import { viewJobs } from './jobs-view.js';
import { REASON_TEXT, apiBase, cachedLive, fetchLive } from './jobs-api.js';
import { cachedTeam, fetchTeam } from './team-api.js';
import { teamTodayPanel, viewAgent, viewTeam } from './team-view.js';

const gh = createGitHub();
const COL_LIMIT = 3;
const state = { team: null, teamLive: { busy: false, message: '', checkedAt: null, from: 'none' }, jobs: null, jobsFrom: 'none', live: { busy: false, message: '', checkedAt: null }, expanded: new Set(), data: null, from: 'none', config: { hiddenRepos: [] }, banner: null, busy: false, snapshotAt: null };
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

/* ---------- icons (soft 3D clay tiles) ---------- */
const ICONS = {
  repo: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  pr: '<circle cx="6" cy="6" r="2.5"/><circle cx="6" cy="18" r="2.5"/><circle cx="18" cy="18" r="2.5"/><path d="M6 8.5v7M18 15.5V10a3 3 0 0 0-3-3h-4m2-2-2 2 2 2"/>',
  issue: '<circle cx="12" cy="12" r="8.5"/><path d="M12 8v4.5M12 16h.01"/>',
  ci: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  alert: '<path d="M12 4 2.8 19.5h18.4zM12 10v4M12 17h.01"/>',
  globe: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.8 3 2.8 14 0 17M12 3.5c-2.8 3-2.8 14 0 17"/>',
  commit: '<circle cx="12" cy="12" r="3.5"/><path d="M3 12h5.5M15.5 12H21"/>',
  code: '<path d="m8 8-4 4 4 4M16 8l4 4-4 4M13.5 5l-3 14"/>',
  health: '<path d="M3 12h4l2.5-6 5 12 2.5-6h4"/>',
  refresh: '<path d="M20 11a8 8 0 0 0-14.5-4.5L4 8M4 4v4h4M4 13a8 8 0 0 0 14.5 4.5L20 16M20 20v-4h-4"/>',
  open: '<path d="M14 4h6v6M20 4l-9 9M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/>',
  send: '<path d="M21 3 3 10.5l6.5 2.5L12 20zM9.5 13 21 3"/>',
  eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.8"/>',
  chat: '<path d="M4 5h16v11H9l-5 4z"/><path d="M8.5 9.5h7M8.5 12.5h4"/>',
  award: '<circle cx="12" cy="9" r="5.5"/><path d="m8.5 13.5-1.5 7 5-2.7 5 2.7-1.5-7"/>',
  cross: '<path d="m6 6 12 12M18 6 6 18"/>',
  pulse: '<path d="M3 13h4l2-6 4 12 2-6h6"/>',
  upload: '<path d="M12 16V4m-4.5 4.5L12 4l4.5 4.5M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/>',
  lock: '<rect x="5" y="11" width="14" height="9" rx="2.5"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  funnel: '<path d="M4 5h16l-6 7.5V19l-4-2v-4.5z"/>',
};
const icon = (name) => `<svg aria-hidden="true" viewBox="0 0 24 24">${ICONS[name] || ''}</svg>`;
const tile = (name, tone = 'sky') => `<span class="ico ${tone}">${icon(name)}</span>`;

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
  if (site) btns.push(`<a class="btn primary" href="#/view/${encodeURIComponent(repo.name)}">${icon('open')}Open${compact ? '' : ' site'}</a>`);
  btns.push(`<a class="btn" href="#/project/${encodeURIComponent(repo.name)}">Details</a>`);
  return btns.join('');
}
function card(repo) {
  return `<li class="card">
    <div class="card-top"><a class="title" href="#/project/${encodeURIComponent(repo.name)}">${h(repo.name)}</a>${repo.isNew ? '<span class="new-tag">NEW</span>' : ''}</div>
    <p>${h(repo.description || 'No description yet.')}</p>
    <div class="badges">${ciBadge(repo.ci)}${siteBadge(repo)}${countBadges(repo)}</div>
    <div class="small muted meta-line">Pushed ${h(timeAgo(repo.pushedAt))}${repo.language ? ' · ' + h(repo.language) : ''}</div>
    <div class="row">${openButtons(repo, { compact: true })}</div>
  </li>`;
}
function head(title, lede, extra = '') {
  return `<div class="head"><div class="head-text"><h1>${h(title)}</h1>${lede ? `<p class="lede">${lede}</p>` : ''}</div>${extra ? `<div class="row">${extra}</div>` : ''}</div>`;
}
const refreshBtn = () => `<button class="btn" type="button" data-action="refresh"${state.busy ? ' disabled' : ''}>${icon('refresh')}${state.busy ? 'Refreshing…' : 'Refresh'}</button>`;
function updatedLine() {
  if (!state.data) return '';
  const src = { live: 'live from GitHub', snapshot: 'from the published snapshot', cache: 'from this browser’s cache' }[state.from] || '';
  return `${repos().length} public repos · updated ${h(timeAgo(state.data.generatedAt))} ${src}`;
}
function commitRow(c, { showRepo = true, showAuthor = false } = {}) {
  return `<li><span class="dot" aria-hidden="true"></span><div class="main"><a href="${h(c.url || '#')}" target="_blank" rel="noopener noreferrer">${h(c.message)}</a>
    <div class="meta">${showRepo ? `<a href="#/project/${encodeURIComponent(c.repo)}">${h(c.repo)}</a> · ` : ''}<code>${h(c.sha)}</code>${showAuthor ? ` · ${h(displayAuthor(c.author))}` : ''} · ${h(timeAgo(c.date))}</div></div></li>`;
}

/* ---------- charts (plain HTML, with a text summary for screen readers) ---------- */
function commitChart(list) {
  const days = commitsByDay(list, 14);
  const max = Math.max(1, ...days.map((d) => d.count));
  const total = days.reduce((n, d) => n + d.count, 0);
  const busiest = days.reduce((a, b) => (b.count > a.count ? b : a), days[0]);
  const label = (d) => new Date(d.date).toLocaleDateString([], { day: 'numeric', month: 'short' });
  const summary = total ? `${total} commits in the last 14 days, busiest ${label(busiest)} with ${busiest.count}.` : 'No commits in the last 14 days.';
  return `<section class="panel chart-panel" aria-labelledby="ch-commits">
    <div class="panel-head">${tile('commit')}<div><h2 id="ch-commits">Commits, last 14 days</h2><p class="small muted m0">${h(summary)}</p></div></div>
    <div class="bars" role="img" aria-label="${h(summary)}">
      ${days.map((d, i) => `<div class="bar-col"><span class="bar-val">${d.count || ''}</span><span class="bar" data-v="${(d.count / max).toFixed(3)}"></span><span class="bar-day">${i % 2 === (days.length - 1) % 2 ? h(new Date(d.date).getDate()) : ''}</span></div>`).join('')}
    </div>
    <p class="small muted m0 note">From the latest commits RAGI has loaded for each project.</p>
  </section>`;
}
function healthChart(cols) {
  const total = COLUMNS.reduce((n, c) => n + cols[c.id].length, 0) || 1;
  const summary = COLUMNS.map((c) => `${cols[c.id].length} ${c.title.toLowerCase()}`).join(', ');
  return `<section class="panel chart-panel" aria-labelledby="ch-health">
    <div class="panel-head">${tile('health')}<div><h2 id="ch-health">Project health</h2><p class="small muted m0">Where every active repo sits right now.</p></div></div>
    <div class="stack" role="img" aria-label="${h(summary)}">${COLUMNS.map((c) => cols[c.id].length ? `<span class="seg ${c.id}" data-flex="${cols[c.id].length}"></span>` : '').join('')}</div>
    <ul class="legend">${COLUMNS.map((c) => `<li><span class="swatch ${c.id}" aria-hidden="true"></span><span>${h(c.title)}</span><strong>${cols[c.id].length}</strong><span class="muted small">${Math.round((cols[c.id].length / total) * 100)}%</span></li>`).join('')}</ul>
  </section>`;
}
function languageChart(list) {
  const langs = languageShare(list, 5);
  return `<section class="panel chart-panel" aria-labelledby="ch-lang">
    <div class="panel-head">${tile('code')}<div><h2 id="ch-lang">Languages</h2><p class="small muted m0">Main language of each active repo.</p></div></div>
    <ul class="hbars">${langs.map((l) => `<li><span class="hb-name">${h(l.name)}</span><span class="hb-track" aria-hidden="true"><span class="hb-fill" data-v="${(l.pct / 100).toFixed(3)}"></span></span><span class="hb-num">${l.count} <span class="muted">· ${l.pct}%</span></span></li>`).join('') || '<li class="empty">No repos yet.</li>'}</ul>
  </section>`;
}

/* ---------- views ---------- */
function viewDashboard() {
  const k = kpis(repos());
  const cols = board(repos());
  const detailed = repos().map(withDetail);
  const commits = detailed.flatMap((r) => (r.commits || []).slice(0, 3).map((c) => ({ ...c, repo: r.name })))
    .sort((a, b) => Date.parse(b.date || 0) - Date.parse(a.date || 0)).slice(0, 6);
  const kpi = (href, ic, tone, label, value, extra = '') => `<a class="kpi ${extra}" href="${href}">${tile(ic, tone)}<span class="kpi-text"><span class="value">${value}</span><span class="label">${label}</span></span></a>`;
  return `${head('Dashboard', updatedLine(), refreshBtn())}
  <section class="kpis" aria-label="Key numbers">
    ${kpi('#/projects', 'repo', 'sky', 'Public repos', k.repos, 'wide')}
    ${kpi('#/sites', 'globe', 'ok', 'Live sites', k.liveSites)}
    ${kpi('#/projects?f=prs', 'pr', 'sky', 'Open PRs', k.openPRs)}
    ${kpi('#/projects?f=issues', 'issue', 'warn', 'Open issues', k.openIssues)}
    ${kpi('#/projects?f=failing', k.failingCI ? 'alert' : 'ci', k.failingCI ? 'bad' : 'ok', 'Failing CI', k.failingCI, k.failingCI ? 'bad' : 'good')}
  </section>
  ${teamTodayPanel(state.team, { tile })}
  <div class="charts${state.team ? ' mt' : ''}">
    ${commitChart(detailed)}
    <div class="chart-stack">${healthChart(cols)}${languageChart(repos())}</div>
  </div>
  <h2 class="section-title">Projects board</h2>
  <section class="board" aria-label="Projects board">
    ${COLUMNS.map((c) => `<div class="col ${c.id}"><div class="col-head"><h3><span class="swatch ${c.id}" aria-hidden="true"></span>${h(c.title)}</h3><span class="count">${cols[c.id].length}</span></div>
      <p class="col-hint">${h(c.hint)}</p>
      <ul class="cards">${(state.expanded.has(c.id) ? cols[c.id] : cols[c.id].slice(0, COL_LIMIT)).map(card).join('') || '<li class="empty">Nothing here.</li>'}</ul>
      ${cols[c.id].length > COL_LIMIT ? `<button class="btn more" type="button" data-action="toggle-col" data-col="${c.id}" aria-expanded="${state.expanded.has(c.id)}">${state.expanded.has(c.id) ? 'Show fewer' : `Show all ${cols[c.id].length}`}</button>` : ''}</div>`).join('')}
  </section>
  <section class="panel mt" aria-labelledby="latest">
    <div class="panel-head">${tile('commit')}<h2 id="latest">Latest commits</h2></div>
    <ul class="list timeline">${commits.map((c) => commitRow(c)).join('') || '<li class="empty">No commits loaded yet.</li>'}</ul>
    <div class="row mt"><a class="btn" href="#/activity">All activity</a></div>
  </section>`;
}

const FILTERS = { all: 'All', prs: 'Open PRs', issues: 'Open issues', failing: 'Failing CI', live: 'Live site', archived: 'Archived' };
function viewProjects(params) {
  const f = FILTERS[params.get('f')] ? params.get('f') : 'all';
  const qRaw = params.get('q') || '';
  const q = qRaw.toLowerCase();
  let list = repos().filter((r) => (f === 'archived' ? r.archived : !r.archived));
  if (f === 'prs') list = list.filter((r) => r.openPRs > 0);
  if (f === 'issues') list = list.filter((r) => r.openIssues > 0);
  if (f === 'failing') list = list.filter((r) => ciState(r.ci) === 'failing');
  if (f === 'live') list = list.filter((r) => safeUrl(r.homepage));
  if (q) list = list.filter((r) => (r.name + ' ' + r.description + ' ' + r.language + ' ' + (r.topics || []).join(' ')).toLowerCase().includes(q));
  const chipHref = (v) => { const p = new URLSearchParams(); if (qRaw) p.set('q', qRaw); if (v !== 'all') p.set('f', v); return '#/projects' + (p.toString() ? '?' + p : ''); };
  return `${head('Projects', updatedLine(), `<a class="btn" href="#/sites">${icon('globe')}Live sites</a>${refreshBtn()}`)}
  <form class="toolbar" role="search" data-form="projects">
    <label class="search">${icon('search')}<input class="input" id="q" name="q" type="search" placeholder="Search projects" value="${h(qRaw)}" aria-label="Search projects"></label>
    <input type="hidden" name="f" value="${h(f)}">
  </form>
  <nav class="chips" aria-label="Filter projects">${Object.entries(FILTERS).map(([v, t]) => `<a class="chip" href="${chipHref(v)}"${v === f ? ' aria-current="true"' : ''}>${t}</a>`).join('')}</nav>
  <p class="small muted">${list.length} project${list.length === 1 ? '' : 's'}</p>
  <ul class="repo-list">
  ${list.map((r) => `<li class="repo-row">
    <div class="repo-main"><a class="title" href="#/project/${encodeURIComponent(r.name)}">${h(r.name)}</a>${r.isNew ? '<span class="new-tag">NEW</span>' : ''}
      <div class="small muted desc">${h(r.description || 'No description yet.')}</div>
      <div class="small muted">Pushed ${h(timeAgo(r.pushedAt))}${r.language ? ' · ' + h(r.language) : ''}</div></div>
    <div class="badges">${ciBadge(r.ci)}${siteBadge(r)}${countBadges(r)}</div>
    <div class="row repo-actions">${openButtons(r, { compact: true })}</div></li>`).join('') || '<li class="panel empty">No projects match.</li>'}
  </ul>`;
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
  return `<div class="crumbs"><a class="btn ghost" href="#/projects">← All projects</a></div>
  ${head(r.name, h(r.description || 'No description yet.'))}
  <div class="row">${site ? `<a class="btn primary" href="#/view/${encodeURIComponent(r.name)}">${icon('open')}Open site in RAGI</a><a class="btn" href="${h(site)}" target="_blank" rel="noopener noreferrer">New tab ↗</a>` : ''}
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
    <section class="panel"><div class="panel-head">${tile('commit')}<h2>Latest commits</h2></div><ul class="list timeline">${(r.commits || []).map((c) => commitRow({ ...c, repo: r.name }, { showRepo: false, showAuthor: true })).join('') || '<li class="empty">No commits loaded.</li>'}</ul></section>
    <section class="panel"><div class="panel-head">${tile('pr')}<h2>Open pull requests (${r.openPRs || 0})</h2></div>${itemList(r.pulls, 'No open pull requests.')}
      <div class="panel-head mt">${tile('issue', 'warn')}<h2>Open issues (${r.openIssues || 0})</h2></div>${itemList(r.issues, 'No open issues.')}</section>
  </div>`;
}

function viewActivity() {
  const detailed = repos().map(withDetail);
  const all = detailed.flatMap((r) => (r.commits || []).map((c) => ({ ...c, repo: r.name })))
    .sort((a, b) => Date.parse(b.date || 0) - Date.parse(a.date || 0)).slice(0, 60);
  const prs = repos().flatMap((r) => (r.pulls || []).map((p) => ({ ...p, repo: r.name }))).sort((a, b) => Date.parse(b.createdAt || 0) - Date.parse(a.createdAt || 0)).slice(0, 20);
  return `${head('Activity', 'Latest commits and pull requests across every public repo.', refreshBtn())}
  ${commitChart(detailed)}
  <div class="grid-2 mt">
  <section class="panel"><div class="panel-head">${tile('commit')}<h2>Commits</h2></div><ul class="list timeline">${all.map((c) => commitRow(c)).join('') || '<li class="empty">No commits loaded yet.</li>'}</ul></section>
  <section class="panel"><div class="panel-head">${tile('pr')}<h2>Open pull requests</h2></div><ul class="list">${prs.map((p) => `<li><div class="main"><a href="${h(p.url || '#')}" target="_blank" rel="noopener noreferrer">${h(p.title)}</a>
    <div class="meta"><a href="#/project/${encodeURIComponent(p.repo)}">${h(p.repo)}</a> · #${h(p.number)} · ${h(displayAuthor(p.author))} · ${h(timeAgo(p.createdAt))}</div></div></li>`).join('') || '<li class="empty">No open pull requests.</li>'}</ul></section>
  </div>`;
}

function viewSites() {
  const list = repos().filter((r) => !r.archived && safeUrl(r.homepage));
  const host = (u) => { try { const x = new URL(u); return x.host + x.pathname.replace(/\/$/, ''); } catch { return u; } };
  return `${head('Live sites', 'Every project with a website or demo. Open it inside RAGI or in a new tab.', refreshBtn())}
  <div class="sites">${list.map((r) => `<article class="card site-card"><div class="card-top">${tile('globe', siteState(r) === 'down' ? 'bad' : 'ok')}<div class="min0"><a class="title" href="#/project/${encodeURIComponent(r.name)}">${h(r.name)}</a>
    <div class="site-url">${h(host(safeUrl(r.homepage)))}</div></div></div>
    <div class="badges">${siteBadge(r)}${r.site?.frameable === false ? '<span class="badge plain">Opens in new tab</span>' : ''}</div>
    <div class="row">${r.site?.frameable === false ? '' : `<a class="btn primary" href="#/view/${encodeURIComponent(r.name)}">${icon('open')}Open in RAGI</a>`}
    <a class="btn" href="${h(safeUrl(r.homepage))}" target="_blank" rel="noopener noreferrer">New tab ↗</a></div></article>`).join('') || '<p class="empty">No live sites listed.</p>'}</div>`;
}

function viewViewer(name) {
  const r = findRepo(name);
  const url = r && safeUrl(r.homepage);
  if (!url) return `${head('Nothing to open', 'This project has no website link.')}<a class="btn" href="#/sites">Live sites</a>`;
  const bar = `<div class="viewer-bar"><a class="btn" href="#/project/${encodeURIComponent(r.name)}">← ${h(r.name)}</a>
    <span class="where">${h(url)}</span>
    <button class="btn" type="button" data-action="reload-frame">${icon('refresh')}Reload</button>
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
      <h2 class="mt">About</h2><p class="muted">RAGI is built by Arnold Rurangwa / Arnova Group.</p></section>
  </div>`;
}

/* ---------- router ---------- */
function parseHash() {
  const raw = location.hash.replace(/^#/, '') || '/';
  const [path, qs] = raw.split('?');
  const parts = path.split('/').filter(Boolean).map(decodeURIComponent);
  return { parts, params: new URLSearchParams(qs || '') };
}
const teamCtx = (params) => ({ team: state.team, head, params, icon, tile, expanded: state.expanded, live: { ...state.teamLive, configured: !!apiBase(state.config) } });
function render() {
  const { parts, params } = parseHash();
  const route = parts[0] || 'dashboard';
  const nav = { dashboard: 'dashboard', projects: 'projects', project: 'projects', activity: 'activity', jobs: 'jobs', team: 'team', agent: 'team', sites: 'projects', view: 'projects', data: 'data' }[route] || 'dashboard';
  document.querySelectorAll('#nav a').forEach((a) => { if (a.dataset.route === nav) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
  if (!state.data) { $view.innerHTML = head('Loading projects…', 'Reading the published snapshot.'); return; }
  const html = {
    dashboard: () => viewDashboard(),
    projects: () => viewProjects(params),
    project: () => viewProject(parts[1] || ''),
    activity: () => viewActivity(),
    jobs: () => viewJobs({ jobs: state.jobs, head, params, icon, tile, expanded: state.expanded, live: { ...state.live, configured: !!apiBase(state.config), from: state.jobsFrom } }),
    team: () => viewTeam(teamCtx(params)),
    agent: () => viewAgent(teamCtx(params), parts[1] || ''),
    sites: () => viewSites(),
    view: () => viewViewer(parts[1] || ''),
    data: () => viewData(),
  }[route] || (() => viewDashboard());
  $view.innerHTML = html();
  // Chart sizes go through the CSSOM so the strict CSP (no inline style attributes) still allows them.
  $view.querySelectorAll('[data-v]').forEach((el) => el.style.setProperty('--v', el.dataset.v));
  $view.querySelectorAll('[data-n]').forEach((el) => el.style.setProperty('--n', el.dataset.n));
  $view.querySelectorAll('[data-flex]').forEach((el) => { el.style.flexGrow = el.dataset.flex; });
  const titled = { project: parts[1], view: parts[1], sites: 'Live sites', agent: state.team?.agents.find((a) => a.id === parts[1])?.name || 'Agent' }[route];
  document.title = `RAGI · ${titled || nav[0].toUpperCase() + nav.slice(1)}`;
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
  if (a === 'jobs-demo') { state.jobs = demoJobs(); state.jobsFrom = 'demo'; render(); }
  if (a === 'jobs-refresh') loadJobsLive(true);
  if (a === 'team-refresh') loadTeamLive(true);
  if (a === 'jobs-clear') { try { localStorage.removeItem(JOBS_KEY); } catch { /* ignore */ } state.jobs = null; state.jobsFrom = 'none'; render(); }
  if (a === 'reload-frame') { const f = document.getElementById('site-frame'); if (f) f.src = f.src; }
  if (a === 'clear-cache') {
    Object.keys(localStorage).filter((k) => k.startsWith('ragi:')).forEach((k) => localStorage.removeItem(k));
    showBanner('Cache cleared. Showing the published snapshot.', 'info');
    loadSnapshot().then((s) => { if (s) { state.data = s; state.from = 'snapshot'; } render(); });
  }
});
document.addEventListener('input', (ev) => {
  const form = ev.target.closest('form[data-form]');
  if (!form) return;
  const base = ['jobs', 'team'].includes(form.dataset.form) ? form.dataset.form : 'projects';
  const fd = new FormData(form);
  if (base === 'team') {
    const p = new URLSearchParams();
    for (const k of ['a', 's', 'p', 'd']) if (fd.get(k)) p.set(k, fd.get(k));
    history.replaceState(null, '', '#/team' + (p.toString() ? '?' + p : ''));
    render();
    document.querySelector(`select[name="${ev.target.name}"]`)?.focus();
    return;
  }
  const p = new URLSearchParams(base === 'jobs' ? parseHash().params : '');
  if (fd.get('q')) p.set('q', fd.get('q')); else p.delete('q');
  if (fd.get('f') && fd.get('f') !== 'all') p.set('f', fd.get('f')); else p.delete('f');
  const pos = ev.target.selectionStart;
  history.replaceState(null, '', '#/' + base + (p.toString() ? '?' + p : ''));
  render();
  const q = document.getElementById('q');
  if (q && ev.target.id === 'q') { q.focus(); try { q.setSelectionRange(pos, pos); } catch { /* ignore */ } }
});
/* ---------- private job data: imported on this device, never part of the public site ---------- */
function loadJobsFromDevice() {
  try {
    const saved = JSON.parse(localStorage.getItem(JOBS_KEY) || 'null');
    const ok = saved && validateJobs(saved);
    if (ok) { state.jobs = ok; state.jobsFrom = 'device'; }
  } catch { /* ignore a damaged copy */ }
}
// Local preview only: the preview server can hand over a private file. A public host never has this file.
async function loadJobsFromPreviewServer() {
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname)) return;
  try {
    const res = await fetch('data/jobs.private.json', { cache: 'no-cache' });
    if (!res.ok) return;
    const ok = validateJobs(await res.json());
    if (ok && (!state.jobs || Date.parse(ok.generatedAt || 0) >= Date.parse(state.jobs.generatedAt || 0))) { state.jobs = ok; state.jobsFrom = 'preview'; }
  } catch { /* no private file: fine */ }
}
function jobsMessage(text) { const el = document.getElementById('jobs-msg'); if (el) el.textContent = text; }
document.addEventListener('change', (ev) => {
  const input = ev.target.closest('[data-jobs-file]');
  if (!input || !input.files?.[0]) return;
  const file = input.files[0];
  if (file.size > 3 * 1024 * 1024) { jobsMessage('That file is too large to be a job export.'); return; }
  const reader = new FileReader();
  reader.onload = () => {
    let ok = null;
    try { ok = validateJobs(JSON.parse(String(reader.result))); } catch { /* not JSON */ }
    if (!ok || ok.demo) { jobsMessage('That file is not a RAGI job export, so nothing was changed.'); return; }
    try { localStorage.setItem(JOBS_KEY, JSON.stringify(ok)); } catch { /* storage blocked: keep it for this visit only */ }
    state.jobs = ok; state.jobsFrom = 'device'; render();
    jobsMessage(`Imported ${ok.applications.length} applications.`);
  };
  reader.onerror = () => jobsMessage('Could not read that file.');
  reader.readAsText(file);
});
document.addEventListener('submit', (ev) => { if (ev.target.matches('form[data-form]')) ev.preventDefault(); });
/* ---------- live list from the RAGI data service ---------- */
let liveTimer = null;
async function loadJobsLive(manual = false) {
  const base = apiBase(state.config);
  if (!base || state.live.busy) return;
  state.live.busy = true; if (manual) state.live.message = ''; render();
  const out = await fetchLive(base);
  state.live.busy = false;
  if (out.ok) {
    state.jobs = out.data; state.jobsFrom = 'live'; state.live.checkedAt = new Date().toISOString(); state.live.message = '';
  } else {
    state.live.message = REASON_TEXT[out.reason] || REASON_TEXT.offline;
  }
  render();
}
async function loadTeamLive(manual = false) {
  const base = apiBase(state.config);
  if (!base || state.teamLive.busy) return;
  state.teamLive.busy = true; if (manual) state.teamLive.message = ''; render();
  const out = await fetchTeam(base);
  state.teamLive.busy = false;
  if (out.ok) { state.team = out.data; state.teamLive.from = 'live'; state.teamLive.checkedAt = new Date().toISOString(); state.teamLive.message = ''; }
  else state.teamLive.message = (REASON_TEXT[out.reason] || REASON_TEXT.offline).replace('The list', 'The work log');
  render();
}
function loadTeamFromCache() {
  const c = cachedTeam();
  if (c) { state.team = c.data; state.teamLive.from = 'live-cache'; state.teamLive.checkedAt = c.at; }
}
function loadJobsFromLiveCache() {
  const c = cachedLive();
  if (c && (!state.jobs || Date.parse(c.data.generatedAt || 0) >= Date.parse(state.jobs.generatedAt || 0))) { state.jobs = c.data; state.jobsFrom = 'live-cache'; state.live.checkedAt = c.at; }
}
function startLivePolling() {
  clearInterval(liveTimer);
  const onTeam = () => ['team', 'agent', 'dashboard', undefined].includes(parseHash().parts[0]);
  liveTimer = setInterval(() => {
    if (document.visibilityState !== 'visible') return;
    if (parseHash().parts[0] === 'jobs') loadJobsLive(false);
    if (onTeam()) loadTeamLive(false);
  }, 5 * 60 * 1000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && onTeam() && Date.now() - Date.parse(state.teamLive.checkedAt || 0) > 60000) loadTeamLive(false); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && parseHash().parts[0] === 'jobs' && Date.now() - Date.parse(state.live.checkedAt || 0) > 60000) loadJobsLive(false); });
}
window.addEventListener('hashchange', () => { render(); document.getElementById('main').focus({ preventScroll: true }); window.scrollTo(0, 0); });

(async function start() {
  loadJobsFromDevice();
  loadJobsFromLiveCache();
  loadTeamFromCache();
  render();
  const snapshot = await loadSnapshot();
  const picked = pickNewest(snapshot, gh.cached());
  state.data = picked.data; state.from = picked.from;
  if (!state.data) state.data = { repos: [], generatedAt: null };
  const limit = gh.limitState();
  if (limit) showBanner(`GitHub rate limit reached, showing cached data. Live refresh resumes at ${fmtTime(limit.until)}.`);
  if (!state.jobsFrom.startsWith('live')) await loadJobsFromPreviewServer();
  render();
  loadJobsLive(false);
  loadTeamLive(false);
  startLivePolling();
  if (!limit) refreshLive(false);
})();

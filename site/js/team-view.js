// Team page, agent pages and the Home "Team today" panel. UI helpers come from app.js.
import { escapeHtml as h } from './core.js';
import { shortDay } from './jobs-core.js';
import { TEAM_STATUS, TEAM_STATUS_ORDER, agentStats, feed, filterWork, projectsOf, teamKpis, teamToday, weekStart } from './team-core.js';

const FEED_LIMIT = 10;
const TABLE_LIMIT = 15;
const TONE = { open: '', in_progress: 'sky', review: 'warn', blocked: 'bad', done: 'ok' };
const badge = (s) => `<span class="badge ${TONE[s] || ''}">${h(TEAM_STATUS[s] || s)}</span>`;
const nameOf = (team, id) => team.agents.find((a) => a.id === id)?.name || id;
const initials = (name) => h(String(name).slice(0, 2));

function ago(iso) {
  const t = Date.parse(iso || '');
  if (Number.isNaN(t)) return 'unknown';
  const m = Math.max(0, Math.round((Date.now() - t) / 60000));
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const hrs = Math.round(m / 60);
  return hrs < 48 ? `${hrs} h ago` : `${Math.round(hrs / 24)} days ago`;
}

function emptyTeam({ icon, live, head }) {
  const busy = live?.busy;
  return `${head('Team', 'All work and reports from every agent.')}
  <section class="panel empty-state" aria-labelledby="no-team">
    <div class="panel-head"><span class="ico sky">${icon('pulse')}</span><h2 id="no-team">${busy ? 'Loading the work log…' : live?.configured ? 'The work log is not available just now' : 'The work log is not connected'}</h2></div>
    <p class="muted">${h(live?.message || (busy ? 'Please wait a moment.' : 'The service did not answer. Try again in a minute.'))}</p>
    ${live?.configured ? `<div class="row mt"><button class="btn primary" type="button" data-action="team-refresh" ${busy ? 'disabled' : ''}>${icon('pulse')}${busy ? 'Checking…' : 'Try again'}</button></div>` : ''}
  </section>`;
}

function kpiRow(k, { tile }, q = '') {
  const kp = (ic, tone, label, value, sub = '', href = '') => `<${href ? `a href="${href}"` : 'div'} class="kpi"><div class="kpi-top">${tile(ic, tone)}</div><span class="kpi-text"><span class="value">${value}</span><span class="label">${label}</span>${sub ? `<span class="sub">${sub}</span>` : ''}</span></${href ? 'a' : 'div'}>`;
  return `<section class="kpis four" aria-label="Team key numbers">
    ${kp('issue', k.blocked ? 'warn' : 'sky', 'Open', k.open, k.blocked ? `${k.blocked} blocked` : 'none blocked', `#/team?s=open${q}`)}
    ${kp('pulse', 'sky', 'In progress', k.inProgress, '', `#/team?s=in_progress${q}`)}
    ${kp('eye', 'warn', 'For review', k.review, '', `#/team?s=review${q}`)}
    ${kp('ci', 'ok', 'Done this week', k.doneWeek, `${k.done} done in total`, `#/team?s=done${q}`)}
  </section>`;
}

function statusChart(work, { tile }) {
  const counts = TEAM_STATUS_ORDER.map((s) => [s, work.filter((w) => w.status === s).length]);
  const summary = counts.map(([s, n]) => `${n} ${TEAM_STATUS[s].toLowerCase()}`).join(', ');
  return `<section class="panel chart-panel" aria-labelledby="ch-status">
    <div class="panel-head">${tile('health')}<div><h2 id="ch-status">Work by status</h2><p class="small muted m0">${work.length} items in the log.</p></div></div>
    <div class="stack" role="img" aria-label="${h(summary)}">${counts.map(([s, n]) => (n ? `<span class="seg w-${s}" data-flex="${n}"></span>` : '')).join('')}</div>
    <ul class="legend">${counts.map(([s, n]) => `<li><span class="swatch w-${s}" aria-hidden="true"></span><span>${h(TEAM_STATUS[s])}</span><strong>${n}</strong></li>`).join('')}</ul>
  </section>`;
}

function agentChart(team, { tile }) {
  const rows = team.agents.map((a) => [a, team.work.filter((w) => w.agent === a.id).length]);
  const max = Math.max(1, ...rows.map(([, n]) => n));
  return `<section class="panel chart-panel" aria-labelledby="ch-agents">
    <div class="panel-head">${tile('code')}<div><h2 id="ch-agents">Work by agent</h2><p class="small muted m0">Every item each agent did or is doing.</p></div></div>
    <ul class="hbars">${rows.map(([a, n]) => `<li><a class="hb-name" href="#/agent/${encodeURIComponent(a.id)}">${h(a.name)}</a><span class="hb-track" aria-hidden="true"><span class="hb-fill" data-v="${(n / max).toFixed(3)}"></span></span><span class="hb-num">${n}</span></li>`).join('')}</ul>
  </section>`;
}

function agentCards(team, now) {
  return `<h2 class="section-title">Agents</h2>
  <div class="sites agents">${team.agents.map((a) => {
    const s = agentStats(team, a.id, now);
    return `<article class="card site-card agent-card"><div class="card-top"><span class="avatar a-${h(a.id)}" aria-hidden="true">${initials(a.name)}</span><div class="min0"><a class="title" href="#/agent/${encodeURIComponent(a.id)}">${h(a.name)}</a><div class="site-url">${h(a.role)}</div></div></div>
      <p class="small m0">${h(a.focus || a.about)}</p>
      <div class="badges"><span class="badge sky plain">${s.inProgress + s.review + s.open} active</span><span class="badge ok plain">${s.done} done</span><span class="badge plain">${s.reports} reports</span></div>
      <div class="small muted">Last active ${h(shortDay(s.lastActive))}</div>
      <div class="row"><a class="btn" href="#/agent/${encodeURIComponent(a.id)}">Open ${h(a.name)}</a></div></article>`;
  }).join('')}</div>`;
}

function feedPanel(team, items, { tile, expanded }, { id = 'team-feed', title = 'All work, newest first' } = {}) {
  const open = expanded.has(id);
  const shown = open ? items : items.slice(0, FEED_LIMIT);
  return `<section class="panel mt" aria-labelledby="${id}-h">
    <div class="panel-head">${tile('commit')}<div><h2 id="${id}-h">${h(title)}</h2><p class="small muted m0">Work items by last update, plus agent reports.</p></div></div>
    <ul class="list timeline events">${shown.map((x) => `<li><span class="dot w-${x.kind === 'report' ? 'report' : x.status}" aria-hidden="true"></span><div class="main">
      <div><strong>${h(x.title)}</strong></div>
      <div class="meta"><a href="#/agent/${encodeURIComponent(x.agent)}">${h(nameOf(team, x.agent))}</a> · ${h(shortDay(x.date))}${x.kind === 'report' ? ' · report' : ` · ${h(x.project)} · ${h(TEAM_STATUS[x.status])}`}</div>
      ${x.text ? `<div class="ev-text">${h(x.text)}</div>` : ''}</div></li>`).join('') || '<li class="empty">Nothing here yet.</li>'}</ul>
    ${items.length > FEED_LIMIT ? `<button class="btn more" type="button" data-action="toggle-col" data-col="${id}" aria-expanded="${open}">${open ? 'Show fewer' : `Show all ${items.length}`}</button>` : ''}
  </section>`;
}

const SINCE = { '': 'Any date', week: 'This week', d30: 'Last 30 days' };
function fromFor(since, now) {
  if (since === 'week') return weekStart(now);
  if (since === 'd30') { const d = new Date(now); d.setDate(d.getDate() - 30); return d.toISOString().slice(0, 10); }
  return '';
}
function table(team, params, { icon, expanded }, now) {
  const agent = team.agents.some((a) => a.id === params.get('a')) ? params.get('a') : '';
  const status = TEAM_STATUS[params.get('s')] || params.get('s') === 'active' ? params.get('s') : '';
  const projects = projectsOf(team.work);
  const project = projects.includes(params.get('p')) ? params.get('p') : '';
  const since = SINCE[params.get('d')] ? params.get('d') || '' : '';
  const list = filterWork(team.work, { agent, status, project, from: fromFor(since, now) });
  const open = expanded.has('team-table');
  const shown = open ? list : list.slice(0, TABLE_LIMIT);
  const opt = (v, t, cur) => `<option value="${h(v)}"${v === cur ? ' selected' : ''}>${h(t)}</option>`;
  const sel = (name, label, cur, options) => `<label class="field"><span>${label}</span><select class="select" name="${name}">${options.map(([v, t]) => opt(v, t, cur)).join('')}</select></label>`;
  return `<section class="mt" aria-labelledby="tasks-h">
    <h2 class="section-title" id="tasks-h">All tasks</h2>
    <form class="toolbar filters" data-form="team" aria-label="Filter tasks">
      ${sel('a', 'Agent', agent, [['', 'All agents'], ...team.agents.map((a) => [a.id, a.name])])}
      ${sel('s', 'Status', status, [['', 'Any status'], ['active', 'Not done'], ...TEAM_STATUS_ORDER.map((s) => [s, s === 'open' ? 'Open or blocked' : TEAM_STATUS[s]])])}
      ${sel('p', 'Project', project, [['', 'All projects'], ...projects.map((p) => [p, p])])}
      ${sel('d', 'Updated', since, Object.entries(SINCE))}
    </form>
    <p class="small muted">${list.length} task${list.length === 1 ? '' : 's'}${agent || status || project || since ? ' · <a href="#/team">Clear filters</a>' : ''}</p>
    <div class="panel table-panel"><table class="job-table team-table"><thead><tr><th scope="col">Task</th><th scope="col">Project</th><th scope="col">Agent</th><th scope="col">Status</th><th scope="col">Started</th><th scope="col">Updated</th></tr></thead><tbody>
    ${shown.map((w) => `<tr><td data-label="Task"><strong>${h(w.title)}</strong>${w.summary ? `<div class="small muted">${h(w.summary)}</div>` : ''}</td><td data-label="Project">${h(w.project || '—')}</td>
      <td data-label="Agent"><a href="#/agent/${encodeURIComponent(w.agent)}">${h(nameOf(team, w.agent))}</a></td><td data-label="Status">${badge(w.status)}</td>
      <td data-label="Started">${h(shortDay(w.started))}</td><td data-label="Updated">${h(shortDay(w.updated))}</td></tr>`).join('') || '<tr><td colspan="6" class="empty">No tasks match.</td></tr>'}
    </tbody></table></div>
    ${list.length > TABLE_LIMIT ? `<button class="btn more" type="button" data-action="toggle-col" data-col="team-table" aria-expanded="${open}">${open ? 'Show fewer' : `Show all ${list.length}`}</button>` : ''}
  </section>`;
}

function subLine(team, live) {
  const from = live.from === 'live' ? 'Live' : live.from === 'live-cache' ? 'Last saved copy' : 'Preview';
  return `${from} · ${team.agents.length} agents · updated ${ago(team.lastChangeAt || team.generatedAt)}${live.checkedAt ? ` · checked ${ago(live.checkedAt)}` : ''}`;
}
const refresh = (live, icon) => `<button class="btn" type="button" data-action="team-refresh" ${live.busy ? 'disabled' : ''}>${icon('pulse')}${live.busy ? 'Checking…' : 'Refresh'}</button>`;

export function viewTeam(ctx) {
  const { team, head, params, icon, live = {}, now = new Date() } = ctx;
  if (!team) return emptyTeam(ctx);
  return `${head('Team', h(subLine(team, live)), refresh(live, icon))}
  <p class="small muted m0" id="team-msg" role="status">${h(live.message || '')}</p>
  ${kpiRow(teamKpis(team.work, now), ctx)}
  <div class="charts">${statusChart(team.work, ctx)}${agentChart(team, ctx)}</div>
  ${agentCards(team, now)}
  ${feedPanel(team, feed(team), ctx)}
  ${table(team, params, ctx, now)}`;
}

export function viewAgent(ctx, id) {
  const { team, head, icon, tile, now = new Date() } = ctx;
  if (!team) return emptyTeam(ctx);
  const a = team.agents.find((x) => x.id === id);
  if (!a) return `${head('Agent not found', 'That agent is not in the work log.')}<a class="btn" href="#/team">← Team</a>`;
  const s = agentStats(team, a.id, now);
  const mine = team.work.filter((w) => w.agent === a.id);
  const active = mine.filter((w) => w.status !== 'done');
  const reports = team.reports.filter((r) => r.agent === a.id);
  return `${head(a.name, h(a.role), `<a class="btn" href="#/team">← Team</a>`)}
  <section class="panel agent-hero"><div class="card-top"><span class="avatar big a-${h(a.id)}" aria-hidden="true">${initials(a.name)}</span><div class="min0"><p class="m0">${h(a.about)}</p>
    <p class="small muted m0 mt">Current focus: <strong class="text">${h(a.focus || '—')}</strong> · last active ${h(shortDay(s.lastActive))}</p></div></div></section>
  <div class="mt">${kpiRow(s, ctx, `&a=${encodeURIComponent(a.id)}`)}</div>
  <div class="grid-2">
    <section class="panel"><div class="panel-head">${tile('pulse')}<h2>Active now (${active.length})</h2></div>
      <ul class="list">${active.map((w) => `<li><div class="main"><strong>${h(w.title)}</strong><div class="meta">${h(w.project)} · since ${h(shortDay(w.started))} · ${badge(w.status)}</div>${w.summary ? `<div class="ev-text">${h(w.summary)}</div>` : ''}</div></li>`).join('') || '<li class="empty">Nothing open.</li>'}</ul></section>
    <section class="panel"><div class="panel-head">${tile('chat')}<h2>Reports (${reports.length})</h2></div>
      <ul class="list">${reports.map((r) => `<li><div class="main"><strong>${h(r.title)}</strong><div class="meta">${h(shortDay(r.date))}</div>${r.summary ? `<div class="ev-text">${h(r.summary)}</div>` : ''}</div></li>`).join('') || '<li class="empty">No reports yet.</li>'}</ul></section>
  </div>
  ${feedPanel(team, feed(team, { agent: a.id }), ctx, { id: `agent-${a.id}`, title: 'Recent work' })}
  <p class="small mt"><a href="#/team?a=${encodeURIComponent(a.id)}">See ${h(a.name)}'s tasks in the table</a></p>`;
}

/** Compact panel for the Home page. Empty string when no log is loaded. */
export function teamTodayPanel(team, { tile }, now = new Date()) {
  if (!team) return '';
  const t = teamToday(team, now);
  const k = t.kpis;
  const n = (label, v, href, tone = '') => `<a class="mini ${tone}" href="${href}"><span class="value">${v}</span><span class="label">${label}</span></a>`;
  return `<section class="panel team-today mt" aria-labelledby="tt-h">
    <div class="panel-head">${tile('pulse')}<div><h2 id="tt-h">Team today</h2><p class="small muted m0">${t.todayCount ? `${t.todayCount} update${t.todayCount === 1 ? '' : 's'} today` : 'No updates yet today'} · ${team.agents.length} agents</p></div></div>
    <div class="minis">${n('Open', k.open, `#/team?s=open`)}${n('In progress', k.inProgress, `#/team?s=in_progress`)}${n('For review', k.review, `#/team?s=review`)}${n('Done this week', k.doneWeek, '#/team?s=done', 'good')}</div>
    <ul class="list">${t.recent.map((x) => `<li><div class="main"><strong>${h(x.title)}</strong><div class="meta">${h(nameOf(team, x.agent))} · ${h(shortDay(x.date))}${x.kind === 'report' ? ' · report' : ` · ${h(TEAM_STATUS[x.status])}`}</div></div></li>`).join('')}</ul>
    <div class="row mt"><a class="btn" href="#/team">All team work</a></div>
  </section>`;
}

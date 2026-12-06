// Jobs page (private: live from the owner's service with a key, or an import kept on this device). Receives UI helpers from app.js so the look stays in one place.
import { escapeHtml as h } from './core.js';
import { JOB_FILTERS, STATUS, ageDays, byWeek, filterEvents, filterJobs, jobStats, shortDay } from './jobs-core.js';

const TABLE_LIMIT = 12;
const TL_LIMIT = 8;
const TYPE_LABEL = { rejected: 'Rejected', in_review: 'In review', assessment: 'Test sent', interview: 'Interview', offer: 'Offer', closed: 'Closed', update: 'Update' };
const BADGE = { applied: '', in_review: 'sky', assessment: 'ok', interview: 'ok', offer: 'ok', rejected: 'bad', closed: '', pending: 'warn' };
const badge = (status) => `<span class="badge ${BADGE[status] || ''}">${h(STATUS[status] || status)}</span>`;

export function keyForm(live) {
  if (!live?.configured) return '';
  return `<form class="key-form mt" data-jobs-key novalidate>
      <label class="small" for="jobs-key">Access key for live data</label>
      <div class="row">
        <input id="jobs-key" name="key" class="key-input" type="text" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" maxlength="256" aria-describedby="jobs-key-help" ${live.busy ? 'disabled' : ''}>
        <button class="btn primary" type="submit" ${live.busy ? 'disabled' : ''}>${live.busy ? 'Connecting…' : 'Connect live data'}</button>
      </div>
      <p id="jobs-key-help" class="small muted m0">Use the key saved on your phone. It stays on this device and is sent only to your private jobs service.</p>
      ${live.message ? `<p class="small m0 key-msg" role="status">${h(live.message)}</p>` : ''}
    </form>`;
}

function ago(iso) {
  const t = Date.parse(iso || '');
  if (Number.isNaN(t)) return 'unknown';
  const m = Math.max(0, Math.round((Date.now() - t) / 60000));
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const hrs = Math.round(m / 60);
  return hrs < 48 ? `${hrs} h ago` : `${Math.round(hrs / 24)} days ago`;
}

export function emptyState({ icon, live }) {
  return `<section class="panel empty-state" aria-labelledby="no-jobs">
    <div class="panel-head"><span class="ico sky">${icon('lock')}</span><h2 id="no-jobs">No job data on this device</h2></div>
    <p class="muted">Your job-hunt list is private, so it is not part of this public website. ${live?.configured ? 'Connect your private jobs service for live data, or import an export file.' : 'Import your latest export file to see it here. It stays on this device only.'}</p>
    ${keyForm(live)}
    <div class="row mt">
      <label class="btn ${live?.configured ? '' : 'primary '}file-btn">${icon('upload')}Import export file<input id="jobs-file" class="sr-file" type="file" accept="application/json,.json" data-jobs-file></label>
      <button class="btn" type="button" data-action="jobs-demo">Preview with demo data</button>
    </div>
    <p class="small muted mt m0" id="jobs-msg" role="status">${live?.configured ? '' : h(live?.message || '')}</p>
  </section>`;
}

function kpiRow(s, { tile }) {
  const k = (ic, tone, label, value, sub = '') => `<div class="kpi"><div class="kpi-top">${tile(ic, tone)}</div><span class="kpi-text"><span class="value">${value}</span><span class="label">${label}</span>${sub ? `<span class="sub">${sub}</span>` : ''}</span></div>`;
  return `<section class="kpis six" aria-label="Job hunt key numbers">
    ${k('send', 'sky', 'Applied', s.applied)}
    ${k('eye', 'sky', 'In review', s.inReview, `${s.waiting} waiting`)}
    ${k('chat', 'ok', 'Interview stage', s.interviewStage, 'invites and tests')}
    ${k('award', 'warn', 'Offers', s.offers)}
    ${k('cross', 'bad', 'Rejected', s.rejected)}
    ${k('pulse', 'ok', 'Response rate', `${s.responseRate}%`, `${s.heardBack} replies`)}
  </section>`;
}

function funnel(s, { tile }) {
  const rows = [['Applied', s.applied], ['Heard back', s.heardBack], ['Interview stage', s.interviewStage], ['Offers', s.offers]];
  const max = Math.max(1, s.applied);
  const parts = [['applied', 'Waiting'], ['in_review', 'In review'], ['interview', 'Interview / test'], ['offer', 'Offer'], ['rejected', 'Rejected'], ['closed', 'Closed']];
  const n = (id) => (id === 'interview' ? s.by.interview + s.by.assessment : s.by[id]);
  const summary = rows.map(([l, v]) => `${v} ${l.toLowerCase()}`).join(', ');
  return `<section class="panel chart-panel" aria-labelledby="ch-funnel">
    <div class="panel-head">${tile('funnel')}<div><h2 id="ch-funnel">Status funnel</h2><p class="small muted m0">From application to offer.</p></div></div>
    <ul class="hbars funnel" role="img" aria-label="${h(summary)}">${rows.map(([l, v]) => `<li><span class="hb-name">${h(l)}</span><span class="hb-track" aria-hidden="true"><span class="hb-fill" data-v="${(v / max).toFixed(3)}"></span></span><span class="hb-num">${v}</span></li>`).join('')}</ul>
    <div class="stack mt" role="img" aria-label="${h(parts.map(([id, l]) => `${n(id)} ${l.toLowerCase()}`).join(', '))}">${parts.map(([id]) => n(id) ? `<span class="seg t-${id}" data-flex="${n(id)}"></span>` : '').join('')}</div>
    <ul class="legend">${parts.map(([id, l]) => `<li><span class="swatch t-${id}" aria-hidden="true"></span><span>${h(l)}</span><strong>${n(id)}</strong></li>`).join('')}</ul>
  </section>`;
}

function weekly(apps, { tile }) {
  const weeks = byWeek(apps, 20);
  const max = Math.max(1, ...weeks.map((w) => w.count));
  const total = weeks.reduce((a, w) => a + w.count, 0);
  const busiest = weeks.reduce((a, w) => (w.count > a.count ? w : a), weeks[0] || { count: 0, start: '' });
  const summary = total ? `${total} applications over ${weeks.length} weeks. Busiest week starting ${shortDay(busiest.start)} with ${busiest.count}.` : 'No dated applications yet.';
  const undated = apps.length - total;
  return `<section class="panel chart-panel" aria-labelledby="ch-weeks">
    <div class="panel-head">${tile('commit')}<div><h2 id="ch-weeks">Applications over time</h2><p class="small muted m0">${h(summary)}</p></div></div>
    <div class="bars weeks" role="img" aria-label="${h(summary)}" data-n="${Math.max(1, weeks.length)}">
      ${weeks.map((w, i) => `<div class="bar-col"><span class="bar-val">${w.count || ''}</span><span class="bar" data-v="${(w.count / max).toFixed(3)}"></span><span class="bar-day">${i % 3 === (weeks.length - 1) % 3 ? h(shortDay(w.start)) : ''}</span></div>`).join('')}
    </div>
    <p class="small muted m0 note">Each bar is one week, starting Monday.${undated > 0 ? ` ${undated} without a date are not shown.` : ''}</p>
  </section>`;
}

function timeline(events, params, { tile, expanded }) {
  const kind = ['interviews', 'rejections'].includes(params.get('tl')) ? params.get('tl') : 'all';
  const list = filterEvents(events, kind);
  const open = expanded.has('jobs-tl');
  const shown = open ? list : list.slice(0, TL_LIMIT);
  const href = (v) => { const p = new URLSearchParams(params); if (v === 'all') p.delete('tl'); else p.set('tl', v); return '#/jobs' + (p.toString() ? '?' + p : ''); };
  const chips = [['all', 'All'], ['interviews', 'Interviews and tests'], ['rejections', 'Rejections']];
  return `<section class="panel mt" aria-labelledby="tl-h">
    <div class="panel-head">${tile('chat')}<div><h2 id="tl-h">Interview and feedback timeline</h2><p class="small muted m0">Replies from companies, newest first. Dates are when the reply arrived.</p></div></div>
    <nav class="chips" aria-label="Filter timeline">${chips.map(([v, t]) => `<a class="chip" href="${href(v)}"${v === kind ? ' aria-current="true"' : ''}>${t}</a>`).join('')}</nav>
    <ul class="list timeline events">${shown.map((e) => `<li><span class="dot t-${e.type}" aria-hidden="true"></span><div class="main"><div><strong>${h(TYPE_LABEL[e.type] || 'Update')}</strong> · ${h(e.company)}</div>
      <div class="meta">${h(e.role)} · ${h(shortDay(e.date))}${e.source === 'email' ? ' · from email' : ''}</div>${e.text ? `<div class="ev-text">${h(e.text)}</div>` : ''}</div></li>`).join('') || '<li class="empty">Nothing here yet.</li>'}</ul>
    ${list.length > TL_LIMIT ? `<button class="btn more" type="button" data-action="toggle-col" data-col="jobs-tl" aria-expanded="${open}">${open ? 'Show fewer' : `Show all ${list.length}`}</button>` : ''}
  </section>`;
}

function table(apps, params, { tile, icon, expanded }) {
  const f = JOB_FILTERS[params.get('f')] ? params.get('f') : 'all';
  const qRaw = params.get('q') || '';
  const list = filterJobs(apps, { f, q: qRaw });
  const open = expanded.has('jobs-table');
  const shown = open ? list : list.slice(0, TABLE_LIMIT);
  const href = (v) => { const p = new URLSearchParams(params); if (v === 'all') p.delete('f'); else p.set('f', v); return '#/jobs' + (p.toString() ? '?' + p : ''); };
  return `<section class="mt" aria-labelledby="apps-h">
    <h2 class="section-title" id="apps-h">All applications</h2>
    <form class="toolbar" role="search" data-form="jobs">
      <label class="search">${icon('search')}<input class="input" id="q" name="q" type="search" placeholder="Search company, role, place or board" value="${h(qRaw)}" aria-label="Search applications"></label>
      <input type="hidden" name="f" value="${h(f)}">
    </form>
    <nav class="chips" aria-label="Filter applications">${Object.entries(JOB_FILTERS).map(([v, t]) => `<a class="chip" href="${href(v)}"${v === f ? ' aria-current="true"' : ''}>${t}</a>`).join('')}</nav>
    <p class="small muted">${list.length} application${list.length === 1 ? '' : 's'}</p>
    <div class="panel table-panel"><table class="job-table"><thead><tr><th scope="col">Company</th><th scope="col">Role</th><th scope="col">Where</th><th scope="col">Board</th><th scope="col">Applied</th><th scope="col">Status</th><th scope="col">Last update</th></tr></thead><tbody>
    ${shown.map((a) => `<tr><td data-label="Company"><strong>${h(a.company)}</strong></td><td data-label="Role">${h(a.role)}</td><td data-label="Where">${h(a.location || '—')}</td><td data-label="Board">${h(a.board || '—')}</td>
      <td data-label="Applied">${h(shortDay(a.applied))}</td><td data-label="Status">${badge(a.status)}</td><td data-label="Last update">${h(shortDay(a.updated))}</td></tr>`).join('') || '<tr><td colspan="7" class="empty">No applications match.</td></tr>'}
    </tbody></table></div>
    ${list.length > TABLE_LIMIT ? `<button class="btn more" type="button" data-action="toggle-col" data-col="jobs-table" aria-expanded="${open}">${open ? 'Show fewer' : `Show all ${list.length}`}</button>` : ''}
  </section>`;
}

export function viewJobs(ctx) {
  const { jobs, head, params, icon, live = {} } = ctx;
  if (!jobs) return `${head('Jobs', 'Your private job-hunt analysis.')}${emptyState(ctx)}`;
  const s = jobStats(jobs.applications);
  const isLive = live.from === 'live' || live.from === 'live-cache';
  let sub;
  if (isLive) {
    const syncAge = ageDays(jobs.generatedAt);
    sub = `${live.from === 'live' ? 'Live' : 'Last live copy'} · synced ${ago(jobs.generatedAt)}${live.checkedAt ? ` · checked ${ago(live.checkedAt)}` : ''}${syncAge != null && syncAge >= 1 ? ' · the sync looks stuck' : ''}`;
  } else {
    const age = ageDays(jobs.generatedAt);
    const asOf = jobs.generatedAt ? `Data as of ${new Date(jobs.generatedAt).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}` : 'Data date unknown';
    sub = `${asOf}${age != null && age >= 2 ? ` · ${age} days old, import a fresh export` : ''} · private on this device`;
  }
  const actions = isLive
    ? `<button class="btn" type="button" data-action="jobs-refresh" ${live.busy ? 'disabled' : ''}>${icon('pulse')}${live.busy ? 'Checking…' : 'Refresh'}</button>`
    : `<label class="btn file-btn">${icon('upload')}Import newer<input class="sr-file" type="file" accept="application/json,.json" data-jobs-file></label>`;
  const foot = isLive
    ? `<p class="small muted mt">Live from your private jobs service; it refreshes every few minutes while this page is open. The access key stays on this device. <button class="btn ghost link-btn" type="button" data-action="jobs-forget">Disconnect this device</button></p>`
    : `<p class="small muted mt">This list is stored only on this device. <button class="btn ghost link-btn" type="button" data-action="jobs-clear">Remove it from this device</button></p>${jobs.demo ? '' : keyForm(live)}`;
  return `${head('Jobs', h(sub), actions)}
  ${jobs.demo ? '<p class="banner info" role="note">This is demo data, not real applications.</p>' : ''}
  <p class="small muted m0" id="jobs-msg" role="status">${!isLive && live.configured && !jobs.demo ? '' : h(live.message || '')}</p>
  ${kpiRow(s, ctx)}
  <div class="charts">${funnel(s, ctx)}${weekly(jobs.applications, ctx)}</div>
  ${timeline(jobs.events, params, ctx)}
  ${table(jobs.applications, params, ctx)}
  ${foot}`;
}

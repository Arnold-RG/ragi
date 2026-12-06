// Team work log: pure helpers (no DOM), shared by the page and the tests.
export const TEAM_STATUS = { open: 'Open', in_progress: 'In progress', review: 'For review', blocked: 'Blocked', done: 'Done' };
export const TEAM_STATUS_ORDER = ['in_progress', 'review', 'open', 'blocked', 'done'];
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const str = (v, max = 300) => (typeof v === 'string' ? v.slice(0, max) : '');
const day = (v) => (DAY.test(String(v || '')) ? v : '');

/** Accepts only the expected shape; anything else becomes null. */
export function validateTeam(body) {
  if (!body || typeof body !== 'object' || body.version !== 1) return null;
  if (!Array.isArray(body.agents) || !Array.isArray(body.work) || !Array.isArray(body.reports)) return null;
  const agents = body.agents.filter((a) => a && /^[a-z][a-z0-9-]{0,31}$/.test(a.id || '') && str(a.name))
    .map((a) => ({ id: a.id, name: str(a.name, 40), role: str(a.role, 60), about: str(a.about, 240), focus: str(a.focus, 160), sort: Number(a.sort) || 0 }));
  const ids = new Set(agents.map((a) => a.id));
  const work = body.work.filter((w) => w && ids.has(w.agent) && str(w.title) && day(w.started))
    .map((w, i) => ({ id: str(w.id, 64) || String(i), agent: w.agent, project: str(w.project, 40), title: str(w.title, 140), summary: str(w.summary), status: TEAM_STATUS[w.status] ? w.status : 'open', started: day(w.started), updated: day(w.updated) || day(w.started), source: str(w.source, 60) }));
  const reports = body.reports.filter((r) => r && ids.has(r.agent) && str(r.title) && day(r.date))
    .map((r, i) => ({ id: str(r.id, 64) || String(i), agent: r.agent, date: day(r.date), title: str(r.title, 140), summary: str(r.summary) }));
  return { version: 1, generatedAt: str(body.generatedAt, 40) || null, lastChangeAt: str(body.lastChangeAt, 40) || null, agents, work, reports };
}

const localDay = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
/** Monday of the week containing `now`, as YYYY-MM-DD (local time). */
export function weekStart(now = new Date()) {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return localDay(d);
}
export const today = (now = new Date()) => localDay(now);

export function teamKpis(work, now = new Date()) {
  const ws = weekStart(now);
  const n = (s) => work.filter((w) => w.status === s).length;
  return { open: n('open') + n('blocked'), blocked: n('blocked'), inProgress: n('in_progress'), review: n('review'), doneWeek: work.filter((w) => w.status === 'done' && w.updated >= ws).length, done: n('done'), total: work.length };
}

export function filterWork(work, { agent = '', status = '', project = '', from = '' } = {}) {
  return work.filter((w) => (!agent || w.agent === agent) && (!status || (status === 'active' ? w.status !== 'done' : status === 'open' ? ['open', 'blocked'].includes(w.status) : w.status === status))
    && (!project || w.project === project) && (!from || w.updated >= from));
}
export const projectsOf = (work) => [...new Set(work.map((w) => w.project).filter(Boolean))].sort((a, b) => a.localeCompare(b));

/** Everything in one dated feed: work items (by last update) and reports, newest first. */
export function feed(team, { agent = '' } = {}) {
  const items = [
    ...team.work.map((w) => ({ kind: 'work', date: w.updated, agent: w.agent, title: w.title, text: w.summary, status: w.status, project: w.project })),
    ...team.reports.map((r) => ({ kind: 'report', date: r.date, agent: r.agent, title: r.title, text: r.summary })),
  ].filter((x) => !agent || x.agent === agent);
  return items.sort((a, b) => (b.date || '').localeCompare(a.date || '') || (a.kind === 'report' ? -1 : 1));
}

export function agentStats(team, id, now = new Date()) {
  const mine = team.work.filter((w) => w.agent === id);
  const k = teamKpis(mine, now);
  const last = [...mine.map((w) => w.updated), ...team.reports.filter((r) => r.agent === id).map((r) => r.date)].sort().at(-1) || '';
  return { ...k, reports: team.reports.filter((r) => r.agent === id).length, lastActive: last };
}

/** Small "Team today" summary for the Home page. */
export function teamToday(team, now = new Date()) {
  const t = today(now);
  const recent = feed(team).slice(0, 4);
  return { kpis: teamKpis(team.work, now), todayCount: feed(team).filter((x) => x.date === t).length, recent };
}

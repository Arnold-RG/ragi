// Jobs core: pure functions for the private job-hunt page. No DOM, no network.
// RAGI is public; job data is never shipped with the site. It is imported on the owner's device.

export const JOBS_KEY = 'ragi:jobs:v1';
export const STATUS = {
  applied: 'Waiting', in_review: 'In review', assessment: 'Test', interview: 'Interview', offer: 'Offer',
  rejected: 'Rejected', closed: 'Closed', pending: 'Not confirmed',
};
const STATUS_IDS = Object.keys(STATUS);
const EVENT_TYPES = ['rejected', 'in_review', 'assessment', 'interview', 'offer', 'closed', 'update'];
const clip = (v, n) => String(v ?? '').slice(0, n);
const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''));

/** Accepts only the expected shape and trims every field; returns null for anything else. */
export function validateJobs(raw) {
  if (!raw || typeof raw !== 'object' || raw.version !== 1 || !Array.isArray(raw.applications)) return null;
  if (raw.applications.length > 5000 || (raw.events && raw.events.length > 20000)) return null;
  const applications = raw.applications.map((a, i) => ({
    id: clip(a?.id ?? i + 1, 12), company: clip(a?.company, 120), role: clip(a?.role, 200), location: clip(a?.location, 160),
    board: clip(a?.board, 60), applied: isDay(a?.applied) ? a.applied : '', updated: isDay(a?.updated) ? a.updated : '',
    status: STATUS_IDS.includes(a?.status) ? a.status : 'applied', stage: ['assessment', 'interview'].includes(a?.stage) ? a.stage : '',
    verified: a?.verified ? 'email' : '',
  })).filter((a) => a.company);
  const events = (raw.events || []).map((e) => ({
    date: isDay(e?.date) ? e.date : '', company: clip(e?.company, 120), role: clip(e?.role, 200),
    type: EVENT_TYPES.includes(e?.type) ? e.type : 'update', text: clip(e?.text, 300), source: e?.source === 'email' ? 'email' : 'tracker',
  })).filter((e) => e.company && e.date);
  const gen = Date.parse(raw.generatedAt || '');
  return { version: 1, generatedAt: Number.isNaN(gen) ? null : new Date(gen).toISOString(), applications, events, demo: raw.demo === true };
}

/** Counts by status plus the funnel numbers. "Applied" excludes rows the tracker marks as not confirmed. */
export function jobStats(apps) {
  const by = Object.fromEntries(STATUS_IDS.map((s) => [s, 0]));
  for (const a of apps) by[a.status] = (by[a.status] || 0) + 1;
  const applied = apps.length - by.pending;
  const interviewStage = apps.filter((a) => a.stage || a.status === 'interview' || a.status === 'assessment' || a.status === 'offer').length;
  const heardBack = apps.filter((a) => a.status !== 'applied' && a.status !== 'pending').length;
  return {
    total: apps.length, applied, by, waiting: by.applied, inReview: by.in_review, interviewStage, offers: by.offer, rejected: by.rejected,
    closed: by.closed, heardBack, responseRate: applied ? Math.round((heardBack / applied) * 100) : 0,
  };
}

/** Applications per week (weeks start on Monday), oldest first, last `max` weeks that contain the date range. */
export function byWeek(apps, max = 20) {
  const days = apps.map((a) => a.applied).filter(Boolean).sort();
  if (!days.length) return [];
  const monday = (iso) => { const d = new Date(iso + 'T00:00:00Z'); const dow = (d.getUTCDay() + 6) % 7; return d.getTime() - dow * 86400000; };
  const first = monday(days[0]); const last = monday(days[days.length - 1]);
  const weeks = [];
  for (let t = first; t <= last; t += 7 * 86400000) weeks.push({ start: new Date(t).toISOString().slice(0, 10), count: 0 });
  for (const d of days) { const i = Math.round((monday(d) - first) / (7 * 86400000)); if (weeks[i]) weeks[i].count++; }
  return weeks.slice(-max);
}

export const JOB_FILTERS = { all: 'All', applied: 'Waiting', in_review: 'In review', interview: 'Interview stage', rejected: 'Rejected', closed: 'Closed' };

export function filterJobs(apps, { f = 'all', q = '' } = {}) {
  let list = apps;
  if (f === 'interview') list = list.filter((a) => a.stage || a.status === 'interview' || a.status === 'assessment' || a.status === 'offer');
  else if (f !== 'all') list = list.filter((a) => a.status === f);
  const needle = q.trim().toLowerCase();
  if (needle) list = list.filter((a) => `${a.company} ${a.role} ${a.location} ${a.board}`.toLowerCase().includes(needle));
  return [...list].sort((a, b) => (b.updated || b.applied).localeCompare(a.updated || a.applied) || a.company.localeCompare(b.company));
}

export function filterEvents(events, kind = 'all') {
  const list = kind === 'interviews' ? events.filter((e) => ['interview', 'assessment', 'offer'].includes(e.type))
    : kind === 'rejections' ? events.filter((e) => e.type === 'rejected') : events;
  return [...list].sort((a, b) => b.date.localeCompare(a.date) || a.company.localeCompare(b.company));
}

/** Days between an ISO timestamp and now; used to say when an import is getting old. */
export function ageDays(iso, now = Date.now()) {
  const t = Date.parse(iso || '');
  return Number.isNaN(t) ? null : Math.max(0, Math.floor((now - t) / 86400000));
}

/** Short date like "4 Dec" from yyyy-mm-dd, in the viewer's language. */
export function shortDay(iso) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso || '')) return '—';
  return new Date(iso + 'T12:00:00Z').toLocaleDateString([], { day: 'numeric', month: 'short', timeZone: 'UTC' });
}

/** Clearly fake rows so the page can be previewed without anyone's real data. Never mixed with real data. */
export function demoJobs(now = Date.now()) {
  const day = (n) => new Date(now - n * 86400000).toISOString().slice(0, 10);
  const mk = (i, company, role, status, ago, upd, stage = '') => ({ id: String(i), company, role, location: i % 3 ? 'Remote' : 'City A', board: ['Board A', 'Board B', 'Board C'][i % 3], applied: day(ago), updated: day(upd), status, stage, verified: '' });
  const apps = [
    mk(1, 'Example Company A', 'Support Engineer', 'interview', 12, 2, 'interview'), mk(2, 'Example Company B', 'IT Technician', 'in_review', 10, 4),
    mk(3, 'Example Company C', 'QA Tester', 'rejected', 21, 9), mk(4, 'Example Company D', 'Junior Developer', 'applied', 3, 3),
    mk(5, 'Example Company E', 'Service Desk Analyst', 'assessment', 14, 5, 'assessment'), mk(6, 'Example Company F', 'Systems Assistant', 'rejected', 30, 18),
    mk(7, 'Example Company G', 'Helpdesk Agent', 'applied', 6, 6), mk(8, 'Example Company H', 'Data Assistant', 'closed', 40, 20),
    mk(9, 'Example Company I', 'Support Specialist', 'applied', 2, 2), mk(10, 'Example Company J', 'Operations Trainee', 'rejected', 25, 11),
  ];
  const events = [
    { date: day(2), company: 'Example Company A', role: 'Support Engineer', type: 'interview', text: 'Demo: interview invitation.', source: 'email' },
    { date: day(5), company: 'Example Company E', role: 'Service Desk Analyst', type: 'assessment', text: 'Demo: online test sent.', source: 'email' },
    { date: day(4), company: 'Example Company B', role: 'IT Technician', type: 'in_review', text: '', source: 'tracker' },
    { date: day(9), company: 'Example Company C', role: 'QA Tester', type: 'rejected', text: '', source: 'tracker' },
  ];
  return { version: 1, generatedAt: new Date(now).toISOString(), applications: apps, events, demo: true };
}

// Turns a job-application tracker (CSV) plus an optional private overlay into the RAGI jobs file.
// Nothing here talks to the network, and nothing here is ever committed with real data:
// the input and the output live outside the repository. See docs/JOBS-PRIVACY.md.

/** Minimal RFC 4180 CSV parser (quotes, doubled quotes, newlines inside quotes). */
export function parseCsv(text) {
  const rows = []; let row = []; let cell = ''; let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); cell = ''; if (row.some((x) => x !== '')) rows.push(row); row = []; }
    else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); if (row.some((x) => x !== '')) rows.push(row); }
  const [head, ...body] = rows;
  return body.map((r) => Object.fromEntries(head.map((h, i) => [h.trim(), (r[i] ?? '').trim()])));
}

/** Tracker status text -> RAGI status. Unknown text is kept visible as 'applied' only when it clearly says applied. */
export function mapStatus(raw) {
  const s = String(raw || '').toLowerCase();
  if (!s) return null;
  if (s === 'skipped' || s.startsWith('recruiter outreach')) return 'excluded';
  if (s.startsWith('rejected')) return 'rejected';
  if (s.startsWith('closed')) return 'closed';
  if (s.startsWith('pending')) return 'pending';
  if (s.startsWith('offer')) return 'offer';
  if (s.includes('interview')) return 'interview';
  if (s.startsWith('assessment')) return 'assessment';
  if (s === 'in review' || s.startsWith('application window closed')) return 'in_review';
  if (s.startsWith('applied') || s === 'acknowledged') return 'applied';
  return null;
}

/** Short board name for the Platform column. */
export function boardName(raw) {
  const s = String(raw || '');
  if (/^sorce auto-apply/i.test(s)) return 'Auto-apply relay';
  if (/^employer ats/i.test(s)) return 'Employer site';
  const first = s.split(/ \/ | \+ /)[0].replace(/\s*\(.*$/, '').trim();
  return first || 'Other';
}

const same = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
const matches = (row, m) => same(row.company, m.company) && String(row.role || '').toLowerCase().startsWith(String(m.role || '').toLowerCase());

/**
 * Build the jobs file. Only real tracker rows are used. The overlay can only correct a row the tracker
 * already has (for example, a rejection email the tracker has not caught up with) or add a dated event.
 */
export function buildJobs(csvText, overlay = {}, now = new Date()) {
  const rows = parseCsv(csvText);
  const excluded = { skipped: 0, recruiter_outreach: 0, unknown_status: 0 };
  const apps = [];
  rows.forEach((r) => {
    const st = mapStatus(r.latest_status);
    if (st === 'excluded') { if (/skipped/i.test(r.latest_status)) excluded.skipped++; else excluded.recruiter_outreach++; return; }
    if (!st) { excluded.unknown_status++; return; }
    apps.push({
      company: r.company, role: r.role, location: r['location/remote'] || '', board: boardName(r['source/platform']),
      applied: r.date_applied || '', status: st, updated: r.last_update_date || r.date_applied || '', stage: '', verified: '',
    });
  });
  const log = [];
  for (const u of overlay.updates || []) {
    const hit = apps.filter((a) => matches(a, u.match));
    if (hit.length !== 1) { log.push(`overlay update matched ${hit.length} rows: ${u.match.company} / ${u.match.role}`); continue; }
    if (u.status) hit[0].status = u.status;
    if (u.updated) hit[0].updated = u.updated;
    hit[0].verified = u.source || 'email';
  }
  for (const s of overlay.stages || []) {
    const hit = apps.filter((a) => matches(a, s.match));
    if (hit.length !== 1) { log.push(`overlay stage matched ${hit.length} rows: ${s.match.company} / ${s.match.role}`); continue; }
    hit[0].stage = s.stage;
  }
  const events = [];
  const manualKeys = new Set();
  for (const e of overlay.events || []) {
    const hit = apps.filter((a) => matches(a, e.match));
    if (hit.length !== 1) { log.push(`overlay event matched ${hit.length} rows: ${e.match.company} / ${e.match.role}`); continue; }
    const dup = `${hit[0].company}|${hit[0].role}|${e.date}|${e.type}`;
    if (manualKeys.has(dup)) continue; // the same reply from two overlays (curated first, then Gmail): keep the first
    manualKeys.add(dup);
    events.push({ date: e.date, company: hit[0].company, role: hit[0].role, type: e.type, text: e.text || '', source: e.source || 'email' });
    manualKeys.add(`${hit[0].company}|${hit[0].role}|${e.type}`);
  }
  const AUTO = { rejected: 'rejected', in_review: 'in_review', assessment: 'assessment', interview: 'interview', offer: 'offer', closed: 'closed' };
  for (const a of apps) {
    const t = AUTO[a.status];
    if (!t || !a.updated || manualKeys.has(`${a.company}|${a.role}|${t}`)) continue;
    events.push({ date: a.updated, company: a.company, role: a.role, type: t, text: '', source: 'tracker' });
  }
  events.sort((x, y) => String(y.date).localeCompare(String(x.date)) || x.company.localeCompare(y.company));
  apps.sort((x, y) => String(y.applied).localeCompare(String(x.applied)) || x.company.localeCompare(y.company));
  apps.forEach((a, i) => { a.id = String(i + 1); });
  return { version: 1, generatedAt: now.toISOString(), source: 'applications tracker', excluded, applications: apps, events, notes: log };
}

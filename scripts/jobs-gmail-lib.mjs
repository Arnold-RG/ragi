// Classifies company replies (Gmail message envelopes: from, subject, snippet, date) and matches them
// to tracker rows. Output is an overlay for buildJobs(). Only a fixed label per reply is kept, never the
// e-mail text, sender address or recruiter name.

const RULES = [
  ['closed', /\b(position|role|vacancy|job)\b[^.]{0,40}\b(has been|was|is now)\s+(filled|closed)\b|\brecruitment (process )?(has been )?(closed|cancelled)\b/i],
  ['rejected', /\bunfortunately\b|\bnot (be )?(moving|move) forward\b|\bnot to (proceed|progress|move forward)\b|\bwill not be (taking|progressing|proceeding|moving)\b|\bwe will not progress\b|\bother candidates\b|\bregret to (inform|let you know)\b|\bnot (a|the right) (match|fit)\b|\bdecided to (pursue|go with|move forward with) other\b|\bniestety\b|\bnie zdecydowa|\bodrzuc|\bnie przechodzi/i],
  ['offer', /\b(pleased|happy|delighted) to (extend|offer)\b|\b(job|employment) offer\b|\boffer letter\b|\bwould like to offer you\b|\boferta zatrudnienia\b|\bpropozycj[aę] (zatrudnienia|współpracy)\b/i],
  ['interview', /\binvit(e|ation|ing) you (to|for) (an? )?(interview|call|conversation|meeting|chat)\b|\binterview invitation\b|\b(schedule|book|arrange) (an? |your )?(interview|call|time|video call|phone (call|screen))\b|\bphone screen\b|\bcalendly\.com\b|\bavailability for (an? )?(interview|call)\b|\bzaprasz\w* (cię |pana |panią )?na rozmow|\brozmow[aęy] (rekrutacyjn|kwalifikacyjn|telefoniczn|online)/i],
  ['assessment', /\b(online |technical |coding |written |skills? )(assessment|test|challenge|interview)\b|\bassessment (link|invitation|center|centre)\b|\btake[- ]home\b|\bhome assignment\b|\bhackerrank\b|\bcodility\b|\btestgorilla\b|\bcodesignal\b|\bscreening questions\b|\bzadanie rekrutacyjne\b|\bczeka na (twoje |dodatkowe )?odpowiedzi\b/i],
  ['in_review', /\b(viewed|reviewed) your (application|cv|profile)\b|\b(is|are) (now )?(under|in) review\b|\bshortlisted\b|\bpracodawca (wyświetlił|przeglądał|zapoznał)/i],
];
const ACK = /\bthank(s| you) for (your )?(applying|application|interest)\b|\bwe (have )?received your application\b|\bapplication (has been )?received\b|\bdziękujemy za (aplikację|przesłanie)/i;
const NOISE = /\b(job alert|new jobs? (posted|matches)|newsletter|webinar|unsubscribe from (this|these) alerts?)\b|^(alerts?|newsletter|news|marketing|no-?reply@(mail\.)?(roadmap|medium|substack))/i;

export const LABEL = { rejected: 'Rejection email', closed: 'Position filled or closed', offer: 'Offer email', interview: 'Interview invitation email', assessment: 'Assessment or test email', in_review: 'Application viewed or in review' };
const RANK = { applied: 0, pending: 0, in_review: 1, assessment: 2, interview: 3, offer: 4, rejected: 5, closed: 5 };
const GENERIC = new Set(['global', 'international', 'solutions', 'services', 'systems', 'technologies', 'tech', 'software', 'digital', 'consulting', 'pracuj', 'linkedin', 'indeed', 'team', 'jobs', 'career', 'careers', 'recruiting', 'talent', 'the', 'your', 'dzień', 'dobry', 'arnold']);
const STOP = new Set(['and', 'the', 'with', 'for', 'junior', 'senior', 'mid', 'level', 'specialist', 'm/f/d', 'k/m', 'english', 'french', 'remote', 'hybrid', 'not', 'stated', 'oraz', 'dla']);

export function classify(text) {
  for (const [type, re] of RULES) if (re.test(text)) return type;
  return ACK.test(text) ? 'ack' : null;
}

export const normCompany = (s) => String(s || '').toLowerCase()
  .replace(/\(.*?\)/g, ' ').replace(/\b(sp\.? ?z ?o\.? ?o\.?|s\.? ?a\.?|inc\.?|ltd\.?|llc|gmbh|plc|group|holding|polska|poland|& co\.?|co\.)\b/g, ' ')
  .replace(/[^a-z0-9ąćęłńóśźż&]+/g, ' ').trim();
const words = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9ąćęłńóśźż]+/g, ' ').split(' ').filter((w) => w.length >= 3 && !STOP.has(w));
const contains = (hay, needle) => needle.length >= 3 && new RegExp(`(^|[^a-z0-9])${needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9]|$)`).test(hay);

/**
 * messages: [{ id, account, date (ISO), from, subject, snippet }]
 * apps: tracker rows as built by buildJobs (company, role, applied, status, updated)
 */
export function matchReplies(messages, apps) {
  const overlay = { updates: [], stages: [], events: [], review: [] };
  const seen = new Set();
  const best = new Map(); // app -> strongest finding
  for (const m of messages) {
    if (!m || seen.has(m.id)) continue; seen.add(m.id);
    const fromName = String(m.from || '').replace(/<[^>]*>/g, ' ');
    const fromAddr = (/<([^>]+)>/.exec(m.from || '') || [, m.from || ''])[1].toLowerCase();
    const text = `${m.subject || ''} ${m.snippet || ''}`;
    if (NOISE.test(fromAddr) || NOISE.test(m.subject || '')) continue;
    const type = classify(text);
    if (!type || type === 'ack') continue;
    const day = String(m.date || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) continue;
    const hay = normCompany(`${fromName} ${fromAddr.replace(/[@.]/g, ' ')} ${text}`);
    const afterApply = (a) => !a.applied || a.applied <= day;
    let cands = apps.filter((a) => contains(hay, normCompany(a.company)) && afterApply(a));
    if (!cands.length) {
      // Short-name fallback ("Acme" for "Acme Trans Holding"), only when that first word points to one company.
      const first = (a) => normCompany(a.company).split(' ')[0];
      const hits = apps.filter((a) => first(a).length >= 4 && !GENERIC.has(first(a)) && contains(hay, first(a)) && afterApply(a));
      if (new Set(hits.map((a) => normCompany(a.company))).size === 1 && apps.filter((a) => first(a) === first(hits[0])).every((a) => normCompany(a.company) === normCompany(hits[0].company))) cands = hits;
    }
    if (cands.length > 1) {
      const t = new Set(words(text));
      const scored = cands.map((a) => ({ a, s: words(a.role).filter((w) => t.has(w)).length })).sort((x, y) => y.s - x.s);
      cands = scored[0].s > 0 && scored[0].s > (scored[1]?.s ?? -1) ? [scored[0].a] : cands;
    }
    if (cands.length !== 1) {
      if (cands.length > 1) overlay.review.push({ date: day, type, account: m.account || '', candidates: cands.map((a) => `${a.company} / ${a.role}`).slice(0, 5) });
      continue;
    }
    const a = cands[0];
    overlay.events.push({ date: day, match: { company: a.company, role: a.role }, type, text: LABEL[type], source: 'email' });
    if (type === 'assessment' || type === 'interview' || type === 'offer') overlay.stages.push({ match: { company: a.company, role: a.role }, stage: type === 'offer' ? 'interview' : type });
    const prev = best.get(a);
    if (!prev || day > prev.day || (day === prev.day && RANK[type] > RANK[prev.type])) best.set(a, { type, day });
  }
  for (const [a, f] of best) {
    const terminal = a.status === 'rejected' || a.status === 'closed';
    if (f.type === a.status || (a.updated && f.day < a.updated)) continue; // nothing new, or older than what the tracker knows
    const apply = terminal ? f.day > (a.updated || '') : (RANK[f.type] > RANK[a.status] || RANK[f.type] === 5);
    if (apply) overlay.updates.push({ match: { company: a.company, role: a.role }, status: f.type, updated: f.day, source: 'email' });
  }
  // de-duplicate stages
  const st = new Map(); for (const s of overlay.stages) st.set(`${s.match.company}|${s.match.role}`, s); overlay.stages = [...st.values()];
  return overlay;
}

/** Merge several overlays (curated corrections first, then Gmail findings). */
export function mergeOverlays(list) {
  const out = { updates: [], stages: [], events: [] };
  for (const o of list) for (const k of Object.keys(out)) out[k].push(...(o?.[k] || []));
  const ev = new Map(); for (const e of out.events) ev.set(`${e.date}|${e.match.company}|${e.match.role}|${e.type}`, e);
  out.events = [...ev.values()];
  return out;
}

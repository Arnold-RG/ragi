// Whitelists the sync payload. Only these fields are ever stored; everything else is dropped.
// Free text is checked for e-mail addresses, links, phone numbers and pay amounts, which are removed.
export const STATUSES = ['applied', 'in_review', 'assessment', 'interview', 'offer', 'rejected', 'closed', 'pending'];
export const EVENT_TYPES = ['rejected', 'in_review', 'assessment', 'interview', 'offer', 'closed', 'update'];
export const LIMITS = { applications: 5000, events: 20000 };

const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const URL_RE = /\b(?:https?:\/\/|www\.)\S+/gi;
const PHONE = /\+?\d[\d\s().-]{7,}\d/g;
const PAY = /\b\d[\d\s.,]*\s?(?:pln|zł|zl|eur|€|usd|\$|gbp|£|k)\b|(?:pln|eur|usd|gbp|€|\$|£)\s?\d[\d\s.,]*|\b(?:salary|wynagrodzenie|gross|brutto|netto)\b[^.;]*/gi;

export function cleanText(v, max) {
  return String(v ?? '').replace(EMAIL, '').replace(URL_RE, '').replace(PAY, '').replace(PHONE, '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s{2,}/g, ' ').trim().slice(0, max);
}
const day = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) && !Number.isNaN(Date.parse(v)) ? v : null);

export function sanitizeSnapshot(body) {
  const errors = [];
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { errors: ['Body must be a JSON object.'] };
  if (body.version !== 1) errors.push('version must be 1');
  if (!Array.isArray(body.applications)) errors.push('applications must be an array');
  if (body.events !== undefined && !Array.isArray(body.events)) errors.push('events must be an array');
  if (errors.length) return { errors };
  if (body.applications.length > LIMITS.applications || (body.events || []).length > LIMITS.events) return { errors: ['too many rows'] };
  const applications = [];
  for (const a of body.applications) {
    if (!a || typeof a !== 'object') continue;
    const company = cleanText(a.company, 120); const role = cleanText(a.role, 200);
    if (!company) continue;
    applications.push({
      company, role, location: cleanText(a.location, 160), board: cleanText(a.board, 60),
      applied: day(a.applied), updated: day(a.updated), status: STATUSES.includes(a.status) ? a.status : 'applied',
      stage: ['assessment', 'interview'].includes(a.stage) ? a.stage : '', verified: a.verified ? 'email' : '',
    });
  }
  const events = [];
  for (const e of body.events || []) {
    if (!e || typeof e !== 'object') continue;
    const company = cleanText(e.company, 120); const date = day(e.date);
    if (!company || !date) continue;
    events.push({ date, company, role: cleanText(e.role, 200), type: EVENT_TYPES.includes(e.type) ? e.type : 'update', text: cleanText(e.text, 300), source: e.source === 'email' ? 'email' : 'tracker' });
  }
  return { applications, events, force: body.force === true, errors: [] };
}

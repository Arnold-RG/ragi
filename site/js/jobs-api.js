// Live list from the RAGI data service. The public site ships no rows of its own.
import { validateJobs } from './jobs-core.js';

export const LIVE_STORE = 'ragi:jobs:live:v1';
const LOCAL = ['127.0.0.1', 'localhost', '[::1]'];

/** The service address from config.json; only https (or a local preview address) is accepted. */
export function apiBase(cfg) {
  const raw = String(cfg?.jobsApi || '').trim();
  if (!raw) return '';
  try {
    const u = new URL(raw);
    if (raw.includes('@') || u.search || u.hash) return ''; // no user info, query or fragment
    if (u.protocol === 'https:' || (u.protocol === 'http:' && LOCAL.includes(u.hostname))) return u.origin;
  } catch { /* not a URL */ }
  return '';
}

const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); return true; } catch { return false; } },
  del(k) { try { localStorage.removeItem(k); } catch { /* ignore */ } },
};

export function cachedLive() {
  try { const raw = JSON.parse(store.get(LIVE_STORE) || 'null'); const ok = raw && validateJobs(raw.data); return ok ? { data: ok, at: raw.at, lastChangeAt: raw.lastChangeAt || null } : null; } catch { return null; }
}

/** Returns { ok, data, lastChangeAt } or { ok:false, reason: 'busy'|'offline'|'bad' }. */
export async function fetchLive(base, { timeoutMs = 60000, fetchImpl = globalThis.fetch } = {}) {
  if (!base) return { ok: false, reason: 'offline' };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs); // a sleeping free service can take close to a minute to wake
  try {
    const res = await fetchImpl(`${base}/v1/jobs`, { credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', redirect: 'error', signal: ctrl.signal });
    if (res.status === 429) return { ok: false, reason: 'busy' };
    if (!res.ok) return { ok: false, reason: 'offline' };
    const body = await res.json();
    const data = validateJobs(body);
    if (!data || data.demo) return { ok: false, reason: 'bad' };
    store.set(LIVE_STORE, JSON.stringify({ at: new Date().toISOString(), lastChangeAt: body.lastChangeAt || null, data }));
    return { ok: true, data, lastChangeAt: body.lastChangeAt || null };
  } catch {
    return { ok: false, reason: 'offline' };
  } finally { clearTimeout(timer); }
}

export const REASON_TEXT = {
  busy: 'Too many tries. Wait a few minutes and try again.',
  offline: 'The list could not be loaded (the service may be waking up). Showing the last copy if one is on this device.',
  bad: 'The service sent something unexpected, so nothing was changed.',
};

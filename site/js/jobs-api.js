// Live job data from the owner's private RAGI Jobs service. The public site ships no job data:
// nothing is fetched until the owner enters the access key on this device.
import { validateJobs } from './jobs-core.js';

export const KEY_STORE = 'ragi:jobs:key:v1';
export const LIVE_STORE = 'ragi:jobs:live:v1';
export const MIN_KEY = 32;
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
export const getKey = () => store.get(KEY_STORE) || '';
export function setKey(key) { const k = String(key || '').trim(); if (k.length < MIN_KEY || /\s/.test(k)) return false; return store.set(KEY_STORE, k); }
export function forget() { store.del(KEY_STORE); store.del(LIVE_STORE); }

export function cachedLive() {
  try { const raw = JSON.parse(store.get(LIVE_STORE) || 'null'); const ok = raw && validateJobs(raw.data); return ok ? { data: ok, at: raw.at, lastChangeAt: raw.lastChangeAt || null } : null; } catch { return null; }
}

/** Returns { ok, data, lastChangeAt } or { ok:false, reason: 'key'|'busy'|'offline'|'bad' }. */
export async function fetchLive(base, key, { timeoutMs = 60000, fetchImpl = globalThis.fetch } = {}) {
  if (!base || !key) return { ok: false, reason: 'key' };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs); // a sleeping free service can take close to a minute to wake
  try {
    const res = await fetchImpl(`${base}/v1/jobs`, { headers: { 'X-RAGI-Key': key }, credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', redirect: 'error', signal: ctrl.signal });
    if (res.status === 401 || res.status === 403) return { ok: false, reason: 'key' };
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
  key: 'That access key was not accepted, so it was removed from this device.',
  busy: 'Too many tries. Wait a few minutes and try again.',
  offline: 'The live service did not answer (it may be waking up). Showing the last copy on this device.',
  bad: 'The live service sent something unexpected, so nothing was changed.',
};

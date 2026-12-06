// Team work log from the RAGI data service (same read-only service as the Jobs page).
import { validateTeam } from './team-core.js';

export const TEAM_STORE = 'ragi:team:live:v1';
const get = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const set = (k, v) => { try { localStorage.setItem(k, v); } catch { /* storage blocked */ } };

export function cachedTeam() {
  try { const raw = JSON.parse(get(TEAM_STORE) || 'null'); const ok = raw && validateTeam(raw.data); return ok ? { data: ok, at: raw.at } : null; } catch { return null; }
}

/** Returns { ok, data } or { ok:false, reason: 'busy'|'offline'|'bad' }. */
export async function fetchTeam(base, { timeoutMs = 60000, fetchImpl = globalThis.fetch } = {}) {
  if (!base) return { ok: false, reason: 'offline' };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(`${base}/v1/team`, { credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', redirect: 'error', signal: ctrl.signal });
    if (res.status === 429) return { ok: false, reason: 'busy' };
    if (!res.ok) return { ok: false, reason: 'offline' };
    const data = validateTeam(await res.json());
    if (!data) return { ok: false, reason: 'bad' };
    set(TEAM_STORE, JSON.stringify({ at: new Date().toISOString(), data }));
    return { ok: true, data };
  } catch {
    return { ok: false, reason: 'offline' };
  } finally { clearTimeout(timer); }
}

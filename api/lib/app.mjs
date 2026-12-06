// HTTP handler for the private Jobs API. No framework: fewer moving parts to review.
//   GET  /health   -> { ok: true }            (no data, no key)
//   GET  /v1/jobs  -> applications + events   (read key, browser on ALLOWED_ORIGIN only)
//   POST /v1/sync  -> full snapshot upsert    (write key, server-side only: no browser Origin)
import { verifyKey } from './auth.mjs';
import { createLimiter } from './ratelimit.mjs';
import { sanitizeSnapshot } from './sanitize.mjs';

const MAX_BODY = 2 * 1024 * 1024;
const KEY_HEADER = 'x-ragi-key';
const MAX_CHECKS = 4;

export function createApp({ store, cfg, now = () => Date.now() }) {
  const readLimit = createLimiter({ limit: 120, windowMs: 5 * 60 * 1000, now });
  const syncLimit = createLimiter({ limit: 20, windowMs: 60 * 60 * 1000, now });
  const failIp = createLimiter({ limit: 10, windowMs: 15 * 60 * 1000, now });
  const failAll = createLimiter({ limit: 200, windowMs: 15 * 60 * 1000, now });
  let inFlight = 0;

  const baseHeaders = {
    'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'", 'Referrer-Policy': 'no-referrer',
    'Cross-Origin-Resource-Policy': 'same-site', ...(cfg.requireHttps ? { 'Strict-Transport-Security': 'max-age=31536000' } : {}),
  };
  const send = (res, status, body, extra = {}) => { res.writeHead(status, { ...baseHeaders, ...extra }); res.end(body === null ? '' : JSON.stringify(body)); };
  const clientIp = (req) => {
    if (cfg.trustProxy) {
      const xff = String(req.headers['x-forwarded-for'] || '').split(',').map((s) => s.trim()).filter(Boolean);
      if (xff.length) return xff[xff.length - 1]; // the entry added by the proxy in front of us, not one a client typed
    }
    return req.socket.remoteAddress || 'unknown';
  };
  const corsFor = (origin) => (origin && origin === cfg.allowedOrigin
    ? { 'Access-Control-Allow-Origin': origin, Vary: 'Origin', 'Access-Control-Max-Age': '600' } : { Vary: 'Origin' });

  async function authorized(req, res, spec, ip) {
    const wait = failIp.blocked(ip) || failAll.blocked('all');
    if (wait) { send(res, 429, { error: 'Too many attempts. Try again later.' }, { 'Retry-After': String(wait), ...corsFor(req.headers.origin) }); return false; }
    const key = req.headers[KEY_HEADER];
    // Each check costs ~16 MB and some CPU (scrypt), so only a few run at once; the rest wait their turn by retrying.
    if (inFlight >= MAX_CHECKS) { send(res, 503, { error: 'Busy. Try again shortly.' }, { 'Retry-After': '2', ...corsFor(req.headers.origin) }); return false; }
    inFlight++;
    let ok = false;
    try { ok = await verifyKey(Array.isArray(key) ? key[0] : key, spec); } finally { inFlight--; }
    if (ok) return true;
    failIp.hit(ip); failAll.hit('all');
    send(res, 401, { error: 'Access key not accepted.' }, corsFor(req.headers.origin));
    return false;
  }

  function readBody(req) {
    return new Promise((resolve, reject) => {
      let size = 0; const chunks = [];
      req.on('data', (c) => { size += c.length; if (size > MAX_BODY) { reject(Object.assign(new Error('Body too large'), { status: 413 })); req.destroy(); } else chunks.push(c); });
      req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
      req.on('error', reject);
    });
  }

  return async function handle(req, res) {
    try {
      const url = new URL(req.url, 'http://local');
      const origin = req.headers.origin;
      const ip = clientIp(req);
      // Health first: it carries no data, and Render's internal health check does not come through the HTTPS proxy.
      if (url.pathname === '/health' && req.method === 'GET') return send(res, 200, { ok: true });
      if (cfg.requireHttps && req.headers['x-forwarded-proto'] !== 'https') return send(res, 403, { error: 'HTTPS only.' });

      if (url.pathname === '/v1/jobs') {
        if (origin && origin !== cfg.allowedOrigin) return send(res, 403, { error: 'Origin not allowed.' }, { Vary: 'Origin' });
        if (req.method === 'OPTIONS') {
          return send(res, 204, null, { ...corsFor(origin), 'Access-Control-Allow-Methods': 'GET', 'Access-Control-Allow-Headers': 'X-RAGI-Key' });
        }
        if (req.method !== 'GET') return send(res, 405, { error: 'Method not allowed.' }, { Allow: 'GET, OPTIONS', ...corsFor(origin) });
        const lim = readLimit.hit(ip);
        if (!lim.ok) return send(res, 429, { error: 'Too many requests.' }, { 'Retry-After': String(lim.retryAfter), ...corsFor(origin) });
        if (!(await authorized(req, res, cfg.readSpec, ip))) return undefined;
        return send(res, 200, await store.read(), corsFor(origin));
      }

      if (url.pathname === '/v1/sync') {
        if (origin) return send(res, 403, { error: 'Sync is not available from a browser.' });
        if (req.method !== 'POST') return send(res, 405, { error: 'Method not allowed.' }, { Allow: 'POST' });
        const lim = syncLimit.hit(ip);
        if (!lim.ok) return send(res, 429, { error: 'Too many syncs.' }, { 'Retry-After': String(lim.retryAfter) });
        if (!(await authorized(req, res, cfg.writeSpec, ip))) return undefined;
        if (!/^application\/json\b/i.test(String(req.headers['content-type'] || ''))) return send(res, 415, { error: 'Send JSON.' });
        if (Number(req.headers['content-length'] || 0) > MAX_BODY) return send(res, 413, { error: 'Body too large.' }, { Connection: 'close' });
        let body;
        try { body = JSON.parse(await readBody(req)); } catch (e) { return send(res, e.status || 400, { error: e.status ? 'Body too large.' : 'Invalid JSON.' }); }
        const clean = sanitizeSnapshot(body);
        if (clean.errors.length) return send(res, 422, { error: 'Invalid snapshot.', details: clean.errors });
        try {
          const result = await store.sync(clean);
          return send(res, 200, { ok: true, received: { applications: clean.applications.length, events: clean.events.length }, result });
        } catch (e) {
          if (e.status === 409) return send(res, 409, { error: e.message });
          throw e;
        }
      }
      return send(res, 404, { error: 'Not found.' }, corsFor(origin));
    } catch (e) {
      console.error('request failed:', e?.message || e);
      if (!res.headersSent) send(res, 500, { error: 'Server error.' });
      return undefined;
    }
  };
}

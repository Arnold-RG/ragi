// HTTP handler. No framework: fewer moving parts to review.
//   GET /health  -> { ok: true }
//   GET /v1/jobs -> applications + events (public, read-only, CORS limited to ALLOWED_ORIGIN)
//   GET /v1/team -> agents, work items and agent reports (same rules)
import { createLimiter } from './ratelimit.mjs';

export function createApp({ store, cfg, now = () => Date.now() }) {
  const readLimit = createLimiter({ limit: 120, windowMs: 5 * 60 * 1000, now });

  const baseHeaders = {
    'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'", 'Referrer-Policy': 'no-referrer',
    // cross-origin: the static site and this API are different hosts, so the browser must be allowed to read the body.
    'Cross-Origin-Resource-Policy': 'cross-origin', ...(cfg.requireHttps ? { 'Strict-Transport-Security': 'max-age=31536000' } : {}),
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

  return async function handle(req, res) {
    try {
      const url = new URL(req.url, 'http://local');
      const origin = req.headers.origin;
      const ip = clientIp(req);
      // Health first: it carries no data, and Render's internal health check does not come through the HTTPS proxy.
      if (url.pathname === '/health' && req.method === 'GET') return send(res, 200, { ok: true });
      if (cfg.requireHttps && req.headers['x-forwarded-proto'] !== 'https') return send(res, 403, { error: 'HTTPS only.' });

      const reader = { '/v1/jobs': () => store.read(), '/v1/team': () => store.readTeam() }[url.pathname];
      if (reader) {
        if (origin && origin !== cfg.allowedOrigin) return send(res, 403, { error: 'Origin not allowed.' }, { Vary: 'Origin' });
        if (req.method === 'OPTIONS') {
          return send(res, 204, null, { ...corsFor(origin), 'Access-Control-Allow-Methods': 'GET' });
        }
        if (req.method !== 'GET') return send(res, 405, { error: 'Method not allowed.' }, { Allow: 'GET, OPTIONS', ...corsFor(origin) });
        const lim = readLimit.hit(ip);
        if (!lim.ok) return send(res, 429, { error: 'Too many requests.' }, { 'Retry-After': String(lim.retryAfter), ...corsFor(origin) });
        return send(res, 200, await reader(), corsFor(origin));
      }
      return send(res, 404, { error: 'Not found.' }, corsFor(origin));
    } catch (e) {
      console.error('request failed:', e?.message || e);
      if (!res.headersSent) send(res, 500, { error: 'Server error.' });
      return undefined;
    }
  };
}

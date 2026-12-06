// Small fixed-window limiter kept in memory (one instance; a restart clears it, which is acceptable here).
export function createLimiter({ limit, windowMs, now = () => Date.now() }) {
  const hits = new Map();
  return {
    hit(key) {
      const t = now();
      let e = hits.get(key);
      if (!e || t >= e.reset) { e = { count: 0, reset: t + windowMs }; hits.set(key, e); }
      e.count++;
      if (hits.size > 10000) for (const [k, v] of hits) if (t >= v.reset) hits.delete(k);
      return { ok: e.count <= limit, retryAfter: Math.max(1, Math.ceil((e.reset - t) / 1000)) };
    },
    blocked(key) { const e = hits.get(key); const t = now(); return !!e && t < e.reset && e.count >= limit ? Math.max(1, Math.ceil((e.reset - t) / 1000)) : 0; },
  };
}

// Reads settings from the environment. No access keys are used.
export function loadConfig(env = process.env) {
  const production = env.NODE_ENV === 'production';
  const cfg = {
    production,
    port: Number(env.PORT || 8787),
    host: env.HOST || (production ? '0.0.0.0' : '127.0.0.1'),
    allowedOrigin: (env.ALLOWED_ORIGIN || '').replace(/\/+$/, ''),
    databaseUrl: env.DATABASE_URL || '',
    trustProxy: env.TRUST_PROXY === '1' || production,
    requireHttps: production || env.REQUIRE_HTTPS === '1',
  };
  const problems = [];
  if (!/^https?:\/\/[^/\s]+$/.test(cfg.allowedOrigin)) problems.push('ALLOWED_ORIGIN must be one origin like https://arnova-ragi-live.onrender.com');
  if (production && !cfg.allowedOrigin.startsWith('https://')) problems.push('ALLOWED_ORIGIN must use https in production');
  return { cfg, problems };
}

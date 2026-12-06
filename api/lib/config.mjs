// Reads settings from the environment. Keys are never read here, only their hashes.
import { parseSpec } from './auth.mjs';

export function loadConfig(env = process.env) {
  const production = env.NODE_ENV === 'production';
  const cfg = {
    production,
    port: Number(env.PORT || 8787),
    host: env.HOST || (production ? '0.0.0.0' : '127.0.0.1'),
    allowedOrigin: (env.ALLOWED_ORIGIN || '').replace(/\/+$/, ''),
    readSpec: parseSpec(env.RAGI_JOBS_READ_KEY_HASH),
    writeSpec: parseSpec(env.RAGI_JOBS_WRITE_KEY_HASH),
    databaseUrl: env.DATABASE_URL || '',
    trustProxy: env.TRUST_PROXY === '1' || production,
    requireHttps: production || env.REQUIRE_HTTPS === '1',
  };
  const problems = [];
  if (!cfg.readSpec) problems.push('RAGI_JOBS_READ_KEY_HASH is missing or not a valid scrypt hash');
  if (!cfg.writeSpec) problems.push('RAGI_JOBS_WRITE_KEY_HASH is missing or not a valid scrypt hash');
  if (cfg.readSpec && cfg.writeSpec && env.RAGI_JOBS_READ_KEY_HASH === env.RAGI_JOBS_WRITE_KEY_HASH) problems.push('read and write keys must be different');
  if (!/^https?:\/\/[^/\s]+$/.test(cfg.allowedOrigin)) problems.push('ALLOWED_ORIGIN must be one origin like https://arnova-ragi-live.onrender.com');
  if (production && !cfg.allowedOrigin.startsWith('https://')) problems.push('ALLOWED_ORIGIN must use https in production');
  return { cfg, problems };
}

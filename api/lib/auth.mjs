// Access keys: only salted scrypt hashes live on the server. Keys are compared in constant time.
import { randomBytes, scrypt as _scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(_scrypt);
export const MIN_KEY_LENGTH = 32;
const N = 16384; const R = 8; const P = 1; const LEN = 32;

/** Hash spec: scrypt$N$r$p$saltB64$hashB64 */
export async function hashKey(key) {
  if (typeof key !== 'string' || key.length < MIN_KEY_LENGTH) throw new Error(`Key must be at least ${MIN_KEY_LENGTH} characters.`);
  const salt = randomBytes(16);
  const hash = await scrypt(key, salt, LEN, { N, r: R, p: P });
  return `scrypt$${N}$${R}$${P}$${salt.toString('base64')}$${hash.toString('base64')}`;
}

export function parseSpec(spec) {
  const m = /^scrypt\$(\d+)\$(\d+)\$(\d+)\$([A-Za-z0-9+/=]+)\$([A-Za-z0-9+/=]+)$/.exec(String(spec || '').trim());
  if (!m) return null;
  const [n, r, p] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (n < 16384 || n > 1048576 || r < 8 || p < 1 || p > 4) return null;
  const salt = Buffer.from(m[4], 'base64'); const hash = Buffer.from(m[5], 'base64');
  if (salt.length < 16 || hash.length !== LEN) return null;
  return { n, r, p, salt, hash };
}

/** True only when `key` matches the parsed spec. Always does the same work for any input length. */
export async function verifyKey(key, spec) {
  if (!spec) return false;
  const candidate = typeof key === 'string' ? key.slice(0, 512) : '';
  const derived = await scrypt(candidate, spec.salt, LEN, { N: spec.n, r: spec.r, p: spec.p, maxmem: 128 * spec.n * spec.r * 2 });
  const ok = timingSafeEqual(derived, spec.hash);
  return ok && candidate.length >= MIN_KEY_LENGTH;
}

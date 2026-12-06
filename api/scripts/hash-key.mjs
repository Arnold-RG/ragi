#!/usr/bin/env node
// Prints the scrypt hash for a key so it can be set on the server. The key itself is never printed.
// Usage: RAGI_KEY_TO_HASH=... node scripts/hash-key.mjs      (or pipe the key on stdin)
import { hashKey } from '../lib/auth.mjs';

let key = process.env.RAGI_KEY_TO_HASH || '';
if (!key && !process.stdin.isTTY) { for await (const c of process.stdin) key += c; key = key.trim(); }
if (!key) { console.error('Give the key in RAGI_KEY_TO_HASH or on stdin.'); process.exit(2); }
try { console.log(await hashKey(key)); } catch (e) { console.error(e.message); process.exit(1); }

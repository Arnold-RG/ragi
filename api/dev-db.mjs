#!/usr/bin/env node
// Local preview only: a Postgres-compatible database in a folder, served on 127.0.0.1.
// Usage: node dev-db.mjs <data-folder> [port]   then DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:<port>/postgres
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';

const dir = process.argv[2];
const port = Number(process.argv[3] || 54329);
if (!dir) { console.error('Usage: node dev-db.mjs <data-folder> [port]'); process.exit(2); }
const db = await PGlite.create(dir);
const server = new PGLiteSocketServer({ db, port, host: '127.0.0.1' });
await server.start();
console.log(`Local dev database on 127.0.0.1:${port} (folder ${dir})`);
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, async () => { await server.stop(); await db.close(); process.exit(0); });

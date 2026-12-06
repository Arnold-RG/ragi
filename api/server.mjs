#!/usr/bin/env node
// RAGI Jobs API server. Created by Arnold Rurangwa / Arnova Group.
import { createServer } from 'node:http';
import pg from 'pg';
import { loadConfig } from './lib/config.mjs';
import { createApp } from './lib/app.mjs';
import { createStore, pgAdapter } from './lib/store.mjs';

const { cfg, problems } = loadConfig();
if (!cfg.databaseUrl) problems.push('DATABASE_URL is missing');
if (problems.length) { console.error('Not starting:\n- ' + problems.join('\n- ')); process.exit(1); }

const local = /@(localhost|127\.0\.0\.1)(:\d+)?\//.test(cfg.databaseUrl);
const pool = new pg.Pool({
  connectionString: cfg.databaseUrl,
  max: Number(process.env.PG_POOL_MAX || (local ? 1 : 4)),
  ssl: local ? false : { rejectUnauthorized: true },
  idleTimeoutMillis: 30000,
});
const store = createStore(pgAdapter(pool));
await store.migrate();
const server = createServer(createApp({ store, cfg }));
server.headersTimeout = 15000; server.requestTimeout = 30000;
server.listen(cfg.port, cfg.host, () => console.log(`RAGI Jobs API listening on ${cfg.host}:${cfg.port}`));
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => server.close(() => pool.end().then(() => process.exit(0))));

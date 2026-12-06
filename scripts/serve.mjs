#!/usr/bin/env node
// Tiny static file server for local preview: node scripts/serve.mjs [port]
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';

const root = new URL('../site/', import.meta.url).pathname;
const port = Number(process.argv[2] || 4173);
// Send the same Content-Security-Policy as production (render.yaml) so local previews catch CSP problems.
const csp = (/name: Content-Security-Policy\s+value: "([^"]+)"/.exec(await readFile(new URL('../render.yaml', import.meta.url), 'utf8').catch(() => '')) || [])[1];
// Local preview only: serve a private jobs file that lives OUTSIDE the repository (RAGI_JOBS_FILE=/path/to/jobs.json).
const jobsFile = process.env.RAGI_JOBS_FILE || '';
// Local preview of the live jobs service: RAGI_JOBS_API=http://127.0.0.1:8787 puts it in config.json and the CSP.
let jobsApi = '';
try { if (process.env.RAGI_JOBS_API) jobsApi = new URL(process.env.RAGI_JOBS_API).origin; } catch { console.error('RAGI_JOBS_API is not a URL'); process.exit(2); }
const pageCsp = csp && jobsApi ? csp.replace("connect-src 'self'", `connect-src 'self' ${jobsApi}`) : csp;
const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml' };
createServer(async (req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^(\.\.[/\\])+/, '');
  if (jobsFile && path === '/data/jobs.private.json') {
    try { res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(await readFile(jobsFile)); } catch { res.writeHead(404).end('Not found'); }
    return;
  }
  if (jobsApi && path === '/data/config.json') {
    const cfg = JSON.parse(await readFile(join(root, 'data/config.json'), 'utf8'));
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-cache' }).end(JSON.stringify({ ...cfg, jobsApi }));
    return;
  }
  const file = join(root, path.endsWith('/') ? path + 'index.html' : path);
  if (!file.startsWith(root)) { res.writeHead(403).end(); return; }
  try {
    const body = await readFile(file);
    res.writeHead(200, { 'Content-Type': types[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache', ...(pageCsp ? { 'Content-Security-Policy': pageCsp } : {}) }).end(body);
  } catch { res.writeHead(404).end('Not found'); }
}).listen(port, '127.0.0.1', () => console.log(`RAGI preview on http://127.0.0.1:${port}/`));

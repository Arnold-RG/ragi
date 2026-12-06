# RAGI Jobs API (private)

A small, single-owner service that gives RAGI's Jobs page live data. Created by Arnold Rurangwa / Arnova Group.

- `GET /v1/jobs` with header `X-RAGI-Key: <read key>` returns `{ version, generatedAt, lastChangeAt, applications[], events[] }`.
- `POST /v1/sync` with header `X-RAGI-Key: <write key>` takes a full snapshot (`{ version: 1, applications, events }`) and makes the database match it in one transaction. Sending the same snapshot twice changes nothing. Deleting more than a quarter of the rows at once is refused unless the body says `force: true`. Requests from a browser (with an `Origin` header) are refused.
- `GET /health` says only `{ ok: true }`.

## Security
- Two different keys (at least 32 characters). The server holds only scrypt hashes (`RAGI_JOBS_READ_KEY_HASH`, `RAGI_JOBS_WRITE_KEY_HASH`), compared in constant time. The read key cannot write and the write key cannot read.
- No data without the read key. CORS allows only `ALLOWED_ORIGIN` (the RAGI site); no cookies or credentials mode.
- Rate limits: 120 reads per 5 minutes per address, 20 syncs per hour, and 10 failed key attempts per 15 minutes per address (200 overall).
- In production: HTTPS only (HSTS), `no-store`, strict headers, 2 MB body limit, TLS to the database with certificate checks.
- Only whitelisted fields are stored. Text is cleaned of e-mail addresses, links, phone numbers and pay amounts. No notes, Gmail links, account addresses or recruiter contacts are ever sent.

## Settings
| Variable | What |
| --- | --- |
| `DATABASE_URL` | Postgres (Neon) connection string |
| `RAGI_JOBS_READ_KEY_HASH` | `node scripts/hash-key.mjs` output for the phone key |
| `RAGI_JOBS_WRITE_KEY_HASH` | same, for the sync key |
| `ALLOWED_ORIGIN` | `https://arnova-ragi-live.onrender.com` |
| `NODE_ENV` | `production` on Render |

Make a hash without the key showing up in shell history: `node scripts/hash-key.mjs` and paste the key on standard input.

## Local preview
```
npm ci
node dev-db.mjs /path/outside/repo/devdb 54329      # Postgres-compatible database in a folder
DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54329/postgres ALLOWED_ORIGIN=http://127.0.0.1:4173 \
RAGI_JOBS_READ_KEY_HASH=... RAGI_JOBS_WRITE_KEY_HASH=... node server.mjs
RAGI_JOBS_API=http://127.0.0.1:8787 node ../scripts/serve.mjs 4173   # the site, pointed at the local API
```
Then sync from the repo root: `RAGI_JOBS_WRITE_KEY=... node scripts/sync-jobs.mjs --csv <applications.csv> --overlay <corrections.json> --api http://127.0.0.1:8787`.

## Tests
`npm test` (uses an in-memory Postgres; no keys or real data).

## Deploy
`render.yaml` here is a Blueprint for a free Render web service named `arnova-ragi-jobs-api`. It is not applied. After it is live, set `jobsApi` in `site/data/config.json` to its address.

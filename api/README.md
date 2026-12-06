# RAGI data API

A small read-only Node service, created by Arnold Rurangwa / Arnova Group. It serves `/v1/jobs` as JSON to the RAGI website. Application rows are not stored in this repository.

- `GET /health` returns `{ ok: true }`.
- `GET /v1/jobs` returns `{ version, generatedAt, lastChangeAt, applications[], events[] }`. CORS allows only `ALLOWED_ORIGIN`. Rate limit: 120 reads per 5 minutes per address. HTTPS only in production, with HSTS, `no-store`, and a 2 MB request cap is not needed (no write body).
- There is no write HTTP endpoint and no access key. Updates are applied to the database through the Neon connector as one SQL transaction (`scripts/sync-jobs.mjs` writes that SQL to a file outside the repo). A sync that would delete more than a quarter of existing rows is refused unless `--force` is set. The same snapshot twice changes nothing.
- Only whitelisted fields are stored. Free text is stripped of e-mail addresses, links, phone numbers and pay amounts.
- `GET /v1/team` returns `{ version, generatedAt, lastChangeAt, agents[], work[], reports[] }` for the Team page, with the same CORS, rate limit and HTTPS rules. It is written the same way: `scripts/sync-team.mjs` builds sanitized SQL outside the repo (rows about money, contact details or private matters are dropped whole), with the same deletion guard and idempotency.

## Settings
| Variable | What |
| --- | --- |
| `DATABASE_URL` | Postgres connection string (set on the host; never committed) |
| `ALLOWED_ORIGIN` | `https://arnova-ragi-live.onrender.com` |
| `NODE_ENV` | `production` on the host |

## Local preview
```
npm ci
node dev-db.mjs /path/outside/repo/devdb 54329
DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54329/postgres ALLOWED_ORIGIN=http://127.0.0.1:4173 node server.mjs
RAGI_JOBS_API=http://127.0.0.1:8787 node ../scripts/serve.mjs 4173
```

`npm test` uses an in-memory database and no real rows from the tracker.

`render.yaml` describes a free web service named `arnova-ragi-jobs-api`. It is applied only with the owner's OK. After it is live, set `jobsApi` in `site/data/config.json` to its address.

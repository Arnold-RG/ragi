# RAGI Jobs: how the private job-hunt page works

RAGI is a public website and this is a public repository, so **no application data lives here**: no company names, roles, replies or contact details. The Jobs page is code only.

## What ships
- `site/js/jobs-core.js` and `site/js/jobs-view.js`: the page. They never touch the network.
- `site/js/jobs-api.js`: live data from the owner's private Jobs API (`api/`). It does nothing until the owner enters the access key on the Jobs page; the key and the last live copy stay in this browser (`ragi:jobs:key:v1`, `ragi:jobs:live:v1`). **Disconnect this device** removes both. The address comes from `jobsApi` in `site/data/config.json` (empty means off).
- Imported files are kept in this browser's storage (`ragi:jobs:v1`) as the offline fallback.
- With no data, the page shows an empty state with **Import export file** and a clearly marked **demo data** preview.
- `scripts/export-jobs.mjs` turns the application tracker (CSV) into the export file. It refuses to write inside this repository.

## Keeping it private
- The export file and the optional corrections file live outside the repo (for example `/workspace/ragi-jobs-private/`).
- `.gitignore`, a test, and `scripts/check-site.mjs` all fail if a `jobs*.json` file appears in the repo or the publish folder.
- For local preview only, `RAGI_JOBS_FILE=/path/to/jobs.json node scripts/serve.mjs` serves the file from outside the repo at `/data/jobs.private.json`, and only on localhost.

## Export file
Version 1 JSON: `applications[]` (company, role, location, board, applied, status, updated, stage) and `events[]` (date, company, role, type, text). Statuses: applied (waiting), in_review, assessment, interview, offer, rejected, closed, pending. Skipped jobs and recruiter outreach are left out. Notes, links, account addresses and pay are never exported.

## Refreshing
- Live: a scheduled routine reads company replies from the Gmail accounts (read-only), runs `scripts/jobs-gmail-match.mjs` to turn them into status changes (only a fixed label such as "Rejection email" is kept, never the e-mail text), then `scripts/sync-jobs.mjs` sends the tracker plus those changes to the API. See `docs/JOBS-SYNC-ROUTINE.md`.
- Offline: run `node scripts/export-jobs.mjs <applications.csv> <out.json> [corrections.json]`, then import the file on the phone with **Import newer**.

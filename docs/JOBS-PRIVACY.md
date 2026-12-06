# RAGI Jobs: how the private job-hunt page works

RAGI is a public website and this is a public repository, so **no application data lives here**: no company names, roles, replies or contact details. The Jobs page is code only.

## What ships
- `site/js/jobs-core.js` and `site/js/jobs-view.js`: the page. It reads data only from this device's browser storage (`localStorage`, key `ragi:jobs:v1`). It never fetches anything from the network.
- With no data, the page shows an empty state with **Import export file** and a clearly marked **demo data** preview.
- `scripts/export-jobs.mjs` turns the application tracker (CSV) into the export file. It refuses to write inside this repository.

## Keeping it private
- The export file and the optional corrections file live outside the repo (for example `/workspace/ragi-jobs-private/`).
- `.gitignore`, a test, and `scripts/check-site.mjs` all fail if a `jobs*.json` file appears in the repo or the publish folder.
- For local preview only, `RAGI_JOBS_FILE=/path/to/jobs.json node scripts/serve.mjs` serves the file from outside the repo at `/data/jobs.private.json`, and only on localhost.

## Export file
Version 1 JSON: `applications[]` (company, role, location, board, applied, status, updated, stage) and `events[]` (date, company, role, type, text). Statuses: applied (waiting), in_review, assessment, interview, offer, rejected, closed, pending. Skipped jobs and recruiter outreach are left out. Notes, links, account addresses and pay are never exported.

## Refreshing
Run `node scripts/export-jobs.mjs <applications.csv> <out.json> [corrections.json]`, then import the file on the phone with **Import newer**. See the options for automating this in the pull request notes.

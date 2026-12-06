# RAGI Jobs live sync: routine brief

Runs as a scheduled bot routine every 3 hours (Europe/Warsaw), because the Gmail reads go through the bot's Gmail connectors. Read-only: it never sends, drafts, labels or deletes e-mail, and never posts anywhere.

## Needs
- A checkout of `Arnold-RG/ragi` main at `/workspace/gh/ragi-simple` (`git pull --ff-only` first; never push).
- The application tracker at `/workspace/careers/applications.csv` (the source of truth) and the private folder `/workspace/ragi-jobs-private/` (chmod 700) holding `overlay.json` (curated corrections).
- `RAGI_JOBS_WRITE_KEY` in the routine's environment, provided through a secret-request card. Never print it, write it to a file, or put it in a message.

## Steps
1. For each of the owner's Gmail connectors (the full list is in the private routine brief, not in this public repo), call `search_emails` with
   `newer_than:3d -category:promotions -category:social (unfortunately OR interview OR assessment OR "next steps" OR offer OR niestety OR rozmow OR "viewed your application" OR wyświetlił OR "status aplikacji" OR "position has been filled" OR codility OR hackerrank OR testgorilla OR "your application")`,
   `maxResults: 25`, following `nextPageToken` for up to 4 pages. Save each result with `write_to_file` and copy it to
   `/workspace/ragi-jobs-private/gmail/<account-label>-<YYYYMMDD-HHMM>.json` (chmod 600). Delete files there older than 120 days.
2. `cd /workspace/gh/ragi-simple && node scripts/jobs-gmail-match.mjs /workspace/careers/applications.csv /workspace/ragi-jobs-private/gmail-overlay.json /workspace/ragi-jobs-private/gmail/*.json`
   It keeps only a fixed label per reply (for example "Rejection email"), never the e-mail text or sender, never downgrades a status, and lists ambiguous matches under "review".
3. `node scripts/sync-jobs.mjs --csv /workspace/careers/applications.csv --overlay /workspace/ragi-jobs-private/overlay.json --overlay /workspace/ragi-jobs-private/gmail-overlay.json --api https://arnova-ragi-jobs-api.onrender.com`
   One idempotent snapshot; a repeat run reports everything unchanged. A 409 means more than a quarter of the rows would be deleted: stop and report, do not add `--force`.
4. Report to the owner only when something happened: new status changes (company, role, new status, date), "review" items, or a failed step with its error. Ask the tracker owner to update `applications.csv` for each change, since the CSV stays the source of truth. Otherwise finish quietly.

## Never
Send or draft e-mail, contact recruiters, put company names or feedback in the public repo or site, print keys, or touch other Render services.

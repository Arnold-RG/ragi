# Changelog

## 3.2.0 — unreleased
Jobs: a private job-hunt analysis page, with no data in the public repository.
- New Jobs page: KPI row, status funnel, applications per week, an interview and feedback timeline, and a searchable, filterable table.
- Data is imported on the owner's device from a private export file and stays in that browser; the public site ships empty.
- `scripts/export-jobs.mjs` builds the export from the application tracker and refuses to write inside the repo. Tests and the build check fail if job data ever lands in the repo or the publish folder.
- Navigation: Home, Projects, Jobs, Activity, Sites, Data.
- Live data (not deployed yet): a private, single-owner Jobs API in `api/` (Node, Postgres). Reading needs the owner's access key, entered once on the Jobs page and kept on that device; syncing needs a separate key. Keys are stored only as scrypt hashes, compared in constant time, with rate limits, strict CORS and HTTPS only. The public site still ships no job data.
- `scripts/sync-jobs.mjs` sends the tracker plus Gmail-verified replies to the API as one idempotent snapshot; `scripts/jobs-gmail-match.mjs` turns reply envelopes into status changes without storing e-mail text.

## 3.1.0 — 2026-12-05
Sky ops clay redesign: the same live dashboard, with a softer, clearer look.
- Dark navy claymorphism: puffy rounded cards, chunky pill buttons and filter chips with a pressed state, and 3D icon tiles.
- Simpler dashboard: big KPI tiles, a 14-day commits chart, a project-health bar and a languages chart, then the board and latest commits.
- Projects page uses search plus filter chips and one clay row per project; Live sites shows the full site address.
- Floating clay tab bar on phones, clay sidebar on desktop. Checked at 360, 390, 412 and 1280 px.
- Charts are sized through the CSSOM, so the strict Content-Security-Policy still applies; the local preview server now sends the same policy.
- Removed the links to the old login-based Money Hub server; RAGI shows project data only.

## 3.0.0 — 2026-12-02
RAGI is now a static, always-live dashboard of every public Arnold-RG project.
- Opens straight to the dashboard; accounts, sessions and the API server are gone.
- KPI row (repos, open PRs, open issues, failing CI, live sites) and a board of projects.
- Project pages with commits, PRs, issues, CI, Pages, deploy and live-site status.
- Sites open inside RAGI where allowed, otherwise in a new tab.
- Snapshot refreshed by a scheduled Action; live GitHub data cached in the browser, with a clear note when GitHub's rate limit is reached.
- Navy and sky-blue design with a bottom tab bar on phones.

## 2.0.0-alpha.1 — 2026-11-25
First local build of RAGI v2 for owner review (clean slate; no v1 code reused).
- Studio path: pipeline, clients, projects, tasks, time, retainers, quote/invoice requests for OMH, approvals, portal.
- Agent workforce placeholders with a fail-closed guard; all safety switches off.
- Security pass 1 (Sentinel) and design/architecture review (Forge) folded in.

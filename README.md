# RAGI

A live dashboard of every public GitHub project by [Arnold-RG](https://github.com/Arnold-RG): latest commits, open pull requests and issues, the last CI run, Pages and deploy status, and each project's live site. It opens straight to the dashboard. There are no accounts.

RAGI shows project data only, never money.

## Design
Sky ops clay: dark navy claymorphism with a sky-blue accent. Soft, raised cards and pill buttons that press in when tapped, 3D icon tiles, big KPI numbers and three simple charts (commits over the last 14 days, project health, languages). A sidebar on desktop and a floating tab bar on phones. Text meets WCAG AA contrast, and motion is off for visitors who ask for reduced motion.

## How it works
- `site/` is the whole app: plain HTML, CSS and JavaScript modules. No server and no database.
- `site/data/projects.json` is a snapshot of public repo data. The `projects-data` GitHub Action refreshes it every 3 hours with the built-in `GITHUB_TOKEN`; the token stays inside the Action.
- In the browser, RAGI also asks the public GitHub API (no token) for new repos, open PRs and issues every 10 minutes, and for a project's commits and CI every 15 minutes. Answers are cached in `localStorage`. If GitHub's limit of 60 requests an hour is reached, RAGI keeps showing the cached or snapshot data and says when live refresh resumes.
- Sites open inside RAGI when they allow it, otherwise in a new tab.

## Run it locally
```
node scripts/serve.mjs        # http://127.0.0.1:4173/
node --test tests/*.test.mjs  # tests
node scripts/check-site.mjs   # build check used by Render
node scripts/screenshots.mjs shots   # screenshots at 360, 390, 412 and 1280 px, with overflow, tap-target and CSP checks
GITHUB_TOKEN=... node scripts/collect-projects.mjs   # optional: refresh the snapshot
```

## Deploy
Render Static Site from `render.yaml`: build command `node scripts/check-site.mjs`, publish folder `site`. No environment variables.

Created by Arnold Rurangwa / Arnova Group.

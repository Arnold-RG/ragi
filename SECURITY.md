# Security: RAGI

Report a vulnerability privately to the owner. Do not open a public issue.

## Design
- **Static only.** The published folder is `site/`: HTML, CSS, JavaScript and JSON. No server, no database, no environment variables, no accounts.
- **Public data only.** Repos come from `GET /users/Arnold-RG/repos`, which lists public repositories; anything marked private is dropped again in code and the build check fails if one appears in the snapshot.
- **No tokens in the browser.** Browser calls to `api.github.com` are unauthenticated. The scheduled Action uses the built-in `GITHUB_TOKEN` only inside the job. `scripts/check-site.mjs` fails the deploy if a token, connection string or `Authorization` header shows up in `site/`.
- **Untrusted text.** Repo names, descriptions, commit messages and PR titles are HTML-escaped; only `http(s)` links without embedded credentials are rendered.
- **Embedding.** Live sites load in a sandboxed iframe only when the site allows framing; otherwise RAGI offers a new tab. RAGI itself refuses to be framed (`frame-ancestors 'none'`).
- **Headers.** `render.yaml` sets a strict Content-Security-Policy (scripts and styles from the site only; network calls to the site and `api.github.com`), `nosniff`, a referrer policy and a permissions policy.

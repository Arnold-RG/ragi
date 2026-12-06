#!/usr/bin/env node
// Screenshots and a no-overflow check at phone and desktop sizes.
// Usage: node scripts/screenshots.mjs <output-folder>
import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';

const out = process.argv[2] || 'screenshots-local';
await mkdir(out, { recursive: true });
const port = 4199;
const server = spawn(process.execPath, [new URL('./serve.mjs', import.meta.url).pathname, String(port)], { stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 600));
const base = `http://127.0.0.1:${port}/`;
const pages = [
  ['dashboard', '#/'], ['projects', '#/projects'], ['project', '#/project/2daymovie'], ['activity', '#/activity'], ['jobs', '#/jobs'],
  ['team', '#/team'], ['team-filtered', '#/team?a=forge&s=done'], ['agent', '#/agent/sentinel'],
  ['sites', '#/sites'], ['viewer', '#/view/arnold-portfolio'], ['data', '#/data'],
];
const sizes = [['phone-360', 360, 780, true], ['phone-390', 390, 844, true], ['phone-412', 412, 915, true], ['desktop-1280', 1280, 800, false]];
const problems = [];
const browser = await chromium.launch();
try {
  for (const [label, width, height, mobile] of sizes) {
    const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: mobile ? 2 : 1, isMobile: mobile, hasTouch: mobile, reducedMotion: 'reduce' });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => problems.push(`${label}: page error ${e.message}`));
    page.on('console', (m) => { if (/Refused to|Content Security Policy/i.test(m.text())) problems.push(`${label}: CSP ${m.text().slice(0, 140)}`); });
    for (const [name, hash] of pages) {
      await page.goto(base + hash, { waitUntil: 'networkidle' }).catch(() => {});
      await page.waitForTimeout(name === 'viewer' ? 4000 : 800);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      if (overflow > 0) problems.push(`${label} ${name}: ${overflow}px horizontal overflow`);
      const small = await page.evaluate(() => [...document.querySelectorAll('a.btn, button, .nav a, select, input')]
        .filter((e) => e.offsetParent !== null).filter((e) => { const r = e.getBoundingClientRect(); return r.height < 44 || r.width < 44; }).length);
      if (small) problems.push(`${label} ${name}: ${small} tap targets under 44px`);
      {
        await page.screenshot({ path: `${out}/${label}-${name}.png`, fullPage: name !== 'viewer' });
      }
    }
    await ctx.close();
  }
  // Rate-limited state: GitHub answers 403 with no calls left.
  const ctx = await browser.newContext({ viewport: { width: 360, height: 780 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await ctx.route('https://api.github.com/**', (route) => route.fulfill({ status: 403, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(Math.floor(Date.now() / 1000) + 1800), 'access-control-allow-origin': '*', 'access-control-expose-headers': 'x-ratelimit-remaining, x-ratelimit-reset' }, body: '{"message":"API rate limit exceeded"}' }));
  const page = await ctx.newPage();
  await page.goto(base + '#/', { waitUntil: 'networkidle' });
  await page.waitForTimeout(800);
  const banner = await page.locator('#banner').textContent();
  if (!/rate limit/i.test(banner || '')) problems.push('rate-limit banner missing');
  await page.screenshot({ path: `${out}/phone-360-rate-limited.png` });
  await ctx.close();
} finally {
  await browser.close();
  server.kill();
}
if (problems.length) { console.error('Problems:\n- ' + problems.join('\n- ')); process.exitCode = 1; } else console.log(`Screenshots written to ${out}; no overflow, all tap targets at least 44px.`);

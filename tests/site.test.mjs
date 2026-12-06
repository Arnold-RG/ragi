import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';

const root = new URL('../site/', import.meta.url).pathname;
async function files(dir = root) {
  const out = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...await files(p)); else out.push(p);
  }
  return out;
}

test('no sign-in, password or session UI anywhere', async () => {
  for (const f of await files()) {
    if (f.endsWith('projects.json')) continue;
    // `.login` is GitHub's field for a username in API responses, not a sign-in screen.
    const t = (await readFile(f, 'utf8')).toLowerCase().replaceAll('?.login', '');
    for (const word of ['password', 'sign in', 'sign-in', 'log in', 'login', 'signup', 'sign up', 'two-factor', 'cookie']) {
      assert.ok(!t.includes(word), `${f} mentions "${word}"`);
    }
  }
});

test('app UI shows no money amounts or currency', async () => {
  const ui = ['index.html', 'js/app.js', 'js/core.js', 'js/team-view.js', 'js/team-core.js', 'js/team-api.js'];
  for (const f of ui) {
    const t = await readFile(join(root, f), 'utf8');
    assert.ok(!/(\b(RWF|PLN|USD|EUR|GBP)\b|€|£|\$\s?\d|\binvoice|\bbalance|\bincome\b|\bexpense)/i.test(t), `${f} has money wording`);
  }
});

test('snapshot lists public Arnold-RG repos only, no private names', async () => {
  const d = JSON.parse(await readFile(join(root, 'data/projects.json'), 'utf8'));
  assert.ok(d.repos.length > 0);
  for (const r of d.repos) {
    assert.ok(r.url.startsWith('https://github.com/Arnold-RG/'));
    assert.ok(!r.private);
  }
  const text = JSON.stringify(d).toLowerCase();
  for (const bad of ['-office', 'archived-fork']) assert.ok(!text.includes(bad));
});

test('no token or secret in the published folder', async () => {
  for (const f of await files()) {
    const t = await readFile(f, 'utf8');
    assert.ok(!/gh[pousr]_[A-Za-z0-9]{20,}|github_pat_|postgres(ql)?:\/\/|Authorization\s*:/i.test(t), f);
  }
});

test('snapshot shows no bot logins and no AI or Cursor credit', async () => {
  const d = JSON.parse(await readFile(join(root, 'data/projects.json'), 'utf8'));
  for (const r of d.repos) {
    for (const x of [...(r.pulls || []), ...(r.issues || []), ...(r.commits || [])]) {
      assert.ok(!/\[bot\]$/i.test(x.author || ''), `${r.name}: ${x.author}`);
    }
  }
  assert.ok(!/cursor\[bot\]|cursoragent/i.test(JSON.stringify(d)));
});

test('the app passes every author through displayAuthor', async () => {
  const t = await readFile(join(root, 'js/app.js'), 'utf8');
  assert.ok(!/h\((i|c|p)\.author\)/.test(t), 'raw author rendered');
  assert.ok(/displayAuthor\(i\.author\)/.test(t) && /displayAuthor\(c\.author\)/.test(t));
});

test('no inline style attributes or inline scripts, so the strict CSP holds', async () => {
  for (const f of ['index.html', 'js/app.js', 'js/team-view.js']) {
    const t = await readFile(join(root, f), 'utf8');
    assert.ok(!/\sstyle="/.test(t), `${f} has an inline style attribute`);
    assert.ok(!/<script(?![^>]*\bsrc=)[^>]*>/.test(t), `${f} has an inline script`);
  }
});

test('the old login-based RAGI and Money Hub server addresses are not linked', async () => {
  for (const f of await files()) {
    const t = await readFile(f, 'utf8');
    assert.ok(!/arnova-(ragi|omh)\.onrender\.com/.test(t), `${f} links an old server address`);
  }
});

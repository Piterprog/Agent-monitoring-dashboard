// helper/update.sh (one-click update, started by the bridge) and the bridge's POST /update — in throw-away repos and homes
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createBridge } from '../bridge.mjs';

const HELPER = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = p => fs.mkdtempSync(path.join(os.tmpdir(), p));
const git = (cwd, ...a) => { const r = spawnSync('git', a, { cwd, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };

/** an upstream with one more commit than a clean local clone on main; the clone has update.sh and a start.sh stub */
function repos() {
  const root = tmp('av-upd-');
  const up = path.join(root, 'up.git'), seed = path.join(root, 'seed'), local = path.join(root, 'local');
  git(root, 'init', '-q', '--bare', '-b', 'main', up);
  git(root, 'clone', '-q', up, seed);
  fs.mkdirSync(path.join(seed, 'helper'));
  fs.copyFileSync(path.join(HELPER, 'update.sh'), path.join(seed, 'helper', 'update.sh'));
  fs.writeFileSync(path.join(seed, 'start.sh'), 'echo "start.sh ran $*" > started.txt\n');
  fs.writeFileSync(path.join(seed, 'package.json'), '{"version":"0.1.0"}\n');
  fs.writeFileSync(path.join(seed, '.gitignore'), 'started.txt\n');
  git(seed, 'add', '.'); git(seed, 'commit', '-qm', 'one'); git(seed, 'push', '-q', 'origin', 'HEAD:main');
  git(root, 'clone', '-q', up, local);
  fs.writeFileSync(path.join(seed, 'package.json'), '{"version":"0.2.0"}\n');
  git(seed, 'commit', '-qam', 'two'); git(seed, 'push', '-q', 'origin', 'HEAD:main');
  const home = path.join(root, 'home'); fs.mkdirSync(path.join(home, '.agents-view'), { recursive: true });
  return { local, home, upHead: git(seed, 'rev-parse', 'HEAD') };
}
const runUpdate = (local, home) => spawnSync('sh', [path.join(local, 'helper', 'update.sh')], { env: { ...process.env, HOME: home }, encoding: 'utf8' });
const state = home => JSON.parse(fs.readFileSync(path.join(home, '.agents-view', 'update.json'), 'utf8'));

test('update.sh: a clean main pulls, runs start.sh without the helper prompt, and records the new version', () => {
  const { local, home, upHead } = repos();
  const r = runUpdate(local, home);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.equal(git(local, 'rev-parse', 'HEAD'), upHead);
  assert.match(fs.readFileSync(path.join(local, 'started.txt'), 'utf8'), /start\.sh ran --no-helpers/);
  assert.equal(state(home).state, 'ok');
  assert.equal(state(home).version, '0.2.0');
  assert.equal(state(home).step, 4);
  assert.equal(state(home).total, 4);
  // the console shows each step as it starts
  assert.match(r.stdout, /▸ Checking[\s\S]*▸ Downloading[\s\S]*▸ Building and restarting[\s\S]*✓ Installed v0\.2\.0/);
});

test('update.sh: another branch or local changes → nothing is touched, the reason is recorded', () => {
  const a = repos();
  git(a.local, 'checkout', '-qb', 'feat/x');
  assert.notEqual(runUpdate(a.local, a.home).status, 0);
  assert.equal(state(a.home).state, 'failed');
  assert.match(state(a.home).message, /branch feat\/x/);
  assert.equal(state(a.home).step, 1);
  assert.equal(fs.existsSync(path.join(a.local, 'started.txt')), false);

  const b = repos();
  fs.writeFileSync(path.join(b.local, 'package.json'), '{"version":"local edit"}\n');
  assert.notEqual(runUpdate(b.local, b.home).status, 0);
  assert.match(state(b.home).message, /local changes/);
  assert.equal(fs.readFileSync(path.join(b.local, 'package.json'), 'utf8'), '{"version":"local edit"}\n');
});

/** call the bridge in-process */
async function bridge(opts) {
  const server = createBridge({ token: 'tok', ...opts });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const call = (headers = { authorization: 'Bearer tok' }) => fetch(`http://127.0.0.1:${port}/update`, { method: 'POST', headers });
  return { call, close: () => new Promise(r => server.close(r)) };
}

test('bridge POST /update: token required, browsers refused, preflight reasons, then starts update.sh once', async () => {
  const { local } = repos();
  const started = [];
  const b = await bridge({ repo: local, startUpdate: repo => started.push(repo) });
  try {
    assert.equal((await b.call({})).status, 401);
    assert.equal((await b.call({ authorization: 'Bearer tok', origin: 'http://localhost:7420' })).status, 403);
    const ok = await b.call();
    assert.equal(ok.status, 202);
    assert.deepEqual(await ok.json(), { started: true });
    assert.deepEqual(started, [local]);
    git(local, 'checkout', '-qb', 'feat/y');
    const no = await b.call();
    assert.equal(no.status, 409);
    assert.match((await no.json()).error, /branch feat\/y/);
    assert.equal(started.length, 1);
  } finally { await b.close(); }
});

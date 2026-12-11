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
  git(seed, 'commit', '-qam', 'two'); git(seed, 'tag', 'v0.2.0'); git(seed, 'push', '-q', 'origin', 'HEAD:main', 'v0.2.0');
  const tagHead = git(seed, 'rev-parse', 'HEAD');
  // unreleased work on main after the release: an update must not install it
  fs.writeFileSync(path.join(seed, 'wip.txt'), 'not released\n');
  git(seed, 'add', 'wip.txt'); git(seed, 'commit', '-qm', 'wip'); git(seed, 'push', '-q', 'origin', 'HEAD:main');
  const home = path.join(root, 'home'); fs.mkdirSync(path.join(home, '.agents-view'), { recursive: true });
  return { local, home, upHead: tagHead };
}
/** a fake `docker` first on PATH: `docker info` answers ok, or (dockerOk = false) as for a user outside the docker group */
function fakeDocker(ok = true) {
  const bin = tmp('av-bin-');
  fs.writeFileSync(path.join(bin, 'docker'), ok ? '#!/bin/sh\nexit 0\n' : '#!/bin/sh\necho "permission denied while trying to connect to the Docker daemon socket" >&2\nexit 1\n', { mode: 0o755 });
  return bin;
}
const runUpdate = (local, home, dockerOk = true) => spawnSync('sh', [path.join(local, 'helper', 'update.sh')], { env: { ...process.env, HOME: home, PATH: `${fakeDocker(dockerOk)}:${process.env.PATH}` }, encoding: 'utf8' });
const state = home => JSON.parse(fs.readFileSync(path.join(home, '.agents-view', 'update.json'), 'utf8'));

test('update.sh: a clean main moves to the newest release tag (not unreleased main), runs start.sh without the helper prompt, and records the new version', () => {
  const { local, home, upHead } = repos();
  const r = runUpdate(local, home);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.equal(git(local, 'rev-parse', 'HEAD'), upHead);
  assert.equal(fs.existsSync(path.join(local, 'wip.txt')), false);
  assert.match(fs.readFileSync(path.join(local, 'started.txt'), 'utf8'), /start\.sh ran --no-helpers/);
  assert.equal(state(home).state, 'ok');
  assert.equal(state(home).version, '0.2.0');
  assert.equal(state(home).step, 4);
  assert.equal(state(home).total, 4);
  // the console shows each step as it starts
  assert.match(r.stdout, /▸ Checking[\s\S]*▸ Downloading[\s\S]*▸ Building and restarting[\s\S]*✓ Installed v0\.2\.0/);
});

test('update.sh: on another branch (or a detached HEAD) it switches to main by itself, then installs; that branch is left as it was', () => {
  const a = repos();
  git(a.local, 'checkout', '-qb', 'feat/x');
  fs.writeFileSync(path.join(a.local, 'mine.txt'), 'kept\n'); git(a.local, 'add', 'mine.txt'); git(a.local, 'commit', '-qm', 'mine');
  const featHead = git(a.local, 'rev-parse', 'HEAD');
  const r = runUpdate(a.local, a.home);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.equal(git(a.local, 'rev-parse', '--abbrev-ref', 'HEAD'), 'main');
  assert.equal(git(a.local, 'rev-parse', 'HEAD'), a.upHead);
  assert.equal(git(a.local, 'rev-parse', 'feat/x'), featHead);
  assert.match(r.stdout, /switched from feat\/x to main/);
  assert.equal(state(a.home).state, 'ok');

  const b = repos();
  git(b.local, 'checkout', '-q', '--detach');
  const rb = runUpdate(b.local, b.home);
  assert.equal(rb.status, 0, rb.stderr + rb.stdout);
  assert.equal(git(b.local, 'rev-parse', '--abbrev-ref', 'HEAD'), 'main');
  assert.equal(state(b.home).version, '0.2.0');
});

test('update.sh: a checkout without a local main (e.g. cloned at a tag) gets main from origin', () => {
  const a = repos();
  git(a.local, 'checkout', '-q', '--detach');
  git(a.local, 'branch', '-D', 'main');
  const r = runUpdate(a.local, a.home);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.equal(git(a.local, 'rev-parse', '--abbrev-ref', 'HEAD'), 'main');
  assert.equal(git(a.local, 'rev-parse', 'HEAD'), a.upHead);
});

/** the project's history rewritten upstream (a privacy clean-up): a new root, force-pushed main, release tags moved — the local
 *  clone still has the old main and the old tags (a plain fetch refuses to "clobber" them; ff-only has no common commit) */
function rewritten() {
  const root = tmp('av-rw-');
  const up = path.join(root, 'up.git'), seed = path.join(root, 'seed'), local = path.join(root, 'local');
  git(root, 'init', '-q', '--bare', '-b', 'main', up);
  git(root, 'clone', '-q', up, seed);
  const files = v => {
    fs.mkdirSync(path.join(seed, 'helper'), { recursive: true });
    fs.copyFileSync(path.join(HELPER, 'update.sh'), path.join(seed, 'helper', 'update.sh'));
    fs.writeFileSync(path.join(seed, 'start.sh'), 'echo "start.sh ran $*" > started.txt\n');
    fs.writeFileSync(path.join(seed, 'package.json'), `{"version":"${v}"}\n`);
    fs.writeFileSync(path.join(seed, '.gitignore'), 'started.txt\n');
  };
  files('0.1.0'); fs.writeFileSync(path.join(seed, 'secret.txt'), 'DS-615\n');
  git(seed, 'add', '.'); git(seed, 'commit', '-qm', 'one'); git(seed, 'tag', 'v0.1.0');
  git(seed, 'push', '-q', 'origin', 'HEAD:main', 'v0.1.0');
  git(root, 'clone', '-q', up, local);
  const oldHead = git(local, 'rev-parse', 'HEAD');
  // rewrite: a new root without the secret, the same release re-tagged, then a new release
  git(seed, 'checkout', '-q', '--orphan', 'clean'); git(seed, 'rm', '-rq', '--cached', '.'); fs.rmSync(path.join(seed, 'secret.txt'));
  files('0.1.0'); git(seed, 'add', '.'); git(seed, 'commit', '-qm', 'one (clean)'); git(seed, 'tag', '-f', 'v0.1.0');
  files('0.2.0'); git(seed, 'commit', '-qam', 'two'); git(seed, 'tag', 'v0.2.0');
  git(seed, 'push', '-q', '-f', 'origin', 'clean:main', 'v0.1.0', 'v0.2.0');
  const home = path.join(root, 'home'); fs.mkdirSync(path.join(home, '.agents-view'), { recursive: true });
  return { local, home, oldHead, tagHead: git(seed, 'rev-parse', 'HEAD') };
}

test('update.sh: history rewritten upstream → moved tags are taken, the old main is kept as a branch, main starts at the release', () => {
  const a = rewritten();
  const r = runUpdate(a.local, a.home);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.equal(git(a.local, 'rev-parse', '--abbrev-ref', 'HEAD'), 'main');
  assert.equal(git(a.local, 'rev-parse', 'HEAD'), a.tagHead);
  assert.equal(state(a.home).state, 'ok');
  assert.equal(state(a.home).version, '0.2.0');
  // nothing is lost: the old main (and anything of yours on it) stays as a branch
  const kept = git(a.local, 'for-each-ref', '--format=%(refname:short)', 'refs/heads/backup/');
  assert.match(kept, /^backup\/main-before-history-rewrite-\d{8}-\d{6}$/);
  assert.equal(git(a.local, 'rev-parse', kept), a.oldHead);
  assert.match(r.stdout, /history was rewritten/);
  assert.ok(r.stdout.includes(kept), r.stdout);
});

test('update.sh: your own commits on main (same history as the release) still stop the update — never reset', () => {
  const b = repos();
  fs.writeFileSync(path.join(b.local, 'mine.txt'), 'mine\n'); git(b.local, 'add', 'mine.txt'); git(b.local, 'commit', '-qm', 'mine');
  const mine = git(b.local, 'rev-parse', 'HEAD');
  assert.notEqual(runUpdate(b.local, b.home).status, 0);
  assert.match(state(b.home).message, /commits that are not in v0\.2\.0/);
  assert.equal(git(b.local, 'rev-parse', 'HEAD'), mine);
});

test('update.sh: local changes → nothing is touched (never stashed or thrown away), the reason is recorded', () => {
  const b = repos();
  fs.writeFileSync(path.join(b.local, 'package.json'), '{"version":"local edit"}\n');
  assert.notEqual(runUpdate(b.local, b.home).status, 0);
  assert.match(state(b.home).message, /local changes/);
  assert.equal(state(b.home).step, 1);
  assert.equal(fs.readFileSync(path.join(b.local, 'package.json'), 'utf8'), '{"version":"local edit"}\n');
});

test('update.sh: Docker that needs sudo (user not in the docker group) is caught before anything moves, with the fix', () => {
  const a = repos();
  const before = git(a.local, 'rev-parse', 'HEAD');
  const r = runUpdate(a.local, a.home, false);
  assert.notEqual(r.status, 0);
  assert.equal(state(a.home).state, 'failed');
  assert.match(state(a.home).message, /docker/i);
  assert.match(r.stderr, /usermod -aG docker/);
  assert.equal(git(a.local, 'rev-parse', 'HEAD'), before);
  assert.equal(fs.existsSync(path.join(a.local, 'started.txt')), false);
});

/** call the bridge in-process */
async function bridge(opts) {
  const server = createBridge({ token: 'tok', ...opts });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const call = (headers = { authorization: 'Bearer tok' }) => fetch(`http://127.0.0.1:${port}/update`, { method: 'POST', headers });
  return { call, port, close: () => new Promise(r => server.close(r)) };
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
    // another branch is fine (update.sh switches to main); local changes are not
    git(local, 'checkout', '-qb', 'feat/y');
    assert.equal((await b.call()).status, 202);
    fs.writeFileSync(path.join(local, 'package.json'), '{"version":"edit"}\n');
    const no = await b.call();
    assert.equal(no.status, 409);
    assert.match((await no.json()).error, /local changes/);
    assert.equal(started.length, 2);
  } finally { await b.close(); }
});

test('update.sh: a second run while one is going refuses and leaves the running one alone', () => {
  const { local, home } = repos();
  fs.mkdirSync(path.join(home, '.agents-view', 'update.lock'));
  fs.writeFileSync(path.join(home, '.agents-view', 'update.json'), '{"state":"running","at":1,"message":"Building and restarting","version":"0.1.0","step":3,"total":4}\n');
  const r = runUpdate(local, home);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /another update is running/);
  assert.equal(state(home).state, 'running');
  assert.equal(fs.existsSync(path.join(local, 'started.txt')), false);
});

test('update.sh: the lock is released after a run, also a failed one', () => {
  const a = repos();
  assert.equal(runUpdate(a.local, a.home).status, 0);
  assert.equal(fs.existsSync(path.join(a.home, '.agents-view', 'update.lock')), false);
  const b = repos();
  git(b.local, 'checkout', '-qb', 'feat/z');
  runUpdate(b.local, b.home);
  assert.equal(fs.existsSync(path.join(b.home, '.agents-view', 'update.lock')), false);
});

test('bridge: no update while one runs, and no new chat while an update runs', async () => {
  const { local, home } = repos();
  const started = [];
  const b = await bridge({ repo: local, startUpdate: r => started.push(r), stateDir: path.join(home, '.agents-view') });
  try {
    fs.writeFileSync(path.join(home, '.agents-view', 'update.json'), JSON.stringify({ state: 'running', at: Date.now(), message: 'Building', version: '0.1.0', step: 3, total: 4 }));
    const r = await b.call();
    assert.equal(r.status, 409);
    assert.match((await r.json()).error, /already running/);
    assert.equal(started.length, 0);
    const chat = await fetch(`http://127.0.0.1:${b.port}/chat`, { method: 'POST', headers: { authorization: 'Bearer tok', 'content-type': 'application/json' }, body: '{}' });
    assert.equal(chat.status, 409);
    assert.match((await chat.json()).error, /update is running/);
    // an old "running" left by a killed run does not block for ever
    fs.writeFileSync(path.join(home, '.agents-view', 'update.json'), JSON.stringify({ state: 'running', at: Date.now() - 31 * 60_000, message: 'x', version: '0.1.0', step: 3, total: 4 }));
    assert.equal((await b.call()).status, 202);
  } finally { await b.close(); }
});

/** an npm install (~/.agents-view/app, no git): update.sh, a start.sh stub, the .npm marker; fake npm / npx / docker first on PATH */
function npmApp({ latest = '0.3.0', npmOk = true } = {}) {
  const root = tmp('av-upd-npm-');
  const app = path.join(root, 'app'), home = path.join(root, 'home'), bin = path.join(root, 'bin');
  fs.mkdirSync(path.join(app, 'helper'), { recursive: true }); fs.mkdirSync(path.join(home, '.agents-view'), { recursive: true }); fs.mkdirSync(bin);
  fs.copyFileSync(path.join(HELPER, 'update.sh'), path.join(app, 'helper', 'update.sh'));
  fs.writeFileSync(path.join(app, 'start.sh'), 'echo "start.sh ran $*" > started.txt\n');
  fs.writeFileSync(path.join(app, 'package.json'), '{"name":"agents-view","version":"0.2.0"}\n');
  fs.writeFileSync(path.join(app, '.npm'), '0.2.0\n');
  fs.writeFileSync(path.join(bin, 'docker'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  fs.writeFileSync(path.join(bin, 'npm'), npmOk ? `#!/bin/sh\n[ "$*" = "view @piterprog/agents-view version" ] && echo ${latest} && exit 0\nexit 9\n` : '#!/bin/sh\necho "npm error network" >&2\nexit 1\n', { mode: 0o755 });
  // the real npx installs the new version over the app (cli.mjs → install) and runs its start.sh
  fs.writeFileSync(path.join(bin, 'npx'), `#!/bin/sh\necho "$*" > "${app}/npx.txt"\nv=\${2#@piterprog/agents-view@}\nprintf '{"name":"agents-view","version":"%s"}\\n' "$v" > "${app}/package.json"\n`, { mode: 0o755 });
  const run = () => spawnSync('sh', [path.join(app, 'helper', 'update.sh')], { env: { ...process.env, HOME: home, PATH: `${bin}:${process.env.PATH}` }, encoding: 'utf8' });
  return { app, home, run };
}

test('update.sh, npm install: asks npm for the newest release and runs exactly that version with npx (no git needed)', () => {
  const a = npmApp();
  // a home folder kept in git (dotfiles) must not turn this into a git update
  git(path.dirname(a.app), 'init', '-q');
  const r = a.run();
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.equal(fs.readFileSync(path.join(a.app, 'npx.txt'), 'utf8').trim(), '-y @piterprog/agents-view@0.3.0 start --no-helpers');
  assert.equal(state(a.home).state, 'ok');
  assert.equal(state(a.home).version, '0.3.0');
  assert.match(r.stdout, /▸ Checking[\s\S]*▸ Downloading[\s\S]*▸ Building and restarting[\s\S]*✓ Installed v0\.3\.0/);
});

test('update.sh, npm install: already the newest → nothing runs; npm unreachable → failed with the reason', () => {
  const same = npmApp({ latest: '0.2.0' });
  const r = same.run();
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.equal(fs.existsSync(path.join(same.app, 'npx.txt')), false);
  assert.equal(state(same.home).state, 'ok');
  assert.match(r.stdout, /already the newest/);

  const off = npmApp({ npmOk: false });
  assert.notEqual(off.run().status, 0);
  assert.equal(state(off.home).state, 'failed');
  assert.match(state(off.home).message, /npm/);
  assert.equal(fs.existsSync(path.join(off.app, 'npx.txt')), false);
});

test('bridge POST /update: an npm install (no git, the .npm marker) may update', async () => {
  const { app } = npmApp();
  const started = [];
  const b = await bridge({ repo: app, startUpdate: r => started.push(r) });
  try {
    git(path.dirname(app), 'init', '-q'); // inside a git repo (a home kept in git) it is still an npm install
    assert.equal((await b.call()).status, 202);
    assert.deepEqual(started, [app]);
    fs.rmSync(path.join(path.dirname(app), '.git'), { recursive: true });
    fs.rmSync(path.join(app, '.npm'));
    const no = await b.call();
    assert.equal(no.status, 409);
    assert.match((await no.json()).error, /not a git checkout/);
  } finally { await b.close(); }
});

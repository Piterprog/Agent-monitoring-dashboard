// the npm package (npx @piterprog/agents-view): what it ships (build.mjs) and what the command does (cli.mjs) — in throw-away folders
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { build, IMAGE } from '../build.mjs';
import { install, otherInstall, parse } from '../cli.mjs';

const PKG = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ROOT = path.resolve(PKG, '..');
const tmp = p => fs.mkdtempSync(path.join(os.tmpdir(), p));
const files = dir => fs.readdirSync(dir, { recursive: true }).map(String).sort();

test('build: start.sh, the helpers (no tests) and a compose file that runs the released image instead of building', () => {
  const out = tmp('av-npm-app-');
  build({ root: ROOT, out, version: '1.2.3' });
  const got = files(out);
  for (const f of ['start.sh', 'docker-compose.yml', 'package.json', 'helper/bridge.mjs', 'helper/bridge.sh', 'helper/claudeconfig.mjs', 'helper/update.sh', 'helper/install.sh', 'helper/av_install.py', 'helper/agents-view-hook.sh', 'helper/agents-view-statusline.sh', 'helper/notify.sh', 'helper/notify.mjs']) assert.ok(got.includes(f), `${f} is shipped`);
  assert.ok(!got.some(f => f.includes('test')), 'no tests are shipped');
  const compose = fs.readFileSync(path.join(out, 'docker-compose.yml'), 'utf8');
  assert.ok(compose.split('\n').includes(`    image: ${IMAGE}:1.2.3`), 'the release image of this version');
  assert.doesNotMatch(compose, /^\s*build:/m);
  assert.doesNotMatch(compose, /agents-view:local/);
  assert.match(compose, /AV_INSTALL: npm/);
  // everything else stays as in the repo's compose file: localhost only, ~/.claude read-only
  assert.match(compose, /127\.0\.0\.1:\$\{AV_PORT:-7420\}:7420/);
  assert.match(compose, /target: \/claude\n\s+read_only: true/);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(out, 'package.json'), 'utf8')), { name: 'agents-view', version: '1.2.3' });
});

test('build refuses a compose file it does not recognise (nothing half-replaced ships)', () => {
  const root = tmp('av-npm-root-');
  fs.cpSync(path.join(ROOT, 'helper'), path.join(root, 'helper'), { recursive: true });
  fs.copyFileSync(path.join(ROOT, 'start.sh'), path.join(root, 'start.sh'));
  fs.writeFileSync(path.join(root, 'docker-compose.yml'), 'services:\n  agents-view:\n    image: something/else\n');
  assert.throws(() => build({ root, out: tmp('av-npm-out-'), version: '1.0.0' }), /docker-compose\.yml/);
});

test('install copies the app to ~/.agents-view/app, keeps the remembered port (.env) and marks it as an npm install', () => {
  const src = tmp('av-npm-src-'); build({ root: ROOT, out: src, version: '2.0.0' });
  const app = path.join(tmp('av-npm-home-'), '.agents-view', 'app');
  fs.mkdirSync(app, { recursive: true });
  fs.writeFileSync(path.join(app, '.env'), 'AV_PORT=7430\n');
  // Linux: your own settings (user:, SELinux, …) go in the override file compose merges by itself
  fs.writeFileSync(path.join(app, 'docker-compose.override.yml'), 'services:\n  agents-view:\n    user: "1000:1000"\n');
  fs.writeFileSync(path.join(app, 'start.sh'), 'old');
  install({ src, app });
  assert.equal(fs.readFileSync(path.join(app, '.env'), 'utf8'), 'AV_PORT=7430\n');
  assert.match(fs.readFileSync(path.join(app, 'docker-compose.override.yml'), 'utf8'), /1000:1000/);
  assert.equal(fs.readFileSync(path.join(app, 'start.sh'), 'utf8'), fs.readFileSync(path.join(ROOT, 'start.sh'), 'utf8'));
  assert.equal(fs.readFileSync(path.join(app, '.npm'), 'utf8').trim(), '2.0.0');
  assert.ok(fs.statSync(path.join(app, 'helper', 'bridge.sh')).mode & 0o100, 'scripts stay executable');
});

test('install replaces each file by rename, so a running update.sh keeps reading its own copy', () => {
  const src = tmp('av-npm-src-'); build({ root: ROOT, out: src, version: '2.0.0' });
  const app = path.join(tmp('av-npm-home-'), 'app');
  install({ src, app });
  const before = fs.statSync(path.join(app, 'helper', 'update.sh')).ino;
  install({ src, app });
  assert.notEqual(fs.statSync(path.join(app, 'helper', 'update.sh')).ino, before);
});

/** a fake `docker` that reports the agents-view container's compose folder (or none) */
function fakeDocker(workingDir) {
  const bin = tmp('av-npm-bin-');
  fs.writeFileSync(path.join(bin, 'docker'), `#!/bin/sh\n${workingDir ? `echo '${workingDir}'` : 'echo "Error: No such object: agents-view" >&2; exit 1'}\n`, { mode: 0o755 });
  return { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}` };
}

test('a dashboard already running from another folder (a git clone) is named, never replaced', () => {
  assert.equal(otherInstall('/home/me/.agents-view/app', fakeDocker('/home/me/src/agents-view')), '/home/me/src/agents-view');
  assert.equal(otherInstall('/home/me/.agents-view/app', fakeDocker('/home/me/.agents-view/app')), null);
  assert.equal(otherInstall('/home/me/.agents-view/app', fakeDocker(null)), null);
});

test('parse: start by default, stop, help, version; start.sh options pass through; anything else is refused', () => {
  assert.deepEqual(parse([]), { cmd: 'start', args: [] });
  assert.deepEqual(parse(['--port', '7430', '--no-bridge']), { cmd: 'start', args: ['--port', '7430', '--no-bridge'] });
  assert.deepEqual(parse(['start', '--notify']), { cmd: 'start', args: ['--notify'] });
  assert.deepEqual(parse(['stop']), { cmd: 'stop', args: [] });
  assert.deepEqual(parse(['--help']), { cmd: 'help', args: [] });
  assert.deepEqual(parse(['-v']), { cmd: 'version', args: [] });
  assert.equal(parse(['rm', '-rf']).cmd, 'bad');
});

test('the command prints its help and version without touching anything', () => {
  const home = tmp('av-npm-home-');
  const run = (...a) => spawnSync(process.execPath, [path.join(PKG, 'cli.mjs'), ...a], { encoding: 'utf8', env: { ...process.env, HOME: home } });
  const h = run('--help');
  assert.equal(h.status, 0);
  assert.ok(h.stdout.includes('npx @piterprog/agents-view@latest'));
  assert.equal(run('--version').stdout.trim(), JSON.parse(fs.readFileSync(path.join(PKG, 'package.json'), 'utf8')).version);
  assert.equal(run('frobnicate').status, 2);
  assert.deepEqual(fs.readdirSync(home), []);
});

test('the package has the release version (release-please bumps npm/package.json with the rest)', () => {
  const v = p => JSON.parse(fs.readFileSync(p, 'utf8')).version;
  assert.equal(v(path.join(PKG, 'package.json')), v(path.join(ROOT, 'package.json')));
  const rp = JSON.parse(fs.readFileSync(path.join(ROOT, 'release-please-config.json'), 'utf8'));
  assert.ok(rp.packages['.']['extra-files'].some(f => f.path === 'npm/package.json' && f.jsonpath === '$.version'));
});

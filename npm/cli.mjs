#!/usr/bin/env node
// npx @piterprog/agents-view — install and start Agent Monitor without git. The dashboard still runs in Docker (the released image,
// ~/.claude mounted read-only); this command only puts start.sh and the host helpers in ~/.agents-view/app and runs them.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const VERSION = JSON.parse(fs.readFileSync(path.join(HERE, 'package.json'), 'utf8')).version;

const HELP = `Agent Monitor ${VERSION} — a local dashboard for Claude Code (http://localhost:7420)

  npx @piterprog/agents-view                 install or start it (Docker runs the dashboard; nothing is built)
  npx @piterprog/agents-view@latest          update to the newest release
  npx @piterprog/agents-view stop            stop the dashboard and the chat helper (your history is kept)

Options for start (the same as sh start.sh):
  --port N        publish on 127.0.0.1:N instead of 7420 (remembered)
  --no-helpers    do not offer the Claude Code helpers (limits + live permission mode)
  --no-bridge     do not start the chat helper
  --notify        also start native desktop notifications

It needs Docker, Claude Code and macOS or Linux (on Windows: inside WSL).
Files: ~/.agents-view/app · data: the Docker volume agents-view-data · https://github.com/Piterprog/Agent-monitoring-dashboard
`;

const START_OPTS = new Set(['--port', '--no-helpers', '--no-bridge', '--notify']);

/** the command and the start.sh options it passes on */
export function parse(argv) {
  const [first = '', ...rest] = argv;
  if (first === '-h' || first === '--help' || first === 'help') return { cmd: 'help', args: [] };
  if (first === '-v' || first === '--version') return { cmd: 'version', args: [] };
  if (first === 'stop') return rest.length ? { cmd: 'bad', args: rest } : { cmd: 'stop', args: [] };
  const args = first === 'start' ? rest : argv;
  // only start.sh's own options (and a --port value) go through
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--port') { i++; continue; }
    if (!START_OPTS.has(a) && !a.startsWith('--port=')) return { cmd: 'bad', args };
  }
  return { cmd: 'start', args };
}

/** copies the packaged app into `app`, one file at a time by rename (a running update.sh keeps reading its old copy); .env (the port) stays */
/** every path under dir, relative (by hand: readdirSync's recursive option needs Node 18.17 / 20.1) */
const walk = (dir, base = '') => fs.readdirSync(path.join(dir, base), { withFileTypes: true })
  .flatMap(e => { const rel = path.join(base, e.name); return e.isDirectory() ? [rel, ...walk(dir, rel)] : [rel]; });

export function install({ src, app }) {
  for (const rel of walk(src)) {
    // your own changes live in docker-compose.override.yml (and the port in .env): never shipped, never touched
    if (rel === 'docker-compose.override.yml' || rel === '.env') continue;
    const from = path.join(src, rel), to = path.join(app, rel);
    if (fs.statSync(from).isDirectory()) { fs.mkdirSync(to, { recursive: true }); continue; }
    fs.mkdirSync(path.dirname(to), { recursive: true });
    const tmp = `${to}.new-${process.pid}`;
    fs.copyFileSync(from, tmp);
    fs.chmodSync(tmp, /\.(sh|mjs|py)$/.test(rel) ? 0o755 : 0o644);
    fs.renameSync(tmp, to);
  }
  // marks an npm install: update.sh and the chat helper's "Update now" take the npm way, not git
  const version = JSON.parse(fs.readFileSync(path.join(src, 'package.json'), 'utf8')).version;
  fs.writeFileSync(path.join(app, '.npm'), `${version}\n`);
}

/** the folder another install of the dashboard runs from (a git clone), or null */
export function otherInstall(app, env = process.env) {
  const r = spawnSync('docker', ['inspect', 'agents-view', '-f', '{{index .Config.Labels "com.docker.compose.project.working_dir"}}'], { encoding: 'utf8', env });
  const dir = r.status === 0 ? r.stdout.trim() : '';
  return dir && path.resolve(dir) !== path.resolve(app) ? dir : null;
}

function main(argv) {
  const { cmd, args } = parse(argv);
  if (cmd === 'help') { process.stdout.write(HELP); return 0; }
  if (cmd === 'version') { console.log(VERSION); return 0; }
  if (cmd === 'bad') { console.error(`Unknown: ${args.join(' ')}\n\n${HELP}`); return 2; }
  if (process.platform === 'win32') {
    console.error('Agent Monitor runs on macOS and Linux. On Windows run it inside WSL (with Docker Desktop\'s WSL integration on).');
    return 1;
  }
  const app = path.join(os.homedir(), '.agents-view', 'app');
  if (cmd === 'stop') {
    if (!fs.existsSync(path.join(app, 'start.sh'))) { console.error(`Nothing to stop: ${app} not found.`); return 1; }
    const b = spawnSync('sh', [path.join(app, 'helper', 'bridge.sh'), 'stop'], { stdio: 'inherit' });
    const d = spawnSync('docker', ['compose', 'down'], { cwd: app, stdio: 'inherit' });
    if (d.status === 0) console.log('Agent Monitor stopped. Your history is kept; start it again with: npx @piterprog/agents-view');
    return b.status || d.status || 0;
  }
  const other = otherInstall(app);
  if (other) {
    console.error(`Agent Monitor already runs from ${other} (installed with git).\n` +
      `  Keep using it there (cd ${other} && sh start.sh), or stop it first: cd ${other} && docker compose down\n` +
      '  Your history is in the Docker volume agents-view-data and is kept either way.');
    return 1;
  }
  install({ src: path.join(HERE, 'app'), app });
  return spawnSync('sh', [path.join(app, 'start.sh'), ...args], { cwd: app, stdio: 'inherit' }).status ?? 1;
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));

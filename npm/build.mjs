#!/usr/bin/env node
// Builds npm/app/ (what `npx @piterprog/agents-view` installs) from this repo: start.sh, the host helpers and a docker-compose.yml
// that runs the released image from ghcr instead of building one. Runs before `npm pack` / `npm publish` (prepack).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** the image CI publishes for every release (.github/workflows/ci.yml → image) */
export const IMAGE = 'ghcr.io/piterprog/agent-monitoring-dashboard';
/** the host helpers the app needs; their tests stay in the repo */
const HELPERS = ['agents-view-hook.sh', 'agents-view-statusline.sh', 'av_install.py', 'bridge.mjs', 'bridge.sh', 'claudeconfig.mjs', 'install.sh', 'notify.mjs', 'notify.sh', 'update.sh'];

/** the repo's compose file with its two build lines swapped for the release image; anything unexpected throws */
export function composeFor(text, version) {
  const build = /^    build: \.\n    image: agents-view:local\n/m;
  const env = /^    environment:\n/m;
  if (!build.test(text) || !env.test(text)) throw new Error('docker-compose.yml no longer has the lines build.mjs replaces — update npm/build.mjs');
  return text
    .replace(build, `    image: ${IMAGE}:${version}\n`)
    // the dashboard then shows `npx @piterprog/agents-view@latest` as the way to update
    .replace(env, '    environment:\n      AV_INSTALL: npm\n');
}

export function build({ root, out, version }) {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`not a release version: ${version}`);
  const compose = composeFor(fs.readFileSync(path.join(root, 'docker-compose.yml'), 'utf8'), version);
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(path.join(out, 'helper'), { recursive: true });
  fs.copyFileSync(path.join(root, 'start.sh'), path.join(out, 'start.sh'));
  for (const f of HELPERS) fs.copyFileSync(path.join(root, 'helper', f), path.join(out, 'helper', f));
  fs.writeFileSync(path.join(out, 'docker-compose.yml'), compose);
  // bridge.mjs and update.sh read the version from package.json next to start.sh
  fs.writeFileSync(path.join(out, 'package.json'), JSON.stringify({ name: 'agents-view', version }, null, 2) + '\n');
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const { version } = JSON.parse(fs.readFileSync(path.join(here, 'package.json'), 'utf8'));
  build({ root: path.resolve(here, '..'), out: path.join(here, 'app'), version });
  // npm shows the package's own LICENSE; the repo's is the one source
  fs.copyFileSync(path.resolve(here, '..', 'LICENSE'), path.join(here, 'LICENSE'));
  console.log(`npm/app built for ${IMAGE}:${version}`);
}

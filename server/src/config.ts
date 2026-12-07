import path from 'node:path';

export interface Config {
  claudeDir: string;
  claudeJson: string;
  limitsFile: string;
  dataDir: string;
  port: number;
  /** the port the browser uses (docker-compose publishes AV_PORT on the host and passes it as AV_PUBLIC_PORT; the container listens on 7420) */
  publicPort: number;
  host: string;
  pollMs: number;
  staleAfterMs: number;
  /** chat bridge on the host (helper/bridge.mjs) and the file holding its token */
  bridgeUrl: string;
  hostRepo: string;
  /** how it was installed: `git` (git clone + start.sh) or `npm` (npx @piterprog/agents-view; docker-compose passes AV_INSTALL=npm) */
  install: 'git' | 'npm';
  bridgeTokenFile: string;
  /** live permission modes written by the Agent Monitor hook */
  modesDir: string;
  /** per-session statusline extracts written by the statusline helper */
  statusDir: string;
  /** live signals written by the local hook */
  hooksDir: string;
}

export function loadConfig(env: NodeJS.ProcessEnv): Config {
  const home = env.HOME ?? '';
  return {
    claudeDir: env.AV_CLAUDE_DIR || env.CLAUDE_CONFIG_DIR || path.join(home, '.claude'),
    claudeJson: env.AV_CLAUDE_JSON || path.join(home, '.claude.json'),
    limitsFile: env.AV_LIMITS_FILE || path.join(home, '.agents-view', 'limits.json'),
    dataDir: env.AV_DATA_DIR || './data',
    port: Number(env.AV_PORT || 7420),
    publicPort: Number(env.AV_PUBLIC_PORT || env.AV_PORT || 7420),
    host: env.AV_HOST || '127.0.0.1',
    pollMs: Number(env.AV_POLL_MS || 1000),
    staleAfterMs: Number(env.AV_STALE_AFTER_MS || 600000),
    bridgeUrl: env.AV_BRIDGE_URL || 'http://127.0.0.1:7421',
    /** where this project lives on the host (docker-compose passes $PWD) — for copy-paste commands */
    hostRepo: env.AV_HOST_REPO || '',
    install: env.AV_INSTALL === 'npm' ? 'npm' : 'git',
    hooksDir: env.AV_HOOKS_DIR || path.join(path.dirname(env.AV_LIMITS_FILE || path.join(home, '.agents-view', 'limits.json')), 'hooks'),
    statusDir: env.AV_STATUS_DIR || path.join(path.dirname(env.AV_LIMITS_FILE || path.join(home, '.agents-view', 'limits.json')), 'status'),
    modesDir: env.AV_MODES_DIR || path.join(path.dirname(env.AV_LIMITS_FILE || path.join(home, '.agents-view', 'limits.json')), 'modes'),
    bridgeTokenFile: env.AV_BRIDGE_TOKEN_FILE || path.join(path.dirname(env.AV_LIMITS_FILE || path.join(home, '.agents-view', 'limits.json')), 'bridge.token'),
  };
}

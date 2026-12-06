import fs from 'node:fs';
import os from 'node:os';
import type { HostInfo } from '@av/shared';

/**
 * Where the dashboard runs, so the UI names the right commands (a firewall rule on Linux, Docker Desktop on a Mac …).
 * helper/bridge.sh runs on the host and writes ~/.agents-view/host.json (read-only here); without it, the container's
 * kernel tells: Docker Desktop runs a `linuxkit` VM, WSL 2 a `microsoft` kernel, Docker on Linux shares the host's own.
 */
export function guessHost(release: string = os.release()): HostInfo {
  if (/microsoft/i.test(release)) return { os: 'wsl', docker: 'desktop', from: 'guess' };
  if (/linuxkit/i.test(release)) return { os: 'unknown', docker: 'desktop', from: 'guess' };
  return { os: 'linux', docker: 'native', from: 'guess' };
}

/** for any Docker network (172.16.0.0/12) when the helper has not written the exact rule; it listens only on the bridge address */
export const FIREWALL_RULE = 'sudo ufw allow from 172.16.0.0/12 to any port 7421 proto tcp';

const OSES = new Set(['mac', 'linux', 'wsl']);
const DOCKERS = new Set(['desktop', 'native']);
const IPV4 = /^(\d{1,3}\.){3}\d{1,3}$/;
const CIDR = '(\\d{1,3}\\.){3}\\d{1,3}/\\d{1,2}';
/** only the two rules bridge.sh writes, with addresses and a port in them: nothing else is ever shown as a command */
const RULES = [
  new RegExp(`^sudo ufw allow from ${CIDR} to (\\d{1,3}\\.){3}\\d{1,3} port \\d{1,5} proto tcp$`),
  new RegExp(`^sudo firewall-cmd --permanent --zone=trusted --add-source=${CIDR} && sudo firewall-cmd --reload$`),
];

export function hostInfo(file: string, release: string = os.release()): HostInfo {
  let j: Record<string, unknown>;
  try { j = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return guessHost(release); }
  if (!j || typeof j !== 'object' || !OSES.has(j.os as string) || !DOCKERS.has(j.docker as string)) return guessHost(release);
  const h: HostInfo = { os: j.os as HostInfo['os'], docker: j.docker as HostInfo['docker'], from: 'helper' };
  if (typeof j.bridgeAddr === 'string' && IPV4.test(j.bridgeAddr)) h.bridgeAddr = j.bridgeAddr;
  if (Number.isInteger(j.bridgePort) && (j.bridgePort as number) > 0 && (j.bridgePort as number) < 65536) h.bridgePort = j.bridgePort as number;
  if (j.firewall === 'ufw' || j.firewall === 'firewalld') h.firewall = j.firewall;
  if (typeof j.firewallCmd === 'string' && j.firewallCmd.length <= 200 && RULES.some(r => r.test(j.firewallCmd as string))) h.firewallCmd = j.firewallCmd;
  if (typeof j.reachable === 'boolean') h.reachable = j.reachable;
  if (Number.isFinite(j.at)) h.at = j.at as number;
  return h;
}

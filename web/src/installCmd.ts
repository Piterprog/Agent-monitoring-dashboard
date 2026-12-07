import { useEffect, useState } from 'react';
import type { HostInfo } from '@av/shared';

/** The helper commands with this project's full path on the host (from /api/health), so they work from any folder. */
export interface HelperCmds { install: string; bridge: string }
const FALLBACK: HelperCmds = { install: 'sh helper/install.sh', bridge: 'sh helper/bridge.sh' };
let cached: HelperCmds | null = null;
/** the bridge start command with its full path once /api/health answered (App asks at start), else the relative one */
export const bridgeCmd = (): string => (cached ?? FALLBACK).bridge;

export function useHelperCmds(): HelperCmds {
  const [cmds, setCmds] = useState<HelperCmds>(cached ?? FALLBACK);
  useEffect(() => {
    if (cached) return;
    void fetch('/api/health').then(r => r.json()).then((d: { installCmd?: string; bridgeCmd?: string }) => {
      if (!d?.installCmd) return;
      cached = { install: d.installCmd, bridge: d.bridgeCmd || FALLBACK.bridge };
      setCmds(cached);
    }).catch(() => {});
  }, []);
  return cmds;
}

/** The helper install command (limits + live permission mode). */
export const useInstallCmd = (): string => useHelperCmds().install;

/** Native Linux Docker: the container reaches the chat helper on the Docker bridge address; a host firewall (ufw on Ubuntu)
 *  drops that by default. Docker's networks are in 172.16.0.0/12; the helper listens only on the bridge address anyway. */
export const FIREWALL_CMD = 'sudo ufw allow from 172.16.0.0/12 to any port 7421 proto tcp';

/** Where the dashboard runs (GET /api/host: the helper's host.json, else a guess from the container): the hints name the
 *  commands for that system. null until it is known. */
export function useHost(): HostInfo | null {
  const [host, setHost] = useState<HostInfo | null>(null);
  useEffect(() => {
    let live = true;
    void fetch('/api/host').then(r => r.json()).then((h: HostInfo) => { if (live && h && typeof h.os === 'string') setHost(h); }).catch(() => {});
    return () => { live = false; };
  }, []);
  return host;
}

/** Docker on Linux itself only: the firewall rule that lets the container reach the helper (exact from the helper, else for
 *  any Docker network). macOS and Docker Desktop reach 127.0.0.1 and never need one: null. */
export const firewallFix = (h: HostInfo | null | undefined): string | null => (h?.docker === 'native' ? h.firewallCmd ?? FIREWALL_CMD : null);

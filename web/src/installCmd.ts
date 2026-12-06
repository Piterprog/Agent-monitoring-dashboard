import { useEffect, useState } from 'react';

/** The helper commands with this project's full path on the host (from /api/health), so they work from any folder. */
export interface HelperCmds { install: string; bridge: string }
const FALLBACK: HelperCmds = { install: 'sh helper/install.sh', bridge: 'sh helper/bridge.sh' };
let cached: HelperCmds | null = null;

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

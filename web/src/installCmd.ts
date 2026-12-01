import { useEffect, useState } from 'react';

let cached: string | null = null;
const FALLBACK = 'sh helper/install.sh';

/** The helper install command with this project's full path on the host (from /api/health). */
export function useInstallCmd(): string {
  const [cmd, setCmd] = useState(cached ?? FALLBACK);
  useEffect(() => {
    if (cached) return;
    void fetch('/api/health').then(r => r.json()).then((d: { installCmd?: string }) => { if (d?.installCmd) { cached = d.installCmd; setCmd(d.installCmd); } }).catch(() => {});
  }, []);
  return cmd;
}

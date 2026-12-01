export type ProbeResult = { state: 'ok'; url: string } | { state: 'unreachable' | 'other'; url: string };

/** Ask http://<name>:<port>/api/health from this page and check it is the very same dashboard answering. */
export async function probeName(name: string, port: string, f: typeof fetch = fetch): Promise<ProbeResult> {
  const base = `http://${name}${port ? ':' + port : ''}/`;
  const me = await (await f('/api/health')).json() as { instance?: string };
  const nonce = Math.random().toString(36).slice(2, 12);
  try {
    const r = await f(`${base}api/health?probe=${nonce}`, { mode: 'cors', cache: 'no-store' });
    if (!r.ok) return { state: 'unreachable', url: base };
    const b = await r.json() as { instance?: string; probe?: string };
    return b.instance === me.instance && b.probe === nonce ? { state: 'ok', url: base } : { state: 'other', url: base };
  } catch {
    return { state: 'unreachable', url: base };
  }
}

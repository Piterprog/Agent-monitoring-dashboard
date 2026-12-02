export type ProbeResult = { state: 'ok'; url: string } | { state: 'unreachable' | 'other'; url: string };

/** Ask http://<name>:<port>/api/health from this page and check it is the very same dashboard answering. */
const HOST = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/i;
export async function probeName(name: string, port: string, f: typeof fetch = fetch): Promise<ProbeResult> {
  // only a plain host name and a numeric port make the address (it is fetched and shown as a link)
  if (!HOST.test(name) || name.length > 253 || (port && !/^\d{1,5}$/.test(port))) return { state: 'unreachable', url: '' };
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

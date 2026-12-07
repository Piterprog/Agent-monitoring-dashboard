import { useEffect, useState } from 'react';
import { agoShort, shortPath } from '../format';

export interface ArchivedRow { id: string; name: string; cwd: string; branch: string; lastEventAt: number; archivedAt: number }

/** Sessions → Archived: what you archived (newest first) with Restore — the archive is undone and the session shows again,
 *  its journal read again from its transcript. Transcripts were never touched. */
export function ArchivedList({ load, restore, onRestored }: { load: () => Promise<ArchivedRow[]>; restore: (id: string) => Promise<unknown>; onRestored?: (id: string) => void }) {
  const [rows, setRows] = useState<ArchivedRow[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => { let on = true; load().then(r => { if (on) setRows(r); }, () => { if (on) { setRows([]); setErr('Could not load the archived sessions.'); } }); return () => { on = false; }; }, [load]);
  const back = (r: ArchivedRow) => {
    setBusy(r.id); setErr('');
    restore(r.id).then(() => { setRows(x => (x ?? []).filter(y => y.id !== r.id)); onRestored?.(r.id); },
      (e: unknown) => setErr(`Could not restore ${r.name}: ${e instanceof Error ? e.message.replace(/^\d{3}\s*/, '').replace(/^\{"error":"(.*)"\}$/, '$1') : 'no answer'}`))
      .finally(() => setBusy(null));
  };
  const now = Date.now();
  return <section className="harch" aria-label="Archived sessions">
    <p className="sub">Archived sessions are hidden from the dashboard; their transcripts and their cost in Usage stay. Restore one to see it again — a session you continue comes back by itself too.</p>
    {err && <p className="bad" role="alert">{err}</p>}
    {!rows ? <p className="sub">Loading…</p> : !rows.length ? <p className="sub">Nothing archived.</p> : (
      <ul className="harch-l">
        {rows.map(r => <li key={r.id}>
          <span className="ha-n" title={r.id}><b>{r.name || r.id.slice(0, 8)}</b><small>{shortPath(r.cwd)}{r.branch ? ` · ${r.branch}` : ''}</small></span>
          <small className="ha-t" title={new Date(r.archivedAt).toLocaleString()}>archived {agoShort(now - r.archivedAt)} ago</small>
          <button type="button" className="btn" disabled={busy === r.id} aria-label={`Restore ${r.name || r.id.slice(0, 8)}`} onClick={() => back(r)}>Restore</button>
        </li>)}
      </ul>)}
  </section>;
}

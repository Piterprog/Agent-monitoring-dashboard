import { useEffect, useState } from 'react';
import { api } from '../api';
import '../styles/index-progress.css';

/** /api/health fields this component reads (an older server may not send them). */
export interface IndexState { running: boolean; done: number; total: number; bytesDone: number; bytesTotal: number }
interface Health { index?: IndexState; ingest?: { formatWarning?: boolean; unknownTypes?: Record<string, number> } }

const POLL_MS = 2000;
/** a request that fails (server restarting) is retried a few times, then left alone */
const MAX_ERRORS = 5;
/** the server answers before its first index has started (listen comes first): ask again for up to ~30 s */
const MAX_WAITS = 15;
const notStarted = (i?: IndexState) => !!i && !i.running && i.total === 0 && i.done === 0;
const DISMISS_KEY = 'av-format-warning';
const n = (x: number) => x.toLocaleString('en-US');

/** share of bytes read (files differ wildly in size), floored so 100% only shows when it is really done */
export const indexPct = (s: IndexState) => (s.bytesTotal > 0 ? Math.min(100, Math.floor((s.bytesDone / s.bytesTotal) * 100)) : 0);
export const indexLine = (s: IndexState) => `Indexing your Claude Code history… ${indexPct(s)}% (${n(s.done)} of ${n(s.total)} files)`;

/** the notice comes back only for a different set of unrecognised line types */
const signature = (h: Health) => Object.keys(h.ingest?.unknownTypes ?? {}).sort().join(',') || 'lines';
const dismissed = () => { try { return localStorage.getItem(DISMISS_KEY); } catch { return null; } };

/** First-index progress and the "newer transcript format?" notice. Lives in the bottom nudge stack; renders nothing otherwise. */
export function IndexProgress({ get = api.get }: { get?: <T>(url: string) => Promise<T> }) {
  const [health, setHealth] = useState<Health | null>(null);
  const [hidden, setHidden] = useState(dismissed);

  useEffect(() => {
    let stop = false, timer: ReturnType<typeof setTimeout> | undefined, errors = 0, waits = 0;
    const poll = async () => {
      try {
        const h = await get<Health>('/api/health');
        if (stop) return;
        errors = 0;
        setHealth(h);
        if (h?.index?.running || (notStarted(h?.index) && ++waits < MAX_WAITS)) timer = setTimeout(() => void poll(), POLL_MS);
      } catch {
        if (!stop && ++errors < MAX_ERRORS) timer = setTimeout(() => void poll(), POLL_MS);
      }
    };
    void poll();
    return () => { stop = true; if (timer) clearTimeout(timer); };
  }, [get]);

  if (!health) return null;
  const idx = health.index?.running && health.index.total > 0 ? health.index : null;
  const warn = health.ingest?.formatWarning === true && hidden !== signature(health);
  if (!idx && !warn) return null;
  const dismiss = () => { const sig = signature(health); setHidden(sig); try { localStorage.setItem(DISMISS_KEY, sig); } catch { /* private mode */ } };
  const pct = idx ? indexPct(idx) : 0;
  return (
    <>
      {idx && (
        <div className="idxp" role="status">
          <span className="idxp-text">{indexLine(idx)}</span>
          <span className="idxp-track" role="progressbar" aria-label="Indexing progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
            <span className="idxp-fill" style={{ width: `${pct}%` }} />
          </span>
        </div>
      )}
      {warn && (
        <div className="idxp idxp-warn" role="status">
          <span className="idxp-text">Some transcript lines were not recognised — a newer Claude Code format? Numbers may be incomplete.</span>
          <button className="idxp-x" aria-label="Dismiss" title="Dismiss" onClick={dismiss}>×</button>
        </div>
      )}
    </>
  );
}

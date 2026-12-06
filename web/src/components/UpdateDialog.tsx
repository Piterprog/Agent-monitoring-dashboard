import { useEffect, useRef, useState } from 'react';
import { UpdateError } from '../api';
import type { UpdateStatus } from '@av/shared';
import { useEscape } from '../escStack';
import { CopyButton } from './CopyButton';
import { Md } from './Markdown';
import { cleanNotes } from '../update';

/** what App knows about an update that is running (or just ran): helper/update.sh's step, its console, server reachability */
export interface UpdateProgress {
  lastRun: NonNullable<UpdateStatus['lastRun']> | null;
  log: string[];
  /** the dashboard server does not answer: it is being rebuilt / restarted */
  offline: boolean;
  /** no result after a long time: polling stopped */
  stalled?: boolean;
}

/** the release page link: GitHub only (the URL comes from the API) */
const githubUrl = (u: string) => (/^https:\/\/github\.com\//.test(u) ? u : null);

/** A newer release from GitHub (the user's opt-in check): its notes, Update now with live progress, and the command. */
export function UpdateDialog({ status, onLater, onClose, onUpdateNow, onReload, progress }: {
  status: UpdateStatus; onLater: () => void; onClose: () => void;
  /** one-click update through the host bridge; rejects with the reason it cannot run */
  onUpdateNow?: () => Promise<void>;
  onReload?: () => void;
  /** set once an update was started from this page */
  progress?: UpdateProgress | null;
}) {
  useEscape(onClose);
  // at: when this page started the run (ms) — an older run's result in update.json is not this one
  const [start, setStart] = useState<{ state: 'idle' | 'starting' | 'error'; at?: number; error?: string; fix?: string }>({ state: 'idle' });
  // focus moves into the dialog on open (Update now when offered) and back to where it was (the header button) on close
  const dialogRef = useRef<HTMLDivElement>(null);
  const updateNowRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    (updateNowRef.current ?? dialogRef.current)?.focus();
    return () => { if (prev?.isConnected) prev.focus?.(); };
  }, []);
  const l = status.latest;
  if (!l) return null;
  const notes = cleanNotes(l.notes);
  const updateNow = async () => {
    if (!onUpdateNow) return;
    setStart({ state: 'starting', at: Date.now() });
    try { await onUpdateNow(); } catch (e) { setStart({ state: 'error', error: e instanceof Error ? e.message : String(e), fix: e instanceof UpdateError ? e.fix : undefined }); }
  };
  const run = progress?.lastRun ?? null;
  // update.json stamps whole seconds: a run started here is at most a second "older" than the click
  const ours = !run || start.state !== 'starting' || run.state === 'running' || run.at >= (start.at ?? 0) - 1000;
  // a new start (Try again) replaces the old progress until the new run reports
  const installing = start.state === 'starting' || (!!progress && start.state !== 'error');
  const url = githubUrl(l.url);
  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="modal updwin" role="dialog" aria-modal="true" aria-label={`Agent Monitor v${l.version} is available`} tabIndex={-1} ref={dialogRef} onClick={e => e.stopPropagation()}>
        <div className="modal-h"><h3>Agent Monitor v{l.version} is available</h3><button className="x" onClick={onClose} aria-label="Close">✕</button></div>
        <p className="sub">You have v{status.installed}.{l.publishedAt ? ` Released ${new Date(l.publishedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}.` : ''}</p>
        {notes ? <div className="updnotes"><Md text={notes} /></div> : <p className="sub">No release notes.</p>}
        {installing
          ? <Installing run={ours ? run : null} log={progress?.log ?? []} offline={!!progress?.offline} stalled={!!progress?.stalled} onReload={onReload}
              onRetry={onUpdateNow ? () => void updateNow() : undefined} />
          : onUpdateNow && <div className="updnow">
            <button className="btn primary" ref={updateNowRef} onClick={() => void updateNow()}>Update now</button>
            {start.state === 'error' && <span className="upd-err" role="alert">{start.error}</span>}
            {start.state === 'error' && start.fix && <div className="row2 updfix"><code>{start.fix}</code><CopyButton text={start.fix} label="Copy the fix" /></div>}
          </div>}
        <div className="updcmd">
          <span className="sub">{onUpdateNow ? 'Or run it yourself in a terminal:' : 'Run in a terminal on this computer:'}</span>
          <div className="row2"><code>{status.command}</code><CopyButton text={status.command} label="Copy the update command" /></div>
        </div>
        <div className="updact">
          {url && <a href={url} target="_blank" rel="noreferrer">Open on GitHub ↗</a>}
          <button className="btn" onClick={onLater}>Later</button>
        </div>
      </div>
    </div>
  );
}

/** progress bar by step, the step's name, and the console of helper/update.sh */
function Installing({ run, log, offline, stalled, onReload, onRetry }: { run: UpdateProgress['lastRun']; log: string[]; offline: boolean; stalled: boolean; onReload?: () => void; onRetry?: () => void }) {
  const box = useRef<HTMLPreElement>(null);
  useEffect(() => { const el = box.current; if (el) el.scrollTop = el.scrollHeight; }, [log.length]);
  const total = run?.total || 4, step = run?.step ?? 0;
  const done = run?.state === 'ok', failed = run?.state === 'failed' || (stalled && !done);
  const label = done ? null
    : run?.state === 'failed' ? run.message
    : stalled ? 'Taking longer than expected — look at the console, or run the command below yourself'
    : offline ? 'Restarting the dashboard… this page reconnects by itself' : run?.message || 'Starting…';
  return (
    <div className={`updprog${done ? ' ok' : failed ? ' fail' : ''}`}>
      {done
        ? <div className="updprog-h"><span className="upd-done">✓ Installed v{run!.version}</span>{onReload && <button className="btn primary" onClick={onReload}>Reload</button>}</div>
        : <div className="updprog-h"><span className={failed ? 'upd-err' : 'sub'} role={failed ? 'alert' : 'status'}>{label}</span>
          {failed ? onRetry && <button className="btn" onClick={onRetry}>Try again</button> : <span className="sub mono">{`${step} / ${total}`}</span>}</div>}
      <div className={`updbar${!done && !failed ? ' busy' : ''}`} role="progressbar" aria-label="Update progress" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done ? total : step}>
        <i style={{ width: `${Math.round(((done ? total : step) / total) * 100)}%` }} />
      </div>
      <pre className="updlog" ref={box} aria-label="Update console" tabIndex={0}>{log.length ? log.join('\n') : 'Waiting for the first output…'}</pre>
    </div>
  );
}

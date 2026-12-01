import { useState } from 'react';
import type { UpdateStatus } from '@av/shared';
import { useEscape } from '../escStack';
import { CopyButton } from './CopyButton';
import { Md } from './Markdown';
import { cleanNotes } from '../update';

/** A newer release from GitHub (the user's opt-in check): its notes and the command that updates this install. */
export function UpdateDialog({ status, onLater, onClose, onUpdateNow }: { status: UpdateStatus; onLater: () => void; onClose: () => void;
  /** one-click update through the host bridge; rejects with the reason it cannot run */
  onUpdateNow?: () => Promise<void> }) {
  const [run, setRun] = useState<{ state: 'idle' | 'running' | 'error'; error?: string }>({ state: 'idle' });
  const updateNow = async () => {
    if (!onUpdateNow) return;
    setRun({ state: 'running' });
    try { await onUpdateNow(); } catch (e) { setRun({ state: 'error', error: e instanceof Error ? e.message : String(e) }); }
  };
  useEscape(onClose);
  const l = status.latest;
  if (!l) return null;
  const notes = cleanNotes(l.notes);
  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="modal updwin" role="dialog" aria-modal="true" aria-label={`Agent Monitor v${l.version} is available`} onClick={e => e.stopPropagation()}>
        <div className="modal-h"><h3>Agent Monitor v{l.version} is available</h3><button className="x" onClick={onClose} aria-label="Close">✕</button></div>
        <p className="sub">You have v{status.installed}.{l.publishedAt ? ` Released ${new Date(l.publishedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}.` : ''}</p>
        {notes ? <div className="updnotes"><Md text={notes} /></div> : <p className="sub">No release notes.</p>}
        {onUpdateNow && <div className="updnow">
          <button className="btn primary" disabled={run.state === 'running'} onClick={() => void updateNow()}>{run.state === 'running' ? 'Updating…' : 'Update now'}</button>
          {run.state === 'running' && <span className="sub" role="status">Updating… Agent Monitor rebuilds and restarts — about a minute. This page reconnects by itself.</span>}
          {run.state === 'error' && <span className="upd-err" role="alert">{run.error}</span>}
        </div>}
        <div className="updcmd">
          <span className="sub">{onUpdateNow ? 'Or run it yourself in a terminal:' : 'Run in a terminal on this computer:'}</span>
          <div className="row2"><code>{status.command}</code><CopyButton text={status.command} label="Copy the update command" /></div>
        </div>
        <div className="updact">
          {l.url && <a href={l.url} target="_blank" rel="noreferrer">Open on GitHub ↗</a>}
          <button className="btn" onClick={onLater}>Later</button>
        </div>
      </div>
    </div>
  );
}

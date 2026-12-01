import type { UpdateStatus } from '@av/shared';
import { useEscape } from '../escStack';
import { CopyButton } from './CopyButton';
import { Md } from './Markdown';
import { cleanNotes } from '../update';

/** A newer release from GitHub (the user's opt-in check): its notes and the command that updates this install. */
export function UpdateDialog({ status, onLater, onClose }: { status: UpdateStatus; onLater: () => void; onClose: () => void }) {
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
        <div className="updcmd">
          <span className="sub">Run in a terminal on this computer:</span>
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

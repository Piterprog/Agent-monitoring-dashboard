import { useEffect, useRef, type KeyboardEvent } from 'react';
import type { LiveSession } from '@av/shared';
import { useEscape } from '../escStack';
import { ago, shortPath } from '../format';

/** Ask Claude on a tip that belongs to no session: pick the session whose chat gets the prompt (open ones, newest first). */
export function SessionPicker({ sessions, title, onPick, onNew, onClose, now = Date.now() }: { sessions: LiveSession[]; title: string; onPick: (sessionId: string) => void; /** start a new session with the prompt instead */ onNew?: () => void; onClose: () => void; now?: number }) {
  useEscape(onClose);
  // focus moves in on open (the first session, or the dialog) and back to the opener on close; Tab stays inside
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    (ref.current?.querySelector<HTMLElement>('.spick-b') ?? ref.current)?.focus();
    return () => { if (prev?.isConnected) prev.focus?.(); };
  }, []);
  const trap = (e: KeyboardEvent) => {
    if (e.key !== 'Tab' || !ref.current) return;
    const f = [...ref.current.querySelectorAll<HTMLElement>('button')];
    if (!f.length) return;
    const i = f.indexOf(document.activeElement as HTMLElement);
    const next = e.shiftKey ? (i <= 0 ? f[f.length - 1] : null) : (i === f.length - 1 ? f[0] : null);
    if (next) { e.preventDefault(); next.focus(); }
  };
  const open = sessions.filter(s => s.status !== 'ended').sort((a, b) => (b.lastEventAt ?? 0) - (a.lastEventAt ?? 0));
  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="modal spick" role="dialog" aria-modal="true" aria-labelledby="spick-h" tabIndex={-1} ref={ref} onKeyDown={trap} onClick={e => e.stopPropagation()}>
        <h2 id="spick-h">Which session should do it?</h2>
        <p className="sub">{title}. The prompt goes into the session’s chat; you read it and press Send.</p>
        {open.length ? <ul className="spick-l">
          {open.map(s => <li key={s.id}><button type="button" className="spick-b" onClick={() => onPick(s.id)}>
            <span className="spick-n">{s.name}</span><span className="spick-m mono">{shortPath(s.cwd)}{s.lastEventAt ? ` · ${ago(now - s.lastEventAt)} ago` : ''}</span></button></li>)}
        </ul> : <p className="sub">No open session{onNew ? ' yet.' : '. Start Claude Code in your project, then come back.'}</p>}
        <div className="modal-f">{onNew && <button type="button" className="btn primary" onClick={onNew}>New session with this prompt…</button>}<button type="button" className="btn" onClick={onClose}>Cancel</button></div>
      </div>
    </div>
  );
}

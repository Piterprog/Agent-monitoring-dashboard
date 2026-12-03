import type { LiveSession } from '@av/shared';
import { useEscape } from '../escStack';
import { ago, shortPath } from '../format';

/** Ask Claude on a tip that belongs to no session: pick the session whose chat gets the prompt (open ones, newest first). */
export function SessionPicker({ sessions, title, onPick, onClose, now = Date.now() }: { sessions: LiveSession[]; title: string; onPick: (sessionId: string) => void; onClose: () => void; now?: number }) {
  useEscape(onClose);
  const open = sessions.filter(s => s.status !== 'ended').sort((a, b) => (b.lastEventAt ?? 0) - (a.lastEventAt ?? 0));
  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="modal spick" role="dialog" aria-modal="true" aria-labelledby="spick-h" onClick={e => e.stopPropagation()}>
        <h3 id="spick-h">Which session should do it?</h3>
        <p className="sub">{title}. The prompt goes into the session’s chat; you read it and press Send.</p>
        {open.length ? <ul className="spick-l">
          {open.map(s => <li key={s.id}><button type="button" className="spick-b" onClick={() => onPick(s.id)}>
            <span className="spick-n">{s.name}</span><span className="spick-m mono">{shortPath(s.cwd)}{s.lastEventAt ? ` · ${ago(now - s.lastEventAt)} ago` : ''}</span></button></li>)}
        </ul> : <p className="sub">No open session. Start Claude Code in your project, then come back.</p>}
        <div className="modal-f"><button type="button" className="btn" onClick={onClose}>Cancel</button></div>
      </div>
    </div>
  );
}

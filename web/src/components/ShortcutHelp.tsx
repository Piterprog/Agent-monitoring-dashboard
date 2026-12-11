import { useEffect, useRef } from 'react';
/** each entry: the key caps (alternatives joined by "or") and what they do */
const KEYS: [string[], string][] = [[['Ctrl K'], 'Command palette: jump to a session, agent, past session, tab or action'], [['1 – 9'], 'Views, in the order of the rail on the left: Agents · Chats · Scheduled tasks · Tips · Usage · Analysis · Extensions · Sessions · Claude Code'], [['N'], 'New session: start Claude Code in a folder of yours (in the open chat’s folder)'], [['Alt N'], 'New session, also while you type in a box'], [['P'], 'Chats: show / hide the side panel (details, activity, changes, tasks, plan, pull requests, links, terminal)'], [['F'], 'Kiosk mode (fullscreen, for a second monitor)'], [['T'], 'Light / Dim theme'], [['/'], 'Search on this screen (sessions, chats, the Tips library)'], [['Esc'], 'Close panel / go back (in the Chats side panel: a section, then the panel)'], [['Enter'], 'Chat: Send the message — while Claude works it waits in the queue and goes when it finishes'], [['Shift Enter'], 'Chat: New line'], [['↑'], 'Chat, in an empty message box: edit the last queued message'], [['Tab'], 'Chat, in an empty message box: use the reply Claude suggests (shown in the box)'], [['?'], 'This help']];
import { useEscape } from '../escStack';
import { trapTab } from '../focusTrap';

export function ShortcutHelp({ onClose }: { onClose: () => void }) {
  useEscape(onClose);
  // a modal takes focus (its Close button) and gives it back when it closes
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => { const before = document.activeElement as HTMLElement | null; close.current?.focus(); return () => before?.focus?.(); }, []);
  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="modal" role="dialog" aria-modal="true" aria-label="Keyboard shortcuts" onClick={e => e.stopPropagation()} onKeyDown={e => trapTab(e, e.currentTarget)}>
        <div className="modal-h"><h2>Keyboard shortcuts</h2><button ref={close} className="x" onClick={onClose} aria-label="Close">✕</button></div>
        <ShortcutTable />
      </div>
    </div>
  );
}

/** the shortcut list itself: in the ? dialog and in Settings → Keyboard shortcuts */
export function ShortcutTable() {
  return <table className="tbl keystbl"><tbody>{KEYS.map(([ks, d]) => <tr key={ks[0]}><td className="keys">{ks.map((k, i) => <span key={k}>{i > 0 && <span className="or">or</span>}<kbd className="kbd">{k}</kbd></span>)}</td><td>{d}</td></tr>)}</tbody></table>;
}

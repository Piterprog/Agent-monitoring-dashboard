import { useEscape } from '../escStack';
import { Fragment, useEffect, useRef, useState } from 'react';
import type { AttItem } from '../attention';
import { agoShort } from '../format';
import { sessionState } from '../sessionStatus';
import { shortAction } from '../views/cardText';
import { ToolIcon } from './ToolIcon';
import { PromptAnswer } from './PromptAnswer';

/** One attention item's identity: a new wait or a new finished turn is a new key. */
export const attKey = (i: AttItem) => `${i.session.id}:${i.kind}:${i.since}`;

/** The bell in the header's icon row: a small count of what is new since it was last opened; amber (one gentle swing) for a new "needs you". */
export function AttentionChip({ items, seen = new Set<string>(), open, onToggle }: { items: AttItem[]; seen?: Set<string>; open: boolean; onToggle: () => void }) {
  const fresh = items.filter(i => !seen.has(attKey(i)));
  const a = fresh.filter(i => i.kind === 'approval').length, t = fresh.length - a;
  const label = !items.length ? 'Nothing needs you' : !fresh.length ? `${items.length} waiting — seen` : a ? `${a} need${a === 1 ? 's' : ''} you${t ? ` · ${t} finished` : ''}` : `${t} finished — your turn`;
  return (
    <button className={`iconbtn bell ${a ? 'urgent' : ''}`} key={a ? `u${a}` : 'q'} onClick={onToggle} aria-expanded={open} aria-haspopup="dialog" aria-label={fresh.length ? `${fresh.length} new: ${label}` : label} title={label}>
      <svg className="ti" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M4 11.5V7.5a4 4 0 0 1 8 0v4l1.2 1.2H2.8z" /><path d="M6.6 13.6a1.5 1.5 0 0 0 2.8 0" />
      </svg>
      {fresh.length > 0 && <span className="bell-n" aria-hidden="true">{fresh.length}</span>}
    </button>
  );
}

export function AttentionPanel({ items, onShow, onClose, onClear }: { items: AttItem[]; onShow: (sessionId: string) => void; onClose: () => void; onClear?: () => void }) {
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick(x => x + 1), 1000); return () => clearInterval(t); }, []);
  // closes with a short fade: Esc, ✕, or a click anywhere outside (the chip itself toggles it)
  const [closing, setClosing] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  // closing hands focus back to the bell (keyboard users land where they started)
  const close = () => { setClosing(true); setTimeout(() => { onClose(); document.querySelector<HTMLElement>('header .bell, .bell')?.focus(); }, 150); };
  // opening moves focus to the first row (or ✕ when the list is empty)
  useEffect(() => { (box.current?.querySelector<HTMLElement>('.attn-row') ?? box.current?.querySelector<HTMLElement>('.x'))?.focus(); }, []);
  useEscape(close);
  useEffect(() => {
    const down = (e: MouseEvent) => { const t = e.target as Node; if (box.current?.contains(t) || (t as HTMLElement).closest?.('.bell')) return; close(); };
    document.addEventListener('mousedown', down);
    // a second click on the bell asks for the same fade (App sends this instead of unmounting at once)
    window.addEventListener('av:attn-close', close);
    return () => { document.removeEventListener('mousedown', down); window.removeEventListener('av:attn-close', close); };
  }, []);
  const now = Date.now();
  const approvals = items.filter(i => i.kind === 'approval').length;
  const title = !items.length || approvals ? 'Needs input' : 'Completed — your turn'; // the group's name on the Agents tab
  return (
    <div ref={box} className={`attn ${closing ? 'closing' : ''}`} role="dialog" aria-label="Who needs you">
      <div className="attn-h"><b>{title}</b><span className="n" aria-label={`${items.length} session${items.length === 1 ? '' : 's'}`}>{items.length}</span>{onClear && items.some(i => i.kind === 'turn') && <button type="button" className="clr" onClick={onClear} title="Hide the finished sessions listed now — a new finished turn shows again">Clear all</button>}<button className="x" onClick={close} aria-label="Close">✕</button></div>
      {items.length === 0 && <div className="sub" style={{ padding: 14 }}>Nothing is waiting for you. 🎉</div>}
      {items.map(({ session: s, kind, since }) => {
        const last = s.agents.filter(a => a.last).sort((a, b) => b.last!.ts - a.last!.ts)[0]?.last;
        return (
          <Fragment key={s.id}>
          <button className={`attn-row ${kind}`} onClick={() => onShow(s.id)}>
            <span className="attn-k dot" aria-hidden="true" />
            <span className="attn-m"><b>{s.name}</b><span className="sub">{kind === 'approval' ? sessionState(s, now).label /* as its card says it */ : 'Completed'}{s.kind === 'bg' ? ' · background' : ''} · {agoShort(now - since)}</span>
              {last && <span className="attn-a mono"><ToolIcon tool={last.tool} target={last.target} /> {shortAction(last)}</span>}</span>
            <span className="attn-go" aria-hidden="true">›</span>
          </button>
          {kind === 'approval' && <PromptAnswer session={s} now={now} compact />}
          </Fragment>
        );
      })}
      <div className="attn-f sub">{approvals ? (items.some(i => i.kind === 'approval' && i.session.permissionAsk?.id) ? 'Allow / Deny here or in its terminal · ' : 'Approve in its terminal · ') : ''}Open a session to reply · reminders in Settings</div>
    </div>
  );
}

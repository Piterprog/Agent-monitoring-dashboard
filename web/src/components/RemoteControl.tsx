import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { encode } from 'uqr';
import { useEscape } from '../escStack';
import { bridgeCmd } from '../installCmd';
import { CopyButton } from './CopyButton';
import type { ChatStatus } from './ChatBox';

/** what the server answers: connected (or it already was), or why not — `terminal` when it is open in a terminal */
export type RemoteResult = { sessionId: string; already?: boolean } | { error: string; terminal?: boolean };
export interface RemoteControlProps {
  /** the session as the live snapshot has it now: `remoteUrl` appears once Claude Code has connected it */
  session: { id: string; name: string; kind?: string; status?: string; remoteUrl?: string };
  status: ChatStatus | null;
  connect: (id: string, b: { takeOver?: boolean }) => Promise<RemoteResult>;
  onClose: () => void;
  /** how long to wait for the link after Connect (ms) */
  waitMs?: number;
}

/** only a link Claude Code itself makes: https://claude.ai/code/session_… */
export const remoteLinkOk = (u: string | undefined): u is string => !!u && /^https:\/\/claude\.ai\/code\/session_[A-Za-z0-9]{8,80}$/.test(u);

/** a QR code drawn here (no request leaves the computer): one path of dark modules */
export function QrCode({ text, label }: { text: string; label: string }) {
  const q = encode(text, { border: 2, ecc: 'M' });
  let d = '';
  q.data.forEach((row, y) => row.forEach((on, x) => { if (on) d += `M${x} ${y}h1v1h-1z`; }));
  return (
    <svg className="rc-qr" role="img" aria-label={label} viewBox={`0 0 ${q.size} ${q.size}`} shapeRendering="crispEdges">
      <rect width={q.size} height={q.size} fill="#fff" />
      <path d={d} fill="#000" />
    </svg>
  );
}

/** Remote Control: continue this session from claude.ai/code or the Claude app (phone). It keeps running on this computer;
 *  the dashboard connects it (Claude Code's own --remote-control) and shows its link and a QR code to open it. */
export function RemoteControl({ session, status, connect, onClose, waitMs = 30_000 }: RemoteControlProps) {
  const id = useId();
  const ref = useRef<HTMLDivElement>(null);
  useEscape(onClose);
  const [busy, setBusy] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const [late, setLate] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [terminal, setTerminal] = useState(false);
  const url = remoteLinkOk(session.remoteUrl) ? session.remoteUrl : null;
  const off = !!status && !status.available;
  const working = session.status === 'running' || session.status === 'waiting';
  useEffect(() => { ref.current?.querySelector<HTMLElement>('button.pri, a.btn')?.focus(); }, [url]);
  useEffect(() => {
    if (!waiting || url) return;
    const t = setTimeout(() => setLate(true), waitMs);
    return () => clearTimeout(t);
  }, [waiting, url, waitMs]);
  const go = async (takeOver = false) => {
    setBusy(true); setErr(null); setLate(false);
    try {
      const r = await connect(session.id, takeOver ? { takeOver: true } : {});
      if ('sessionId' in r) { setTerminal(false); setWaiting(true); }
      else { setErr(r.error); setTerminal(!!r.terminal); }
    } catch (e) { setErr(String((e as Error).message || e)); }
    setBusy(false);
  };
  const trap = (e: KeyboardEvent) => {
    if (e.key !== 'Tab' || !ref.current) return;
    const f = [...ref.current.querySelectorAll<HTMLElement>('a[href],button')].filter(x => !(x as HTMLButtonElement).disabled);
    if (!f.length) return;
    const i = f.indexOf(document.activeElement as HTMLElement);
    const next = e.shiftKey ? (i <= 0 ? f[f.length - 1] : null) : (i === f.length - 1 ? f[0] : null);
    if (next) { e.preventDefault(); next.focus(); }
  };
  const short = session.id.slice(0, 8);
  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="modal ns rc" role="dialog" aria-modal="true" aria-labelledby={`${id}-h`} tabIndex={-1} ref={ref} onKeyDown={trap} onClick={e => e.stopPropagation()}>
        <h2 id={`${id}-h`}>Remote Control</h2>
        {url ? <>
          <p className="rc-what"><span className="rc-on">● Connected</span> Continue <b>{session.name}</b> on your phone or at claude.ai/code. It keeps running on this computer.</p>
          <div className="rc-link">
            <QrCode text={url} label={`QR code for ${url}`} />
            <div className="rc-side">
              <p>Scan it with your phone’s camera, or find the session in the Claude app under Code.</p>
              <code className="mono rc-url">{url}</code>
              <div className="rc-acts">
                <CopyButton text={url} label="Copy link" />
                <a className="btn" href={url} target="_blank" rel="noopener noreferrer">Open</a>
              </div>
            </div>
          </div>
          <small className="sub rc-note">Only your claude.ai account can open it. Keep this computer on. To turn it off: disconnect it in the Claude app, or run <code className="mono">claude attach {short}</code> and type <code className="mono">/remote-control</code>; Stop session ends it.</small>
        </> : <>
          <p className="rc-what">Continue <b>{session.name}</b> from your phone or claude.ai/code: send messages and answer its questions there while it keeps running on this computer.</p>
          <ul className="rc-terms">
            <li>While connected, the conversation goes through Anthropic’s servers (as on claude.ai).</li>
            <li>Permission prompts reach your phone too — answer them there or here.</li>
            <li>This computer must stay on and awake.</li>
          </ul>
          {off && <div className="ns-off" role="note"><b>Start the chat helper first.</b> It runs Claude Code on this computer (localhost only): <code className="mono">{bridgeCmd()}</code></div>}
          {waiting && !late && <p className="rc-wait" role="status">Connecting… the link shows here as soon as Claude Code has it.</p>}
          {waiting && late && <div className="ns-err" role="alert"><p>No link yet. Remote Control needs a claude.ai login (not an API key); on a Team or Enterprise plan an owner must allow it. Run <code className="mono">claude attach {short}</code> to see what Claude Code says.</p></div>}
          {err && <div className="ns-err" role="alert"><p>{err}</p>
            {terminal && <div className="ns-tcmd"><span>Type this in its terminal:</span><code className="mono">/remote-control</code><CopyButton text="/remote-control" label="Copy /remote-control" /></div>}</div>}
        </>}
        <div className="modal-f">
          <button type="button" className="btn" onClick={onClose}>{url ? 'Done' : 'Cancel'}</button>
          {!url && terminal && <button type="button" className="btn" disabled={busy || off} title="Close Claude Code in its terminal (one Ctrl+C, only while it is idle) and continue the same session here, connected" onClick={() => void go(true)}>Close the terminal and connect</button>}
          {!url && !terminal && <button type="button" className="btn pri" disabled={busy || off || waiting || working} title={working ? 'Claude is working: connect it when it is your turn' : undefined} onClick={() => void go()}>{busy ? 'Connecting…' : 'Connect'}</button>}
        </div>
      </div>
    </div>
  );
}

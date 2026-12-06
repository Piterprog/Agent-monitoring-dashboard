import { useEffect, useRef, useState } from 'react';
import type { LiveSession } from '@av/shared';
import { api } from '../api';
import { useEscape } from '../escStack';
import '../styles/stopsession.css';

/**
 * Stop session: Ctrl+C for a session open in a terminal or running in the background, from its panel. Claude Code ends it
 * as usual (the conversation is kept and can be resumed); the chat helper signals only that very Claude Code process.
 * Asks first. A run started from the dashboard chat stops with the chat's own Stop instead.
 */
export function StopSession({ session, stop = api.stopSession }: { session: LiveSession; stop?: (id: string) => Promise<unknown> }) {
  const [ask, setAsk] = useState(false);
  const [st, setSt] = useState<{ busy?: boolean; sent?: boolean; error?: string }>({});
  const btn = useRef<HTMLButtonElement>(null), go = useRef<HTMLButtonElement>(null);
  useEscape(() => { setAsk(false); btn.current?.focus(); }, ask);
  useEffect(() => { if (ask) go.current?.focus(); }, [ask]);
  useEffect(() => { setAsk(false); setSt({}); }, [session.id]);
  const kind = session.stopId ? session.stopKind ?? session.kind : session.kind; // a copy at work is what Stop stops
  if (session.status === 'ended' || !session.pid || !['interactive', 'bg'].includes(kind ?? '')) return null;
  const send = () => {
    setSt({ busy: true });
    let p: Promise<unknown>; try { p = Promise.resolve(stop(session.stopId ?? session.id)); } catch (e) { p = Promise.reject(e); }
    void p.then(() => { setAsk(false); setSt({ sent: true }); }, (e: unknown) => setSt({ error: e instanceof Error ? e.message : 'could not stop it' }));
  };
  if (st.sent) return <span className="stopst sub" role="status">Stopping…</span>;
  return <span className="stopwrap">
    <button ref={btn} type="button" className="btn dstop" aria-expanded={ask} title="Stop this session (like Ctrl+C in its terminal)" onClick={() => setAsk(a => !a)}><i aria-hidden="true" />Stop session</button>
    {ask && <div className="stopconf" role="alertdialog" aria-label={`Stop ${session.name}?`}>
      <b>Stop {session.name}?</b>
      <p>Closes this Claude Code session, like Ctrl+C in its {kind === 'bg' ? 'background process' : 'terminal'}. Use it when Claude went the wrong way, is using up your limits, or the session was left open. The conversation is kept: continue it later from Chats.</p>
      <div className="stopbtns"><button ref={go} type="button" className="btn pri danger" disabled={st.busy} onClick={send}>Stop it</button>
        <button type="button" className="btn" onClick={() => { setAsk(false); btn.current?.focus(); }}>Cancel</button></div>
      {st.error && <small className="warnc" role="alert">{st.error}</small>}
    </div>}
  </span>;
}

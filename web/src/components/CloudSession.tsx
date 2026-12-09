import { useState } from 'react';
import type { CloudSession as C } from '@av/shared';
import { agoShort } from '../format';
import { CopyButton } from './CopyButton';
import { QrCode, remoteLinkOk } from './RemoteControl';

/** `cd <folder> && claude --teleport <id>`: pulls the cloud session into a terminal (interactive only, so copied, not run) */
export function teleportCmd(s: Pick<C, 'id' | 'cwd'>): string {
  const q = /^[\w/.~-]+$/.test(s.cwd) ? s.cwd : `'${s.cwd.replace(/'/g, `'\\''`)}'`;
  return `cd ${q} && claude --teleport ${s.id}`;
}
const tilde = (p: string) => p.replace(/^\/(Users|home)\/[^/]+/, '~');

/** A cloud session started here (claude --cloud): its conversation is only at its link (claude.ai/code, the Claude app), so
 *  this shows the link with a QR code, takes follow-ups and hands out the teleport command. */
export function CloudSession({ session: s, send, remove }: {
  session: C;
  send: (id: string, message: string) => Promise<unknown>;
  remove: (id: string) => Promise<unknown>;
}) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [sure, setSure] = useState(false);
  const linkOk = remoteLinkOk(s.url);
  const go = async () => {
    if (!text.trim() || busy) return;
    setBusy(true); setErr(null); setSent(false);
    try { await send(s.id, text); setText(''); setSent(true); }
    catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };
  const cmd = teleportCmd(s);
  return (
    <section className="cloud" aria-labelledby="cloud-h">
      <header className="cloud-h">
        <span className="cloud-tag">Cloud</span>
        <h2 id="cloud-h">{s.title}</h2>
        <p className="cloud-sub"><span className="mono" title={s.cwd}>{tilde(s.cwd)}</span> · started {agoShort(Math.max(0, Date.now() - s.createdAt))} ago{s.lastMessageAt ? ` · last follow-up ${agoShort(Math.max(0, Date.now() - s.lastMessageAt))} ago` : ''}</p>
      </header>
      <div className="cloud-body">
        <p className="cloud-note">This session runs in Anthropic’s cloud, not on this computer: its conversation, its questions and its changes are at its link — claude.ai/code or the Claude app. Here you can send it follow-ups.</p>
        {linkOk && <div className="cloud-link">
          <QrCode text={s.url} label={`QR code for ${s.title}`} />
          <div className="cloud-lk">
            <a className="btn pri" href={s.url} target="_blank" rel="noopener noreferrer">Open at claude.ai ↗</a>
            <div className="cloud-url"><code className="mono">{s.url}</code><CopyButton text={s.url} label="Copy link" /></div>
            <small>Scan it with your phone to follow it there.</small>
          </div>
        </div>}
        <div className="cloud-sec">
          <h3>Send a follow-up</h3>
          <textarea className="ns-msg" rows={3} aria-label="Follow-up message" value={text} placeholder="Your next message — it waits in the session’s queue. Enter sends · Shift+Enter new line"
            onChange={e => { setText(e.target.value); setSent(false); }}
            onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void go(); } }} />
          <div className="cloud-row">
            <button type="button" className="btn pri" disabled={!text.trim() || busy} onClick={() => void go()}>{busy ? 'Sending…' : 'Send'}</button>
            {sent && <span role="status" className="cloud-ok">Sent — Claude’s reply is at the link.</span>}
          </div>
          {err && <p className="ns-err" role="alert">{err}</p>}
        </div>
        <div className="cloud-sec">
          <h3>Continue it in a terminal</h3>
          <p>Teleport pulls the conversation into Claude Code on this computer: run it in a clean checkout of the same repository; its branch must be pushed.</p>
          <div className="ns-tcmd"><code className="mono">{cmd}</code><CopyButton text={cmd} label="Copy teleport command" /></div>
        </div>
        <div className="cloud-sec cloud-rm">
          {sure
            ? <><p>Remove it from this list? The session itself stays at claude.ai/code (delete it there if you want it gone).</p>
              <button type="button" className="btn danger" onClick={() => void remove(s.id)}>Yes, remove</button>
              <button type="button" className="btn" onClick={() => setSure(false)}>Cancel</button></>
            : <button type="button" className="btn" onClick={() => setSure(true)}>Remove from list…</button>}
        </div>
      </div>
    </section>
  );
}

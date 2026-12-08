import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import type { ChatEffort } from '@av/shared';
import { useEscape } from '../escStack';
import { bridgeCmd } from '../installCmd';
import { forkCommand } from '../resume';
import { CopyButton } from './CopyButton';
import { EFFORTS, fromSession, type ChatMode, type ChatStatus } from './ChatBox';

/** what the server answers: the new session, or (it cannot run it as a background session) what to run in a terminal */
export type ForkResult = { sessionId: string } | { error: string; terminal: { resume: string; cwd: string } };
export interface ForkSessionProps {
  session: { id: string; name: string; cwd: string; model?: string; permissionMode?: string };
  models: { id: string; label: string }[];
  status: ChatStatus | null;
  fork: (id: string, b: { message: string; model: string; mode: ChatMode; effort?: ChatEffort; name?: string }) => Promise<ForkResult>;
  /** the fork exists: open it */
  onStarted: (sessionId: string, cwd: string) => void;
  onClose: () => void;
}

/** Fork (Claude Code's /fork, /branch): a new session that starts from this conversation — its whole history so far — and
 *  goes its own way; the original stays as it is. Runs as a Claude Code background session, so Claude Code lists it too. */
export function ForkSession({ session, models, status, fork, onStarted, onClose }: ForkSessionProps) {
  const id = useId();
  const ref = useRef<HTMLDivElement>(null);
  useEscape(onClose);
  const opts = [...new Map([...(session.model ? [{ id: session.model, label: models.find(m => m.id === session.model)?.label ?? session.model }] : []), ...models].map(m => [m.id, m])).values()];
  const [name, setName] = useState(`${session.name} (fork)`.slice(0, 80));
  const [text, setText] = useState('');
  const [model, setModel] = useState(opts[0]?.id ?? '');
  const [mode, setMode] = useState<ChatMode>(fromSession(session.permissionMode));
  const [effort, setEffort] = useState<ChatEffort | ''>('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<null | { text: string; cmd?: string }>(null);
  useEffect(() => { if (!model && opts[0]) setModel(opts[0].id); }, [opts, model]);
  useEffect(() => { ref.current?.querySelector('textarea')?.focus(); }, []);
  const off = !!status && !status.available;
  const ready = !off && !busy && !!text.trim() && !!model;
  const go = async () => {
    if (!ready) return;
    setBusy(true); setErr(null);
    try {
      const n = name.trim();
      const r = await fork(session.id, { message: text.trim(), model, mode, ...(effort ? { effort } : {}), ...(n ? { name: n } : {}) });
      if ('sessionId' in r) { onStarted(r.sessionId, session.cwd); return; }
      setErr({ text: r.error, cmd: forkCommand(r.terminal.cwd, r.terminal.resume) });
    } catch (e) { setErr({ text: String((e as Error).message || e) }); }
    setBusy(false);
  };
  const trap = (e: KeyboardEvent) => {
    if (e.key !== 'Tab' || !ref.current) return;
    const f = [...ref.current.querySelectorAll<HTMLElement>('input,select,textarea,button')].filter(x => !(x as HTMLButtonElement).disabled);
    if (!f.length) return;
    const i = f.indexOf(document.activeElement as HTMLElement);
    const next = e.shiftKey ? (i <= 0 ? f[f.length - 1] : null) : (i === f.length - 1 ? f[0] : null);
    if (next) { e.preventDefault(); next.focus(); }
  };
  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="modal ns fork" role="dialog" aria-modal="true" aria-labelledby={`${id}-h`} tabIndex={-1} ref={ref} onKeyDown={trap} onClick={e => e.stopPropagation()}>
        <h2 id={`${id}-h`}>Fork session</h2>
        <p className="fork-what">⑂ A new session that starts from the whole conversation so far and goes its own way, as Claude Code’s <code>/fork</code> makes it. <b>{session.name}</b> stays as it is.</p>
        {off && <div className="ns-off" role="note"><b>Start the chat helper first.</b> It runs Claude Code on this computer (localhost only): <code className="mono">{bridgeCmd()}</code></div>}
        <div className="ns-box">
          <input className="ns-name" aria-label="Name of the fork" placeholder="Name (optional) — otherwise Claude names it" maxLength={80} value={name}
            onChange={e => setName(e.target.value.replace(/[\x00-\x1f\x7f]/g, ''))} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); ref.current?.querySelector('textarea')?.focus(); } }} />
          <label className="ns-cap" htmlFor={`${id}-msg`}>What should the fork do?</label>
          <textarea id={`${id}-msg`} className="ns-msg" rows={4} value={text} placeholder="Its first message — e.g. “Try the other approach instead”. Enter forks · Shift+Enter new line"
            onChange={e => setText(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void go(); } }} />
          <div className="ns-bar">
            <select className="ns-chip" aria-label="Model" title="Model" value={model} onChange={e => setModel(e.target.value)}>{opts.map(m => <option key={m.id} value={m.id}>{m.label}</option>)}</select>
            <select className="ns-chip" aria-label="Permissions" title="Permissions: what Claude may do without asking" value={mode} onChange={e => setMode(e.target.value as ChatMode)}>
              <option value="ask">Ask me</option><option value="edits">Allow edits</option><option value="auto">Auto mode</option><option value="plan">Plan only</option>
            </select>
            <select className="ns-chip" aria-label="Effort" title="How hard Claude thinks before it answers (claude --effort)" value={effort} onChange={e => setEffort(e.target.value as ChatEffort | '')}>
              {EFFORTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </div>
        </div>
        {err && <div className="ns-err fork-err" role="alert"><p>{err.text}</p>
          {err.cmd && <div className="ns-tcmd"><span>Fork it in a terminal instead:</span><code className="mono">{err.cmd}</code><CopyButton text={err.cmd} label="Copy fork command" /></div>}</div>}
        <div className="modal-f">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="button" className="btn pri" disabled={!ready} onClick={() => void go()}>{busy ? 'Forking…' : 'Fork'} <kbd>↩</kbd></button>
        </div>
      </div>
    </div>
  );
}

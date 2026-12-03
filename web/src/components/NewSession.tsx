import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import type { LiveSession } from '@av/shared';
import { useEscape } from '../escStack';
import type { ChatMode, ChatStatus } from './ChatBox';

export interface Folder { cwd: string; name: string; lastUsed: number; sessions: number }
export interface NewSessionProps {
  folders: () => Promise<Folder[]>;
  recipes: () => Promise<{ title: string; text: string }[]>;
  models: { id: string; label: string }[];
  /** the model used most lately (preselected) */
  defaultModel?: string;
  status: ChatStatus | null;
  start: (b: { cwd: string; message: string; model: string; mode: ChatMode }) => Promise<{ sessionId: string }>;
  onStarted: (sessionId: string, cwd: string) => void;
  onClose: () => void;
}

/** the bridge's short reasons, said for a person */
const WHY: Record<string, string> = {
  'folder outside your home': 'That folder is outside your home folder. Pick a project inside it.',
  'not a project folder': 'That is Claude Code’s or the dashboard’s own folder. Pick a project folder.',
  'not a folder': 'That path is a file, not a folder.',
  'session folder no longer exists': 'There is no folder at that path.',
  'chat helper is not running': 'The chat helper is not running. Start it with sh helper/bridge.sh',
};

const lastPart = (p: string) => p.split('/').filter(Boolean).pop() ?? p;

/** Start a Claude Code session on this computer (through the chat helper) in a folder of yours, then work with it in its Chat. */
export function NewSession({ folders, recipes, models, defaultModel, status, start, onStarted, onClose }: NewSessionProps) {
  useEscape(onClose);
  const listId = useId();
  const ref = useRef<HTMLDivElement>(null);
  const [known, setKnown] = useState<Folder[]>([]);
  const [cwd, setCwd] = useState('');
  const [text, setText] = useState('');
  const [model, setModel] = useState(defaultModel ?? models[0]?.id ?? '');
  const [mode, setMode] = useState<ChatMode>('ask');
  const [ideas, setIdeas] = useState<{ title: string; text: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const touched = useRef(false);

  useEffect(() => {
    let live = true;
    void folders().then(f => { if (!live) return; setKnown(f); if (!touched.current && f[0]) setCwd(f[0].cwd); }).catch(() => {});
    void recipes().then(r => live && setIdeas(r.slice(0, 4))).catch(() => {});
    return () => { live = false; };
  }, [folders, recipes]);
  useEffect(() => { if (!model && (defaultModel || models[0])) setModel(defaultModel ?? models[0]!.id); }, [models, defaultModel, model]);
  // focus moves in on open and back to the opener on close
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    ref.current?.querySelector<HTMLElement>('textarea')?.focus();
    return () => { if (prev?.isConnected) prev.focus?.(); };
  }, []);
  const trap = (e: KeyboardEvent) => {
    if (e.key !== 'Tab' || !ref.current) return;
    const f = [...ref.current.querySelectorAll<HTMLElement>('input,select,textarea,button')].filter(x => !(x as HTMLButtonElement).disabled);
    if (!f.length) return;
    const i = f.indexOf(document.activeElement as HTMLElement);
    const next = e.shiftKey ? (i <= 0 ? f[f.length - 1] : null) : (i === f.length - 1 ? f[0] : null);
    if (next) { e.preventDefault(); next.focus(); }
  };

  const off = !!status && !status.available;
  const ready = !off && !busy && cwd.trim().startsWith('/') && !!text.trim();
  const go = async () => {
    if (!ready) return;
    setBusy(true); setErr(null);
    try {
      const folder = cwd.trim().replace(/\/+$/, '') || '/';
      const r = await start({ cwd: folder, message: text, model, mode });
      onStarted(r.sessionId, folder);
    } catch (e) { const m = e instanceof Error ? e.message : String(e); setErr(WHY[m] ?? m); setBusy(false); }
  };

  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="modal ns" role="dialog" aria-modal="true" aria-labelledby="ns-h" tabIndex={-1} ref={ref} onKeyDown={trap} onClick={e => e.stopPropagation()}>
        <h3 id="ns-h">New session</h3>
        <p className="sub">Claude Code starts on this computer in the folder you pick. You follow it here, in its Chat.</p>
        {off && <div className="chat-off"><b>Chat helper is not running.</b> Start it once on this computer (localhost only, uses your own <code>claude</code>):
          <code className="cmd">sh helper/bridge.sh</code></div>}
        <label className="ns-f"><span>Folder</span>
          <input className="ns-in mono" list={listId} value={cwd} spellCheck={false} autoComplete="off" placeholder="/Users/you/project"
            onChange={e => { touched.current = true; setCwd(e.target.value); }} />
        </label>
        {/* outside the label: its options' text would become part of the field's name */}
        <datalist id={listId}>{known.map(f => <option key={f.cwd} value={f.cwd}>{`${f.name} · ${f.sessions} session${f.sessions === 1 ? '' : 's'}`}</option>)}</datalist>
        <label className="ns-f"><span>What should Claude do?</span>
          <textarea className="ns-msg" rows={5} value={text} placeholder="Describe the task. Ctrl+Enter starts."
            onChange={e => setText(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void go(); } }} />
        </label>
        {ideas.length > 0 && <div className="ns-ideas" aria-label="Start from a recipe" role="group">
          {ideas.map(r => <button type="button" key={r.title} className="ns-idea" title={r.text} onClick={() => setText(r.text)}>{r.title}</button>)}
        </div>}
        <div className="ns-row">
          <label className="ns-f ns-s"><span>Model</span>
            <select value={model} onChange={e => setModel(e.target.value)}>{models.map(m => <option key={m.id} value={m.id}>{m.label}</option>)}</select>
          </label>
          <label className="ns-f ns-s"><span>Permissions</span>
            <select value={mode} onChange={e => setMode(e.target.value as ChatMode)} title="Same rules as the terminal. Ask me: approve each action here. Allow edits: file edits run without asking. Auto mode: Claude decides what is safe. Plan only: no changes.">
              <option value="ask">Ask me</option><option value="edits">Allow edits</option><option value="auto">Auto mode</option><option value="plan">Plan only</option>
            </select>
          </label>
        </div>
        {err && <p className="ns-err" role="alert">{err}</p>}
        <div className="modal-f">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="button" className="btn pri" disabled={!ready} onClick={() => void go()}>{busy ? 'Starting…' : 'Start'} <kbd>Ctrl ↩</kbd></button>
        </div>
      </div>
    </div>
  );
}

/** A session just started from the dashboard: "Starting…" until its card exists (then it opens), or why Claude stopped. */
export function PendingStart({ id, cwd, sessions, attach, onReady, onDismiss }: {
  id: string; cwd: string; sessions: LiveSession[];
  attach: (id: string) => Promise<ReadableStream<Uint8Array> | null>;
  onReady: (id: string) => void; onDismiss: () => void;
}) {
  const [err, setErr] = useState<string | null>(null);
  const here = sessions.some(s => s.id === id);
  useEffect(() => { if (here) onReady(id); }, [here, id, onReady]);
  // follow the run: a bridge error (bad model, claude missing…) before the transcript exists is the only way to learn why
  useEffect(() => {
    let live = true;
    void (async () => {
      const s = await attach(id).catch(() => null);
      if (!s) return;
      const rd = s.getReader(), dec = new TextDecoder();
      let buf = '';
      for (;;) {
        const { value, done } = await rd.read().catch(() => ({ value: undefined, done: true as const }));
        if (done || !live) break;
        buf += dec.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, i); buf = buf.slice(i + 1);
          let o: { type?: string; stderr?: string; code?: number } | null = null;
          try { o = JSON.parse(line); } catch { /* not JSON */ }
          if (o?.type === 'bridge_error' && live) setErr((o.stderr ?? '').trim().split('\n').slice(-3).join('\n') || `claude exited with code ${o.code}`);
        }
      }
    })();
    return () => { live = false; };
  }, [id, attach]);
  if (here) return null;
  return err
    ? <div className="banner err ns-pend" role="alert"><span>Claude stopped before it started in {lastPart(cwd)}: <code>{err}</code></span><button className="btn" onClick={onDismiss}>Dismiss</button></div>
    : <div className="banner ns-pend" role="status"><span className="ns-spin" aria-hidden="true" />Starting Claude in {lastPart(cwd)}…</div>;
}

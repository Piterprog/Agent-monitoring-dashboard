import { useEffect, useState } from 'react';
import type { LiveSession } from '@av/shared';
import { CopyButton } from './CopyButton';
import { api } from '../api';
import { useChatStatus } from './SessionChat';

/** a < b for N.N.N versions */
export function versionLess(a: string, b: string): boolean {
  const x = a.split('.').map(Number), y = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) < (y[i] ?? 0);
  return false;
}
/** open sessions whose process runs a Claude Code older than the installed one (they pick it up only once restarted) */
export function olderSessions(sessions: LiveSession[], installed: string | null): LiveSession[] {
  if (!installed) return [];
  return sessions.filter(s => s.status !== 'ended' && !!s.ccVersion && versionLess(s.ccVersion, installed));
}

/** the side panel's note for a session on an older Claude Code (null when current, closed or unknown) */
export function olderNote(s: LiveSession, installed: string | null): { text: string; tip: string } | null {
  if (!olderSessions([s], installed).length) return null;
  return { text: `Claude Code ${s.ccVersion}`, tip: `This session runs Claude Code ${s.ccVersion}; ${installed} is installed. It uses the new version once restarted (Settings → About lists it, and restarts a background session in the same conversation).` };
}
let installedAsk: { at: number; p: Promise<string | null> } | null = null;
/** the installed Claude Code (as the server knows it), asked at most every 10 minutes for every panel together */
export function useInstalledClaudeCode(on = true): string | null {
  const [v, setV] = useState<string | null>(null);
  useEffect(() => {
    if (!on) return;
    if (!installedAsk || Date.now() - installedAsk.at > 600_000) installedAsk = { at: Date.now(), p: (api.claudeCodeNews?.() ?? Promise.resolve(null)).then(n => n?.installed ?? null).catch(() => null) };
    let live = true; void installedAsk.p.then(x => { if (live) setV(x); }); return () => { live = false; };
  }, [on]);
  return v;
}

export interface ClaudeCodeOps {
  /** `claude --version` through the chat helper */
  version: () => Promise<string>;
  /** `claude update` through the chat helper */
  update: () => Promise<{ ok: boolean; output: string; version?: string }>;
  /** `claude respawn` for an idle background session */
  respawn: (sessionId: string) => Promise<void>;
}
/** the real calls (one object, so effects keyed on it run once) */
export const helperOps: ClaudeCodeOps = { version: api.claudeVersion, update: api.claudeUpdate, respawn: api.respawnSession };
type Result = { ok: boolean; output: string; version?: string } | { error: string };

function OldSession({ s, installed, helper, respawn }: { s: LiveSession; installed: string; helper: boolean; respawn: (id: string) => Promise<void> }) {
  const [ask, setAsk] = useState(false);
  const [state, setState] = useState<'idle' | 'busy' | 'done' | { error: string }>('idle');
  const pid = s.stopId ?? s.id, bg = (s.stopKind ?? s.kind) === 'bg';
  const go = async () => {
    setState('busy');
    try { await respawn(pid); setState('done'); } catch (e) { setState({ error: e instanceof Error ? e.message : 'could not restart it' }); }
  };
  return (
    <li className="ccu-sess">
      <span className="ccu-name">{s.name}</span> <span className="ccu-v">{s.ccVersion}</span>
      {!bg ? <span className="ccu-how">In its terminal: <code>/exit</code>, then <code>{`claude --resume ${pid}`}</code><CopyButton text={`claude --resume ${pid}`} label="Copy resume command" /></span>
        : s.status !== 'idle' ? <span className="ccu-how">working — restart it when it is free</span>
        : !helper ? <span className="ccu-how"><code>{`claude respawn ${pid.slice(0, 8)}`}</code><CopyButton text={`claude respawn ${pid.slice(0, 8)}`} label="Copy restart command" /></span>
        : state === 'done' || state === 'busy' ? <span className="ccu-how" role="status">Restarting…</span>
        : ask ? <span className="ccu-ask">Restart it on {installed}? It continues the same conversation in a new process.
            <button type="button" className="btn pri tiny" onClick={() => void go()}>Restart now</button><button type="button" className="btn tiny" onClick={() => setAsk(false)}>Cancel</button></span>
        : <button type="button" className="btn tiny" onClick={() => setAsk(true)}>Restart</button>}
      {typeof state === 'object' && <small className="warnc" role="alert">{state.error}</small>}
    </li>
  );
}

/** Update Claude Code from the dashboard (Settings → About, Tips → What's new): the installed and newest version,
 *  Update (Claude Code's own `claude update` through the chat helper) and the open sessions still on an older version. */
export function ClaudeCodeUpdate({ installed: guess, latest, sessions, status, ops = helperOps, quiet = false }: { installed: string | null; latest: string | null; sessions: LiveSession[]; status: { available?: boolean; outdated?: boolean } | null; ops?: ClaudeCodeOps; /** nothing when up to date and every session is current (Tips: its heading already says so) */ quiet?: boolean }) {
  const helper = !!status?.available && !status.outdated;
  const [installed, setInstalled] = useState(guess);
  const [running, setRunning] = useState(false);
  const [res, setRes] = useState<Result | null>(null);
  useEffect(() => { setInstalled(v => v ?? guess); }, [guess]);
  // the helper knows what is installed now (a transcript shows only what last ran)
  useEffect(() => { if (!helper) return; let on = true; ops.version().then(v => { if (on) setInstalled(v); }).catch(() => {}); return () => { on = false; }; }, [helper, ops]);
  const behind = !!(installed && latest && versionLess(installed, latest));
  const old = olderSessions(sessions, installed);
  if (quiet && !behind && !old.length && !res && !running) return null;
  const run = async () => {
    setRunning(true); setRes(null);
    try { const r = await ops.update(); setRes(r); if (r.version) setInstalled(r.version); }
    catch (e) { setRes({ error: e instanceof Error ? e.message : 'the chat helper did not answer' }); }
    finally { setRunning(false); }
  };
  return (
    <div className="ccu">
      {!quiet && <div className="ccu-head"><b>Claude Code {installed ?? ''}</b>
        {latest && <span className="sub">{behind ? <> · <b>{latest} is out</b></> : installed ? ' · up to date' : ''}</span>}</div>}
      {(!quiet || behind || running || res) && (helper
        ? <div className="ccu-act"><button type="button" className={`btn${behind ? ' pri' : ''}`} disabled={running} onClick={() => void run()}>{running ? 'Updating…' : 'Update Claude Code'}</button>
            {running && <span className="sub">Claude Code checks and installs the newest version — this can take a minute</span>}</div>
        : <div className="cmdrow"><code className="cmd">claude update</code><CopyButton text="claude update" label="Copy command" /></div>)}
      {res && ('error' in res
        ? <small className="warnc" role="alert">{res.error}</small>
        : <>{res.ok ? <small className="upd-ok" role="status">✓ {res.version ? `Claude Code ${res.version} is installed` : 'Done'}{old.length ? ' — restart the sessions below to use it' : ' — new sessions use it'}</small>
              : <small className="warnc" role="alert">The update did not finish — Claude Code said:</small>}
            {!!res.output && <pre className="ccu-out">{res.output}</pre>}</>)}
      {!!old.length && installed && <div className="ccu-old">
        <small>{old.length} open session{old.length === 1 ? '' : 's'} still run{old.length === 1 ? 's' : ''} an older version — {old.length === 1 ? 'it uses' : 'they use'} {installed} once restarted:</small>
        <ul>{old.map(s => <OldSession key={s.id} s={s} installed={installed} helper={helper} respawn={ops.respawn} />)}</ul></div>}
    </div>
  );
}

/** the same, with the chat helper's status polled while it is shown */
export function ClaudeCodeUpdateLive(p: Omit<Parameters<typeof ClaudeCodeUpdate>[0], 'status'>) {
  return <ClaudeCodeUpdate {...p} status={useChatStatus(true)} />;
}

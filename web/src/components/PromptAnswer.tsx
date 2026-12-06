import { useEffect, useState, useSyncExternalStore, type MouseEvent } from 'react';
import type { LiveSession } from '@av/shared';
import { api } from '../api';
import '../styles/promptanswer.css';

type Answer = (sessionId: string, id: string, allow: boolean) => Promise<unknown>;

/** a new prompt's buttons wake up after this long: a click meant for the row that was there cannot answer the one that took its place */
export const ARM_MS = 700;

/* one chat-helper check for every PromptAnswer on screen (not one per card): answerable only while the helper runs, is current and has it on */
let ready = false, subs = 0, timer: ReturnType<typeof setInterval> | undefined;
const listeners = new Set<() => void>();
const check = () => void api.chatStatus().then(s => s.available && !s.outdated && s.approvals === true, () => false)
  .then(v => { if (v !== ready) { ready = v; listeners.forEach(l => l()); } });
function subscribe(l: () => void) {
  listeners.add(l);
  if (subs++ === 0) { check(); timer = setInterval(check, 10_000); }
  return () => { listeners.delete(l); if (--subs === 0) { clearInterval(timer); timer = undefined; } };
}
const useAnswerReady = () => useSyncExternalStore(subscribe, () => ready);
/** tests: set the shared state */
export const _setReady = (v: boolean) => { ready = v; listeners.forEach(l => l()); };

/**
 * Allow / Deny for a terminal session's permission prompt, from the dashboard. Shown only while the local hook holds that one
 * prompt for us (`permissionAsk.id`, until `until`) and the chat helper can pass the answer on; the terminal shows the same prompt,
 * and whichever answers first wins. The whole action is shown above the buttons: you answer what you can read.
 * One answer for one prompt: never "always allow", never a mode.
 */
export function PromptAnswer({ session, now, answer = api.answerPrompt, compact = false, ready: forced }: { session: LiveSession; now: number; answer?: Answer; compact?: boolean; ready?: boolean }) {
  const ask = session.permissionAsk;
  const shared = useAnswerReady();
  const ok = forced ?? shared;
  const [state, setState] = useState<{ id: string; sent?: 'allow' | 'deny'; busy?: boolean; error?: string } | null>(null);
  const [armed, setArmed] = useState<string | null>(null);
  useEffect(() => {
    setState(null); setArmed(null);
    if (!ask?.id) return;
    const id = ask.id, t = setTimeout(() => setArmed(id), ARM_MS);
    return () => clearTimeout(t);
  }, [ask?.id]);
  if (!ok || !ask?.id || !ask.until) return null;
  const mine = state?.id === ask.id ? state : null;
  if (!mine?.sent && ask.until <= now) return null;
  const go = (allow: boolean) => (e: MouseEvent) => {
    e.stopPropagation();
    const id = ask.id!;
    setState({ id, busy: true });
    let p: Promise<unknown>; try { p = Promise.resolve(answer(session.id, id, allow)); } catch (err) { p = Promise.reject(err); }
    void p
      .then(() => setState({ id, sent: allow ? 'allow' : 'deny' }), (err: unknown) => setState({ id, error: err instanceof Error ? err.message : 'could not send the answer' }));
  };
  const what = `${ask.tool}${ask.target ? `: ${ask.target}` : ''}`;
  if (mine?.sent) return <div className={`pa${compact ? ' compact' : ''}`} role="status" onClick={e => e.stopPropagation()}>{mine.sent === 'allow' ? '✓ Allowed — Claude goes on' : '✕ Denied — Claude is told'}</div>;
  const off = mine?.busy || armed !== ask.id;
  return (
    <div className={`pa${compact ? ' compact' : ''}`} role="group" aria-label="Answer the permission prompt" onClick={e => e.stopPropagation()}>
      <code className="pa-what" title={what}>{what}</code>
      <button type="button" className="btn tiny pa-allow" disabled={off} onClick={go(true)} title={`Allow once: ${what}`}>Allow</button>
      <button type="button" className="btn tiny pa-deny" disabled={off} onClick={go(false)} title={`Deny: ${what}`}>Deny</button>
      {!compact && <small className="pa-hint">or in the terminal — the first answer counts</small>}
      {mine?.error && <small className="pa-err" role="alert">{mine.error}</small>}
    </div>
  );
}

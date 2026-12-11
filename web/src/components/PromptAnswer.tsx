import { useEffect, useState, type MouseEvent } from 'react';
import type { LiveSession } from '@av/shared';
import { api } from '../api';
import { useChatStatus } from './SessionChat';
import { QuestionAsk } from './ChatBox';
import '../styles/promptanswer.css';

type Answer = (sessionId: string, id: string, allow: boolean, answers?: string[]) => Promise<unknown>;

/** a new prompt's buttons wake up after this long: a click meant for the row that was there cannot answer the one that took its place */
export const ARM_MS = 700;

/**
 * Allow / Deny for a terminal session's permission prompt, from the dashboard. Shown only while the local hook holds that one
 * prompt for us (`permissionAsk.id`, until `until`) and the chat helper can pass the answer on; the terminal shows the same prompt,
 * and whichever answers first wins. The whole action is shown above the buttons: you answer what you can read.
 * One answer for one prompt: never "always allow", never a mode.
 */
/** the chat helper can pass this answer on: running with answering on. An older helper still answers Allow / Deny (it has
 *  since 0.9); only a question's picks need a current one */
export function helperCanAnswer(st: { available?: boolean; outdated?: boolean; approvals?: boolean } | null | undefined, question: boolean): boolean {
  return !!st && !!st.available && st.approvals === true && (!question || !st.outdated);
}
export function PromptAnswer({ session, now, answer = api.answerPrompt, compact = false, ready: forced, hideWhat = false }: { session: LiveSession; now: number; answer?: Answer; compact?: boolean; ready?: boolean; hideWhat?: boolean }) {
  const ask = session.permissionAsk;
  // answerable only while the chat helper runs, is current and has it on (the tab's one shared status poll)
  const st = useChatStatus(forced === undefined);
  const ok = forced ?? helperCanAnswer(st, !!ask?.questions);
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
  const send = (allow: boolean, picks?: string[]) => {
    const id = ask.id!;
    setState({ id, busy: true });
    const to = session.permissionAsk?.sessionId ?? session.id; // a chat copy of this card asks: answered there
    let p: Promise<unknown>; try { p = Promise.resolve(picks ? answer(to, id, allow, picks) : answer(to, id, allow)); } catch (err) { p = Promise.reject(err); }
    void p
      .then(() => setState({ id, sent: allow ? 'allow' : 'deny' }), (err: unknown) => setState({ id, error: err instanceof Error ? err.message : 'could not send the answer' }));
  };
  const go = (allow: boolean) => (e: MouseEvent) => { e.stopPropagation(); send(allow); };
  const off = mine?.busy || armed !== ask.id;
  // Claude asks you something (AskUserQuestion): the same form as in a chat; the picks go back in question order
  if (ask.questions) {
    const qs = ask.questions;
    if (compact) return mine?.sent ? null : <div className="pa compact" onClick={e => e.stopPropagation()}><span className="sub">Claude asks you — open it to answer</span></div>;
    return <div className="pa pa-q" onClick={e => e.stopPropagation()}>
      <QuestionAsk key={ask.id} questions={qs} state={mine?.sent === 'allow' ? 'allowed' : mine?.sent === 'deny' ? 'denied' : 'pending'} wait={off}
        onAnswer={a => send(!!a, a ? qs.map(q => a[q.question] ?? '') : undefined)} />
      {!mine?.sent && <small className="pa-hint">or in the terminal — the first answer counts</small>}
      {mine?.error && <small className="pa-err" role="alert">{mine.error}</small>}
    </div>;
  }
  const what = `${ask.tool}${ask.target ? `: ${ask.target}` : ''}`;
  if (mine?.sent) return <div className={`pa${compact ? ' compact' : ''}`} role="status" onClick={e => e.stopPropagation()}>{mine.sent === 'allow' ? '✓ Allowed — Claude goes on' : '✕ Denied — Claude is told'}</div>;
  return (
    <div className={`pa${compact ? ' compact' : ''}`} role="group" aria-label="Answer the permission prompt" onClick={e => e.stopPropagation()}>
      {hideWhat ? null : <code className="pa-what" title={what}>{what}</code>}
      <button type="button" className="btn tiny pa-allow" disabled={off} onClick={go(true)} title={`Allow once: ${what}`}>Allow</button>
      <button type="button" className="btn tiny pa-deny" disabled={off} onClick={go(false)} title={`Deny: ${what}`}>Deny</button>
      {!compact && <small className="pa-hint">or in the terminal — the first answer counts</small>}
      {mine?.error && <small className="pa-err" role="alert">{mine.error}</small>}
    </div>
  );
}

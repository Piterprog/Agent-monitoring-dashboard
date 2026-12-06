import { useEffect, useState, type MouseEvent } from 'react';
import type { LiveSession } from '@av/shared';
import { api } from '../api';
import '../styles/promptanswer.css';

type Answer = (sessionId: string, id: string, allow: boolean) => Promise<unknown>;

/**
 * Allow / Deny for a terminal session's permission prompt, from the dashboard. Shown only while the local hook holds that one
 * prompt for us (`permissionAsk.id`, until `until`); the terminal shows the same prompt, and whichever answers first wins.
 * One answer for one prompt: never "always allow", never a mode.
 */
export function PromptAnswer({ session, now, answer = api.answerPrompt, compact = false }: { session: LiveSession; now: number; answer?: Answer; compact?: boolean }) {
  const ask = session.permissionAsk;
  const [state, setState] = useState<{ id: string; sent?: 'allow' | 'deny'; busy?: boolean; error?: string } | null>(null);
  useEffect(() => { setState(null); }, [ask?.id]);
  if (!ask?.id || !ask.until) return null;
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
  return (
    <div className={`pa${compact ? ' compact' : ''}`} role="group" aria-label="Answer the permission prompt" onClick={e => e.stopPropagation()}>
      <button type="button" className="btn tiny pa-allow" disabled={mine?.busy} onClick={go(true)} title={`Allow once: ${what}`}>Allow</button>
      <button type="button" className="btn tiny pa-deny" disabled={mine?.busy} onClick={go(false)} title={`Deny: ${what}`}>Deny</button>
      {!compact && <small className="pa-hint">or in the terminal — the first answer counts</small>}
      {mine?.error && <small className="pa-err" role="alert">{mine.error}</small>}
    </div>
  );
}

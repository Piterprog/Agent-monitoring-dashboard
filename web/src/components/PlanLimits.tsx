import { useState } from 'react';
import type { Limits, LimitWarning } from '@av/shared';
import { CopyButton } from './CopyButton';
import { LimitsBar, limitRows, limitsAge } from './LimitsBar';
import { useInstallCmd } from '../installCmd';
import { dismiss, isDismissed, warningText } from '../limitAlerts';
import type { PlanDisplay } from '../plan';

export const SESSION_INFO = "“Current session” is Claude Code's 5-hour window for your whole account (all sessions, claude.ai and Desktop), not one chat.";

const SEVERITY: Record<LimitWarning['kind'], number> = { p80: 1, early: 2, p95: 3 };

/** The in-app warning lines: one per window (the most severe), read with the bar above them —
 *  the % is the current reading, and "runs out before the reset" stays only while the current forecast says so, with its time. */
export function limitLines(limits: Limits | null | undefined, now: number): LimitWarning[] {
  const top = new Map<LimitWarning['window'], LimitWarning>();
  for (const w of limits?.warnings ?? []) {
    if (w.resetsAt <= now) continue;
    const cur = limits?.[w.window];
    const same = cur && Math.abs(cur.resetsAt - w.resetsAt) < 5 * 60_000;
    let line: LimitWarning = same ? { ...w, usedPct: Math.max(w.usedPct, cur.usedPct) } : w;
    if (w.kind === 'early') {
      const f = limits?.forecast?.[w.window];
      if (!same || !f || 'insufficient' in f || !f.beforeReset || !f.runsOutAt) continue;
      line = { ...line, runsOutAt: f.runsOutAt };
    }
    const prev = top.get(w.window);
    if (!prev || SEVERITY[line.kind] > SEVERITY[prev.kind]) top.set(w.window, line);
  }
  return [...top.values()];
}

/**
 * Analysis → Plan & limits: the plan, and every limit row as Claude Code's /usage lists them, with the warnings.
 * No forecast on the bars (the pace chart answers that) and never $. An API key has no plan limits: no card.
 */
export function PlanLimitsCard({ limits, plan, onSettings }: { limits: Limits | null | undefined; plan: PlanDisplay; onSettings?: () => void }) {
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const installCmd = useInstallCmd();
  if (plan.perToken) return null;
  const now = Date.now();
  return (
    <div className="card limcard" style={{ gridColumn: 'span 12' }}>
      <h4>Plan &amp; limits <small>shared across Claude Desktop, claude.ai and Claude Code</small></h4>
      {plan.label && <div className="planrow"><span className="pl-n">★ {plan.label}{plan.priceText ? ` · ${plan.priceText}` : ''}</span>{onSettings && <button className="planchg" onClick={onSettings} title="Pick your plan in Settings">Change plan</button>}</div>}
      {limitLines(limits, now).filter(w => !hidden.has(w.key) && !isDismissed(w.key)).map(w => (
        <div key={w.key} className={`limwarn ${w.kind}`} role="status"><span className="limwarn-i" aria-hidden="true">{w.kind === 'p80' ? '◔' : '⚠'}</span><span className="limwarn-t">{warningText(w, now).title}</span>
          <button className="limwarn-x" aria-label="Hide until the reset" title="Hide until the reset" onClick={() => { dismiss(w.key); setHidden(h => new Set(h).add(w.key)); }}>✕</button></div>))}
      {limits?.fiveHour || limits?.sevenDay ? <div className="limrows">
          {limitRows(limits).map(row => <LimitsBar key={row.key} label={row.title} info={row.key === 'fiveHour' ? SESSION_INFO : undefined} window={row.window} lengthMs={row.lengthMs} week={row.week} />)}
          {limits.stale && <div className="sub">{limitsAge(limits.ts)}</div>}</div>
        : <div className="limhint"><div className="sub">Limits come from Claude Code itself (the same numbers as <code>/usage</code>). Run this once in a terminal on this computer:</div>
            <div className="cmdrow"><code className="cmd">{installCmd}</code><CopyButton text={installCmd} label="Copy install command" /></div></div>}
    </div>
  );
}

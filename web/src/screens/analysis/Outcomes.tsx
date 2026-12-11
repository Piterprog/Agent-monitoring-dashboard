import type { FrictionReport, Outcome, OutcomesReport } from '@av/shared';
import { ChartCard, Empty, dur, useTips, pctShare } from './kit';
import { actionLabel } from '../../format';

const KINDS: { k: Outcome; label: string; hint: string }[] = [
  { k: 'pr', label: 'Pull request', hint: 'ran gh pr create' },
  { k: 'commit', label: 'Commit', hint: 'ran git commit' },
  { k: 'edited', label: 'Edited, not committed', hint: 'changed files, no commit in the session' },
  { k: 'explored', label: 'Explored only', hint: 'read and ran things for 10 min or more, changed nothing' },
  { k: 'abandoned', label: 'Short, no changes', hint: 'under 10 min and nothing changed' },
];

/** 7. Where did my sessions get to? One stacked bar, then the counts. */
export function OutcomesCard({ r, busy, onOpenSession }: { r: OutcomesReport | null; busy?: boolean; onOpenSession?: (id: string) => void }) {
  const { box, mark, onKeyDown, layer } = useTips();
  const total = r ? Object.values(r.counts).reduce((a, b) => a + b, 0) : 0;
  const shipped = r ? r.counts.pr + r.counts.commit : 0;
  return (
    <ChartCard id="outcomes" periodBound span={6} busy={busy} question="Where did my sessions get to?"
      how="Each session of the period, by how far it got: a pull request (gh pr create) or a commit (git commit) in its commands, file edits without a commit, reading only, or short with no changes (under 10 minutes and nothing changed).">
      {!r ? <Empty>Loading…</Empty> : !total ? <Empty>No sessions in this period.</Empty> : <>
        {shipped ? <p className="verdict"><b>Shipped {shipped} of {total}</b> <span className="sub">sessions ended in a commit or a pull request</span></p>
          : <p className="verdict"><b>No commits or pull requests seen</b> <span className="sub">in {total} session{total === 1 ? '' : 's'} — commits made outside Claude Code are not counted</span></p>}
        <div ref={box} className="tipbox" onKeyDown={onKeyDown}>
          <div className="obar" role="group" aria-label="Sessions by outcome">
            {KINDS.filter(x => r.counts[x.k]).map(x => <div key={x.k} className={`oseg o-${x.k}`} style={{ flexGrow: r.counts[x.k] }} {...mark({ value: `${r.counts[x.k]} session${r.counts[x.k] === 1 ? '' : 's'}`, label: x.label, extra: [x.hint] })} />)}
          </div>
          {layer}
        </div>
        <ul className="olist">{KINDS.map(x => <li key={x.k}><i className={`osw o-${x.k}`} aria-hidden="true" /><span>{x.label}</span><b className="mono">{r.counts[x.k]}</b></li>)}</ul>
        {r.sessions.some(s => s.outcome === 'pr' || s.outcome === 'commit') && <>
          <h3 className="subq">Shipped</h3>
          <ul className="oships">{r.sessions.filter(s => s.outcome === 'pr' || s.outcome === 'commit').slice(0, 6).map(s => <li key={s.id}>
            {onOpenSession ? <button type="button" className="linkbtn" title={s.name} onClick={() => onOpenSession(s.id)}>{s.name}</button> : <span>{s.name}</span>}
            <span className="sub mono">{s.project ? `${s.project} · ` : ''}{s.prs ? `${s.prs} PR · ` : ''}{s.commits} commit{s.commits === 1 ? '' : 's'} · {dur(s.durationMs)} active</span></li>)}</ul>
        </>}
      </>}
    </ChartCard>
  );
}

/** 8. Where does time go to problems? Failed tool calls by tool, denials and interrupts. */
export function FrictionCard({ r, busy }: { r: FrictionReport | null; busy?: boolean }) {
  const max = Math.max(1, ...(r?.errorsByTool ?? []).map(t => t.errors));
  return (
    <ChartCard id="friction" periodBound span={6} busy={busy} question="Where does time go to problems?"
      how="Tool calls that failed (the command or tool returned an error), by tool, out of all its calls; permissions you denied; and calls you interrupted (Esc), counted apart.">
      {!r ? <Empty>Loading…</Empty> : <>
        <p className="verdict"><b>{r.denied} denied</b> <span className="sub">permission prompts</span> · <b>{r.interrupted} interrupted</b> <span className="sub">by you</span></p>
        {!r.errorsByTool.length ? <Empty>No failed tool calls in this period.</Empty>
          : <><h3 className="subq">Failed tool calls, by tool</h3>{r.errorsByTool.map(t => <div key={t.tool} className="abar"><span className="t" title={t.tool}>{t.tool.startsWith('mcp__') ? actionLabel({ tool: t.tool }) : t.tool}</span><div className="b"><div className="ferr" style={{ width: `${(t.errors / max) * 100}%` }} /></div><span className="v mono" title={`${t.errors} of ${t.calls} ${t.tool} calls failed`}>{t.errors.toLocaleString('en-US')} failed of {t.calls.toLocaleString('en-US')} · {pctShare(t.calls ? t.errors / t.calls : 0)}</span></div>)}</>}
      </>}
    </ChartCard>
  );
}

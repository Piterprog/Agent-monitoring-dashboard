import type { ShareRow, WeekSplitReport } from '@av/shared';
import { fmtDay, fmtWhen, modelLabel, shortPath } from '../../format';
import { ChartCard, Empty, Seg, pctExact, pctPts, pctShare, useTips, when } from './kit';

function Bars({ title, hint, rows, usedPct, name, onOpen }: { title: string; /** what this block splits by, in a few words */ hint: string; rows: (ShareRow & { startedAt?: number })[]; usedPct: number | null; name: (r: ShareRow) => string; onOpen?: (key: string) => void }) {
  const { box, mark, onKeyDown, layer } = useTips();
  const max = 1; // shares are drawn against the whole window, so 4% never looks like 40%
  // a name that repeats gets its start day (and time when that repeats too), as in Usage
  const tag = (r: ShareRow & { startedAt?: number }) => {
    const same = rows.filter(x => name(x) === name(r));
    if (same.length < 2 || !r.startedAt) return undefined;
    const day = (t: number) => fmtDay(t, Date.now());
    return same.filter(x => x.startedAt && day(x.startedAt) === day(r.startedAt!)).length > 1 ? fmtWhen(r.startedAt, Date.now(), true) : day(r.startedAt);
  };
  return (
    <section className="split" aria-label={title}>
      <div className="split-h"><h4 className="subq">{title}</h4><span className="sub">{hint}</span><span className="sub unit">{usedPct !== null ? '% of limit' : '% of usage'}</span></div>
      {!rows.length ? <div className="sub">Nothing used in this window.</div> : (
        <div ref={box} className="tipbox" onKeyDown={onKeyDown}>
          {rows.map(r => {
            const v = usedPct !== null && r.pts !== null ? `≈ ${pctExact(r.pts)} of the limit` : `${(r.share * 100).toFixed(1)}% of usage`;
            const n = name(r);
            return (
              <div key={r.key} className="abar">
                <span className="t" title={r.key !== n ? r.key : undefined}>{onOpen ? <button type="button" className="linkbtn" onClick={() => onOpen(r.key)}>{n}</button> : n}{tag(r) && <span className="atag mono">{tag(r)}</span>}</span>
                <div className="b" {...mark({ value: v, label: n, extra: usedPct !== null ? [`${pctShare(r.share)} of this window's usage`] : undefined })}><div style={{ width: `${(r.share / max) * 100}%` }} /></div>
                <span className="v mono">{usedPct !== null && r.pts !== null ? pctPts(r.pts) : pctShare(r.share)}</span>
              </div>
            );
          })}
          {layer}
        </div>
      )}
    </section>
  );
}

export const projectName = (k: string) => { const n = k.startsWith('/') ? shortPath(k) : k; return n === '~' ? 'Home folder (~)' : n; };

export function WeekSplitCard({ r, pick, onPick, onOpenSession }: { r: WeekSplitReport | null; pick: number | null; onPick: (resetsAt: number | null) => void; onOpenSession?: (id: string) => void }) {
  const opts = (r?.windows ?? []).map(w => ({ v: w.current ? 0 : w.resetsAt, label: w.current ? 'This week' : `To ${when(w.resetsAt, false)}`, title: w.usedPct !== null ? `${Math.round(w.usedPct)}% used` : undefined }));
  const tools = opts.length > 1 ? <Seg label="Weekly window" value={pick ?? 0} options={opts} onChange={v => onPick(v === 0 ? null : v)} /> : undefined;
  const used = r?.usedPct ?? null;
  return (
    <ChartCard id="week" question="Where did this week go?" tools={tools}
      how={used !== null
        ? <>Estimated split of the {Math.round(used)}% used{r?.window && !r.window.current ? ` in the week to ${when(r.window.resetsAt)}` : ' this week'}: each part's share of usage (weighted by API prices) times the % used. Worktrees count under their repository.</>
        : <>No weekly limit reading: the last 7 days, as share of usage (weighted by API prices). Worktrees count under their repository.</>}>
      {!r ? <Empty>Loading…</Empty> : (
        <>
          <div className="sub anote">{used !== null ? `Each bar: % of your weekly limit · ${Math.round(used)}% used in all` : 'Each bar: share of usage over the last 7 days (no weekly limit reading)'}</div>
          {!r.covered && <div className="sub anote">This window started {when(r.from)}, before the kept history: the split covers only the part that is kept.</div>}
          <div className="splits">
            <Bars title="By project" hint="which folder the work ran in" rows={r.byProject} usedPct={used} name={x => projectName(x.key)} />
            <Bars title="By model" hint="which model did it" rows={r.byModel} usedPct={used} name={x => modelLabel(x.key).name} />
            <Bars title="Top sessions" hint="which conversations" rows={r.bySession} usedPct={used} name={x => x.label} onOpen={onOpenSession} />
          </div>
        </>
      )}
    </ChartCard>
  );
}

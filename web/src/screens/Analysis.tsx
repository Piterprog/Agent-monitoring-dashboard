import type { Credits } from '@av/shared';
import { useEffect, useState } from 'react';
import type { Limits } from '@av/shared';
import { PlanLimitsCard } from '../components/PlanLimits';
import type { PlanDisplay } from '../plan';
import type { CcStats, StatsPeriod, AutonomyReport, DelegationReport, FrictionReport, LimitPaceReport, ModelMixReport, OutcomesReport, RhythmReport, WeekSplitReport } from '@av/shared';
import { Seg, PeriodContext } from './analysis/kit';
import { useEscape } from '../escStack';
import { PaceCard } from './analysis/Pace';
import { WeekSplitCard } from './analysis/WeekSplit';
import { ModelMixCard } from './analysis/ModelMix';
import { RhythmCard } from './analysis/Rhythm';
import { AutonomyCard } from './analysis/Autonomy';
import { DelegationCard } from './analysis/Delegation';
import { Glance, glance } from './analysis/Glance';
import { FrictionCard, OutcomesCard } from './analysis/Outcomes';
import { StatsCard } from './analysis/Stats';
import '../styles/analysis.css';

type Chart = 'pace' | 'week' | 'models' | 'rhythm' | 'autonomy' | 'delegation' | 'outcomes' | 'friction';

/** GET /api/analysis/<chart>: the period and the viewer's zone (days and hours are bucketed in local time). */
export function analysisUrl(chart: Chart, period: Period, extra: Record<string, string | number> = {}): string {
  let zone = '';
  try { zone = Intl.DateTimeFormat().resolvedOptions().timeZone ?? ''; } catch { /* the offset alone */ }
  const span: Record<string, string> = typeof period === 'number' ? { days: String(period) } : { from: period.from, to: period.to };
  const q = new URLSearchParams({ ...span, tz: String(new Date().getTimezoneOffset()), ...(zone ? { tzName: zone } : {}), ...Object.fromEntries(Object.entries(extra).map(([k, v]) => [k, String(v)])) });
  return `/api/analysis/${chart}?${q}`;
}

const PERIODS = [7, 30]; // history is kept 30 days at most (RETENTIONS)
/** the last N days, or a custom range of local days (both included) */
export type Period = number | { from: string; to: string };
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "Nov 23–27", "Nov 28 – Dec 2", "Nov 27"; with years when the range crosses one (month first, like the rest of the app) */
export function rangeLabel(from: string, to: string): string {
  const p = (d: string) => { const [y, m, dd] = d.split('-').map(Number); return { y, m: MON[m - 1], d: dd }; };
  const a = p(from), b = p(to);
  if (from === to) return `${a.m} ${a.d}`;
  if (a.y !== b.y) return `${a.m} ${a.d} ${a.y} – ${b.m} ${b.d} ${b.y}`;
  return a.m === b.m ? `${a.m} ${a.d}–${b.d}` : `${a.m} ${a.d} – ${b.m} ${b.d}`;
}
const localDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** "Custom…": a from–to range of the kept days, applied with one click */
function CustomRange({ retentionDays, range, onApply, onClear }: { retentionDays: number; range: { from: string; to: string } | null; onApply: (r: { from: string; to: string }) => void; onClear: () => void }) {
  const today = localDay(new Date()), oldest = (() => { const d = new Date(); d.setDate(d.getDate() - (retentionDays - 1)); return localDay(d); })();
  const [open, setOpen] = useState(false);
  const [from, setFrom] = useState(range?.from ?? (() => { const d = new Date(); d.setDate(d.getDate() - 6); const s = localDay(d); return s < oldest ? oldest : s; })());
  const [to, setTo] = useState(range?.to ?? today);
  const ok = !!from && !!to && from <= to && from >= oldest && to <= today;
  useEscape(() => setOpen(false), open);
  return <div className="crange">
    {range
      ? <span className="crchip"><button type="button" className="crlab" onClick={() => setOpen(o => !o)} aria-expanded={open} title="Change the custom period">{rangeLabel(range.from, range.to)}</button>
          <button type="button" className="crx" aria-label={`Clear the custom period ${rangeLabel(range.from, range.to)}`} title="Back to the last 30 days" onClick={onClear}>✕</button></span>
      : <button type="button" className="crbtn" aria-expanded={open} onClick={() => setOpen(o => !o)}>Custom…</button>}
    {open && <div className="crpop" role="group" aria-label="Custom period">
      <label>From <input type="date" aria-label="From" value={from} min={oldest} max={to || today} onChange={e => setFrom(e.target.value)} /></label>
      <label>To <input type="date" aria-label="To" value={to} min={from || oldest} max={today} onChange={e => setTo(e.target.value)} /></label>
      <div className="crfoot"><span className="sub">History is kept {retentionDays} days</span>
        <button type="button" className="btn primary" disabled={!ok} onClick={() => { onApply({ from, to }); setOpen(false); }}>Apply</button></div>
    </div>}
  </div>;
}

/** Fetches one report; while a new period loads, the previous one stays on screen (dimmed). */
/** failed: nothing to show because the request failed (a later good answer clears it). retry: asks again now (the parent's counter). */
function useReport<T>(load: (url: string) => Promise<T>, url: string, refreshMs = 60_000, retry = 0): { data: T | null; busy: boolean; failed: boolean } {
  const [s, setS] = useState<{ data: T | null; url: string | null; failed: boolean }>({ data: null, url: null, failed: false });
  useEffect(() => {
    let on = true;
    const go = () => void load(url).then(d => on && setS({ data: d, url, failed: false }), () => on && setS(p => ({ ...p, failed: true })));
    go();
    const t = setInterval(go, refreshMs);
    return () => { on = false; clearInterval(t); };
  }, [load, url, refreshMs, retry]);
  return { data: s.data, busy: s.url !== url && s.data !== null, failed: s.failed && s.data === null };
}

interface Props {
  load: <T>(url: string) => Promise<T>;
  retentionDays: number;
  onSettings?: () => void;
  onOpenSession?: (id: string) => void;
  /** Plan & limits (the first card): Claude Code's limit readings and the plan in force; no plan = no card */
  limits?: Limits | null;
  plan?: PlanDisplay;
}

/** The Analysis tab: six questions about how the plan's limits get used. Shares of usage and % of limits only — never $. */
export function Analysis({ load, retentionDays, onSettings, onOpenSession, limits, plan }: Props) {
  const opts = [...PERIODS, ...(PERIODS.includes(retentionDays) ? [] : [retentionDays])].sort((a, b) => a - b)
    .map(d => ({ v: d, label: `${d}d`, disabled: d > retentionDays, title: d > retentionDays ? `History is kept ${retentionDays} days (⚙ Settings)` : undefined }));
  const [days, setDays] = useState(() => Math.min(30, retentionDays));
  useEffect(() => { if (days > retentionDays) setDays(retentionDays); }, [days, retentionDays]);
  // a custom from–to range wins over the preset days while it is on
  const [range, setRange] = useState<{ from: string; to: string } | null>(null);
  const period: Period = range ?? days;
  const periodLabel = range ? rangeLabel(range.from, range.to) : `Last ${days} day${days === 1 ? '' : 's'}`;
  const [week, setWeek] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 60_000); return () => clearInterval(t); }, []);

  const [retry, setRetry] = useState(0);
  const pace = useReport<LimitPaceReport>(load, analysisUrl('pace', 1), 30_000, retry);
  const split = useReport<WeekSplitReport>(load, analysisUrl('week', period, week ? { window: week } : {}), 60_000, retry);
  const models = useReport<ModelMixReport>(load, analysisUrl('models', period), 60_000, retry);
  const rhythm = useReport<RhythmReport>(load, analysisUrl('rhythm', period), 60_000, retry);
  const autonomy = useReport<AutonomyReport>(load, analysisUrl('autonomy', period), 60_000, retry);
  const deleg = useReport<DelegationReport>(load, analysisUrl('delegation', period), 60_000, retry);
  const outs = useReport<OutcomesReport>(load, analysisUrl('outcomes', period), 60_000, retry);
  const fric = useReport<FrictionReport>(load, analysisUrl('friction', period), 60_000, retry);
  // Claude Code's own /stats (all time / 30 / 7 days, its own file — not this dashboard's retention)
  const [statsPeriod, setStatsPeriod] = useState<StatsPeriod>('all');
  const d0 = new Date(now), today = `${d0.getFullYear()}-${String(d0.getMonth() + 1).padStart(2, '0')}-${String(d0.getDate()).padStart(2, '0')}`;
  const ccs = useReport<{ stats: CcStats | null }>(load, `/api/analysis/stats?period=${statsPeriod}&today=${today}`, 300_000, retry);
  // usage credits: Claude Code's own /usage cache (refreshed with the account every 5 minutes)
  const acct = useReport<{ credits?: Credits | null }>(load, '/api/account', 300_000, retry);

  return (
    <>
      <div className="hf">
        <div className="ptitle" style={{ marginRight: 'auto' }}><h1>Analysis</h1>
          <div className="psub">How your Claude Code work goes: limits, models, rhythm, delegation and outcomes.</div></div>
        <div className="period" title="The charts marked with a period (“Last N days” or a custom range) follow this. The limit charts use your plan's own windows; Your Claude Code stats has its own switch."><span className="sub">Period</span><Seg label="Period" value={range ? -1 : days} options={opts} onChange={d => { setRange(null); setDays(d); }} /><CustomRange retentionDays={retentionDays} range={range} onApply={setRange} onClear={() => { setRange(null); setDays(Math.min(30, retentionDays)); }} /></div>
      </div>
      <Glance busy={rhythm.busy || models.busy || autonomy.busy} tiles={glance({ pace: pace.data, rhythm: rhythm.data, models: models.data, autonomy: autonomy.data, now })} />
      {[pace, split, models, rhythm, autonomy, deleg, outs, fric].some(x => x.failed) && <div className="sub" role="alert" style={{ padding: '4px 0 12px' }}>Some charts could not load. <button type="button" className="btn" onClick={() => setRetry(n => n + 1)}>Retry</button></div>}
      <PeriodContext.Provider value={periodLabel}>
      <div className="ugrid agrid">
        {plan && <PlanLimitsCard limits={limits} plan={plan} onSettings={onSettings} credits={acct.data?.credits ?? null} />}
        <PaceCard r={pace.data} now={now} onSettings={onSettings} perToken={!!plan?.perToken} limitsCard={!!plan && !plan.perToken} />
        <WeekSplitCard r={split.data} pick={week} onPick={setWeek} onOpenSession={onOpenSession} />
        <ModelMixCard r={models.data} busy={models.busy} />
        <RhythmCard r={rhythm.data} busy={rhythm.busy} />
        <AutonomyCard r={autonomy.data} busy={autonomy.busy} />
        <DelegationCard r={deleg.data} busy={deleg.busy} />
        <OutcomesCard r={outs.data} busy={outs.busy} onOpenSession={onOpenSession} />
        <FrictionCard r={fric.data} busy={fric.busy} />
        <StatsCard r={ccs.data?.stats ?? null} period={statsPeriod} onPeriod={setStatsPeriod} today={today} busy={ccs.busy} />
      </div>
      </PeriodContext.Provider>
    </>
  );
}

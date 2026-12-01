import { useEffect, useState } from 'react';
import type { CcStats, StatsPeriod, AutonomyReport, DelegationReport, FrictionReport, LimitPaceReport, ModelMixReport, OutcomesReport, RhythmReport, WeekSplitReport } from '@av/shared';
import { Seg, PeriodContext } from './analysis/kit';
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
export function analysisUrl(chart: Chart, days: number, extra: Record<string, string | number> = {}): string {
  let zone = '';
  try { zone = Intl.DateTimeFormat().resolvedOptions().timeZone ?? ''; } catch { /* the offset alone */ }
  const q = new URLSearchParams({ days: String(days), tz: String(new Date().getTimezoneOffset()), ...(zone ? { tzName: zone } : {}), ...Object.fromEntries(Object.entries(extra).map(([k, v]) => [k, String(v)])) });
  return `/api/analysis/${chart}?${q}`;
}

const PERIODS = [7, 30, 90];

/** Fetches one report; while a new period loads, the previous one stays on screen (dimmed). */
function useReport<T>(load: (url: string) => Promise<T>, url: string, refreshMs = 60_000): { data: T | null; busy: boolean } {
  const [s, setS] = useState<{ data: T | null; url: string | null }>({ data: null, url: null });
  useEffect(() => {
    let on = true;
    const go = () => void load(url).then(d => on && setS({ data: d, url })).catch(() => {});
    go();
    const t = setInterval(go, refreshMs);
    return () => { on = false; clearInterval(t); };
  }, [load, url, refreshMs]);
  return { data: s.data, busy: s.url !== url && s.data !== null };
}

interface Props {
  load: <T>(url: string) => Promise<T>;
  retentionDays: number;
  onSettings?: () => void;
  onOpenSession?: (id: string) => void;
}

/** The Analysis tab: six questions about how the plan's limits get used. Shares of usage and % of limits only — never $. */
export function Analysis({ load, retentionDays, onSettings, onOpenSession }: Props) {
  const opts = [...PERIODS, ...(PERIODS.includes(retentionDays) ? [] : [retentionDays])].sort((a, b) => a - b)
    .map(d => ({ v: d, label: `${d}d`, disabled: d > retentionDays, title: d > retentionDays ? `History is kept ${retentionDays} days (⚙ Settings)` : undefined }));
  const [days, setDays] = useState(() => Math.min(30, retentionDays));
  useEffect(() => { if (days > retentionDays) setDays(retentionDays); }, [days, retentionDays]);
  const [week, setWeek] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 60_000); return () => clearInterval(t); }, []);

  const pace = useReport<LimitPaceReport>(load, analysisUrl('pace', 1), 30_000);
  const split = useReport<WeekSplitReport>(load, analysisUrl('week', days, week ? { window: week } : {}));
  const models = useReport<ModelMixReport>(load, analysisUrl('models', days));
  const rhythm = useReport<RhythmReport>(load, analysisUrl('rhythm', days));
  const autonomy = useReport<AutonomyReport>(load, analysisUrl('autonomy', days));
  const deleg = useReport<DelegationReport>(load, analysisUrl('delegation', days));
  const outs = useReport<OutcomesReport>(load, analysisUrl('outcomes', days));
  const fric = useReport<FrictionReport>(load, analysisUrl('friction', days));
  // Claude Code's own /stats (all time / 30 / 7 days, its own file — not this dashboard's retention)
  const [statsPeriod, setStatsPeriod] = useState<StatsPeriod>('all');
  const d0 = new Date(now), today = `${d0.getFullYear()}-${String(d0.getMonth() + 1).padStart(2, '0')}-${String(d0.getDate()).padStart(2, '0')}`;
  const ccs = useReport<{ stats: CcStats | null }>(load, `/api/analysis/stats?period=${statsPeriod}&today=${today}`, 300_000);

  return (
    <>
      <div className="hf">
        <div className="ptitle" style={{ marginRight: 'auto' }}><h2>Analysis</h2>
          <div className="psub">How your plan's limits get used — live from Claude Code's own limit readings.</div></div>
        <div className="period" title="The charts marked “Last N days” follow this. The limit charts use your plan's own windows; Your Claude Code stats has its own switch."><span className="sub">Period</span><Seg label="Period" value={days} options={opts} onChange={setDays} /></div>
      </div>
      <Glance busy={rhythm.busy || models.busy || autonomy.busy} tiles={glance({ pace: pace.data, rhythm: rhythm.data, models: models.data, autonomy: autonomy.data, now })} />
      <PeriodContext.Provider value={days}>
      <div className="ugrid agrid">
        <PaceCard r={pace.data} now={now} onSettings={onSettings} />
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

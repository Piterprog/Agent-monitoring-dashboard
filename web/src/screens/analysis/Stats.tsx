import type { CcStats, StatsPeriod } from '@av/shared';
import { modelLabel } from '../../format';
import { ChartCard, Empty, Seg, dayName, useTips, useWidth } from './kit';
import { bucketer } from './Rhythm';

export interface StatTile { label: string; value: string; title?: string }

const DAY = 86_400_000;
const dayMs = (d: string) => Date.parse(`${d}T00:00:00Z`);
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** 11.9B / 37.4M / 104.1k — like /stats */
export function big(n: number): string {
  // pick the unit after rounding, so 999 950 reads 1.0M, not 1000.0k
  for (const [v, u] of [[1e9, 'B'], [1e6, 'M'], [1e3, 'k']] as const) if (n >= v * 0.99995) return `${(Math.round((n / v) * 10) / 10).toFixed(1)}${u}`;
  return String(Math.round(n));
}
/** 28d 1h 3m */
export function span(ms: number): string {
  const m = Math.floor(ms / 60_000), d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60), mm = m % 60;
  return [d ? `${d}d` : '', h ? `${h}h` : '', `${mm}m`].filter(Boolean).join(' ');
}
const days = (n: number) => `${n} day${n === 1 ? '' : 's'}`;

/** The eight answers of Claude Code's /stats, in its order and words. Unknowns are a dash. */
export function statTiles(s: CcStats): StatTile[] {
  return [
    { label: 'Favorite model', value: s.favoriteModel ? modelLabel(s.favoriteModel).name : '—', title: s.favoriteModel ?? undefined },
    { label: 'All tokens incl. cache reads', value: big(s.totalTokens), title: `${s.totalTokens.toLocaleString()} tokens — like /stats, this counts cache reads too` },
    { label: 'Sessions', value: s.sessions.toLocaleString() },
    { label: 'Longest session', value: s.longestSessionMs ? span(s.longestSessionMs) : '—', title: s.period === 'all' ? undefined : 'Kept by Claude Code for all time only' },
    { label: 'Active days', value: `${s.activeDays}/${s.spanDays}` },
    { label: 'Longest streak', value: days(s.longestStreak) },
    { label: 'Current streak', value: days(s.currentStreak) },
    { label: 'Most active day', value: s.mostActiveDay ? dayName(s.mostActiveDay, false) : '—' },
  ];
}

/** Every day of the calendar: all time = the last 53 weeks (from a Monday) to today; 7 / 30 days = just those. */
export function calendarDays(s: CcStats, today: string): { date: string; messages: number }[] {
  const by = new Map(s.days.map(d => [d.date, d.messages]));
  const end = dayMs(today);
  let start = s.period === 'all' ? end - 364 * DAY : end - (s.period - 1) * DAY;
  if (s.period === 'all') start -= (((new Date(start).getUTCDay() + 6) % 7) * DAY);
  const out: { date: string; messages: number }[] = [];
  for (let t = start; t <= end; t += DAY) { const d = iso(t); out.push({ date: d, messages: by.get(d) ?? 0 }); }
  return out;
}

const WD = ['Mon', '', 'Wed', '', 'Fri', '', ''];

/** 7 / 30 days: one row of day cells across the card, a weekday or date under each (every few on 30 days) */
function Strip({ s, today }: { s: CcStats; today: string }) {
  const cells = calendarDays(s, today);
  // the year fills the card on a wide screen (it stopped at 900 px, leaving a third of the card empty)
  const [ref, W0] = useWidth(300, 1600);
  const { box, mark, onKeyDown, layer } = useTips(cells.length);
  const b = bucketer(cells.map(c => c.messages));
  const n = cells.length, G = 4, C = Math.max(10, Math.min(64, Math.floor((W0 - 2) / n) - G)), H = 28, W = n * (C + G);
  const every = n <= 7 ? 1 : 7;
  return (
    <div ref={ref}><div ref={box} className="tipbox ccs-cal strip" onKeyDown={onKeyDown}>
      <svg width={W} height={H + 18} viewBox={`0 0 ${W} ${H + 18}`} className="uchart" role="group" aria-label={`Messages per day, last ${n} days`}>
        {cells.map((c, i) => <g key={c.date}>
          <rect x={i * (C + G)} y={0} width={C} height={H} rx={4} className={`hm s${b(c.messages)}`}
            {...mark({ value: c.messages ? `${c.messages} message${c.messages === 1 ? '' : 's'}` : 'no activity', label: dayName(c.date) })} />
          {(n - 1 - i) % every === 0 && <text x={i * (C + G) + C / 2} y={H + 14} textAnchor="middle">{n <= 7 ? dayName(c.date).split(' ')[0] : dayName(c.date, false)}</text>}
        </g>)}
      </svg>
      {layer}
    </div></div>
  );
}

/** all time = the year grid, 7 / 30 days = one strip (two components, so switching never changes a component's hooks) */
function Calendar({ s, today }: { s: CcStats; today: string }) {
  return s.period === 'all' ? <Year s={s} today={today} /> : <Strip s={s} today={today} />;
}

function Year({ s, today }: { s: CcStats; today: string }) {
  const cells = calendarDays(s, today);
  const [ref, W0] = useWidth(300, 900);
  const { box, mark, onKeyDown, layer } = useTips(1, 7);
  const b = bucketer(cells.map(c => c.messages));
  const lead = cells.length ? (new Date(dayMs(cells[0].date)).getUTCDay() + 6) % 7 : 0;
  const cols = Math.ceil((lead + cells.length) / 7);
  const G = 3, L = 28, T = 14, C = Math.max(9, Math.min(s.period === 'all' ? 24 : 30, Math.floor((W0 - L - 24) / cols) - G));
  const W = L + cols * (C + G) + 24, H = T + 7 * (C + G);
  return (
    <div ref={ref}><div ref={box} className="tipbox ccs-cal" onKeyDown={onKeyDown}>
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} className="uchart" role="group" aria-label={`Messages per day, ${cells.length} days`}>
        {WD.map((w, i) => w && <text key={w} x={L - 6} y={T + i * (C + G) + C - 2} textAnchor="end">{w}</text>)}
        {cells.map((c, i) => {
          const k = lead + i, col = Math.floor(k / 7), row = k % 7;
          const month = c.date.endsWith('-01') || (i === 0 && s.period !== 'all');
          return <g key={c.date}>
            {month && <text x={L + col * (C + G)} y={10}>{dayName(c.date, false).split(' ')[1]}</text>}
            <rect x={L + col * (C + G)} y={T + row * (C + G)} width={C} height={C} rx={2.5} className={`hm s${b(c.messages)}`}
              {...mark({ value: c.messages ? `${c.messages} message${c.messages === 1 ? '' : 's'}` : 'no activity', label: dayName(c.date) })} />
          </g>;
        })}
      </svg>
      {layer}
    </div></div>
  );
}

const MIX: [keyof NonNullable<CcStats['tokens']>, string][] = [['input', 'Input'], ['output', 'Output'], ['cacheWrite', 'Cache writes'], ['cacheRead', 'Cache reads']];

function TokenMix({ t }: { t: NonNullable<CcStats['tokens']> }) {
  const sum = MIX.reduce((a, [k]) => a + t[k], 0) || 1;
  return (
    <div className="ccs-mix">
      <div className="bar" role="img" aria-label={MIX.map(([k, n]) => `${n} ${big(t[k])}`).join(', ')}>
        {MIX.map(([k]) => t[k] > 0 && <span key={k} className={`m-${k}`} style={{ flexGrow: t[k] / sum }} />)}
      </div>
      <div className="legend">{MIX.map(([k, n]) => <span key={k}><i className={`m-${k}`} aria-hidden="true" /><span className="k">{n}</span> <b>{big(t[k])}</b> <span className="sub">{t[k] / sum < 0.001 ? '<0.1' : ((t[k] / sum) * 100).toFixed(1)}%</span></span>)}</div>
    </div>
  );
}

/** Claude Code's /stats in the dashboard: its own stats-cache.json — the calendar, the eight answers and (all time) the token mix. No $. */
export function StatsCard({ r, period, onPeriod, today, busy }: { r: CcStats | null; period: StatsPeriod; onPeriod: (p: StatsPeriod) => void; today: string; busy?: boolean }) {
  const tools = <Seg<StatsPeriod> label="Stats period" value={period} onChange={onPeriod} options={[{ v: 'all', label: 'All time' }, { v: 30, label: '30 days' }, { v: 7, label: '7 days' }]} />;
  return (
    <ChartCard id="ccstats" question="Your Claude Code stats" busy={busy} tools={tools}
      how={<>The same numbers as <code>/stats</code> in Claude Code, read from its own stats file{r?.asOf ? ` (last updated ${dayName(r.asOf, false)})` : ''}. Every session on this computer counts, not only the ones this dashboard keeps.</>}>
      {!r ? <Empty>Claude Code has not written its stats yet — run <code>/stats</code> once in Claude Code.</Empty> : <>
        <Calendar s={r} today={today} />
        <dl className="ccs-tiles">{statTiles(r).map(t => <div key={t.label} title={t.title}><dt>{t.label}</dt><dd>{t.value}</dd></div>)}</dl>
        {r.tokens && <TokenMix t={r.tokens} />}
      </>}
    </ChartCard>
  );
}

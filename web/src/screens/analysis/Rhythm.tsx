import type { RhythmReport } from '@av/shared';
import { ChartCard, Empty, dayName, dur, useTips, useWidth } from './kit';

const WD = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const STEPS = 5;

/** 0 = nothing; 1…STEPS = quantiles of the non-zero values (so one huge day does not wash the rest out). */
export function bucketer(values: number[]): (v: number) => number {
  const nz = values.filter(v => v > 0).sort((a, b) => a - b);
  if (!nz.length) return () => 0;
  const cuts = Array.from({ length: STEPS - 1 }, (_, i) => nz[Math.floor(((i + 1) / STEPS) * (nz.length - 1))]);
  return v => (v <= 0 ? 0 : 1 + cuts.filter(c => v > c).length);
}

/** the colour scale with real numbers at its ends (instead of "fewer → more") */
function Legend({ low, high }: { low: string; high: string }) {
  return <span className="hmlegend"><span className="mono">{low}</span><span className="hmkey" aria-hidden="true">{[0, 1, 2, 3, 4, 5].map(s => <i key={s} className={`hm s${s}`} />)}</span><span className="mono">{high}</span></span>;
}

const hh = (h: number) => String(h).padStart(2, '0');
/** the rhythm in one sentence: the days that carry 80% of the prompts, the shortest run of hours holding 80% of them, and the busiest hour */
export function rhythmVerdict(r: RhythmReport): string | null {
  const total = r.prompts.flat().reduce((a, b) => a + b, 0);
  if (!total) return null;
  const dayTot = r.prompts.map(row => row.reduce((a, b) => a + b, 0));
  const order = dayTot.map((t, d) => ({ t, d })).filter(x => x.t > 0).sort((a, b) => b.t - a.t || a.d - b.d);
  const picked: number[] = [];
  for (let acc = 0, i = 0; i < order.length && acc < 0.8 * total; i++) { picked.push(order[i].d); acc += order[i].t; }
  picked.sort((a, b) => a - b);
  const run = picked.length > 2 && picked[picked.length - 1] - picked[0] === picked.length - 1;
  const days = run ? `${WD[picked[0]]}–${WD[picked[picked.length - 1]]}` : picked.map(d => WD[d]).join(', ');
  const hourTot = Array.from({ length: 24 }, (_, h) => r.prompts.reduce((a, row) => a + row[h], 0));
  let best = [0, 23];
  for (let a = 0; a < 24; a++) for (let b = a, acc = 0; b < 24; b++) { acc += hourTot[b]; if (acc >= 0.8 * total) { if (b - a < best[1] - best[0]) best = [a, b]; break; } }
  let pd = 0, ph = 0;
  r.prompts.forEach((row, d) => row.forEach((n, h) => { if (n > r.prompts[pd][ph]) { pd = d; ph = h; } }));
  const peak = r.prompts[pd][ph];
  return `Most of your prompts go out ${days}, between ${hh(best[0])}:00 and ${hh(best[1] + 1)}:00 · busiest hour: ${WD[pd]} ${hh(ph)}:00 (${peak} prompt${peak === 1 ? '' : 's'}).`;
}

const weekdayOf = (day: string) => (new Date(day + 'T00:00:00Z').getUTCDay() + 6) % 7;

function Calendar({ days }: { days: RhythmReport['days'] }) {
  const { box, mark, onKeyDown, layer } = useTips(1, 7);
  const b = bucketer(days.map(d => d.activeMin));
  const lead = days.length ? weekdayOf(days[0].day) : 0;
  const cols = Math.ceil((lead + days.length) / 7);
  // a short period has few week columns: bigger cells so the calendar is not a speck next to the hour grid
  const C = cols <= 6 ? 24 : cols <= 9 ? 19 : 14, G = 3, L = 30;
  const W = L + cols * (C + G), HH = 7 * (C + G) + 16;
  const total = days.reduce((a, d) => a + d.activeMin, 0), active = days.filter(d => d.activeMin > 0).length;
  return (
    <section className="hmap ablock rh-cal" aria-label="Active time per day">
      <div className="ablock-h"><h3 className="subq">Active time per day</h3><span className="sub">how long you worked · {active} of {days.length} days, {dur(total * 60_000)} in all</span></div>
      <div ref={box} className="tipbox scrollx" onKeyDown={onKeyDown}>
        <svg width={W} height={HH} viewBox={`0 0 ${W} ${HH}`} className="uchart" role="group" aria-labelledby="cal-t" aria-describedby="cal-d">
          <title id="cal-t">Active time per day</title>
          <desc id="cal-d">A calendar of the period, one cell per day (columns are weeks, rows Monday to Sunday); darker means more active time. {active} active days, {dur(total * 60_000)} in all.</desc>
          {WD.map((w, i) => i % 2 === 0 && <text key={w} x={L - 6} y={i * (C + G) + C - 3} textAnchor="end">{w}</text>)}
          {days.map((d, i) => {
            const k = lead + i, col = Math.floor(k / 7), row = k % 7;
            const first = d.day.endsWith('-01') || i === 0;
            return <g key={d.day}>
              {first && <text x={L + col * (C + G)} y={HH - 3}>{dayName(d.day, false).split(' ')[1]}</text>}
              <rect x={L + col * (C + G)} y={row * (C + G)} width={C} height={C} rx={3} className={`hm s${b(d.activeMin)}`}
                {...mark({ value: d.activeMin ? dur(d.activeMin * 60_000) : 'no activity', label: dayName(d.day) })} />
            </g>;
          })}
        </svg>
        {layer}
      </div>
      <Legend low="0" high={dur(Math.max(0, ...days.map(d => d.activeMin)) * 60_000)} />
    </section>
  );
}

function HourGrid({ r }: { r: RhythmReport }) {
  const [ref, W0] = useWidth(300, 1400);
  const { box, mark, onKeyDown, layer } = useTips(24);
  const b = bucketer(r.prompts.flat());
  const hot = new Set(r.hot.map(([d, h]) => `${d},${h}`));
  const L = 30, G = 2, C = Math.max(9, Math.min(44, Math.floor((W0 - L) / 24) - G));
  const W = L + 24 * (C + G), HH = 7 * (C + G) + 16;
  return (
    <section className="hmap grow ablock rh-hours" aria-label="Prompts by hour">
      <div className="ablock-h"><h3 className="subq">Prompts by hour</h3><span className="sub">when you send prompts · your local time · {r.totalPrompts.toLocaleString()} in all</span></div>
      <div ref={ref}><div ref={box} className="tipbox" onKeyDown={onKeyDown}>
        <svg width={W} height={HH} viewBox={`0 0 ${W} ${HH}`} className="uchart" role="group" aria-labelledby="hg-t" aria-describedby="hg-d">
          <title id="hg-t">Prompts by weekday and hour</title>
          <desc id="hg-d">Rows Monday to Sunday, columns hours 0 to 23 in your local time; darker means more prompts. A triangle marks an hour in which a plan limit reached 95% or more ({r.hot.length} such hours).</desc>
          {WD.map((w, i) => <text key={w} x={L - 6} y={i * (C + G) + C - 2} textAnchor="end">{w}</text>)}
          {[0, 3, 6, 9, 12, 15, 18, 21].map(h => <text key={h} className="hl" x={L + h * (C + G)} y={HH - 3}>{String(h).padStart(2, '0')}</text>)}
          {r.prompts.map((row, d) => row.map((n, h) => {
            const x = L + h * (C + G), y = d * (C + G), isHot = hot.has(`${d},${h}`);
            return <g key={`${d}-${h}`}>
              <rect x={x} y={y} width={C} height={C} rx={2} className={`hm s${b(n)}`}
                {...mark({ value: `${n} prompt${n === 1 ? '' : 's'}`, label: `${WD[d]} ${String(h).padStart(2, '0')}:00–${String((h + 1) % 24).padStart(2, '0')}:00`, extra: isHot ? ['a limit reached 95%+'] : undefined })} />
              {isHot && <path d={`M${x + C - 7},${y + 1}h6v6z`} className="hot" aria-hidden="true" />}
            </g>;
          }))}
        </svg>
        {layer}
      </div></div>
      <div className="rh-foot"><Legend low="0" high={`${Math.max(0, ...r.prompts.flat())} prompts`} />{r.hot.length > 0 && <span><svg width="10" height="10" aria-hidden="true"><path d="M2,1h7v7z" className="hot" /></svg>a limit reached 95%+</span>}</div>
    </section>
  );
}

export function RhythmCard({ r, busy }: { r: RhythmReport | null; busy?: boolean }) {
  return (
    <ChartCard id="rhythm" periodBound busy={busy} question="What does my rhythm look like?"
      how="Left: minutes with any agent or human activity per local day (gaps over 5 minutes count as idle; sessions running at once count once). Right: your prompts by weekday and hour; ▲ = an hour in which a plan limit reached 95%.">
      {!r ? <Empty>Loading…</Empty> : !r.days.some(d => d.activeMin > 0) && !r.totalPrompts ? <Empty>No activity in this period.</Empty> : (
        <>{rhythmVerdict(r) && <div className="sub verdict">{rhythmVerdict(r)}</div>}<div className="rhythm"><Calendar days={r.days} /><HourGrid r={r} /></div></>
      )}
    </ChartCard>
  );
}

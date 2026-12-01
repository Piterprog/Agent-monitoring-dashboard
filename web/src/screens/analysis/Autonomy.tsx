import type { AutonomyReport, AutonomyWeek } from '@av/shared';
import { ChartCard, Empty, dayName, ticks, useTips, useWidth } from './kit';

/** One weekly line (one measure per chart: the two measures differ by an order of magnitude, so never one shared axis). */
function WeekLine({ id, title, weeks, val, fmt }: { id: string; title: string; weeks: AutonomyWeek[]; val: (w: AutonomyWeek) => number; fmt: (v: number) => string }) {
  const [ref, W] = useWidth(220, 300);
  const { box, mark, onKeyDown, layer } = useTips();
  const HH = 130, padL = 34, padR = 14, padT = 8, padB = 20;
  const used = weeks.map((w, i) => ({ w, i })).filter(x => x.w.prompts > 0);
  const t = ticks(Math.max(1, ...used.map(x => val(x.w))));
  const max = t[t.length - 1];
  const x = (i: number) => padL + (weeks.length <= 1 ? (W - padL - padR) / 2 : (i / (weeks.length - 1)) * (W - padL - padR));
  const y = (v: number) => padT + (HH - padT - padB) * (1 - v / max);
  // a week with no prompts breaks the line instead of drawing it down to 0
  let d = '', prev = -2;
  for (const { w, i } of used) { d += `${i === prev + 1 ? 'L' : 'M'}${x(i).toFixed(1)},${y(val(w)).toFixed(1)}`; prev = i; }
  const lastU = used[used.length - 1];
  return (
    <div className="aline">
      <h4 className="subq">{title}</h4>
      <div ref={ref}><div ref={box} className="tipbox" onKeyDown={onKeyDown}>
        <svg width={W} height={HH} viewBox={`0 0 ${W} ${HH}`} className="uchart" role="group" aria-labelledby={`${id}-t`} aria-describedby={`${id}-d`}>
          <title id={`${id}-t`}>{title}, by week</title>
          <desc id={`${id}-d`}>{used.map(({ w }) => `week of ${dayName(w.week, false)}: ${fmt(val(w))}`).join('; ')}.</desc>
          {t.map(v => <g key={v}><line x1={padL} x2={W - padR} y1={y(v)} y2={y(v)} className="grid" /><text x={padL - 6} y={y(v) + 4} textAnchor="end">{v}</text></g>)}
          {weeks.map((w, i) => (weeks.length <= 6 || i % 2 === (weeks.length - 1) % 2) && <text key={w.week} className="xl" x={x(i)} y={HH - 5} textAnchor={i === weeks.length - 1 && weeks.length > 1 ? 'end' : i === 0 && weeks.length > 1 ? 'start' : 'middle'}>{dayName(w.week, false)}</text>)}
          <path d={d} className="pline" />
          {used.map(({ w, i }) => <g key={w.week}>
            <circle cx={x(i)} cy={y(val(w))} r={4} className="pdot" />
            <circle cx={x(i)} cy={y(val(w))} r={12} className="phit" {...mark({ value: fmt(val(w)), label: `week of ${dayName(w.week)}`, extra: [`${w.prompts} prompt${w.prompts === 1 ? '' : 's'}`] })} />
          </g>)}
          {lastU && <text x={x(lastU.i)} y={y(val(lastU.w)) - 9} textAnchor={lastU.i === weeks.length - 1 && weeks.length > 1 ? 'end' : 'middle'} className="endlbl">{fmt(val(lastU.w))}</text>}
        </svg>
        {layer}
      </div></div>
    </div>
  );
}

const num = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(1));

export function AutonomyCard({ r, busy, span = 6 }: { r: AutonomyReport | null; busy?: boolean; span?: number }) {
  const active = r?.weeks.filter(w => w.prompts > 0) ?? [];
  return (
    <ChartCard id="autonomy" periodBound span={span} busy={busy} question="Am I delegating more, or babysitting?"
      how="Per week: the median number of tool calls each of your prompts led to, and the longest run of tool calls with no human turn in between. Sub-agents' calls count toward the prompt that started them; only your own prompts are human turns.">
      {!r ? <Empty>Loading…</Empty> : !active.length ? <Empty>No prompts in this period.</Empty> : (
        <>
          {active.length < 2 && <div className="sub anote">Only one week with prompts so far: a trend needs at least two. Pick a longer period if history allows.</div>}
          <div className="lines">
            <WeekLine id="au-med" title="Tool calls per prompt (median)" weeks={r.weeks} val={w => w.medianTools} fmt={num} />
            <WeekLine id="au-max" title="Longest run without you" weeks={r.weeks} val={w => w.maxRun} fmt={v => `${v} calls`} />
          </div>
        </>
      )}
    </ChartCard>
  );
}

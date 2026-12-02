import type { AutonomyReport, AutonomyWeek } from '@av/shared';
import { ChartCard, Empty, dayName, ticks, useTips, useWidth } from './kit';

/** Weekly bars with each value written on top (one measure per chart: the two differ by an order of magnitude). */
function WeekBars({ id, title, weeks, val, fmt }: { id: string; title: string; weeks: AutonomyWeek[]; val: (w: AutonomyWeek) => number; fmt: (v: number) => string }) {
  const [ref, W] = useWidth(240, 600);
  const { box, mark, onKeyDown, layer } = useTips();
  const HH = 140, padL = 8, padR = 8, padT = 18, padB = 20;
  const t = ticks(Math.max(1, ...weeks.filter(w => w.prompts > 0).map(val)));
  const max = t[t.length - 1];
  const slot = (W - padL - padR) / Math.max(1, weeks.length), bw = Math.max(8, Math.min(46, slot * 0.62));
  const cx = (i: number) => padL + slot * i + slot / 2;
  const y = (v: number) => padT + (HH - padT - padB) * (1 - v / max);
  return (
    <div className="aline">
      <h4 className="subq">{title}</h4>
      <div ref={ref}><div ref={box} className="tipbox wbars" onKeyDown={onKeyDown}>
        <svg id={id} width={W} height={HH} viewBox={`0 0 ${W} ${HH}`} className="uchart" role="group" aria-labelledby={`${id}-t`} aria-describedby={`${id}-d`}>
          <title id={`${id}-t`}>{title}, by week</title>
          <desc id={`${id}-d`}>{weeks.filter(w => w.prompts > 0).map(w => `week of ${dayName(w.week, false)}: ${fmt(val(w))}`).join('; ')}.</desc>
          <line x1={padL} x2={W - padR} y1={y(0)} y2={y(0)} className="grid" />
          {weeks.map((w, i) => {
            const last = i === weeks.length - 1;
            return <g key={w.week}>
              {w.prompts > 0 && <>
                <rect x={cx(i) - bw / 2} y={y(val(w))} width={bw} height={Math.max(1, y(0) - y(val(w)))} rx={3} className={`wbar${last ? ' now' : ''}`}
                  {...mark({ value: fmt(val(w)), label: `week of ${dayName(w.week)}`, extra: [`${w.prompts} prompt${w.prompts === 1 ? '' : 's'}`] })} />
                <text className="bval" x={cx(i)} y={y(val(w)) - 5} textAnchor="middle">{num(val(w))}</text>
              </>}
              {(weeks.length <= 8 || i % 2 === (weeks.length - 1) % 2) && <text className="xl" x={cx(i)} y={HH - 5} textAnchor="middle">{dayName(w.week, false)}</text>}
            </g>;
          })}
        </svg>
        {layer}
      </div></div>
    </div>
  );
}

/** the answer in words: this week's median against the week before */
export function autonomyVerdict(weeks: AutonomyWeek[]): string | null {
  const used = weeks.filter(w => w.prompts > 0);
  if (used.length < 2) return null;
  const a = used[used.length - 2].medianTools, b = used[used.length - 1].medianTools;
  const trend = b > a * 1.15 ? `up from ${num(a)} — you're delegating more` : b < a * 0.85 ? `down from ${num(a)} — more back-and-forth with you` : `about the same as before (${num(a)})`;
  return `This week: ${num(b)} tool call${b === 1 ? '' : 's'} per prompt, ${trend}.`;
}

const num = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(1));

export function AutonomyCard({ r, busy, span = 6 }: { r: AutonomyReport | null; busy?: boolean; span?: number }) {
  const active = r?.weeks.filter(w => w.prompts > 0) ?? [];
  return (
    <ChartCard id="autonomy" periodBound span={span} busy={busy} question="Am I delegating more, or babysitting?"
      how="Per week: the median number of tool calls each of your prompts led to, and the longest run of tool calls with no human turn in between. Sub-agents' calls count toward the prompt that started them; only your own prompts are human turns.">
      {!r ? <Empty>Loading…</Empty> : !active.length ? <Empty>No prompts in this period.</Empty> : (
        <>
          {autonomyVerdict(r.weeks) && <div className="sub verdict">{autonomyVerdict(r.weeks)}</div>}
          {active.length < 2 && <div className="sub anote">Only one week with prompts so far: a trend needs at least two. Pick a longer period if history allows.</div>}
          <div className="lines">
            <WeekBars id="au-med" title="Tool calls per prompt (median)" weeks={r.weeks} val={w => w.medianTools} fmt={num} />
            <WeekBars id="au-max" title="Longest run without you (tool calls)" weeks={r.weeks} val={w => w.maxRun} fmt={v => `${num(v)} calls`} />
          </div>
        </>
      )}
    </ChartCard>
  );
}

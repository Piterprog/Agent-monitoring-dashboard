import type { LimitPaceReport, PaceWindow, PastWeek } from '@av/shared';
import { ChartCard, Empty, dayName, pctPts, useTips, useWidth, when, whenRange } from './kit';

const H = 3_600_000;
const NAME = { fiveHour: 'Current session (5-hour)', sevenDay: 'Current week' } as const;

/** Where the window is against an even pace (0% at the start → 100% at the reset). */
export function paceVerdict(w: PaceWindow, now: number): string {
  const even = Math.min(100, Math.max(0, ((now - w.start) / (w.resetsAt - w.start)) * 100));
  const diff = w.usedPct - even;
  const vs = Math.abs(diff) < 3 ? 'on even pace' : diff > 0 ? `${Math.round(diff)} pts ahead of even pace` : `${Math.round(-diff)} pts behind even pace`;
  if (!w.forecast) return `${vs} · too early to forecast`;
  // ahead of even pace says why it runs out; on or behind it, the recent rate is the reason
  if (w.forecast.beforeReset && w.forecast.runsOutAt) return `${diff >= 3 ? vs : `${vs}, but faster lately`} · at this pace it runs out ${w.forecast.range ? `between ${whenRange(w.forecast.range.early, w.forecast.range.late).replace(/–|\s–\s/, ' and ')}` : when(w.forecast.runsOutAt)}, before the reset`;
  return `${vs} · at this pace ≈ ${Math.round(w.atResetPct ?? w.usedPct)}% at the reset`;
}

function WindowChart({ w, now }: { w: PaceWindow; now: number }) {
  const [ref, W] = useWidth(260, 460);
  const { box, mark, onKeyDown, layer } = useTips();
  const HH = 190, padL = 34, padR = 12, padT = 10, padB = 22;
  const iw = W - padL - padR, ih = HH - padT - padB;
  const x = (t: number) => padL + ((t - w.start) / (w.resetsAt - w.start)) * iw;
  const y = (p: number) => padT + ih - (Math.min(100, Math.max(0, p)) / 100) * ih;
  const line = w.points.map((p, i) => `${i ? 'L' : 'M'}${x(p.ts).toFixed(1)},${y(p.usedPct).toFixed(1)}`).join('');
  const last = w.points[w.points.length - 1];
  const area = w.points.length > 1 ? `${line}L${x(last.ts).toFixed(1)},${y(0)}L${x(w.points[0].ts).toFixed(1)},${y(0)}Z` : '';
  // the forecast tail: from now at the current pace, to the reset or to 100%
  let tail: { x2: number; y2: number; at: number; pct: number } | null = null;
  if (w.forecast && w.forecast.ratePctPerHour > 0) {
    const end = w.forecast.beforeReset && w.forecast.runsOutAt ? Math.min(w.forecast.runsOutAt, w.resetsAt) : w.resetsAt;
    const pct = Math.min(100, w.usedPct + (w.forecast.ratePctPerHour * (end - now)) / H);
    tail = { x2: x(end), y2: y(pct), at: end, pct };
  }
  // the week: a gridline at each local midnight, the day's name centred on its noon (the window starts and resets mid-day)
  const midnights: number[] = [];
  if (w.window === 'sevenDay') { const d = new Date(w.start); d.setHours(24, 0, 0, 0); for (let t = d.getTime(); t < w.resetsAt; ) { midnights.push(t); const n = new Date(t); n.setDate(n.getDate() + 1); t = n.getTime(); } }
  const noons = w.window === 'sevenDay'
    ? [w.start, ...midnights].map(t => { const d = new Date(t); d.setHours(12, 0, 0, 0); return d.getTime(); }).filter(t => t > w.start && t < w.resetsAt)
    : [];
  const xt = w.window === 'sevenDay' ? noons : Array.from({ length: 6 }, (_, i) => w.start + i * H);
  const lbl = (t: number) => { const d = new Date(t); return w.window === 'sevenDay' ? ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getDay()] : `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
  const anchor = (i: number) => (w.window === 'sevenDay' ? 'middle' : i === 0 ? 'start' : i === xt.length - 1 ? 'end' : 'middle');
  const even = (t: number) => ((t - w.start) / (w.resetsAt - w.start)) * 100;
  const title = `${NAME[w.window]}: ${Math.round(w.usedPct)}% used`;
  return (
    <div className="apane">
      <div className="apane-h"><b>{NAME[w.window]}</b> <span className="mono">{Math.round(w.usedPct)}% used</span> <span className="sub">· resets {when(w.resetsAt)}</span></div>
      <div className="sub verdict">{paceVerdict(w, now)}</div>
      <div ref={ref} className="achart" ><div ref={box} className="tipbox" onKeyDown={onKeyDown}>
        <svg width={W} height={HH} viewBox={`0 0 ${W} ${HH}`} className="uchart" role="group" aria-labelledby={`pt-${w.window}`} aria-describedby={`pd-${w.window}`}>
          <title id={`pt-${w.window}`}>{title}</title>
          <desc id={`pd-${w.window}`}>Used % of the limit over the window, from its start to the reset {when(w.resetsAt)}. The dashed diagonal is an even pace (0% at the start, 100% at the reset). {tail ? `The dashed tail is the forecast: about ${Math.round(tail.pct)}% by ${when(tail.at)}.` : ''}</desc>
          {[0, 25, 50, 75, 100].map(p => <g key={p}><line x1={padL} x2={W - padR} y1={y(p)} y2={y(p)} className="grid" /><text x={padL - 6} y={y(p) + 4} textAnchor="end">{p}%</text></g>)}
          {midnights.map(t => <line key={'m' + t} className="dayl grid" x1={x(t)} x2={x(t)} y1={padT} y2={padT + ih} />)}
          {xt.map((t, i) => <text key={t} className="xt" x={x(t)} y={HH - 6} textAnchor={anchor(i)}>{lbl(t)}</text>)}
          <line x1={x(w.start)} y1={y(0)} x2={x(w.resetsAt)} y2={y(100)} className="even" />
          <line x1={x(now)} x2={x(now)} y1={padT} y2={y(0)} className="nowline" />
          {area && <path d={area} className="wash" />}
          <path d={line} className="pline" />
          {tail && <line x1={x(now)} y1={y(w.usedPct)} x2={tail.x2} y2={tail.y2} className="ftail" />}
          {w.points.map((p, i) => <circle key={p.ts + ':' + i} cx={x(p.ts)} cy={y(p.usedPct)} r={i === w.points.length - 1 ? 4 : 10} className={i === w.points.length - 1 ? 'pend' : 'phit'}
            {...mark({ value: `${Math.round(p.usedPct)}% used`, label: i === w.points.length - 1 ? `now (${when(p.ts)})` : when(p.ts), extra: [`even pace: ${Math.round(even(p.ts))}%`] })} />)}
          {tail && <circle cx={tail.x2} cy={tail.y2} r={10} className="phit" {...mark({ value: `≈ ${Math.round(tail.pct)}%`, label: `forecast for ${when(tail.at)}`, extra: [w.forecast?.beforeReset ? 'runs out before the reset' : 'at the reset'] })} />}
        </svg>
        {/* the two dashed lines, named on the chart (they were only in the hidden description) */}
        <div className="plegend sub" aria-hidden="true"><span><svg width="18" height="6"><line x1="0" y1="3" x2="18" y2="3" className="even" /></svg>Even pace</span>{tail && <span><svg width="18" height="6"><line x1="0" y1="3" x2="18" y2="3" className="ftail" /></svg>Forecast</span>}</div>
        {layer}
      </div></div>
    </div>
  );
}

function PastCard({ p }: { p: PastWeek }) {
  const W = 150, HH = 44;
  const x = (t: number) => ((t - p.start) / (p.resetsAt - p.start)) * W;
  const y = (v: number) => HH - 2 - (Math.min(100, v) / 100) * (HH - 4);
  const d = p.points.map((q, i) => `${i ? 'L' : 'M'}${x(q.ts).toFixed(1)},${y(q.usedPct).toFixed(1)}`).join('');
  const from = p.partial && p.points.length ? p.points[0]!.ts : p.start; // readings that start mid-week (an early reset, a late helper) say from when
  const span = when(from, false) === when(p.resetsAt, false) ? when(p.resetsAt, false) : `${when(from, false)} – ${when(p.resetsAt, false)}`;
  const label = `Week ${span}: ${Math.round(p.finalPct)}% used${p.peakDay ? `, peak day ${dayName(p.peakDay.day)} (+${pctPts(p.peakDay.pct)})` : ''}${p.partial ? ', readings start mid-week' : ''}`;
  return (
    <li className="pastw" tabIndex={0} aria-label={label} title={label}>
      <div className="sub">{span}{/* a week reset early and the one after it end the same day: the first reading tells them apart */}</div>
      <svg width={W} height={HH} viewBox={`0 0 ${W} ${HH}`} aria-hidden="true"><line x1={0} y1={y(0)} x2={W} y2={y(100)} className="even" /><path d={d} className="pline thin" /></svg>
      <div><b className="mono">{Math.round(p.finalPct)}%</b> <span className="sub">final</span></div>
      <div className="sub">{p.peakDay ? <>peak {dayName(p.peakDay.day)} · +{pctPts(p.peakDay.pct)}</> : 'peak day unknown'}{p.partial ? ' · readings start mid-week' : ''}</div>
    </li>
  );
}

export function PaceCard({ r, now, onSettings, perToken = false, limitsCard = true }: { r: LimitPaceReport | null; now: number; onSettings?: () => void; /** an API key: no plan limits at all */ perToken?: boolean; /** the Plan & limits card is shown above this one */ limitsCard?: boolean }) {
  const has = r && (r.current.fiveHour || r.current.sevenDay);
  return (
    <ChartCard id="pace" question="Will I run out before the reset?" how={<>% of each plan limit used over its window (from Claude Code via the statusline helper), against an even pace from 0% at the start to 100% at the reset; the dashed tail is the dashboard's forecast. Not affected by the period.</>}>
      {!r ? <Empty>Loading…</Empty> : !r.since ? (
        // one call to action on the screen: the Plan & limits card above has the install command
        <Empty>{perToken ? 'An API key has no plan limits — this card fills in on a Claude plan (Pro, Max, Team).'
          : limitsCard ? <>No limit readings yet — set them up in Plan &amp; limits above; the forecast starts with the first reading.</>
          : <>No limit readings yet — the limits helper in ⚙ Settings → Connections sends them; the forecast starts with the first reading.</>}</Empty>
      ) : (
        <>
          {has ? <div className="panes">{r.current.fiveHour && <WindowChart w={r.current.fiveHour} now={now} />}{r.current.sevenDay && <WindowChart w={r.current.sevenDay} now={now} />}</div>
            : <Empty>No limit window is open right now (the last reading is older than its reset).</Empty>}
          {r.past.length
            ? <><h3 className="subq">Past weekly windows</h3><ul className="pastlist">{r.past.map(p => <PastCard key={p.resetsAt} p={p} />)}</ul></>
            : <p className="pastnone">Past weeks show up here after each reset · limit history since {when(r.since)}</p>}
        </>
      )}
    </ChartCard>
  );
}

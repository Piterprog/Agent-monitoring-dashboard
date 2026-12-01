import { MODEL_FAMILIES, type ModelFamily, type ModelMixReport } from '@av/shared';
import { ChartCard, Empty, dayName, pctPts, pctShare, ticks, useTips, useWidth, when } from './kit';

export const FAMILY_LABEL: Record<ModelFamily, string> = { opus: 'Opus', sonnet: 'Sonnet', haiku: 'Haiku', fable: 'Fable', other: 'Other' };
export const FAMILY_COLOR: Record<ModelFamily, string> = { opus: 'var(--m-opus)', sonnet: 'var(--m-sonnet)', haiku: 'var(--m-haiku)', fable: 'var(--m-fable)', other: 'var(--m-other)' };

/** One line that answers the question in words. */
export function mixVerdict(r: ModelMixReport): string {
  const opus = r.total.opus, sum = MODEL_FAMILIES.reduce((a, f) => a + r.total[f], 0);
  if (sum <= 0) return 'No usage in this period.';
  const top = [...MODEL_FAMILIES].sort((a, b) => r.total[b] - r.total[a])[0];
  if (opus >= 0.9) return `Opus did ${pctShare(opus)} of the usage in this period — nearly everything ran on the most expensive model.`;
  return `${FAMILY_LABEL[top]} did the most (${pctShare(r.total[top])}); Opus ${pctShare(opus)}.`;
}

export function ModelMixCard({ r, busy }: { r: ModelMixReport | null; busy?: boolean }) {
  const [ref, W] = useWidth(300, 900);
  const tipsTop = useTips(), tipsBot = useTips();
  if (!r) return <ChartCard id="models" periodBound question="Am I spending Opus on work a cheaper model could do?" how="…"><Empty>Loading…</Empty></ChartCard>;
  const fams = MODEL_FAMILIES.filter(f => r.total[f] > 0);
  const n = r.days.length, padL = 40, padR = 8;
  const iw = W - padL - padR, slot = iw / Math.max(1, n), bw = Math.max(2, Math.min(24, slot - 4));
  const cx = (i: number) => padL + slot * i + slot / 2;
  const dayTotal = (d: ModelMixReport['days'][number]) => MODEL_FAMILIES.reduce((a, f) => a + d.byFamily[f], 0);
  const topT = ticks(Math.max(0, ...r.days.map(d => dayTotal(d) * 100)));
  const topMax = topT[topT.length - 1] || 1;
  const H1 = 150, ih1 = H1 - 12;
  const burnT = ticks(Math.max(0, ...r.days.map(d => d.burnPct ?? 0)));
  const burnMax = burnT[burnT.length - 1] || 1;
  const H2 = 96, ih2 = H2 - 26;
  const every = labelEvery(slot);
  const empty = fams.length === 0;
  return (
    <ChartCard id="models" periodBound busy={busy} question="Am I spending Opus on work a cheaper model could do?"
      how="Top: each day's share of the period's usage (weighted by API prices), stacked by model family. Bottom: weekly-limit % burned that day, from the rise between limit readings.">
      {empty ? <Empty>No usage in this period.</Empty> : (
        <>
          <div className="sub verdict">{mixVerdict(r)}</div>
          <h4 className="subq">Share of the period's usage, per day</h4>
          <div ref={ref} className="achart">
            <div ref={tipsTop.box} className="tipbox" onKeyDown={tipsTop.onKeyDown}>
              <svg width={W} height={H1} viewBox={`0 0 ${W} ${H1}`} className="uchart" role="group" aria-labelledby="mm-t" aria-describedby="mm-d">
                <title id="mm-t">Share of usage by model family, per day</title>
                <desc id="mm-d">{r.days.length} days. Over the period: {fams.map(f => `${FAMILY_LABEL[f]} ${pctShare(r.total[f])}`).join(', ')}.</desc>
                {topT.map(t => { const yy = 4 + ih1 - (t / topMax) * ih1; return <g key={t}><line x1={padL} x2={W - padR} y1={yy} y2={yy} className="grid" /><text x={padL - 6} y={yy + 4} textAnchor="end">{t}%</text></g>; })}
                {r.days.map((d, i) => {
                  let y = 4 + ih1;
                  const parts = fams.map((f, k) => {
                    const h = ((d.byFamily[f] * 100) / topMax) * ih1;
                    if (h <= 0) return null;
                    y -= h;
                    const gap = k > 0 && y + h < 4 + ih1 ? 2 : 0;
                    return <rect key={f} x={cx(i) - bw / 2} y={y} width={bw} height={Math.max(0.5, h - gap)} rx={Math.min(2, bw / 4)} fill={FAMILY_COLOR[f]} className="seg-r"
                      {...tipsTop.mark({ value: pctShare(d.byFamily[f]), label: `${FAMILY_LABEL[f]} · ${dayName(d.day)}`, extra: [`day total ${pctShare(dayTotal(d))} of the period`] })} />;
                  });
                  return <g key={d.day}>{parts}</g>;
                })}
              </svg>
              {tipsTop.layer}
            </div>
            <div className="legend" aria-label="Model families">{fams.map(f => <span key={f}><i style={{ background: FAMILY_COLOR[f] }} />{FAMILY_LABEL[f]} {pctShare(r.total[f])}</span>)}</div>
            <h4 className="subq">Weekly limit burned per day</h4>
            {r.beforeHistory && <p className="burnnote sub">+{pctPts(r.beforeHistory.pct)} of this week was used before limit history began ({when(r.beforeHistory.since)}) — it cannot be placed on a day.</p>}
            {!r.burnKnown ? <div className="sub">No weekly limit readings in this period (they start when the statusline helper is installed).</div> : (
              <div ref={tipsBot.box} className="tipbox" onKeyDown={tipsBot.onKeyDown}>
                <svg width={W} height={H2} viewBox={`0 0 ${W} ${H2}`} className="uchart" role="group" aria-labelledby="mb-t" aria-describedby="mb-d">
                  <title id="mb-t">Weekly limit % burned per day</title>
                  <desc id="mb-d">Percentage points of the weekly limit used each day; days before the first reading are blank.</desc>
                  {burnT.map(t => { const yy = 4 + ih2 - (t / burnMax) * ih2; return <g key={t}><line x1={padL} x2={W - padR} y1={yy} y2={yy} className="grid" /><text x={padL - 6} y={yy + 4} textAnchor="end">{t}%</text></g>; })}
                  {r.days.map((d, i) => {
                    const h = d.burnPct === null ? 0 : (d.burnPct / burnMax) * ih2;
                    return <g key={d.day}>
                      {d.burnPct !== null && <rect x={cx(i) - bw / 2} y={4 + ih2 - Math.max(h, 1)} width={bw} height={Math.max(h, 1)} rx={Math.min(2, bw / 4)} className="burn"
                        {...tipsBot.mark({ value: `${pctPts(d.burnPct)} of the weekly limit`, label: dayName(d.day) })} />}
                      {(n - 1 - i) % every === 0 && <text x={cx(i)} y={H2 - 6} textAnchor="middle">{d.day.slice(5)}</text>}
                    </g>;
                  })}
                </svg>
                {tipsBot.layer}
              </div>
            )}
          </div>
          <details className="atable"><summary>Table</summary>
            <table><thead><tr><th>Day</th>{fams.map(f => <th key={f}>{FAMILY_LABEL[f]}</th>)}<th>Weekly limit burned</th></tr></thead>
              <tbody>{r.days.map(d => <tr key={d.day}><td>{dayName(d.day)}</td>{fams.map(f => <td key={f} className="mono">{pctShare(d.byFamily[f])}</td>)}<td className="mono">{d.burnPct === null ? '—' : pctPts(d.burnPct)}</td></tr>)}</tbody></table>
          </details>
        </>
      )}
    </ChartCard>
  );
}

/** label every Nth day so that labels are at least ~72 px apart ("11-30" plus breathing room) */
export function labelEvery(slot: number): number {
  return slot > 0 ? Math.max(1, Math.ceil(72 / slot)) : 1;
}

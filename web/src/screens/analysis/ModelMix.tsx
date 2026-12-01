import { MODEL_FAMILIES, type ModelFamily, type ModelMixReport } from '@av/shared';
import { ChartCard, Empty, dayName, pctPts, pctShare, ticks, useTips, useWidth, when } from './kit';

export const FAMILY_LABEL: Record<ModelFamily, string> = { opus: 'Opus', sonnet: 'Sonnet', haiku: 'Haiku', fable: 'Fable', other: 'Other' };
export const FAMILY_COLOR: Record<ModelFamily, string> = { opus: 'var(--m-opus)', sonnet: 'var(--m-sonnet)', haiku: 'var(--m-haiku)', fable: 'var(--m-fable)', other: 'var(--m-other)' };

/** One line that answers the question in words. */
export function mixVerdict(r: ModelMixReport): string {
  const opus = r.total.opus, sum = MODEL_FAMILIES.reduce((a, f) => a + r.total[f], 0);
  if (sum <= 0) return 'No usage in this period.';
  const light = (r.opusWork ?? []).filter(w => w.light).reduce((a, w) => a + w.share, 0);
  if (light >= 0.01) return `${pctShare(light)} of the period's usage was Opus doing read-only work (searching, fetching) — a cheaper model usually does it as well.`;
  const top = [...MODEL_FAMILIES].sort((a, b) => r.total[b] - r.total[a])[0];
  if (opus >= 0.9) return `Opus did ${pctShare(opus)} of the usage in this period — nearly everything ran on the most expensive model.`;
  return `${FAMILY_LABEL[top]} did the most (${pctShare(r.total[top])}); Opus ${pctShare(opus)}.`;
}

const workName = (t: string) => (t === 'main' ? 'Main conversation' : t);

export function ModelMixCard({ r, busy }: { r: ModelMixReport | null; busy?: boolean }) {
  const [ref, W] = useWidth(300, 1200);
  const tipsBot = useTips();
  if (!r) return <ChartCard id="models" periodBound question="Am I spending Opus on work a cheaper model could do?" how="…"><Empty>Loading…</Empty></ChartCard>;
  const fams = MODEL_FAMILIES.filter(f => r.total[f] > 0);
  const total = fams.reduce((a, f) => a + r.total[f], 0) || 1;
  const work = r.opusWork ?? [];
  const workMax = Math.max(1e-9, ...work.map(w => w.share));
  // the burn chart starts at the first day with a weekly limit reading: no row of empty days before it
  const burnDays = r.days.filter(d => d.burnPct !== null);
  const n = burnDays.length, padL = 40, padR = 8;
  // a day is at most 80 px wide (room for its label): two days of history are two bars at the left, not two islands in a wide chart
  const iw = W - padL - padR, slot = Math.min(80, iw / Math.max(1, n)), bw = Math.max(2, Math.min(28, slot - 6));
  const cx = (i: number) => padL + slot * i + slot / 2;
  const burnT = ticks(Math.max(0, ...burnDays.map(d => d.burnPct ?? 0)));
  const burnMax = burnT[burnT.length - 1] || 1;
  const H2 = 96, ih2 = H2 - 26;
  const every = labelEvery(slot);
  const empty = fams.length === 0;
  return (
    <ChartCard id="models" periodBound busy={busy} question="Am I spending Opus on work a cheaper model could do?"
      how="The bar: the period's usage (weighted by API prices) by model family. The list: Opus usage by who did it — the main conversation or a sub-agent type — as a share of all the period's usage; read-only kinds (Explore, web-fetch, claude-code-guide, statusline-setup) are marked as work a cheaper model usually handles. Bottom: weekly-limit % burned per day, from the rise between limit readings.">
      {empty ? <Empty>No usage in this period.</Empty> : (
        <>
          <div className="sub verdict">{mixVerdict(r)}</div>
          <div className="mixbar" role="img" aria-label={`Usage by model: ${fams.map(f => `${FAMILY_LABEL[f]} ${pctShare(r.total[f])}`).join(', ')}`}>
            {fams.map(f => <i key={f} data-family={f} style={{ flexGrow: r.total[f] / total, background: FAMILY_COLOR[f] }} title={`${FAMILY_LABEL[f]} ${pctShare(r.total[f])}`} />)}
          </div>
          <div className="legend" aria-label="Model families">{fams.map(f => <span key={f}><i style={{ background: FAMILY_COLOR[f] }} />{FAMILY_LABEL[f]} {pctShare(r.total[f])}</span>)}</div>
          {work.length > 0 && <div className="opuswork">
            <h4 className="subq">Opus work, by agent <span className="sub">share of the period's usage</span></h4>
            {work.slice(0, 8).map(w => <div key={w.type} className={`abar${w.light ? ' light' : ''}`}>
              <span className="t" title={w.type}><span className="tn">{workName(w.type)}</span>{w.light && <em className="cheaper" title="This agent only searches and reads (no edits, no decisions). Haiku usually does that as well as Opus, for a fraction of your limit — set it as the agent's model.">→ Haiku would do</em>}</span>
              <div className="b"><div className="fopus" style={{ width: `${(w.share / workMax) * 100}%` }} /></div>
              <span className="v mono">{pctShare(w.share)} · {w.runs} {w.type === 'main' ? (w.runs === 1 ? 'session' : 'sessions') : (w.runs === 1 ? 'run' : 'runs')}</span>
            </div>)}
          </div>}
          <div ref={ref} className="achart">
            <h4 className="subq">Weekly limit burned per day</h4>
            {r.beforeHistory && <p className="burnnote sub">+{pctPts(r.beforeHistory.pct)} of this week was used before limit history began ({when(r.beforeHistory.since)}) — it cannot be placed on a day.</p>}
            {!r.burnKnown ? <div className="sub">No weekly limit readings in this period (they start when the statusline helper is installed).</div> : (
              <div ref={tipsBot.box} className="tipbox burnchart" onKeyDown={tipsBot.onKeyDown}>
                <svg width={W} height={H2} viewBox={`0 0 ${W} ${H2}`} className="uchart" role="group" aria-labelledby="mb-t" aria-describedby="mb-d">
                  <title id="mb-t">Weekly limit % burned per day</title>
                  <desc id="mb-d">Percentage points of the weekly limit used each day, from the first day with a limit reading.</desc>
                  {burnT.map(t => { const yy = 4 + ih2 - (t / burnMax) * ih2; return <g key={t}><line x1={padL} x2={W - padR} y1={yy} y2={yy} className="grid" /><text x={padL - 6} y={yy + 4} textAnchor="end">{t}%</text></g>; })}
                  {burnDays.map((d, i) => {
                    const h = ((d.burnPct ?? 0) / burnMax) * ih2;
                    return <g key={d.day}>
                      <rect x={cx(i) - bw / 2} y={4 + ih2 - Math.max(h, 1)} width={bw} height={Math.max(h, 1)} rx={Math.min(2, bw / 4)} className="burn"
                        {...tipsBot.mark({ value: `${pctPts(d.burnPct ?? 0)} of the weekly limit`, label: dayName(d.day) })} />
                      {(n - 1 - i) % every === 0 && <text className="dlabel" x={cx(i)} y={H2 - 6} textAnchor="middle">{d.day.slice(5)}</text>}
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

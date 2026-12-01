import type { AutonomyReport, LimitPaceReport, ModelMixReport, RhythmReport } from '@av/shared';
import { Num } from '../../motion/Num';
import { dur, pctShare, when, whenRange } from './kit';

export interface GlanceTile { label: string; value: number; format: (n: number) => string; sub: string; tone: 'ok' | 'warn' | 'plain' }

const pct = (n: number) => `${Math.floor(n)}%`;
const hhmm = (ts: number) => { const d = new Date(ts); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };

/** The answers first: one number per question, from the same reports the charts below draw. Unknowns are left out, never shown as 0. */
export function glance({ pace, rhythm, models, autonomy, now }: { pace: LimitPaceReport | null; rhythm: RhythmReport | null; models: ModelMixReport | null; autonomy: AutonomyReport | null; now: number }): GlanceTile[] {
  const out: GlanceTile[] = [];
  const wk = pace?.current.sevenDay, fh = pace?.current.fiveHour;
  if (wk) {
    const f = wk.forecast;
    out.push({
      label: 'Weekly limit', value: wk.usedPct, format: pct,
      tone: f?.beforeReset ? 'warn' : 'ok',
      sub: f?.beforeReset && f.runsOutAt ? `runs out ${f.range ? whenRange(f.range.early, f.range.late) : when(f.runsOutAt)} · before the reset`
        : `${wk.atResetPct !== null ? `≈${Math.round(wk.atResetPct)}% at the reset · ` : ''}resets ${when(wk.resetsAt, false)}`,
    });
  }
  if (fh) {
    const f = fh.forecast;
    out.push({
      label: 'Current session', value: fh.usedPct, format: pct,
      tone: f?.beforeReset ? 'warn' : 'ok',
      sub: f?.beforeReset && f.runsOutAt ? `runs out ${f.range ? `${hhmm(f.range.early)}–${hhmm(f.range.late)}` : hhmm(f.runsOutAt)} · resets ${hhmm(fh.resetsAt)}`
        : `${fh.atResetPct !== null ? `≈${Math.round(fh.atResetPct)}% at the reset · ` : ''}resets ${hhmm(fh.resetsAt)}`,
    });
  }
  if (rhythm?.days.length) {
    const min = rhythm.days.reduce((a, d) => a + d.activeMin, 0);
    const active = rhythm.days.filter(d => d.activeMin > 0).length;
    if (min > 0) out.push({ label: 'Active time', value: min, format: n => dur(n * 60_000), sub: `${active} of ${rhythm.days.length} days`, tone: 'plain' });
  }
  const weeks = autonomy?.weeks.filter(w => w.prompts > 0) ?? [];
  const last = weeks.at(-1), prev = weeks.at(-2);
  if (last) {
    const trend = prev ? (last.medianTools > prev.medianTools ? `up from ${prev.medianTools} last week` : last.medianTools < prev.medianTools ? `down from ${prev.medianTools} last week` : 'same as last week') : 'this week';
    out.push({ label: 'Tool calls per prompt', value: last.medianTools, format: n => (Number.isInteger(n) ? String(n) : n.toFixed(1)), sub: `${trend} · longest run ${last.maxRun}`, tone: 'plain' });
  }
  if (models) {
    const sum = Object.values(models.total).reduce((a, b) => a + b, 0);
    if (sum > 0) out.push({ label: 'Opus share', value: (models.total.opus / sum) * 100, format: n => pctShare(n / 100), sub: 'of the period\'s usage', tone: 'plain' });
  }
  void now;
  return out;
}

/** The strip of answers above the charts: big live numbers that roll to their new value on each refresh. */
export function Glance({ tiles, busy }: { tiles: GlanceTile[]; /** a new period is loading: the numbers shown are the previous one's */ busy?: boolean }) {
  if (!tiles.length) return null;
  return (
    <section className={`glance${busy ? ' busy' : ''}`} aria-label="At a glance" aria-busy={busy || undefined}>
      {tiles.map(t => (
        <div key={t.label} className={`gl ${t.tone}`}>
          <span className="gl-l">{t.label}</span>
          <Num className="gl-v" value={t.value} format={t.format} />
          <span className="gl-s">{t.sub}</span>
        </div>
      ))}
    </section>
  );
}

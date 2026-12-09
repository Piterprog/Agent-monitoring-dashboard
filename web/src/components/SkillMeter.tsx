import { SKILL_RANKS, type LibraryEntry, type SkillReport } from '@av/shared';

const DAY = 86_400_000;
const label = (id: string) => SKILL_RANKS.find(r => r.id === id)?.label ?? id;
const dayMs = (d: string) => Date.parse(`${d}T00:00:00Z`);

/** the change over the last 7 days: today's score against the first sample of the week (null without one) */
export function weekDelta(s: SkillReport, now: number): number | null {
  const from = now - 7 * DAY;
  const first = s.history.find(h => dayMs(h.day) >= from - DAY);
  return first && s.history.length > 1 && first !== s.history[s.history.length - 1] ? s.score - first.score : null;
}

/** 30 days as a line (x by date, y 0–100) */
function Spark({ s, now }: { s: SkillReport; now: number }) {
  // a line needs a week of samples: two days drew a stray dash at the right end
  const h = s.history;
  if (h.length < 5 || dayMs(h[h.length - 1].day) - dayMs(h[0].day) < 7 * DAY) return null;
  const x0 = now - 30 * DAY, pts = s.history.map(h => `${Math.max(0, Math.min(100, (dayMs(h.day) - x0) / (30 * DAY) * 100)).toFixed(1)},${(30 - h.score * 0.28).toFixed(1)}`).join(' ');
  return <svg className="sk-spark" viewBox="0 0 100 30" preserveAspectRatio="none" aria-hidden="true"><polyline points={pts} /></svg>;
}

/**
 * Your Claude Code level: a scale Beginner → Expert with your score from your own habits, how it moved this week,
 * the last 30 days, and the habits that get you to the next rank (each opens its guide).
 */
export function SkillMeter({ skill, entries, onShow, now = Date.now() }: { skill: SkillReport; entries: LibraryEntry[]; onShow: (id: string) => void; now?: number }) {
  const rank = label(skill.rank), d = weekDelta(skill, now);
  const title = (id: string) => entries.find(e => e.id === id)?.title ?? id;
  return (
    <div className="sk-meter">
      <div className="sk-head">
        <span className="hb-k">Your Claude Code level</span>
        <span className="sk-rank">{rank}</span>
        <span className="sk-score"><b>{skill.score}</b>/100{d !== null && d !== 0 && <span className={`sk-d ${d > 0 ? 'up' : 'down'}`}>{d > 0 ? '+' : '−'}{Math.abs(d)} in 7 days</span>}</span>
      </div>
      <div className="sk-scale" role="meter" aria-label="Your Claude Code level" aria-valuemin={0} aria-valuemax={100} aria-valuenow={skill.score} aria-valuetext={`${rank}, ${skill.score} of 100`}>
        {SKILL_RANKS.map((r, i) => {
          const to = SKILL_RANKS[i + 1]?.min ?? 100, fill = Math.max(0, Math.min(1, (skill.score - r.min) / (to - r.min)));
          return <div key={r.id} className={`sk-seg${skill.rank === r.id ? ' on' : ''}${i >= SKILL_RANKS.length - 2 ? ' end' : '' /* the top levels are short: their names end at their segment */}`} style={{ flexGrow: to - r.min }} title={`${r.label} (${r.min}+): ${r.hint}`}>
            <i style={{ width: `${Math.round(fill * 100)}%` }} />
            <span>{r.label}</span>
          </div>;
        })}
        <em className="sk-mark" style={{ left: `${skill.score}%` }} aria-hidden="true" />
      </div>
      <Spark s={skill} now={now} />
      {skill.next ? <div className="sk-next">
        <span>{skill.next.need} point{skill.next.need === 1 ? '' : 's'} to {label(skill.next.rank)}:</span>
        {skill.next.habits.map(id => <button key={id} type="button" className="sk-h" onClick={() => onShow(id)}>{title(id)}</button>)}
      </div> : <div className="sk-next"><span>The top rank. Keep your habits up.</span></div>}
    </div>
  );
}

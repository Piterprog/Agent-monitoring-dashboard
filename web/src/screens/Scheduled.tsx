import { useEffect, useState } from 'react';
import type { LiveSession, ScheduleInfo } from '@av/shared';
import { agoShort, duration, fmtWhen, shortPath } from '../format';
import { nextRun, scheduleWhat } from '../schedule';

export type SchedItem = { session: LiveSession; job: ScheduleInfo; next?: number };

/** Every task of every open session (the server lists only live ones), the soonest run first. */
export function allSchedules(sessions: LiveSession[], now: number): SchedItem[] {
  return sessions.flatMap(session => (session.schedules ?? []).map(job => ({ session, job, next: nextRun(job, now) })))
    .sort((a, b) => (a.next ?? Infinity) - (b.next ?? Infinity));
}

export const scheduledCount = (sessions: LiveSession[] | undefined) => (sessions ?? []).reduce((n, s) => n + (s.schedules?.length ?? 0), 0);

/** A live countdown: "4:32" under an hour, "1h 20m", "2d 2h". */
export function countdown(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 3600) return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  return duration(ms);
}

/** How much of the wait is over, 0–100: from the last run (or when the task was made) to the next. */
export const ringPct = (next: number, from: number, now: number) => (next <= from ? 100 : Math.round(Math.min(1, Math.max(0, (now - from) / (next - from))) * 100));

/** The clock of a task: a ring that fills up to the next run, the countdown in it, the clock time under it. */
function Clock({ job, next, now }: { job: ScheduleInfo; next?: number; now: number }) {
  const R = 30, C = 2 * Math.PI * R;
  const pct = next === undefined ? 0 : ringPct(next, Math.max(job.lastFireAt ?? 0, job.createdAt), now);
  const due = next !== undefined && next <= now;
  return (
    <div className={`st-clock${due ? ' due' : ''}`} role="timer" aria-label={next === undefined ? 'Next run not known yet' : due ? 'Running now' : `Next run at ${fmtWhen(next, now)}, in ${duration(next - now)}`}
      title={next !== undefined ? fmtWhen(next, now, true) : undefined}>
      <svg viewBox="0 0 72 72" aria-hidden="true"><circle className="st-track" cx="36" cy="36" r={R} /><circle className="st-arc" cx="36" cy="36" r={R} strokeDasharray={C} strokeDashoffset={C * (1 - pct / 100)} transform="rotate(-90 36 36)" /></svg>
      <b className="st-cd mono">{next === undefined ? '—' : due ? 'now' : countdown(next - now)}</b>
      <span className="st-at">{next === undefined ? 'next run' : due ? 'due' : `at ${fmtWhen(next, now)}`}</span>
    </div>
  );
}

const runs = (j: ScheduleInfo, now: number) => (j.fires ? `ran ${j.fires}×${j.lastFireAt ? ` · last ${agoShort(now - j.lastFireAt)}` : ''}` : 'not run yet');

/** The Scheduled tasks screen: what Claude Code runs on its own (CronCreate jobs, /loop), when next, in which session, and what each run asks. */
export function Scheduled({ sessions, onOpen }: { sessions: LiveSession[]; onOpen: (sessionId: string) => void }) {
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick(x => x + 1), 1000); return () => clearInterval(t); }, []);
  const now = Date.now();
  const items = allSchedules(sessions, now);
  return (
    <>
      <div className="hf"><div className="ptitle" style={{ marginRight: 'auto' }}><h2>Scheduled tasks</h2>
        <div className="psub">tasks Claude Code runs on its own on a schedule (<code>CronCreate</code>, <code>/loop</code>) · each runs while its session stays open</div></div></div>
      {!items.length && <div className="card st-empty">
        <b>No scheduled tasks right now.</b>
        <div className="sub">Ask Claude Code in a session to do something on a schedule — “check the deploy every 10 minutes” — or use <code>/loop</code>. The task shows here with its next run, and each run shows in that session’s chat.</div>
      </div>}
      <div className="stasks">
        {items.map(({ session: s, job: j, next }) => (
          <div key={`${s.id}:${j.id}`} className="card stask">
            <Clock job={j} next={next} now={now} />
            <div className="st-body">
              <div className="st-h"><b className="st-w">{scheduleWhat(j)}</b><span className="st-runs">{runs(j, now)}</span></div>
              <button type="button" className="st-s" onClick={() => onOpen(s.id)} title={`Open this session · ${shortPath(s.cwd)}`}><span className="st-sn">{s.name}</span><span aria-hidden="true"> ›</span></button>
              {j.reason && <div className="st-why">Why: {j.reason}</div>}
              {j.prompt && <div className="st-p">{j.prompt}</div>}
              <div className="st-meta sub">{[j.cron ? `cron ${j.cron} (local time)` : null, j.via === 'loop' ? 'Claude picks each next wake-up' : null, `created ${fmtWhen(j.createdAt, now, true)}`,
                j.expiresAt ? `ends on its own ${fmtWhen(j.expiresAt, now, true)}` : null, j.durable ? 'kept across restarts' : 'ends when its session closes'].filter(Boolean).join(' · ')}</div>
            </div>
          </div>
        ))}
      </div>
    </>
  );
}

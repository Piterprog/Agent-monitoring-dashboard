import { useEffect, useState } from 'react';
import type { LiveSession, ScheduleInfo } from '@av/shared';
import { agoShort, duration, fmtWhen, shortPath } from '../format';
import { nextRun, scheduleWhat } from '../schedule';
import { ModelBadge } from '../components/ModelBadge';

export type SchedItem = { session: LiveSession; job: ScheduleInfo; next?: number };

/** Every task of every open session (the server lists only live ones), oldest first: a steady order, so a row never jumps under the pointer after a run. */
export function allSchedules(sessions: LiveSession[], now: number): SchedItem[] {
  return sessions.flatMap(session => (session.schedules ?? []).map(job => ({ session, job, next: nextRun(job, now) })))
    .sort((a, b) => a.job.createdAt - b.job.createdAt);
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

const two = (n: number) => String(n).padStart(2, '0');
const dayStart = (t: number) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
/** The short time inside the ring (10 characters at most): today "at 23:58", tomorrow "tmrw 00:06", this week "Fri 09:00", later "Dec 12".
 *  The full date stays in the tooltip and the aria-label. */
export function ringAt(t: number, now: number): string {
  const d = new Date(t), hm = `${two(d.getHours())}:${two(d.getMinutes())}`;
  const days = Math.round((dayStart(t) - dayStart(now)) / 86_400_000);
  if (days <= 0) return `at ${hm}`;
  if (days === 1) return `tmrw ${hm}`;
  if (days < 7) return `${d.toLocaleDateString('en-US', { weekday: 'short' })} ${hm}`;
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

/** The clock of a task: a ring that fills up to the next run, the countdown in it, the clock time under it. */
function Clock({ job, next, now, running }: { job: ScheduleInfo; next?: number; now: number; running: boolean }) {
  const R = 30, C = 2 * Math.PI * R;
  const pct = next === undefined ? 0 : ringPct(next, Math.max(job.lastFireAt ?? 0, job.createdAt), now);
  const due = next !== undefined && next <= now, soon = !due && next !== undefined && next - now <= 60_000;
  return (
    <div className={`st-clock${due ? ' due' : ''}${soon ? ' soon' : ''}${running ? ' running' : ''}`} role="timer" aria-label={next === undefined ? 'Next run not known yet' : due ? 'Due now' : `Next run at ${fmtWhen(next, now)}, in ${duration(next - now)}`}
      title={next !== undefined ? fmtWhen(next, now, true) : undefined}>
      <svg viewBox="0 0 72 72" aria-hidden="true"><circle className="st-track" cx="36" cy="36" r={R} /><circle className="st-arc" cx="36" cy="36" r={R} strokeDasharray={C} strokeDashoffset={C * (1 - pct / 100)} transform="rotate(-90 36 36)" /></svg>
      <b className="st-cd mono">{next === undefined ? '—' : due ? 'now' : countdown(next - now)}</b>
      <span className="st-at">{next === undefined ? 'next run' : due ? 'due' : ringAt(next, now)}</span>
    </div>
  );
}

/** What a task does, as a title: the first sentence (or line) of its prompt, at most 90 characters; a /loop without its command. */
export function taskTitle(j: ScheduleInfo): string {
  const p = (j.prompt ?? '').replace(/^\/loop\s+/, '').trim().replace(/^\[[^\]\n]{1,160}\]\s*(?=\S)/, ''); // a leading [tag] is a label
  if (!p) return scheduleWhat(j);
  let t = p.split('\n')[0].trim();
  const m = /^(.+?[.!?])(\s|$)/.exec(t);
  if (m) t = m[1];
  // the subject before its details: "Check the log collectors (prod: …)" → "Check the log collectors"
  const cut = t.search(/\s\(|:\s|\s—\s/);
  if (cut >= 12) t = t.slice(0, cut);
  t = t.trim();
  if (t.length <= 70) return t;
  const w = t.slice(0, 70).replace(/\s+\S*$/, '');
  return (w.length >= 30 && w.length < 70 ? w : t.slice(0, 69)) + '…'; // at a word when there is one
}

const runs = (j: ScheduleInfo, now: number) => (j.fires ? `ran ${j.fires}×${j.lastFireAt ? ` · last ${agoShort(now - j.lastFireAt)}` : ''}` : 'not run yet');

/** The Scheduled tasks screen: what Claude Code runs on its own (CronCreate jobs, /loop), when next, in which session, and what each run asks. */
export function Scheduled({ sessions, onOpen, onStop, stopWhy }: { sessions: LiveSession[]; onOpen: (sessionId: string) => void;
  /** stop a task at its next run (rejects with the reason) */
  onStop?: (sessionId: string, taskId: string) => Promise<void>;
  /** why a task cannot be stopped from here (Stop is shown, disabled, with this as its tooltip) */
  stopWhy?: string }) {
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick(x => x + 1), 1000); return () => clearInterval(t); }, []);
  const now = Date.now();
  const items = allSchedules(sessions, now);
  return (
    <>
      <div className="hf"><div className="ptitle" style={{ marginRight: 'auto' }}><h1>Scheduled tasks</h1>
        <div className="psub">Tasks Claude Code runs on its own on a schedule (<code>CronCreate</code>, <code>/loop</code>) · each runs while its session stays open. Stop one here: a task lives inside its Claude Code process, so it stops at its next run. To add or change one, ask in its session’s chat</div></div></div>
      {!items.length && <div className="card st-empty">
        <b>No scheduled tasks right now.</b>
        <div className="sub">Ask Claude Code in a session to do something on a schedule — “check the deploy every 10 minutes” — or use <code>/loop</code>. The task shows here with its next run, and each run shows in that session’s chat.</div>
      </div>}
      <div className="stasks">
        {items.map(({ session: s, job: j, next }) => <TaskCard key={`${s.id}:${j.id}`} s={s} j={j} next={next} now={now} onOpen={onOpen} onStop={onStop} stopWhy={stopWhy} />)}
      </div>
    </>
  );
}

/** One task: the clock, then what it does, how often and how it ran, why (a /loop), its session and the prompt each run sends. */
function TaskCard({ s, j, next, now, onOpen, onStop, stopWhy }: { s: LiveSession; j: ScheduleInfo; next?: number; now: number; onOpen: (id: string) => void;
  onStop?: (sessionId: string, taskId: string) => Promise<void>; stopWhy?: string }) {
  const [open, setOpen] = useState(false);
  // Stop: ask → (busy) → done (the job then says "Stopping") / error
  const [stop, setStop] = useState<{ ask?: boolean; busy?: boolean; error?: string }>({});
  const doStop = () => {
    if (!onStop) return;
    setStop({ ask: true, busy: true });
    onStop(s.id, j.id).then(() => setStop({}), (e: unknown) => setStop({ ask: true, error: e instanceof Error ? e.message : 'could not stop it' }));
  };
  // a run is going on: the session works and the task ran in the last quarter hour
  const running = s.status === 'running' && !!j.lastFireAt && now - j.lastFireAt < 15 * 60_000;
  const title = taskTitle(j);
  const long = !!j.prompt && j.prompt.replace(/^\/loop\s+/, '').trim() !== title;
  const tip = [j.cron ? `cron ${j.cron} (local time)` : null, j.via === 'loop' ? 'A /loop: Claude picks each next wake-up' : null, `Created ${fmtWhen(j.createdAt, now, true)}`,
    j.expiresAt ? `Ends on its own ${fmtWhen(j.expiresAt, now, true)}` : null, j.durable ? 'Kept across restarts' : 'Ends when its session closes'].filter(Boolean).join('\n');
  return (
    <div className={`card stask${running ? ' running' : ''}${open ? ' open' : ''}`}>
      <Clock job={j} next={next} now={now} running={running} />
      <div className="st-main">
        <b className="st-t" title={(j.prompt ?? '').replace(/^\/loop\s+/, '').split('\n')[0].trim() || title}>{title}</b>
        <div className="st-line">
          {running && <span className="st-run" title="Its session is working on the last run">Running now</span>}
          <span className="st-sub" title={tip}>{scheduleWhat(j)} · {runs(j, now)}</span>
          {s.model && <span className="st-model" title="Each run of a scheduled task runs in its session, with the session's model at that moment"><ModelBadge model={s.model} fast={s.fast} effort={s.statusline?.effort} /></span>}
        </div>
        {j.reason && <span className="st-why">Why: {j.reason}</span>}
      </div>
      <div className="st-side">
        <button type="button" className="st-s" onClick={() => onOpen(s.id)} aria-label={`Open session ${s.name}`} title={`${s.name}\nOpen this session · ${shortPath(s.cwd)}`}>
          <span className={`st-dot ${s.status}`} aria-hidden="true" /><span className="st-sn">{s.name}</span><span className="st-go" aria-hidden="true">›</span></button>
        <button type="button" className="st-more" onClick={() => setOpen(o => !o)} aria-expanded={open}>{open ? 'Hide details' : 'Show details'}</button>
        {onStop && (j.stopAsked
          ? <span className="st-stopping" title="Stopping at its next run: that run tells Claude to delete it instead of doing it (a run after that is skipped)">Stopping…</span>
          : <button type="button" className="btn tiny st-stop" disabled={stop.busy} aria-disabled={stopWhy ? true : undefined} title={stopWhy ?? 'Stop this task: its next run deletes it instead of running it'} aria-expanded={stopWhy ? undefined : !!stop.ask} onClick={() => { if (!stopWhy) setStop(x => ({ ask: !x.ask })); }}>Stop</button>)}
      </div>
      {stop.ask && !j.stopAsked && <div className="st-confirm" role="group" aria-label="Stop this task?">
        <span>A task lives inside its Claude Code process, so it cannot be removed this second. Its next run deletes it instead of running it{next ? ` (${fmtWhen(next, now, true)})` : ''}; a run after that is skipped.</span>
        <span className="st-cbtn"><button type="button" className="btn tiny danger" disabled={stop.busy} onClick={doStop}>Stop it</button><button type="button" className="btn tiny" onClick={() => setStop({})}>Cancel</button></span>
        {stop.error && <small className="warnc" role="alert">{stop.error}</small>}
      </div>}
      {open && <div className="st-d">{tip.split('\n').map(l => <span key={l}>{l}</span>)}</div>}
      {open && long && j.prompt && <div className="st-p open">{j.prompt}</div>}
    </div>
  );
}

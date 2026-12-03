import { useEffect, useRef, useState } from 'react';
import type { LiveSession, ScheduleInfo } from '@av/shared';
import { useEscape } from '../escStack';
import { agoShort } from '../format';
import { nextRun, nextText, scheduleWhat, schedulesLine } from '../schedule';

export type SchedItem = { session: LiveSession; job: ScheduleInfo; next?: number };

/** Every job of every open session (the server lists only live ones), the soonest run first. */
export function allSchedules(sessions: LiveSession[], now: number): SchedItem[] {
  return sessions.flatMap(session => (session.schedules ?? []).map(job => ({ session, job, next: nextRun(job, now) })))
    .sort((a, b) => (a.next ?? Infinity) - (b.next ?? Infinity));
}

const runs = (j: ScheduleInfo, now: number) => (j.fires ? `ran ${j.fires}×${j.lastFireAt ? ` · last ${agoShort(now - j.lastFireAt)}` : ''}` : 'not run yet');

/** The header's "⏱ Scheduled N" button: only while some open session has a job that runs on its own. */
export function SchedChip({ sessions, open, onToggle }: { sessions: LiveSession[]; open: boolean; onToggle: () => void }) {
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick(x => x + 1), 30_000); return () => clearInterval(t); }, []);
  const now = Date.now();
  const all = sessions.flatMap(s => s.schedules ?? []);
  if (!all.length) return null;
  const line = schedulesLine(all, now)!;
  const next = line.soonest !== undefined ? ` · next ${nextText(line.soonest, now)}` : '';
  const label = `Scheduled tasks: ${all.length}${next}`;
  return (
    <button className="schedchip" onClick={onToggle} aria-expanded={open} aria-haspopup="true" aria-label={label} title={`${label}\nTasks Claude Code runs on its own on a schedule (CronCreate, /loop) — click to see them all`}>
      <span aria-hidden="true">⏱</span><span className="sc-l">Scheduled tasks</span><span className="sc-n">{all.length}</span>
    </button>
  );
}

/** Every scheduled job in one list: what, when next, which session, how often it ran, and the prompt each run sends. A click opens the session. */
export function SchedulePanel({ sessions, onShow, onClose }: { sessions: LiveSession[]; onShow: (sessionId: string) => void; onClose: () => void }) {
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick(x => x + 1), 1000); return () => clearInterval(t); }, []);
  const box = useRef<HTMLDivElement>(null);
  const close = () => { onClose(); document.querySelector<HTMLElement>('header .schedchip')?.focus(); };
  useEscape(close);
  useEffect(() => { (box.current?.querySelector<HTMLElement>('.sp-row') ?? box.current?.querySelector<HTMLElement>('.x'))?.focus(); }, []);
  useEffect(() => {
    const down = (e: MouseEvent) => { const t = e.target as HTMLElement; if (box.current?.contains(t) || t.closest?.('.schedchip')) return; close(); };
    document.addEventListener('mousedown', down);
    return () => document.removeEventListener('mousedown', down);
  }, []);
  const now = Date.now();
  const items = allSchedules(sessions, now);
  return (
    <div ref={box} className="attn schedp" role="dialog" aria-label="Scheduled tasks">
      <div className="attn-h"><b>Scheduled tasks</b><span className="n" aria-label={`${items.length} task${items.length === 1 ? '' : 's'}`}>{items.length}</span><button className="x" onClick={close} aria-label="Close">✕</button></div>
      {!items.length && <div className="sub" style={{ padding: 14 }}>No scheduled tasks right now. Ask Claude Code to run something every N minutes, or use <code>/loop</code>.</div>}
      {items.map(({ session: s, job: j, next }) => (
        <button key={`${s.id}:${j.id}`} className="attn-row sp-row" onClick={() => onShow(s.id)} title={[j.cron ? `cron ${j.cron} (local time)` : null, j.reason ? `Why: ${j.reason}` : null, j.durable ? 'Kept across restarts' : 'Ends when its session closes'].filter(Boolean).join('\n')}>
          <span className="attn-k" aria-hidden="true">⏱</span>
          <span className="attn-m">
            <span className="sp-h"><b className="sp-w">{scheduleWhat(j)}</b>{next !== undefined && <span className="sp-n mono">{nextText(next, now)}</span>}</span>
            <span className="sub sp-s">{s.name} · {runs(j, now)}</span>
            {j.prompt && <span className="sp-p">{j.prompt}</span>}
          </span>
          <span className="attn-go" aria-hidden="true">›</span>
        </button>
      ))}
      <div className="attn-f sub">Runs on its own while its session stays open · open a session to see each run in its chat</div>
    </div>
  );
}

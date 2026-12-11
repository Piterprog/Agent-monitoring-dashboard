import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import type { LiveSession, ScheduleInfo } from '@av/shared';
import { Scheduled, allSchedules, scheduledCount } from './Scheduled';
import { ringAt } from './Scheduled';

// a fixed local noon: a run "in 5m" never crosses midnight (these tests failed between 23:55 and 00:00)
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(2026, 11, 3, 12, 0)); });
afterEach(() => { vi.useRealTimers(); });

const NOW = new Date(2026, 11, 3, 12, 0).getTime(); // the same fixed noon as the clock below
const job = (p: Partial<ScheduleInfo>): ScheduleInfo => ({ id: 'j', via: 'cron', recurring: true, createdAt: NOW - 3_600_000, fires: 0, ...p });
const ses = (id: string, name: string, schedules?: ScheduleInfo[]): LiveSession => ({ id, name, cwd: '/Users/me/repo', branch: '', source: 'cli', status: 'idle', startedAt: 0, lastEventAt: 0, tokens: 0, costUsd: 0, agents: [], ...(schedules ? { schedules } : {}) });
const sessions = [
  ses('A', 'GitHub watch', [job({ id: 'g', human: 'Every 30 minutes', cron: '0 0 1 1 *', fires: 65, lastFireAt: NOW - 18 * 60_000, prompt: 'Check the public repo for anything new' })]),
  ses('B', 'No tasks'),
  ses('C', 'OTel', [job({ id: 'loop', via: 'loop', createdAt: NOW - 7_200_000, nextAt: NOW + 5 * 60_000 + 5000, reason: 'waiting for the rollout', prompt: '/loop watch collectors' })]),
];

describe('countdown', () => {
  it('m:ss under an hour, h m above, a day and more as days', async () => {
    const { countdown, ringPct } = await import('./Scheduled');
    expect(countdown(4 * 60_000 + 32_000)).toBe('4:32');
    expect(countdown(59_000)).toBe('0:59');
    expect(countdown(80 * 60_000)).toBe('1h 20m');
    expect(countdown(50 * 3_600_000)).toBe('2d 2h');
    // the ring: how much of the wait since the last run (or since it was made) is over
    expect(ringPct(1000, 400, 700)).toBe(50);
    expect(ringPct(1000, 400, 1200)).toBe(100);
  });
});

describe('Scheduled tasks screen', () => {
  it('every task of every open session, in a steady order (oldest first: a row never jumps after a run); the rail counts them', () => {
    const steady = [ses('A', 'Newer', [job({ id: 'n', createdAt: NOW - 1000, nextAt: NOW + 10_000, via: 'loop' })]), ses('B', 'Older', [job({ id: 'o', createdAt: NOW - 9000, nextAt: NOW + 99_000, via: 'loop' })])];
    expect(allSchedules(steady, NOW).map(x => x.job.id)).toEqual(['o', 'n']);
    expect(scheduledCount(sessions)).toBe(2);
  });

  it('a card per task: what it does first, then how often and how it ran, its session, the prompt; the session opens from it', () => {
    const onOpen = vi.fn();
    const { container } = render(<Scheduled sessions={sessions} onOpen={onOpen} />);
    expect(screen.getByRole('heading', { name: 'Scheduled tasks' })).toBeInTheDocument();
    const cards = [...container.querySelectorAll('.stask')];
    expect(cards).toHaveLength(2);
    // a clock per task: a ring that fills up to the next run, a live countdown in it, and the clock time under it
    const clock = cards[0].querySelector('.st-clock')!;
    expect(clock.getAttribute('role')).toBe('timer');
    expect(clock.getAttribute('aria-label')).toMatch(/^Next run at \d\d:\d\d, in 5m$/);
    expect(clock.querySelector('.st-cd')!.textContent).toMatch(/^5:0\d$/);
    expect(clock.querySelector('.st-at')!.textContent).toMatch(/^at \d\d:\d\d$/);
    expect(clock.querySelector('circle.st-arc')).not.toBeNull();
    // the title says what the task does (its prompt); how often, how it ran and why come under it
    expect(cards[0].querySelector('.st-t')!.textContent).toBe('watch collectors');
    expect(cards[0].querySelector('.st-sub')!.textContent).toBe('/loop · not run yet');
    expect(cards[0].querySelector('.st-why')!.textContent).toBe('Why: waiting for the rollout');
    expect(cards[1].querySelector('.st-t')!.textContent).toBe('Check the public repo for anything new');
    // at most two lines on the card; the whole first line of the prompt is its tooltip
    expect(cards[1].querySelector('.st-t')!.getAttribute('title')).toBe('Check the public repo for anything new');
    expect(cards[1].querySelector('.st-sub')!.textContent).toBe('Every 30 minutes · ran 65× · last 18m ago');
    // a task whose next run is not known yet still has its clock, without a countdown
    expect(cards[1].querySelector('.st-cd')!.textContent).toBe('—');
    // the details are in the tooltip of the schedule line (not of the whole card)
    expect(cards[1].getAttribute('title')).toBeNull();
    expect(cards[1].querySelector('.st-sub')!.getAttribute('title')).toMatch(/cron 0 0 1 1 \* \(local time\)/);
    expect(cards[1].querySelector('.st-sub')!.getAttribute('title')).toMatch(/Ends when its session closes/);
    // a long session name is cut on the button: its whole name is in the tooltip
    expect(within(cards[1] as HTMLElement).getByRole('button', { name: /Open session GitHub watch/ }).getAttribute('title')).toMatch(/^GitHub watch\n/);
    fireEvent.click(within(cards[1] as HTMLElement).getByRole('button', { name: /Open session GitHub watch/ }));
    expect(onOpen).toHaveBeenCalledWith('A');
  });

  it('each run uses its session\'s model: the card shows it (with a non-default effort)', () => {
    const withModel = { ...ses('A', 'S', [job({ id: 'x', human: 'Every 5 minutes' })]), model: 'claude-opus-5-5', statusline: { effort: 'high' } } as LiveSession;
    const { container } = render(<Scheduled sessions={[withModel]} onOpen={() => {}} />);
    const m = container.querySelector('.st-model')!;
    expect(m.textContent).toBe('Opus 5.5 · high');
    expect(m.getAttribute('title')).toMatch(/runs in its session, with the session's model/);
  });

  it('a long prompt is folded; "Show details" opens it', () => {
    const long = 'Check the collectors.\n' + 'Step. '.repeat(80) + 'THE END';
    const { container } = render(<Scheduled sessions={[ses('A', 'S', [job({ id: 'x', human: 'Every 5 minutes', prompt: long })])]} onOpen={() => {}} />);
    expect(container.querySelector('.st-t')!.textContent).toBe('Check the collectors.');
    // the prompt is folded away until asked for (the title already says what the task does)
    expect(container.querySelector('.st-p')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show details' }));
    expect(container.querySelector('.st-p.open')!.textContent).toContain('THE END');
    expect(screen.getByRole('button', { name: 'Hide details' })).toBeInTheDocument();
  });

  it('the schedule details (not only a hover tooltip) open with the button, even with a short prompt', () => {
    const { container } = render(<Scheduled sessions={[ses('A', 'S', [job({ id: 'x', human: 'Every 5 minutes', prompt: 'Every 5 minutes' })])]} onOpen={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Show details' }));
    expect(container.querySelector('.st-d')!.textContent).toMatch(/Ends when its session closes/);
    expect(container.querySelector('.st-p')).toBeNull();
  });

  it('a run going on now: the clock says so; the last minute is marked', () => {
    const busy = { ...ses('A', 'S', [job({ id: 'x', human: 'Every 5 minutes', cron: '*/5 * * * *', fires: 3, lastFireAt: NOW - 20_000 })]), status: 'running' as const };
    const { container, unmount } = render(<Scheduled sessions={[busy]} onOpen={() => {}} />);
    // the clock keeps counting to the next run; the row says "Running now" (not "4:44 running" in the clock)
    expect(container.querySelector('.st-clock.running .st-at')!.textContent).toMatch(/^at \d\d:\d\d$/);
    expect(container.querySelector('.st-run')!.textContent).toBe('Running now');
    unmount();
    const soon = ses('B', 'S', [job({ id: 'l', via: 'loop', nextAt: NOW + 40_000 })]);
    const { container: c2 } = render(<Scheduled sessions={[soon]} onOpen={() => {}} />);
    expect(c2.querySelector('.st-clock.soon')).not.toBeNull();
  });

  it('the title of a task: the first sentence or line of its prompt, short; a /loop drops its command', async () => {
    const { taskTitle } = await import('./Scheduled');
    expect(taskTitle(job({ prompt: 'Check the log collectors (prod: cluster a, ns monitoring). Watch only.' }))).toBe('Check the log collectors');
    expect(taskTitle(job({ via: 'loop', prompt: '/loop Watch the deploy: check every run' }))).toBe('Watch the deploy');
    expect(taskTitle(job({ prompt: 'x'.repeat(200) }))).toMatch(/^x{69}…$/);
    // a leading [tag] is the prompt's label, not its task
    expect(taskTitle(job({ prompt: '[cron: api-gateway + ABC-101 watch, ABC-102] Do this check of the pods. Then report.' }))).toBe('Do this check of the pods.');
    // a long one is cut at a word, not inside it
    expect(taskTitle(job({ prompt: 'Check the public GitHub repo Piterprog/Agent-monitoring-dashboard for anything new since the last check: issues' }))).toBe('Check the public GitHub repo Piterprog/Agent-monitoring-dashboard for…');
    expect(taskTitle(job({ human: 'Every hour' }))).toBe('Every hour');
  });

  it('no tasks: says what a scheduled task is and how to make one', () => {
    render(<Scheduled sessions={[ses('B', 'No tasks')]} onOpen={() => {}} />);
    expect(screen.getByText(/No scheduled tasks right now/)).toBeInTheDocument();
    expect(document.querySelector('.st-empty')!.textContent).toMatch(/every 10 minutes.*\/loop/);
  });
});

describe('ringAt: the short time inside the clock ring (never a full date: it would spill out of the ring)', () => {
  const at = (d: number, h: number, m: number) => new Date(2026, 11, d, h, m).getTime();
  it('today: the time; tomorrow: tmrw; this week: the weekday; later: the date', () => {
    const now = at(3, 23, 50);
    expect(ringAt(at(3, 23, 58), now)).toBe('at 23:58');
    expect(ringAt(at(4, 0, 6), now)).toBe('tmrw 00:06');
    expect(ringAt(at(7, 9, 0), now)).toMatch(/^[A-Z][a-z]{2} 09:00$/);
    expect(ringAt(at(12, 9, 0), now)).toMatch(/^Dec 12$/);
    for (const t of [at(3, 23, 58), at(4, 0, 6), at(7, 9, 0), at(12, 9, 0)]) expect(ringAt(t, now).length).toBeLessThanOrEqual(10);
  });
});

describe('Stop a scheduled task', () => {
  const one = [ses('A', 'GitHub watch', [job({ id: 'g', human: 'Every 30 minutes', nextAt: NOW + 4 * 60_000, prompt: 'Check the public repo for anything new' })])];
  it('Stop asks first (it takes effect at its next run), then stops it; an error is shown', async () => {
    const onStop = vi.fn().mockRejectedValueOnce(new Error('chat helper is not running')).mockResolvedValue(undefined);
    render(<Scheduled sessions={one} onOpen={() => {}} onStop={onStop} />);
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    expect(screen.getByText(/Its next run deletes it instead of running it/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Stop it' }));
    expect(onStop).toHaveBeenCalledWith('A', 'g');
    expect(await screen.findByRole('alert')).toHaveTextContent('chat helper is not running');
    fireEvent.click(screen.getByRole('button', { name: 'Stop it' }));
    expect(onStop).toHaveBeenCalledTimes(2);
  });
  it('a stop asked: says it stops at its next run, no Stop button', () => {
    render(<Scheduled sessions={[ses('A', 'S', [job({ id: 'g', human: 'Every 30 minutes', nextAt: NOW + 4 * 60_000, prompt: 'Check it', stopAsked: NOW - 1000 })])]} onOpen={() => {}} onStop={vi.fn()} />);
    expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull();
    expect(screen.getByText('Stopping…').title).toMatch(/Stopping at its next run/);
  });
  it('cannot stop from here: the button says why and does nothing', () => {
    const onStop = vi.fn();
    render(<Scheduled sessions={one} onOpen={() => {}} onStop={onStop} stopWhy="Run the install command again" />);
    const b = screen.getByRole('button', { name: 'Stop' });
    // still reachable with Tab (a disabled button is skipped, and its reason with it); it only says it is off
    expect(b).not.toBeDisabled(); expect(b).toHaveAttribute('aria-disabled', 'true'); expect(b.title).toBe('Run the install command again');
    fireEvent.click(b);
    expect(screen.queryByRole('button', { name: 'Stop it' })).toBeNull();
    expect(onStop).not.toHaveBeenCalled();
  });
});

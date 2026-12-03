import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import type { LiveSession, ScheduleInfo } from '@av/shared';
import { Scheduled, allSchedules, scheduledCount } from './Scheduled';

const NOW = Date.now();
const job = (p: Partial<ScheduleInfo>): ScheduleInfo => ({ id: 'j', via: 'cron', recurring: true, createdAt: NOW - 3_600_000, fires: 0, ...p });
const ses = (id: string, name: string, schedules?: ScheduleInfo[]): LiveSession => ({ id, name, cwd: '/Users/me/repo', branch: '', source: 'cli', status: 'idle', startedAt: 0, lastEventAt: 0, tokens: 0, costUsd: 0, agents: [], ...(schedules ? { schedules } : {}) });
const sessions = [
  ses('A', 'GitHub watch', [job({ id: 'g', human: 'Every 30 minutes', cron: '0 0 1 1 *', fires: 65, lastFireAt: NOW - 18 * 60_000, prompt: 'Check the public repo for anything new' })]),
  ses('B', 'No tasks'),
  ses('C', 'OTel', [job({ id: 'loop', via: 'loop', nextAt: NOW + 5 * 60_000 + 5000, reason: 'waiting for the rollout', prompt: '/loop watch collectors' })]),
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
  it('every task of every open session, the soonest first; the rail counts them', () => {
    expect(allSchedules(sessions, NOW).map(x => [x.session.name, x.job.id])).toEqual([['OTel', 'loop'], ['GitHub watch', 'g']]);
    expect(scheduledCount(sessions)).toBe(2);
  });

  it('a card per task: what, when next, which session, runs, why and the prompt; Open session opens it', () => {
    const onOpen = vi.fn();
    const { container } = render(<Scheduled sessions={sessions} onOpen={onOpen} />);
    expect(screen.getByRole('heading', { name: 'Scheduled tasks' })).toBeInTheDocument();
    const cards = [...container.querySelectorAll('.stask')];
    expect(cards).toHaveLength(2);
    expect(cards[0].querySelector('.st-w')!.textContent).toBe('/loop');
    // a clock per task: a ring that fills up to the next run, a live countdown in it, and the clock time under it
    const clock = cards[0].querySelector('.st-clock')!;
    expect(clock.getAttribute('role')).toBe('timer');
    expect(clock.getAttribute('aria-label')).toMatch(/^Next run at \d\d:\d\d, in 5m$/);
    expect(clock.querySelector('.st-cd')!.textContent).toMatch(/^5:0\d$/);
    expect(clock.querySelector('.st-at')!.textContent).toMatch(/^at \d\d:\d\d$/);
    expect(clock.querySelector('circle.st-arc')).not.toBeNull();
    // a task whose next run is not known yet still has its clock, without a countdown
    expect(cards[1].querySelector('.st-cd')!.textContent).toBe('—');
    expect(cards[0].querySelector('.st-runs')!.textContent).toBe('not run yet');
    expect(cards[0].querySelector('.st-why')!.textContent).toBe('Why: waiting for the rollout');
    expect(cards[0].querySelector('.st-p')!.textContent).toBe('/loop watch collectors');
    expect(cards[1].querySelector('.st-w')!.textContent).toBe('Every 30 minutes');
    expect(cards[1].querySelector('.st-runs')!.textContent).toBe('ran 65× · last 18m ago');
    expect(cards[1].querySelector('.st-meta')!.textContent).toContain('cron 0 0 1 1 *');
    fireEvent.click(within(cards[1] as HTMLElement).getByRole('button', { name: /GitHub watch/ }));
    expect(onOpen).toHaveBeenCalledWith('A');
  });

  it('no tasks: says what a scheduled task is and how to make one', () => {
    render(<Scheduled sessions={[ses('B', 'No tasks')]} onOpen={() => {}} />);
    expect(screen.getByText(/No scheduled tasks right now/)).toBeInTheDocument();
    expect(document.querySelector('.st-empty')!.textContent).toMatch(/every 10 minutes.*\/loop/);
  });
});

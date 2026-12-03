import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import type { LiveSession, ScheduleInfo } from '@av/shared';
import { SchedChip, SchedulePanel, allSchedules } from './SchedulePanel';

const NOW = Date.now();
const job = (p: Partial<ScheduleInfo>): ScheduleInfo => ({ id: 'j', via: 'cron', recurring: true, createdAt: NOW - 3_600_000, fires: 0, ...p });
const ses = (id: string, name: string, schedules?: ScheduleInfo[]): LiveSession => ({ id, name, cwd: '/w', branch: '', source: 'cli', status: 'idle', startedAt: 0, lastEventAt: 0, tokens: 0, costUsd: 0, agents: [], ...(schedules ? { schedules } : {}) });
const sessions = [
  ses('A', 'GitHub watch', [job({ id: 'g', human: 'Every 30 minutes', nextAt: undefined, cron: '0 0 1 1 *', fires: 65, lastFireAt: NOW - 18 * 60_000, prompt: 'Check the public repo for anything new' })]),
  ses('B', 'No jobs'),
  ses('C', 'OTel', [job({ id: 'loop', via: 'loop', nextAt: NOW + 5 * 60_000 + 5000, reason: 'waiting for the rollout', prompt: '/loop watch collectors' })]),
];

describe('Scheduled jobs in the header', () => {
  it('every job of every open session, the soonest first', () => {
    expect(allSchedules(sessions, NOW).map(x => [x.session.name, x.job.id])).toEqual([['OTel', 'loop'], ['GitHub watch', 'g']]);
  });

  it('the header button says how many and when the next one runs; none, no button', () => {
    const onToggle = vi.fn();
    const { container } = render(<SchedChip sessions={sessions} open={false} onToggle={onToggle} />);
    const b = screen.getByRole('button', { name: /^Scheduled tasks: 2 · next \d\d:\d\d · in 5m$/ });
    expect(b.textContent).toMatch(/^⏱Scheduled tasks2$/);
    fireEvent.click(b);
    expect(onToggle).toHaveBeenCalled();
    container.remove();
    const { container: c2 } = render(<SchedChip sessions={[ses('B', 'No jobs')]} open={false} onToggle={onToggle} />);
    expect(c2.innerHTML).toBe('');
  });

  it('the panel lists each job: what, next run, session, runs, prompt; a click opens its session', () => {
    const onShow = vi.fn();
    render(<SchedulePanel sessions={sessions} onShow={onShow} onClose={() => {}} />);
    const dlg = screen.getByRole('dialog', { name: 'Scheduled tasks' });
    const rows = [...dlg.querySelectorAll('.sp-row')];
    expect(rows).toHaveLength(2);
    expect(rows[0].querySelector('.sp-w')!.textContent).toBe('/loop');
    expect(rows[0].querySelector('.sp-n')!.textContent).toMatch(/^\d\d:\d\d · in 5m$/);
    expect(rows[0].querySelector('.sp-s')!.textContent).toBe('OTel · not run yet');
    expect(rows[0].querySelector('.sp-p')!.textContent).toBe('/loop watch collectors');
    expect(rows[1].querySelector('.sp-w')!.textContent).toBe('Every 30 minutes');
    expect(rows[1].querySelector('.sp-s')!.textContent).toBe('GitHub watch · ran 65× · last 18m ago');
    fireEvent.click(rows[1]);
    expect(onShow).toHaveBeenCalledWith('A');
  });
});

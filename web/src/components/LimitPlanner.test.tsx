import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { LimitPlanner, planLines } from './LimitPlanner';

const H = 3_600_000, DAY = 24 * H;
const NOW = new Date(2026, 11, 2, 12, 0).getTime(); // Wed 12:00 local
const RESET = new Date(2026, 11, 6, 18, 0).getTime(); // Sun 18:00 local

describe('planLines (weekly planner)', () => {
  it('where the pace ends up by the reset, and what is left per day', () => {
    // 40% used, 0.25%/h, 4.25 days (102 h) to the reset → 40 + 25.5 = 65.5 → ≈66%
    const p = planLines({ usedPct: 40, resetsAt: RESET }, { ratePctPerHour: 0.25, runsOutAt: null, beforeReset: false }, NOW);
    expect(p.pace).toBe("At this pace you'll be at ≈66% by the Sun 18:00 reset");
    // 60% left over 4.25 days ≈ 14.1% a day
    expect(p.perDay).toBe('≈14% a day left to stay under 100%');
  });
  it('runs out before the reset: says when', () => {
    const out = new Date(2026, 11, 4, 3, 39).getTime();
    const p = planLines({ usedPct: 70, resetsAt: RESET }, { ratePctPerHour: 2, runsOutAt: out, beforeReset: true }, NOW);
    expect(p.pace).toBe('At this pace it runs out ≈Fri 03:39 — before the Sun 18:00 reset');
  });
  it('the pace never claims 100% by the reset when it does not run out before it', () => {
    const p = planLines({ usedPct: 95, resetsAt: NOW + 2 * H }, { ratePctPerHour: 2.6, runsOutAt: NOW + 2 * H, beforeReset: false }, NOW);
    expect(p.pace).toMatch(/≈99% by the 14:00 reset/);
  });
  it('too little data: no pace; under a day left: the % left for the rest', () => {
    const p = planLines({ usedPct: 30, resetsAt: NOW + 10 * H }, { insufficient: true }, NOW);
    expect(p.pace).toBe('Not enough data yet for a pace');
    expect(p.perDay).toBe('70% left for the last 10h');
  });
  it('limit reached', () => {
    const p = planLines({ usedPct: 100, resetsAt: RESET }, undefined, NOW);
    expect(p.pace).toBe('Limit reached — until the reset');
    expect(p.perDay).toBeNull();
  });
  it('small daily allowances keep a decimal', () => {
    expect(planLines({ usedPct: 90, resetsAt: NOW + 4 * DAY }, undefined, NOW).perDay).toBe('≈2.5% a day left to stay under 100%');
  });
});

describe('LimitPlanner', () => {
  const limits = { ts: NOW, stale: false, fiveHour: { usedPct: 30, resetsAt: NOW + 2 * H }, sevenDay: { usedPct: 40, resetsAt: RESET },
    forecast: { sevenDay: { ratePctPerHour: 0.25, runsOutAt: null, beforeReset: false }, fiveHour: { ratePctPerHour: 5, runsOutAt: null, beforeReset: false } } };
  const top = { sevenDay: [{ id: 'A', name: 'Alpha', costUsd: 50 }, { id: 'B', name: 'Beta', costUsd: 25 }, { id: 'C', name: 'Gamma', costUsd: 5 }], fiveHour: [{ id: 'B', name: 'Beta', costUsd: 4.2 }] };
  it('the biggest users this week with their share of this week\'s spend; a click opens the session', () => {
    const onOpen = vi.fn();
    const { container } = render(<LimitPlanner limits={limits} windowTop={top} windowCost={{ sevenDay: 100, fiveHour: 10 }} now={NOW} onOpenSession={onOpen} />);
    // the headline is the daily allowance; the pace sentence is already under the weekly bar — not repeated here
    expect(container.querySelector('.lp-head')!.textContent).toBe('≈14% a day left to stay under 100%');
    expect(container.textContent).not.toMatch(/At this pace|by the Sun 18:00 reset/);
    expect(container.querySelector('h5')!.textContent).toBe('This week');
    const users = [...container.querySelectorAll('.lp-users li')].map(li => li.textContent);
    expect(users).toEqual(['Alpha50% · $50.00', 'Beta25% · $25.00', 'Gamma5% · $5.00']);
    fireEvent.click(screen.getByRole('button', { name: 'Alpha' }));
    expect(onOpen).toHaveBeenCalledWith('A');
    // the 5-hour window in one line
    expect(container.querySelector('.lp-5h')!.textContent).toBe('This 5-hour window: top Beta 42%');
  });
  it('two sessions with the same name are told apart by their start day (or time on the same day, or a short id)', () => {
    const d = (day: number, h: number) => new Date(2026, 10, day, h, 0).getTime();
    const same = { sevenDay: [
      { id: 'A1aaaaaa', name: 'agent-view-system-open-source', startedAt: d(30, 10), costUsd: 50 },
      { id: 'B2bbbbbb', name: 'agent-view-system-open-source', startedAt: d(28, 9), costUsd: 30 },
      { id: 'C3cccccc', name: 'Gamma', startedAt: d(29, 9), costUsd: 5 }] };
    const { container } = render(<LimitPlanner limits={limits} windowTop={same} windowCost={{ sevenDay: 100 }} now={NOW} />);
    const tags = [...container.querySelectorAll('.lp-users li')].map(li => li.querySelector('.lp-tag')?.textContent ?? null);
    expect(tags).toEqual(['Nov 30', 'Nov 28', null]);
    const sameDay = { sevenDay: [
      { id: 'A1aaaaaa', name: 'x', startedAt: d(30, 10), costUsd: 50 },
      { id: 'B2bbbbbb', name: 'x', startedAt: d(30, 7), costUsd: 30 },
      { id: 'C3cccccc', name: 'x', costUsd: 5 }] };
    const c2 = render(<LimitPlanner limits={limits} windowTop={sameDay} windowCost={{ sevenDay: 100 }} now={NOW} />).container;
    expect([...c2.querySelectorAll('.lp-tag')].map(t => t.textContent)).toEqual(['Nov 30, 10:00', 'Nov 30, 07:00', '#C3cccc']);
  });
  it('without the window cost (kept days do not cover the week) there is no top list', () => {
    const { container } = render(<LimitPlanner limits={limits} windowTop={{}} windowCost={{}} now={NOW} />);
    expect(container.querySelector('.lp-users')).toBeNull();
    expect(container.querySelector('.lp-5h')).toBeNull();
    expect(screen.getByText(/a day left to stay under 100%/)).toBeInTheDocument();
  });
  it('$ hidden (a plan without showCost): the biggest users by share of usage only; % a day stays', () => {
    const { container } = render(<LimitPlanner limits={limits} windowTop={top} windowCost={{ sevenDay: 100, fiveHour: 10 }} now={NOW} showCost={false} />);
    expect(container.querySelector('.lp-head')!.textContent).toBe('≈14% a day left to stay under 100%');
    expect([...container.querySelectorAll('.lp-users li')].map(li => li.textContent)).toEqual(['Alpha50%', 'Beta25%', 'Gamma5%']);
    expect(container.textContent).not.toContain('$');
    expect(container.querySelector('.lp-h')!.getAttribute('title')).toMatch(/share of usage/i);
    expect(container.querySelector('.lp-h')!.getAttribute('title')).not.toContain('$');
  });
  it('no weekly reading: nothing', () => {
    const { container } = render(<LimitPlanner limits={{ ts: NOW, stale: false }} windowTop={top} windowCost={{ sevenDay: 100 }} now={NOW} />);
    expect(container.firstChild).toBeNull();
  });
});

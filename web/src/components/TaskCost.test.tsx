import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { TaskCost, taskCsv, type TaskRow } from './TaskCost';

const NOW = Date.parse('2026-11-30T12:00:00Z');
const row = (i: number, p: Partial<TaskRow> = {}): TaskRow => ({ key: `project:/w/p${i}`, kind: 'project', label: `/w/p${i}`, project: `/w/p${i}`, costUsd: 100 - i, tokens: 1000 * i, lastActive: NOW - i * 60_000,
  sessions: [{ id: `S${i}`, name: `Session ${i}`, project: `/w/p${i}`, costUsd: 100 - i, tokens: 1000 * i, lastActive: NOW - i * 60_000 }], ...p });
const ds: TaskRow = { key: 'ticket:ABC-615', kind: 'ticket', label: 'ABC-615', costUsd: 9, tokens: 112, lastActive: NOW - 500,
  sessions: [{ id: 'T1', name: 'ABC-615 : desk', branch: 'main', project: '/w/a', costUsd: 5, tokens: 105, lastActive: NOW - 500 }, { id: 'T2', name: 'Follow-up', branch: 'feature/abc-615-fix', project: '/w/b', costUsd: 4, tokens: 7, lastActive: NOW - 3000 }] };
const byTask = { today: [ds], d7: [ds, row(1)], d30: [ds, ...Array.from({ length: 12 }, (_, i) => row(i + 1))] };

describe('TaskCost (Usage → By task)', () => {
  it('shows the whole window by default: top 10, then "N more"', () => {
    const { container } = render(<TaskCost byTask={byTask} span={30} />);
    expect(container.querySelectorAll('.tk-row')).toHaveLength(10);
    fireEvent.click(screen.getByRole('button', { name: 'Show 3 more' }));
    expect(container.querySelectorAll('.tk-row')).toHaveLength(13);
    fireEvent.click(screen.getByRole('button', { name: 'Show top 10' }));
    expect(container.querySelectorAll('.tk-row')).toHaveLength(10);
  });
  it('a row reads task, $, new tokens, sessions; a ticket is marked as one', () => {
    render(<TaskCost byTask={byTask} span={30} />);
    const r = screen.getByText('ABC-615').closest('.tk-row') as HTMLElement;
    expect(within(r).getByText('$9.00')).toBeInTheDocument();
    expect(within(r).getByText('112')).toBeInTheDocument();
    expect(within(r).getByText('2')).toBeInTheDocument();
    expect(within(r).getByText('ticket')).toBeInTheDocument();
  });
  it('$ hidden (a plan without showCost): a Share column (share of usage) in place of $; sessions too', () => {
    const { container } = render(<TaskCost byTask={byTask} span={1} showCost={false} />);
    expect(screen.queryByRole('columnheader', { name: '$' })).toBeNull();
    expect(screen.getByRole('columnheader', { name: 'Share' }).getAttribute('title')).toMatch(/share of usage/i);
    const r = screen.getByText('ABC-615').closest('.tk-row') as HTMLElement;
    expect(within(r).getByText('100%')).toBeInTheDocument();
    fireEvent.click(within(r).getByRole('button', { expanded: false }));
    expect(container.textContent).not.toContain('$');
    expect(screen.getByText('ABC-615 : desk').closest('tr')!.textContent).toContain('56%'); // 5 of 9
  });
  it('follows the window picked (Today / 7 days / N days, as the tiles)', () => {
    const { container } = render(<TaskCost byTask={byTask} span={30} />);
    fireEvent.click(screen.getByRole('button', { name: 'Today' }));
    expect(container.querySelectorAll('.tk-row')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: '7 days' }));
    expect(container.querySelectorAll('.tk-row')).toHaveLength(2);
    expect(screen.queryByRole('button', { name: /more/ })).toBeNull();
  });
  it('a short retention offers only the windows it keeps', () => {
    render(<TaskCost byTask={byTask} span={1} />);
    expect(screen.queryByRole('button', { name: '7 days' })).toBeNull();
    expect(screen.queryByRole('button', { name: /days/ })).toBeNull();
  });
  it('a row expands to its sessions; a session opens through the callback', () => {
    const onOpen = vi.fn();
    render(<TaskCost byTask={byTask} span={30} onOpenSession={onOpen} />);
    const toggle = screen.getByRole('button', { name: /ABC-615/ });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Follow-up' }));
    expect(onOpen).toHaveBeenCalledWith('T2');
  });
  it('"Background runs" is not a session: plain text, never opened', () => {
    const bg: TaskRow = { key: 'project:Background runs', kind: 'project', label: 'Background runs', project: 'Background runs', costUsd: 1, tokens: 10, lastActive: NOW,
      sessions: [{ id: 'background', name: 'Background runs', project: 'Background runs', costUsd: 1, tokens: 10, lastActive: NOW }] };
    const { container } = render(<TaskCost byTask={{ today: [bg], d7: [bg], d30: [bg] }} span={30} onOpenSession={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: /Background runs/ }));
    expect(container.querySelector('button.tk-sn')).toBeNull();
    expect(container.querySelector('span.tk-sn')?.textContent).toBe('Background runs');
  });
  it('without a callback the session names are plain text', () => {
    render(<TaskCost byTask={byTask} span={30} />);
    fireEvent.click(screen.getByRole('button', { name: /ABC-615/ }));
    expect(screen.getByText('Follow-up').closest('button')).toBeNull();
  });
});

describe('taskCsv', () => {
  it('one line per task with the same numbers as the table', () => {
    const csv = taskCsv([ds, { ...row(1), label: 'a, "b"' }]);
    const lines = csv.split('\n');
    expect(lines[0]).toBe('task,kind,project,cost_usd,new_tokens,sessions,last_active');
    expect(lines[1]).toBe(`ABC-615,ticket,,9.0000,112,2,${new Date(NOW - 500).toISOString()}`);
    expect(lines[2]).toBe(`"a, ""b""",project,/w/p1,99.0000,1000,1,${new Date(NOW - 60_000).toISOString()}`);
  });
});

describe('TaskCost shares', () => {
  it('a task with real but small usage says <1%, never 0%', () => {
    const big: TaskRow = { ...ds, key: 'ticket:DS-1', label: 'DS-1', costUsd: 1000 };
    const tiny: TaskRow = { ...ds, key: 'ticket:DS-2', label: 'DS-2', costUsd: 0.5 };
    render(<TaskCost byTask={{ today: [big, tiny], d7: [big, tiny], d30: [big, tiny] }} span={30} showCost={false} />);
    const r = screen.getByText('DS-2').closest('.tk-row') as HTMLElement;
    expect(r.textContent).toContain('<1%');
  });
});

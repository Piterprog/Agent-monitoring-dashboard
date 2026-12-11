import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import type { SessionSummary } from '@av/shared';
import { History } from './History';
import { download } from '../download';

vi.mock('../useTick', async (orig) => { const m = await orig<typeof import('../useTick')>(); return { useTick: vi.fn(m.useTick) }; });
import { useTick } from '../useTick';
vi.mock('../download', async (orig) => ({ ...(await orig<typeof import('../download')>()), download: vi.fn() }));

const NOW = Date.now();
beforeEach(() => { sessionStorage.clear(); }); // the list keeps its view per tab
const row = (id: string, cwd: string, minutes: number, p: Partial<SessionSummary> = {}): SessionSummary => ({ id, name: 'name-' + id, cwd, branch: 'main', source: 'cli', startedAt: NOW - 3_600_000, endedAt: null, lastEventAt: NOW - 3_600_000 + minutes * 60_000, agents: 0, tokens: 1000, costUsd: 1, ...p });

describe('History loading and errors', () => {
  it('says nothing about a count until the list is in, and offers Retry when it cannot load', async () => {
    const api = { sessions: vi.fn().mockRejectedValueOnce(new Error('500')).mockResolvedValue([]) };
    render(<History api={api as never} retentionDays={30} onOpen={() => {}} />);
    expect(screen.queryByText(/0 sessions/)).toBeNull();
    const retry = await screen.findByRole('button', { name: 'Retry' });
    expect(screen.getByText(/Could not load sessions/)).toBeTruthy();
    fireEvent.click(retry);
    expect(await screen.findByText(/0 sessions/)).toBeTruthy();
  });
});

describe('History', () => {
  it('the Source column shows only when the listed sessions come from more than one source', async () => {
    const api = { sessions: vi.fn().mockResolvedValue([row('a', '/w', 30), row('b', '/w', 30)]) };
    const { container, unmount } = render(<History api={api as never} retentionDays={30} onOpen={() => {}} />);
    await screen.findByText('name-a');
    expect([...container.querySelectorAll('thead th')].map(h => h.textContent)).not.toContain('Source');
    expect(container.querySelector('tbody .src')).toBeNull();
    unmount();
    const mixed = { sessions: vi.fn().mockResolvedValue([row('a', '/w', 30), row('b', '/w', 30, { source: 'desktop' })]) };
    const { container: c2 } = render(<History api={mixed as never} retentionDays={30} onOpen={() => {}} />);
    await screen.findByText('name-b');
    expect([...c2.querySelectorAll('thead th')].map(h => h.textContent)).toContain('Source');
  });
  it('lists sessions, filters by project, hides sub-minute sessions by default', async () => {
    const api = { sessions: vi.fn().mockResolvedValue([row('a', '/w/alpha', 30), row('b', '/w/beta', 20), row('t', '/w/alpha', 0)]) };
    render(<History api={api as never} retentionDays={30} onOpen={() => {}} />);
    expect(await screen.findByText('name-a')).toBeInTheDocument();
    expect(screen.queryByText('name-t')).toBeNull();
    fireEvent.change(screen.getByLabelText('Project'), { target: { value: '/w/alpha' } });
    expect(screen.queryByText('name-b')).toBeNull();
    fireEvent.click(screen.getByLabelText(/hide sessions under 1 min/i));
    expect(screen.getByText('name-t')).toBeInTheDocument();
  });

  it('Started uses the app-wide 24-hour format (no AM/PM), the full date in its tooltip', async () => {
    const { fmtWhen } = await import('../format');
    const r = row('a', '/w/alpha', 30);
    render(<History api={{ sessions: vi.fn().mockResolvedValue([r]) } as never} retentionDays={30} onOpen={() => {}} />);
    await screen.findByText('name-a');
    const cell = screen.getByText(fmtWhen(r.startedAt), { selector: 'td' });
    expect(cell.textContent).not.toMatch(/AM|PM|\//);
    expect(cell.getAttribute('title')).toBe(fmtWhen(r.startedAt, Date.now(), true));
    const last = cell.nextElementSibling as HTMLElement;
    expect(last.getAttribute('title')).toBe(fmtWhen(r.lastEventAt, Date.now(), true));
  });
  it('empty state', async () => {
    render(<History api={{ sessions: vi.fn().mockResolvedValue([]) } as never} retentionDays={7} onOpen={() => {}} />);
    expect(await screen.findByText(/No sessions in the last 7 days/)).toBeInTheDocument();
  });

  it('uses the live state for sessions that are still open', async () => {
    const live = [{ ...row('a', '/w/alpha', 30), status: 'idle', statusSince: Date.now() - 20 * 60_000, agents: [] }];
    render(<History api={{ sessions: vi.fn().mockResolvedValue([row('a', '/w/alpha', 30)]) } as never} retentionDays={30} onOpen={() => {}} live={live as never} />);
    expect(await screen.findByText(/Completed/)).toBeInTheDocument();
  });
  it('the archive confirm: Esc cancels it and gives the focus back to Archive; it is named for archiving; the list leaves room for the bar', async () => {
    const api = { sessions: vi.fn().mockResolvedValue([row('a', '/w/alpha', 30)]), removeSession: vi.fn() };
    const { container } = render(<History api={api as never} retentionDays={30} onOpen={() => {}} />);
    await screen.findByText('name-a');
    expect(container.querySelector('.selbar-space')).toBeNull();
    fireEvent.click(screen.getByLabelText('Select name-a'));
    expect(container.querySelector('.selbar-space')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Archive 1/ }));
    expect(screen.getByRole('alertdialog', { name: 'Confirm archive' })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: /Archive 1/ }));
  });
  it('a row opens with Enter or Space; the page says a click shows what the session did', async () => {
    const onOpen = vi.fn();
    const api = { sessions: vi.fn().mockResolvedValue([row('a', '/w/alpha', 30)]) };
    render(<History api={api as never} retentionDays={30} onOpen={onOpen} />);
    const tr = (await screen.findByText('name-a')).closest('tr')!;
    fireEvent.keyDown(tr, { key: ' ' });
    expect(onOpen).toHaveBeenCalledWith('a');
    expect(screen.getByText(/Click one to see everything it did/)).toBeInTheDocument();
  });
  it('select sessions → confirm → removed from the dashboard (no browser dialogs)', async () => {
    const removeSession = vi.fn().mockResolvedValue(undefined);
    const api = { sessions: vi.fn().mockResolvedValue([row('a', '/w/alpha', 30), row('b', '/w/beta', 20), row('c', '/w/beta', 20)]), removeSession };
    render(<History api={api as never} retentionDays={30} onOpen={() => {}} />);
    await screen.findByText('name-a');
    fireEvent.click(screen.getByLabelText('Select name-a'));
    fireEvent.click(screen.getByLabelText('Select name-b'));
    fireEvent.click(screen.getByRole('button', { name: /Archive 2/ }));
    expect(removeSession).not.toHaveBeenCalled(); // asks first, inline
    expect(screen.getByText(/Claude Code keeps the transcripts/)).toBeInTheDocument();
    await vi.waitFor(() => expect(screen.getByRole('button', { name: 'Yes, archive' })).not.toBeDisabled());
    fireEvent.click(screen.getByRole('button', { name: 'Yes, archive' }));
    await vi.waitFor(() => expect(removeSession).toHaveBeenCalledTimes(2));
    expect(removeSession.mock.calls.map(c => c[0]).sort()).toEqual(['a', 'b']);
    await vi.waitFor(() => expect(screen.queryByText('name-a')).toBeNull());
    expect(screen.getByText('name-c')).toBeInTheDocument();
  });
  it('if removing fails, it says so and keeps the row', async () => {
    const removeSession = vi.fn().mockRejectedValue(new Error('400 Bad Request'));
    render(<History api={{ sessions: vi.fn().mockResolvedValue([row('a', '/w/alpha', 30)]), removeSession } as never} retentionDays={30} onOpen={() => {}} />);
    await screen.findByText('name-a');
    fireEvent.click(screen.getByLabelText('Select name-a'));
    fireEvent.click(screen.getByRole('button', { name: /Archive 1/ }));
    await vi.waitFor(() => expect(screen.getByRole('button', { name: 'Yes, archive' })).not.toBeDisabled());
    fireEvent.click(screen.getByRole('button', { name: 'Yes, archive' }));
    expect(await screen.findByText(/Could not archive/)).toBeInTheDocument();
    expect(screen.getByText('name-a')).toBeInTheDocument();
  });
  it('a search hidden by "hide sessions under 1 min" says so and offers to show them', async () => {
    render(<History api={{ sessions: vi.fn().mockResolvedValue([row('t', '/w/alpha', 0)]), removeSession: vi.fn() } as never} retentionDays={30} onOpen={() => {}} />);
    await vi.waitFor(() => expect(screen.getByText(/1 matching session is hidden because it is shorter than 1 min/)).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: /Show 1 short session/ }));
    expect(screen.getByText('name-t')).toBeInTheDocument();
  });
  it('a double click on Remove cannot confirm by accident; Enter lands on Cancel', async () => {
    const removeSession = vi.fn().mockResolvedValue(undefined);
    render(<History api={{ sessions: vi.fn().mockResolvedValue([row('a', '/w/alpha', 30)]), removeSession } as never} retentionDays={30} onOpen={() => {}} />);
    await screen.findByText('name-a');
    fireEvent.click(screen.getByLabelText('Select name-a'));
    fireEvent.click(screen.getByRole('button', { name: /Archive 1/ }));
    const yes = screen.getByRole('button', { name: 'Yes, archive' });
    expect(yes).toBeDisabled();
    fireEvent.click(yes);
    expect(removeSession).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cancel' }));
  });
  it('removing a session that is open right now says it will come back', async () => {
    const live = [{ ...row('a', '/w/alpha', 30), status: 'running', agents: [] }];
    render(<History api={{ sessions: vi.fn().mockResolvedValue([row('a', '/w/alpha', 30)]), removeSession: vi.fn() } as never} retentionDays={30} onOpen={() => {}} live={live as never} />);
    await screen.findByText('name-a');
    fireEvent.click(screen.getByLabelText('Select name-a'));
    fireEvent.click(screen.getByRole('button', { name: /Archive 1/ }));
    expect(screen.getByText(/open right now/)).toBeInTheDocument();
  });
  it('the summary line names the chosen period', async () => {
    const { container } = render(<History api={{ sessions: vi.fn().mockResolvedValue([row('a', '/w/alpha', 30)]) } as never} retentionDays={30} onOpen={() => {}} />);
    await screen.findByText('name-a');
    fireEvent.click(screen.getByRole('radio', { name: '1d' }));
    expect(container.querySelector('.hsummary')!.textContent).toMatch(/^1 session today/);
  });
  it('a conversation with dashboard chat branches is one row with a "⑂ N" chip that opens the list of branches', async () => {
    const onOpen = vi.fn();
    const rows = [row('o', '/w/alpha', 30, { name: 'agents view', resumeId: 'BRANCH02-x', branches: [
      { id: 'BRANCH01-x', startedAt: NOW - 1_000_000, lastEventAt: NOW - 900_000, tokens: 12_300, costUsd: 0.25 },
      { id: 'BRANCH02-x', startedAt: NOW - 500_000, lastEventAt: NOW - 100_000, tokens: 1000, costUsd: 1.5 }] })];
    render(<History api={{ sessions: vi.fn().mockResolvedValue(rows) } as never} retentionDays={30} onOpen={onOpen} />);
    const chip = await screen.findByRole('button', { name: /⑂ 2/ });
    expect(screen.queryByText('⑂ fork')).toBeNull();
    expect(screen.queryByText(/BRANCH01/)).toBeNull();
    fireEvent.click(chip);
    expect(onOpen).not.toHaveBeenCalled(); // the chip opens its list, not the replay
    expect(chip.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText(/BRANCH01/).textContent).toMatch(/12\.3k tokens · \$0\.25/);
    expect(screen.getByText(/BRANCH02/)).toBeInTheDocument();
    fireEvent.click(chip);
    expect(screen.queryByText(/BRANCH01/)).toBeNull();
  });
  it('CSV: a branches column (how many) at the end', async () => {
    const rows = [row('o', '/w/alpha', 30, { name: 'origin', branches: [{ id: 'B1', startedAt: 1, lastEventAt: 2, tokens: 0, costUsd: 0 }, { id: 'B2', startedAt: 1, lastEventAt: 2, tokens: 0, costUsd: 0 }] }), row('p', '/w/alpha', 30, { name: 'plain' })];
    render(<History api={{ sessions: vi.fn().mockResolvedValue(rows) } as never} retentionDays={30} onOpen={() => {}} />);
    await screen.findByText('origin');
    vi.mocked(download).mockClear();
    fireEvent.click(screen.getByRole('button', { name: /Export CSV/ }));
    const lines = vi.mocked(download).mock.calls[0][1].split('\n');
    expect(lines[0].endsWith(',folder,branches')).toBe(true);
    expect(lines.find(l => l.startsWith('o,'))!.endsWith(',/w/alpha,2')).toBe(true);
    expect(lines.find(l => l.startsWith('p,'))!.endsWith(',/w/alpha,0')).toBe(true);
  });
  it('a copy whose original is unknown still says it is a copy, and of which session', async () => {
    const rows = [row('o', '/w/alpha', 30, { name: 'agents view' }), row('c', '/w/alpha', 30, { name: 'agents view', forkOf: 'o', source: 'sdk' })];
    render(<History api={{ sessions: vi.fn().mockResolvedValue(rows) } as never} retentionDays={30} onOpen={() => {}} />);
    const badge = await screen.findByText('⑂ fork');
    expect(badge.getAttribute('title')).toContain('agents view');
    expect(screen.getAllByText('⑂ fork')).toHaveLength(1);
  });
  it('the period total and the $ column count only the chosen period; the lifetime is in the tooltip', async () => {
    const rows = [row('a', '/w/alpha', 30, { costUsd: 248, periodCostUsd: 12.5 }), row('b', '/w/beta', 30, { costUsd: 3, periodCostUsd: 3 })];
    const { container } = render(<History api={{ sessions: vi.fn().mockResolvedValue(rows) } as never} retentionDays={30} onOpen={() => {}} />);
    await screen.findByText('name-a');
    expect(screen.getByText(/^2 sessions in the last 30 days/)).toBeInTheDocument();
    expect(container.querySelector('.hsummary')!.textContent).toMatch(/^2 sessions in the last 30 days · \$15\.50 API-equivalent cost/);
    const cell = screen.getByText('$12.50');
    expect(cell.getAttribute('title')).toContain('$248.00 over the whole session');
  });
  it('status filter is Open / Closed, matching the status column', async () => {
    const live = [{ ...row('a', '/w/alpha', 30), status: 'idle', agents: [] }];
    render(<History api={{ sessions: vi.fn().mockResolvedValue([row('a', '/w/alpha', 30), row('b', '/w/beta', 30)]) } as never} retentionDays={30} onOpen={() => {}} live={live as never} />);
    await screen.findByText('name-a');
    fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'open' } });
    expect(screen.queryByText('name-b')).toBeNull();
    expect(screen.getByText('name-a')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'closed' } });
    expect(screen.queryByText('name-a')).toBeNull();
  });
  it('long spans read in days', async () => {
    render(<History api={{ sessions: vi.fn().mockResolvedValue([row('a', '/w/alpha', 26 * 24 * 60 + 20 * 60)]) } as never} retentionDays={30} onOpen={() => {}} />);
    expect(await screen.findByText('26d 20h')).toBeInTheDocument();
  });
  it('CSV export writes the period cost, the lifetime cost, open/closed and the links', async () => {
    const rows = [row('o', '/w/alpha', 30, { name: 'origin' }), row('a', '/w/alpha', 30, { name: 'next, part', costUsd: 248, periodCostUsd: 12.5, cacheReadTokens: 500, continuesFrom: 'o', forkOf: 'f', agents: 2 })];
    const live = [{ ...rows[1], status: 'idle', agents: [] }];
    render(<History api={{ sessions: vi.fn().mockResolvedValue(rows) } as never} retentionDays={30} onOpen={() => {}} live={live as never} />);
    await screen.findByText('origin');
    vi.mocked(download).mockClear();
    fireEvent.click(screen.getByRole('button', { name: /Export CSV/ }));
    expect(download).toHaveBeenCalledTimes(1);
    const [name, text, type] = vi.mocked(download).mock.calls[0];
    expect(name).toBe('agents-view-history.csv'); expect(type).toBe('text/csv');
    const lines = text.split('\n');
    expect(lines[0]).toBe('\uFEFFid,started,last_event,session,project,branch,source,status,duration_min,agents,tokens,cache_read_tokens,cost_period_usd,cost_total_usd,fork_of,continues_from,folder,branches');
    const r = rows[1];
    expect(lines).toContain(['a', new Date(r.startedAt).toISOString(), new Date(r.lastEventAt).toISOString(), '"next, part"', 'alpha', 'main', 'cli', 'Open', '30', '2', '1000', '500', '12.5000', '248.0000', 'f', 'o', '/w/alpha', '0'].join(','));
    expect(lines.some(l => l.startsWith('o,') && l.includes(',Closed,') && l.endsWith(',1.0000,1.0000,,,/w/alpha,0'))).toBe(true);
  });
  it('a continued session says which conversation it continues', async () => {
    const rows = [row('o', '/w/alpha', 30, { name: 'first try' }), row('n', '/w/alpha', 30, { name: 'second', continuesFrom: 'o' }), row('x', '/w/alpha', 30, { name: 'orphan', continuesFrom: '1234567890abcdef' })];
    render(<History api={{ sessions: vi.fn().mockResolvedValue(rows) } as never} retentionDays={30} onOpen={() => {}} />);
    const badge = await screen.findByText('↪ continues first try');
    expect(badge.className).toBe('forkbadge');
    expect(badge.getAttribute('title')).toContain('Same conversation, continued under a new id');
    expect(screen.getByText('↪ continues 12345678')).toBeInTheDocument();
    expect(screen.getAllByText(/↪ continues/)).toHaveLength(2);
  });
  it('the period is whole calendar days, like Usage (1d = since midnight, 7d = today and the 6 days before)', async () => {
    const sessions = vi.fn().mockResolvedValue([row('a', '/w/alpha', 30)]);
    render(<History api={{ sessions } as never} retentionDays={30} onOpen={() => {}} />);
    await screen.findByText('name-a');
    fireEvent.click(screen.getByRole('radio', { name: '1d' }));
    await vi.waitFor(() => expect(sessions).toHaveBeenLastCalledWith(expect.objectContaining({ from: new Date().setHours(0, 0, 0, 0) })));
    fireEvent.click(screen.getByRole('radio', { name: '7d' }));
    const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - 6);
    await vi.waitFor(() => expect(sessions).toHaveBeenLastCalledWith(expect.objectContaining({ from: d.getTime() })));
  });
  it('the total reconciles with Usage: the cost of archived sessions is shown apart', async () => {
    const rows = [row('a', '/w/alpha', 30, { periodCostUsd: 10 }), row('t', '/w/alpha', 0, { periodCostUsd: 2 })];
    const get = vi.fn().mockResolvedValue({ byDay: [{ day: 'x', costUsd: 15 }, { day: 'y', costUsd: 5 }] });
    render(<History api={{ sessions: vi.fn().mockResolvedValue(rows), get } as never} retentionDays={30} onOpen={() => {}} />);
    await screen.findByText('name-a');
    expect(get).toHaveBeenCalledWith(expect.stringMatching(/^\/api\/usage\?days=30&tz=-?\d+$/));
    // 20 in Usage, 12 in listed sessions (the short one is only hidden by the switch) → 8 in removed sessions
    const note = await screen.findByText(/Usage also counts \$8\.00 from archived sessions/);
    expect(note.getAttribute('title')).toContain('$20.00');
  });
  it('no removed-sessions note when History and Usage agree', async () => {
    const get = vi.fn().mockResolvedValue({ byDay: [{ day: 'x', costUsd: 10 }] });
    render(<History api={{ sessions: vi.fn().mockResolvedValue([row('a', '/w/alpha', 30, { periodCostUsd: 10 })]), get } as never} retentionDays={30} onOpen={() => {}} />);
    await screen.findByText('name-a');
    await vi.waitFor(() => expect(get).toHaveBeenCalled());
    expect(screen.queryByText(/removed from the dashboard/)).toBeNull();
  });
  it('filters that match nothing say so and offer to clear them (not "no sessions in the period")', async () => {
    render(<History api={{ sessions: vi.fn().mockResolvedValue([row('a', '/w/alpha', 30)]) } as never} retentionDays={30} onOpen={() => {}} />);
    await screen.findByText('name-a');
    fireEvent.change(screen.getByLabelText('Search sessions'), { target: { value: 'zzz' } });
    expect(screen.getByText(/No sessions match/)).toBeInTheDocument();
    expect(screen.queryByText(/No sessions in the last/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Clear filters/ }));
    expect(screen.getByText('name-a')).toBeInTheDocument();
  });
  it('search finds a session by its id (as in claude --resume <id>)', async () => {
    render(<History api={{ sessions: vi.fn().mockResolvedValue([row('3b303fe4-aaaa', '/w/alpha', 30), row('b', '/w/beta', 30)]) } as never} retentionDays={30} onOpen={() => {}} />);
    await screen.findByText('name-b');
    fireEvent.change(screen.getByLabelText('Search sessions'), { target: { value: '3b303fe4' } });
    expect(screen.queryByText('name-b')).toBeNull();
    expect(screen.getByText('name-3b303fe4-aaaa')).toBeInTheDocument();
  });
  it('rows filtered out are not removed: the selection only counts what is on screen', async () => {
    const removeSession = vi.fn().mockResolvedValue(undefined);
    render(<History api={{ sessions: vi.fn().mockResolvedValue([row('a', '/w/alpha', 30), row('b', '/w/beta', 30)]), removeSession } as never} retentionDays={30} onOpen={() => {}} />);
    await screen.findByText('name-a');
    fireEvent.click(screen.getByLabelText('Select all'));
    fireEvent.change(screen.getByLabelText('Project'), { target: { value: '/w/alpha' } });
    expect(screen.getByText('1 selected')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Archive 1/ }));
    await vi.waitFor(() => expect(screen.getByRole('button', { name: 'Yes, archive' })).not.toBeDisabled());
    fireEvent.click(screen.getByRole('button', { name: 'Yes, archive' }));
    await vi.waitFor(() => expect(removeSession).toHaveBeenCalledTimes(1));
    expect(removeSession).toHaveBeenCalledWith('a');
  });
  it('shows when each session was last active, and the columns sort', async () => {
    const rows = [row('new', '/w/a', 30, { startedAt: NOW - 3_600_000, lastEventAt: NOW - 60_000, costUsd: 1, periodCostUsd: 1 }),
      row('old', '/w/a', 30, { startedAt: NOW - 9 * 3_600_000, lastEventAt: NOW - 5 * 3_600_000, costUsd: 9, periodCostUsd: 9 })];
    const { container } = render(<History api={{ sessions: vi.fn().mockResolvedValue(rows) } as never} retentionDays={30} onOpen={() => {}} />);
    await screen.findByText('name-new');
    const names = () => [...container.querySelectorAll('tbody td.sname')].map(td => td.getAttribute('title'));
    expect(screen.getByRole('columnheader', { name: /Last active/ }).getAttribute('aria-sort')).toBe('descending');
    expect(screen.getByText('1m ago')).toBeInTheDocument();
    expect(names()).toEqual(['name-new', 'name-old']);
    fireEvent.click(screen.getByRole('button', { name: /^\$/ }));
    expect(names()).toEqual(['name-old', 'name-new']);
    fireEvent.click(screen.getByRole('button', { name: /^\$/ }));
    expect(names()).toEqual(['name-new', 'name-old']);
    fireEvent.click(screen.getByRole('button', { name: /Started/ }));
    expect(names()).toEqual(['name-new', 'name-old']);
    expect(screen.getByRole('columnheader', { name: /Started/ }).getAttribute('aria-sort')).toBe('descending');
  });
});

import { CostVisibleContext, PerTokenContext } from '../plan';
describe('History $ follows the plan', () => {
  it('on a plan the period total is API-equivalent; with an API key it is real spend', async () => {
    const api = { sessions: vi.fn().mockResolvedValue([row('a', '/w/alpha', 30)]) };
    const { unmount, container } = render(<History api={api as never} retentionDays={30} onOpen={() => {}} />);
    await screen.findByText('name-a');
    expect(container.querySelector('.hsummary .hcost')!.textContent).toBe('$1.00 API-equivalent cost');
    expect(container.querySelector('.hsummary .hcost')!.getAttribute('title')).toMatch(/^API-equivalent cost/);
    expect(screen.getByRole('columnheader', { name: /\$ in period/ }).getAttribute('title')).toMatch(/API-equivalent/);
    unmount();
    const r2 = render(<PerTokenContext.Provider value={true}><History api={api as never} retentionDays={30} onOpen={() => {}} /></PerTokenContext.Provider>);
    await screen.findByText('name-a');
    expect(r2.container.querySelector('.hsummary .hcost')!.textContent).toBe('$1.00 spent');
    expect(r2.container.querySelector('.hsummary .hcost')!.getAttribute('title')).toMatch(/^Spend/);
    expect(screen.getByRole('columnheader', { name: /\$ in period/ }).getAttribute('title')).not.toMatch(/API-equivalent/);
  });
  it('$ hidden (a plan without showCost): no $ column, no $ total, no removed-$ note; tokens stay', async () => {
    const api = { sessions: vi.fn().mockResolvedValue([row('a', '/w/alpha', 30, { costUsd: 248, periodCostUsd: 12.5, branches: [{ id: 'BRANCH01-x', startedAt: NOW - 1_000_000, lastEventAt: NOW - 900_000, tokens: 12_300, costUsd: 0.25 }] })]),
      get: vi.fn().mockResolvedValue({ byDay: [{ day: 'x', costUsd: 500 }] }) };
    const { container } = render(<CostVisibleContext.Provider value={false}><History api={api as never} retentionDays={30} onOpen={() => {}} /></CostVisibleContext.Provider>);
    await screen.findByText(/1 session/);
    expect(screen.queryByRole('columnheader', { name: /\$ in period/ })).toBeNull();
    expect(screen.getByRole('columnheader', { name: /Tokens/ })).toBeInTheDocument();
    expect(container.querySelector('.hf')!.textContent).not.toContain('$');
    expect(container.querySelector('.hsummary')!.textContent).toBe('1 session in the last 30 days');
    expect(container.querySelector('.htbl')!.textContent).not.toContain('$');
    expect(container.querySelector('.htbl .brchip')!.getAttribute('title')).not.toContain('$');
  });

});

describe('History top: header, filter row, summary line', () => {
  it('the header row holds only the title and Export CSV; the filters get a row of their own; the summary is a plain line under them', async () => {
    const api = { sessions: vi.fn().mockResolvedValue([row('a', '/w/alpha', 30), row('b', '/w/beta', 20)]) };
    const { container } = render(<History api={api as never} retentionDays={30} onOpen={() => {}} />);
    await screen.findByText('name-a');
    const head = container.querySelector('.hf')!;
    expect(within(head as HTMLElement).getByRole('heading', { name: 'Sessions' })).toBeInTheDocument();
    expect(within(head as HTMLElement).getByRole('button', { name: /Export CSV/ })).toBeInTheDocument();
    expect(head.querySelector('select, input, .seg')).toBeNull();
    const filt = container.querySelector('.hfilt')! as HTMLElement;
    expect(within(filt).getByRole('radiogroup', { name: 'Range' })).toBeInTheDocument();
    expect(within(filt).getByLabelText('Project')).toBeInTheDocument();
    expect(within(filt).getByLabelText('Status')).toBeInTheDocument();
    expect(within(filt).getByLabelText('Search sessions')).toBeInTheDocument();
    expect(within(filt).getByLabelText('Hide sessions under 1 min')).toBeInTheDocument();
    expect(filt.nextElementSibling!.className).toContain('hsummary');
    expect(filt.nextElementSibling!.tagName).toBe('P');
  });
  it('with filters on, the summary says how many of the period match', async () => {
    const api = { sessions: vi.fn().mockResolvedValue([row('a', '/w/alpha', 30), row('b', '/w/beta', 20), row('c', '/w/beta', 20)]) };
    const { container } = render(<CostVisibleContext.Provider value={false}><History api={api as never} retentionDays={30} onOpen={() => {}} /></CostVisibleContext.Provider>);
    await screen.findByText('name-a');
    fireEvent.change(screen.getByLabelText('Project'), { target: { value: '/w/beta' } });
    expect(container.querySelector('.hsummary')!.textContent).toBe('2 of 3 sessions in the last 30 days match the filters');
  });
});

describe('History — links, ticking, ranges', () => {
  it('a continuation whose original was removed says so (the id in the tooltip); a known one names it', async () => {
    const rows = [row('n', '/w/alpha', 30, { name: 'second', continuesFrom: 'gone-1234567890' }), row('m', '/w/alpha', 30, { name: 'third', continuesFrom: 'older-session-1' })];
    const get = vi.fn(async (url: string) => {
      if (url.startsWith('/api/usage')) return { byDay: [] };
      if (url.includes('gone-1234567890')) throw new Error('404 {"error":"not found"}');
      if (url.includes('older-session-1')) return { summary: { id: 'older-session-1', name: 'last week work' }, agents: [] };
      throw new Error('500');
    });
    render(<History api={{ sessions: vi.fn().mockResolvedValue(rows), get } as never} retentionDays={30} onOpen={() => {}} />);
    const badge = await screen.findByText('↪ continues a removed session');
    expect(badge.getAttribute('title')).toContain('gone-1234567890');
    expect(await screen.findByText('↪ continues last week work')).toBeInTheDocument();
  });
  it('the table ticks every 15 s, not every second', async () => {
    render(<History api={{ sessions: vi.fn().mockResolvedValue([row('a', '/w/a', 30)]) } as never} retentionDays={30} onOpen={() => {}} />);
    await screen.findByText('name-a');
    expect(useTick).toHaveBeenCalledWith(15_000);
    expect(useTick).not.toHaveBeenCalledWith(1000);
  });
  it('a retention shorter than the chosen range falls back to the largest range shown', async () => {
    const sessions = vi.fn().mockResolvedValue([row('a', '/w/a', 30)]);
    const { rerender } = render(<History api={{ sessions } as never} retentionDays={30} onOpen={() => {}} />);
    await screen.findByText('name-a');
    expect(screen.getByRole('radio', { name: '30d' }).getAttribute('aria-checked')).toBe('true');
    rerender(<History api={{ sessions } as never} retentionDays={7} onOpen={() => {}} />);
    expect(screen.getByRole('radio', { name: '7d' }).getAttribute('aria-checked')).toBe('true');
    expect(screen.getByText(/in the last 7 days/)).toBeInTheDocument();
    rerender(<History api={{ sessions } as never} retentionDays={3} onOpen={() => {}} />);
    expect(screen.getByRole('radio', { name: '1d' }).getAttribute('aria-checked')).toBe('true');
  });
  it('the search box is the one "/" focuses', async () => {
    render(<History api={{ sessions: vi.fn().mockResolvedValue([]) } as never} retentionDays={30} onOpen={() => {}} />);
    expect(screen.getByLabelText('Search sessions').hasAttribute('data-search')).toBe(true);
  });

  it('CSV: quotes, line breaks, formulas and right-to-left names survive a spreadsheet', async () => {
    const rows = [row('q', '/w/a', 30, { name: 'say "hi", then\r\nleave' }), row('f', '/w/a', 30, { name: '=HYPERLINK("http://x")', branch: '-rf' }), row('h', '/w/תיקייה', 30, { name: 'שגיאה 502' })];
    render(<History api={{ sessions: vi.fn().mockResolvedValue(rows) } as never} retentionDays={30} onOpen={() => {}} />);
    await screen.findByText('שגיאה 502');
    vi.mocked(download).mockClear();
    fireEvent.click(screen.getByRole('button', { name: /Export CSV/ }));
    const text = vi.mocked(download).mock.calls[0][1];
    expect(text.startsWith('\uFEFF')).toBe(true); // Excel reads it as UTF-8
    expect(text).toContain(',"say ""hi"", then\r\nleave",');
    expect(text).toContain(`,"'=HYPERLINK(""http://x"")",`);
    expect(text).toContain(",'-rf,");
    expect(text).toContain(',שגיאה 502,תיקייה,');
  });
  it('right-to-left names keep their own direction next to the badges', async () => {
    const { container } = render(<History api={{ sessions: vi.fn().mockResolvedValue([row('h', '/w/a', 30, { name: 'שגיאה 502 ב-acme' })]) } as never} retentionDays={30} onOpen={() => {}} />);
    await screen.findByText('שגיאה 502 ב-acme');
    expect(container.querySelector('td.sname bdi')!.textContent).toBe('שגיאה 502 ב-acme');
  });
  it('search ignores Unicode form (macOS folder names are decomposed) and case', async () => {
    render(<History api={{ sessions: vi.fn().mockResolvedValue([row('a', '/w/Résumés'.normalize('NFD') + '/Café', 30), row('b', '/w/beta', 30)]) } as never} retentionDays={30} onOpen={() => {}} />);
    await screen.findByText('name-b');
    fireEvent.change(screen.getByLabelText('Search sessions'), { target: { value: 'résumés' } });
    expect(screen.getByText('name-a')).toBeInTheDocument();
    expect(screen.queryByText('name-b')).toBeNull();
  });
  it('two folders with the same name are two projects, told apart by their parent', async () => {
    render(<History api={{ sessions: vi.fn().mockResolvedValue([row('a', '/w/one/app', 30), row('b', '/w/two/app', 30), row('c', '/w/solo', 30)]) } as never} retentionDays={30} onOpen={() => {}} />);
    await screen.findByText('name-a');
    const opts = [...(screen.getByLabelText('Project') as HTMLSelectElement).options].map(o => o.textContent);
    expect(opts).toEqual(['All projects', 'app — w/one', 'app — w/two', 'solo']);
    fireEvent.change(screen.getByLabelText('Project'), { target: { value: '/w/two/app' } });
    expect(screen.queryByText('name-a')).toBeNull();
    expect(screen.getByText('name-b')).toBeInTheDocument();
  });
  it('Session and Project sort A→Z first, then Z→A', async () => {
    const rows = [row('1', '/w/zeta', 30, { name: 'beta 10' }), row('2', '/w/alpha', 30, { name: 'beta 9' }), row('3', '/w/mid', 30, { name: 'Alpha' })];
    const { container } = render(<History api={{ sessions: vi.fn().mockResolvedValue(rows) } as never} retentionDays={30} onOpen={() => {}} />);
    await screen.findByText('Alpha');
    const names = () => [...container.querySelectorAll('tbody td.sname')].map(td => td.getAttribute('title'));
    fireEvent.click(screen.getByRole('button', { name: /^Session/ }));
    expect(names()).toEqual(['Alpha', 'beta 9', 'beta 10']);
    expect(screen.getByRole('columnheader', { name: /Session/ }).getAttribute('aria-sort')).toBe('ascending');
    fireEvent.click(screen.getByRole('button', { name: /^Session/ }));
    expect(names()).toEqual(['beta 10', 'beta 9', 'Alpha']);
    fireEvent.click(screen.getByRole('button', { name: /^Project/ }));
    expect(names()).toEqual(['beta 9', 'Alpha', 'beta 10']);
  });
  it('a period with more sessions than one request lists says so and does not call the gap "removed sessions"', async () => {
    const rows = Array.from({ length: 1000 }, (_, i) => row('s' + i, '/w/p' + (i % 7), 30, { name: 'n' + i, periodCostUsd: 0.01 }));
    const get = vi.fn().mockResolvedValue({ byDay: [{ day: 'x', costUsd: 500 }] });
    const t = performance.now();
    render(<History api={{ sessions: vi.fn().mockResolvedValue(rows), get } as never} retentionDays={30} onOpen={() => {}} />);
    await screen.findByText('n0');
    expect(performance.now() - t).toBeLessThan(process.env.CI ? 30_000 : 8000); // CI runners are slower
    expect(screen.getByText(/the 1000 most recent/)).toBeInTheDocument();
    await vi.waitFor(() => expect(get).toHaveBeenCalled());
    expect(screen.queryByText(/removed from the dashboard/)).toBeNull();
  }, 30_000); // a big render: hundreds of rows in jsdom
});

describe('History: the day summary card', () => {
  it('sits at the top when the API can read /api/day; its Open opens the session', async () => {
    const onOpen = vi.fn();
    const dayRes = { date: '2026-11-30', from: 0, to: 0, today: true, oldest: '2026-11-17', sessions: [], unfinished: [{ id: 'U1', name: 'Deploy', project: 'infra', reason: 'input', agents: 0, open: true }],
      totals: { sessions: 0, activeMs: 0, costUsd: 0, tokens: 0, cacheReadTokens: 0, subAgents: 0 }, busiestHour: null, hasEdits: false, perToken: false, headline: '' };
    const get = vi.fn(async (url: string) => (url.startsWith('/api/day') ? dayRes : { byDay: [] }));
    render(<History api={{ sessions: vi.fn().mockResolvedValue([row('a', '/w/alpha', 30)]), get } as never} retentionDays={30} onOpen={onOpen} />);
    const card = await screen.findByRole('region', { name: 'Day summary' });
    fireEvent.click(within(card).getByRole('button', { name: 'Open Deploy' }));
    expect(onOpen).toHaveBeenCalledWith('U1');
    // it comes before the table
    expect(card.compareDocumentPosition(await screen.findByText('name-a')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('is left out when the API cannot read it', async () => {
    render(<History api={{ sessions: vi.fn().mockResolvedValue([row('a', '/w/alpha', 30)]) } as never} retentionDays={30} onOpen={() => {}} />);
    await screen.findByText('name-a');
    expect(screen.queryByRole('region', { name: 'Day summary' })).toBeNull();
  });
});

describe('coming back from a replay', () => {
  it('keeps your search, filters and sort (this tab only)', async () => {
    sessionStorage.clear();
    const api = { sessions: vi.fn().mockResolvedValue([row('a', '/w', 30), row('b', '/x', 30)]) };
    const first = render(<History api={api as never} retentionDays={30} onOpen={() => {}} />);
    fireEvent.change(await screen.findByLabelText('Search sessions'), { target: { value: 'name-a' } });
    first.unmount(); // the replay replaces the list
    render(<History api={api as never} retentionDays={30} onOpen={() => {}} />);
    expect(await screen.findByLabelText('Search sessions')).toHaveValue('name-a');
    sessionStorage.clear();
  });
});

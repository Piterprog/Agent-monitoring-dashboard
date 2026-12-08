import { describe, it, expect, vi } from 'vitest';
import { render, fireEvent, screen, act } from '@testing-library/react';

const seen = vi.hoisted(() => ({ queries: [] as string[] }));
vi.mock('./components/SessionFilter', () => ({
  SessionFilter: (p: { query?: string }) => { seen.queries.push(p.query ?? '(none)'); return null; },
  SessionSearch: ({ value, onChange }: { value: string; onChange: (v: string) => void }) => <input aria-label="Search sessions" value={value} onChange={e => onChange(e.target.value)} />,
  filterSessions: (all: unknown[]) => all,
  EmptyFilter: () => null,
  revealFilter: () => null,
}));
vi.mock('./views/GraphView', () => ({ GraphView: (p: object) => <i data-testid="graph-props">{Object.keys(p).sort().join()}</i> }));
vi.mock('./screens/Toolkit', () => ({ Toolkit: (p: { onOpenSession?: (id: string) => void }) => <button onClick={() => p.onOpenSession?.('S9')}>Open failing session</button> }));
vi.mock('./screens/Usage', () => ({ Usage: (p: { onOpenSession?: (id: string) => void }) => <button onClick={() => p.onOpenSession?.('S5')}>Open top user</button> }));
vi.mock('./screens/HistorySession', () => ({ HistorySession: ({ id }: { id: string }) => <div>replay {id}</div> }));
vi.mock('./screens/History', () => ({ History: () => <div>history list</div> }));
vi.mock('./screens/Analysis', () => ({ Analysis: (p: { retentionDays: number; onOpenSession?: (id: string) => void }) => <button onClick={() => p.onOpenSession?.('S7')}>Analysis {p.retentionDays}d</button> }));
import { Views } from './Views';

const settings = { sessionFilter: 'all', retentionDays: 14, plan: 'max', planPriceUsd: null } as never;
const live = { snapshot: { sessions: [{ id: 'S', name: 'x', agents: [] }] }, events: [], connected: true } as never;

describe('Views', () => {
  it.each(['graph', 'chats', 'scheduled'] as const)('%s: before the first live snapshot it says it is connecting, never "no sessions"', tab => {
    render(<Views tab={tab} live={{ snapshot: null, events: [], connected: false } as never} settings={settings} patch={vi.fn()} focusAgent={null} setFocusAgent={vi.fn()} />);
    expect(screen.getByText(/Connecting to Agent Monitor/)).toBeTruthy();
    expect(screen.queryByTestId('graph-props')).toBeNull();
    expect(screen.queryByText(/No chats yet|No scheduled tasks/)).toBeNull();
  });

  it.each([['graph', 'Agents'], ['chats', 'Chats']] as const)('%s: the screen has one page title for screen readers (%s), hidden on screen', (tab, title) => {
    const withCwd = { snapshot: { sessions: [{ id: 'S', name: 'x', cwd: '/w/app', agents: [] }] }, events: [], connected: true } as never;
    render(<Views tab={tab} live={withCwd} settings={settings} patch={vi.fn()} focusAgent={null} setFocusAgent={vi.fn()} />);
    const h = screen.getAllByRole('heading', { level: 1 });
    expect(h.map(e => e.textContent)).toEqual([title]);
    expect(h[0]).toHaveClass('sr-only');
  });

  it.each(['graph'] as const)('%s: the filter tabs are told the search, so their counts follow it', tab => {
    seen.queries = [];
    render(<Views tab={tab} live={live} settings={settings} patch={vi.fn()} focusAgent={null} setFocusAgent={vi.fn()} />);
    fireEvent.change(screen.getByLabelText('Search sessions'), { target: { value: 'pods' } });
    expect(seen.queries.at(-1)).toBe('pods');
  });

  it.each(['graph'] as const)('%s: no group-by toggle (grouping by project was removed); a stale groupBy setting is ignored', tab => {
    const { container } = render(<Views tab={tab} live={live} settings={{ ...(settings as object), groupBy: 'project' } as never} patch={vi.fn()} focusAgent={null} setFocusAgent={vi.fn()} />);
    expect(container.querySelector('.view.on .sbar [role=radiogroup][aria-label="Group by"]')).toBeNull();
    expect(screen.getByTestId(`${tab}-props`).textContent).not.toContain('groupBy');
  });

  it('Toolkit "Where it failed" → Open: switches to History and opens that session\'s replay', () => {
    const onTab = vi.fn();
    const props = { live, settings, patch: vi.fn(), focusAgent: null, setFocusAgent: vi.fn(), onTab };
    const { rerender } = render(<Views tab="toolkit" {...props} />);
    fireEvent.click(screen.getByText('Open failing session'));
    expect(onTab).toHaveBeenCalledWith('history');
    rerender(<Views tab="history" {...props} />);
    expect(screen.getByText('replay S9')).toBeInTheDocument();
  });

  it('Usage "Biggest users" / "By task" → a session: switches to History and opens its replay', () => {
    const onTab = vi.fn();
    const props = { live, settings, patch: vi.fn(), focusAgent: null, setFocusAgent: vi.fn(), onTab };
    const { rerender } = render(<Views tab="usage" {...props} />);
    fireEvent.click(screen.getByText('Open top user'));
    expect(onTab).toHaveBeenCalledWith('history');
    rerender(<Views tab="history" {...props} />);
    expect(screen.getByText('replay S5')).toBeInTheDocument();
  });

  it('the command palette asks for a replay (REPLAY_EVENT): History opens that session', () => {
    const props = { live, settings, patch: vi.fn(), focusAgent: null, setFocusAgent: vi.fn() };
    render(<Views tab="history" {...props} />);
    expect(screen.getByText('history list')).toBeInTheDocument();
    act(() => { window.dispatchEvent(new CustomEvent('av:open-replay', { detail: 'S7' })); });
    expect(screen.getByText('replay S7')).toBeInTheDocument();
  });

  it('Analysis: its own view (#vA) with the kept days; a session opened from it is its History replay', () => {
    const onTab = vi.fn();
    const props = { live, settings, patch: vi.fn(), focusAgent: null, setFocusAgent: vi.fn(), onTab };
    const { container, rerender } = render(<Views tab="analysis" {...props} />);
    expect(container.querySelector('#vA.view.on')).not.toBeNull();
    fireEvent.click(screen.getByText('Analysis 14d'));
    expect(onTab).toHaveBeenCalledWith('history');
    rerender(<Views tab="history" {...props} />);
    expect(screen.getByText('replay S7')).toBeInTheDocument();
  });
});

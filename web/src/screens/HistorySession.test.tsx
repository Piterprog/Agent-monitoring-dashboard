import { describe, it, expect } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { vi } from 'vitest';
import type { AvEvent } from '@av/shared';
import { HistorySession } from './HistorySession';
import { CostVisibleContext } from '../plan';

const ev = (id: string, ts: number, p: Partial<AvEvent>): AvEvent => ({ id, ts, sessionId: 'S', agentId: 'main', kind: 'tool_call', ...p });
const api = {
  session: async () => ({ summary: { id: 'S', name: 'RSS redirects', cwd: '/w/nginx', branch: 'master', source: 'cli', startedAt: 1, lastEventAt: 5000, endedAt: null, agents: 0, tokens: 2_700_000, costUsd: 1.33, model: 'claude-haiku-5-5' }, agents: [] }),
  events: async () => [ev('n', 4500, { kind: 'narration', snippet: 'Done — the report is in the mail' }), ev('r', 3500, { kind: 'tool_result', ok: true, callId: 'b' }), ev('p', 4000, { kind: 'prompt', target: 'make a report' }), ev('b', 3000, { tool: 'Bash', target: 'curl -sI x' })],
} as never;

describe('HistorySession', () => {
  it('the replay shows the session\'s "Files changed" section', async () => {
    const get = vi.fn(async (url: string) => (url === '/api/sessions/S/files' ? { total: 2, files: [{ path: '/w/nginx/site.conf', edits: 2, failed: 0, added: 4, removed: 1, agents: ['main'], lastTs: 4000 }] } : {}));
    render(<HistorySession api={{ ...(api as object), get } as never} id="S" onBack={() => {}} />);
    expect(await screen.findByRole('button', { name: /Files changed \(1\)/ })).toBeInTheDocument();
  });
  it('Continue in Chats: the replay opens the conversation on the Chats screen', async () => {
    const onReply = vi.fn();
    render(<HistorySession api={api} id="S" onBack={() => {}} onReply={onReply} />);
    fireEvent.click(await screen.findByRole('button', { name: /Continue in Chats/ }));
    expect(onReply).toHaveBeenCalledWith('S');
  });
  it('the replayed card shows the last action, not "no activity yet"', async () => {
    const { container } = render(<HistorySession api={api} id="S" onBack={() => {}} />);
    await waitFor(() => expect(container.querySelector('.node.root .lastact')?.textContent).toContain('Bash · curl x'));
    expect(container.textContent).not.toContain('no activity yet');
    expect(container.querySelector('.node.root .mbadge')?.textContent).toContain('Haiku'); // and the chat starts with it
    expect(screen.getByText(/3 events/).previousElementSibling?.textContent).toBe('Activity — as it happened');
    expect(container.querySelector('.psub')!.textContent).toContain('0 sub-agents');
  });
  it('the header line has $ when shown; none when costs are hidden (the replayed card neither)', async () => {
    const { container, unmount } = render(<HistorySession api={api} id="S" onBack={() => {}} />);
    await waitFor(() => expect(container.querySelector('.psub')!.textContent).toContain('$1.33'));
    unmount();
    const r = render(<CostVisibleContext.Provider value={false}><HistorySession api={api} id="S" onBack={() => {}} /></CostVisibleContext.Provider>);
    await waitFor(() => expect(r.container.querySelector('.psub')!.textContent).toContain('tokens'));
    expect(r.container.querySelector('.psub')!.textContent).not.toContain('$');
    expect(r.container.querySelector('.node.root .rk')?.textContent ?? '').not.toContain('$');
  });
  it('a session that is live right now shows its live state, not the stored snapshot', async () => {
    const live = { id: 'S', name: 'RSS redirects', cwd: '/w/nginx', branch: 'master', source: 'cli', status: 'running', startedAt: 1, lastEventAt: 9000, tokens: 3_000_000, costUsd: 2, model: 'claude-haiku-5-5',
      agents: [{ id: 'main', parentId: null, type: 'main', description: '', task: '', status: 'running', startedAt: 1, tokens: 3_000_000, toolCalls: 7, children: 0 }] };
    const { container } = render(<HistorySession api={api} id="S" onBack={() => {}} live={live as never} />);
    await waitFor(() => expect(container.querySelector('.node.root .spill')?.textContent).toContain('Working'));
    expect(container.querySelector('.node.root')!.textContent).toContain('3.0M');
  });
  it('a long session shows the latest events and loads older ones on demand', async () => {
    const page = (from: number, n: number) => Array.from({ length: n }, (_, i) => ev(`e${from - i}`, from - i, { tool: 'Bash', target: `cmd ${from - i}` }));
    const events = vi.fn().mockResolvedValueOnce(page(2000, 500)).mockResolvedValueOnce(page(1500, 120));
    const a = { session: (api as { session: unknown }).session, events } as never;
    render(<HistorySession api={a} id="S" onBack={() => {}} />);
    expect(await screen.findByText(/latest 500 events/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Load older/ }));
    await waitFor(() => expect(screen.getByText(/620 events/)).toBeInTheDocument());
    // the next page is strictly older than the oldest loaded event in (ts, id) order
    expect(events).toHaveBeenLastCalledWith(expect.objectContaining({ sessionId: 'S', before: 1501, beforeId: 'e1501', limit: 500 }));
    expect(screen.getByText('cmd 1381')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Load older/ })).toBeNull();
    expect(screen.getByText(/620 events/).textContent).not.toMatch(/latest/);
  }, 30_000); // a big render: hundreds of rows in jsdom
  it('the activity list has no scroll of its own: the page scrolls, older events load on demand', async () => {
    const { container } = render(<HistorySession api={api} id="S" onBack={() => {}} />);
    await waitFor(() => expect(container.querySelector('.lb .ll')).not.toBeNull());
    const lb = container.querySelector<HTMLElement>('.lb')!;
    expect(lb.style.maxHeight).toBe('');
    expect(lb.style.overflow).toBe('');
  });
  it('a session that is gone says so instead of loading forever', async () => {
    const a = { session: () => Promise.reject(new Error('404 {"error":"not found"}')), events: async () => [] } as never;
    const onBack = vi.fn();
    render(<HistorySession api={a} id="abc-123" onBack={onBack} />);
    expect(await screen.findByText(/no longer in the dashboard/)).toBeInTheDocument();
    expect(screen.getByText(/claude --resume abc-123/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Sessions/ }));
    expect(onBack).toHaveBeenCalled();
  });
  it('events from another day carry their date', async () => {
    const day = new Date(2026, 10, 2, 9, 5, 7).getTime();
    const a = { session: (api as { session: unknown }).session, events: async () => [ev('x', day, { tool: 'Read', target: 'a.ts' })] } as never;
    render(<HistorySession api={a} id="S" onBack={() => {}} />);
    expect(await screen.findByText(new Date().getFullYear() === 2026 ? 'Nov 2, 09:05:07' : 'Nov 2 2026, 09:05:07')).toBeInTheDocument();
  });

  it('the replayed card skips prompts Claude Code wrote itself (compaction summary, interrupt marker)', async () => {
    const a = { session: (api as { session: unknown }).session, events: async () => [
      ev('i', 4000, { kind: 'prompt', target: '[Request interrupted by user]' }),
      ev('c', 3000, { kind: 'prompt', target: 'This session is being continued from a previous conversation that ran out of context.' }),
      ev('p', 2000, { kind: 'prompt', target: 'make a report' })] } as never;
    const { container } = render(<HistorySession api={a} id="S" onBack={() => {}} />);
    await waitFor(() => expect(container.querySelector('.node.root .lastact')?.textContent).toContain('make a report'));
    expect(container.querySelector('.node.root')!.textContent).not.toContain('interrupted');
  });
  it('the header says what the session is a copy of / continues, like the History row', async () => {
    const a = { ...(api as object), session: async () => ({ summary: { id: 'S', name: 'Copy run', cwd: '/w', branch: '', source: 'sdk', startedAt: 1, lastEventAt: 5000, endedAt: null, agents: 0, tokens: 1, costUsd: 0, forkOf: 'O-1', continuesFrom: 'gone-99999999' }, agents: [] }),
      get: async (url: string) => { if (url.includes('O-1')) return { summary: { id: 'O-1', name: 'the original' }, agents: [] }; throw new Error('404 {}'); } } as never;
    const { container } = render(<HistorySession api={a} id="S" onBack={() => {}} />);
    await waitFor(() => expect(container.querySelector('.ptitle')!.textContent).toContain('⑂ copy of the original'));
    await waitFor(() => expect(container.querySelector('.ptitle')!.textContent).toContain('↪ continues a removed session'));
  });
  it('a fork you made on purpose says "fork of"', async () => {
    const a = { ...(api as object), session: async () => ({ summary: { id: 'S', name: 'Try B', cwd: '/w', branch: '', source: 'cli', startedAt: 1, lastEventAt: 5000, endedAt: null, agents: 0, tokens: 1, costUsd: 0, forkOf: 'O-1', forkOwn: true }, agents: [] }),
      get: async (url: string) => { if (url.includes('O-1')) return { summary: { id: 'O-1', name: 'the original' }, agents: [] }; throw new Error('404 {}'); } } as never;
    const { container } = render(<HistorySession api={a} id="S" onBack={() => {}} />);
    await waitFor(() => expect(container.querySelector('.ptitle')!.textContent).toContain('⑂ fork of the original'));
  });
  it('a conversation with a chat branch: header chip, branch events marked, the panel resumes the newest part', async () => {
    const a = { session: async () => ({ summary: { id: 'ORIG0001-x', name: 'Talk', cwd: '/w', branch: '', source: 'cli', startedAt: 1, lastEventAt: 5000, endedAt: null, agents: 0, tokens: 1, costUsd: 0,
        resumeId: 'BRANCH01-x', branches: [{ id: 'BRANCH01-x', startedAt: 2000, lastEventAt: 5000, tokens: 12_300, costUsd: 0.25 }] }, agents: [] }),
      events: async () => [ev('b1', 4000, { sessionId: 'BRANCH01-x', tool: 'Bash', target: 'from the chat' }), ev('o1', 3000, { sessionId: 'ORIG0001-x', tool: 'Bash', target: 'from the terminal' })] } as never;
    const { container } = render(<HistorySession api={a} id="ORIG0001-x" onBack={() => {}} />);
    await waitFor(() => expect(container.querySelector('.ptitle')!.textContent).toContain('⑂ 1 chat'));
    expect(container.querySelector('.ptitle')!.textContent).not.toContain('copy');
    await screen.findByText('from the chat');
    const ll = (t: string) => [...container.querySelectorAll('.ll')].find(r => r.textContent!.includes(t))!;
    expect(ll('from the chat').textContent).toContain('⑂ chat');
    expect(ll('from the terminal').textContent).not.toContain('⑂ chat');
    Element.prototype.scrollIntoView = vi.fn();
    fireEvent.click(ll('from the chat'));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Terminal' }).title).toContain("cd '/w' && claude --resume BRANCH01-x"));
    expect(container.querySelector('.branches')!.textContent).toContain('BRANCH01');
    // the clicked branch event is found in the panel's journal, marked as chat
    expect(container.querySelector('.journal .jr.hl')!.textContent).toContain('⑂ chat');
  });
  it('when the oldest events are past the history kept, the list says so', async () => {
    const old = Date.now() - 20 * 86_400_000;
    const a = { session: async () => ({ summary: { id: 'S', name: 'Long one', cwd: '/w', branch: '', source: 'cli', startedAt: old, lastEventAt: Date.now(), endedAt: null, agents: 0, tokens: 1, costUsd: 0 }, agents: [] }),
      events: async () => [ev('x', Date.now() - 1000, { tool: 'Read', target: 'a.ts' })] } as never;
    render(<HistorySession api={a} id="S" onBack={() => {}} retentionDays={7} />);
    expect(await screen.findByText(/older events are past your 7-day history/i)).toBeInTheDocument();
  });

  it('events sharing one millisecond page without stalling: the cursor carries the id', async () => {
    const same = (from: number, n: number) => Array.from({ length: n }, (_, i) => ev(`x${String(from - i).padStart(5, '0')}`, 7000, { tool: 'Bash', target: `same ${from - i}` }));
    const events = vi.fn().mockResolvedValueOnce(same(1500, 500)).mockResolvedValueOnce(same(1000, 500)).mockResolvedValueOnce(same(500, 10));
    render(<HistorySession api={{ session: (api as { session: unknown }).session, events } as never} id="S" onBack={() => {}} />);
    expect(await screen.findByText(/latest 500 events/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Load older/ }));
    await waitFor(() => expect(screen.getByText(/latest 1000 events/)).toBeInTheDocument());
    expect(events).toHaveBeenLastCalledWith(expect.objectContaining({ before: 7000, beforeId: 'x01001' }));
    fireEvent.click(screen.getByRole('button', { name: /Load older/ }));
    await waitFor(() => expect(screen.getByText(/^1010 events/)).toBeInTheDocument());
  }, 30_000); // a big render: hundreds of rows in jsdom
  it('prompts Claude Code wrote itself are not listed as activity', async () => {
    const a = { session: (api as { session: unknown }).session, events: async () => [
      ev('i', 4000, { kind: 'prompt', target: '[Request interrupted by user for tool use]' }),
      ev('c', 3000, { kind: 'prompt', target: 'This session is being continued from a previous conversation that ran out of context.' }),
      ev('t', 2500, { kind: 'prompt', target: '<command-name>/clear</command-name>' }),
      ev('p', 2000, { kind: 'prompt', target: 'make a report' })] } as never;
    const { container } = render(<HistorySession api={a} id="S" onBack={() => {}} />);
    await waitFor(() => expect(container.querySelectorAll('.lb .ll')).toHaveLength(1));
    expect(container.querySelector('.lb')!.textContent).toContain('make a report');
    expect(screen.getByText(/^1 event /)).toBeInTheDocument();
  });
  it('a row opens that exact event in the agent panel; the panel loads its journal once', async () => {
    const events = vi.fn(async (q: { agentId?: string }) => q.agentId ? [] : [ev('b', 3000, { tool: 'Bash', target: 'curl -sI x' }), ev('n', 4500, { kind: 'narration', snippet: 'All done' })]);
    Element.prototype.scrollIntoView ??= () => {};
    const { container } = render(<HistorySession api={{ session: (api as { session: unknown }).session, events } as never} id="S" onBack={() => {}} />);
    fireEvent.click(await screen.findByText('curl -sI x'));
    await waitFor(() => expect(container.querySelector('.drawer .jr.hl')?.textContent).toContain('curl -sI x'));
    await new Promise(r => setTimeout(r, 50));
    expect(events.mock.calls.filter(c => (c[0] as { agentId?: string }).agentId === 'main')).toHaveLength(1);
  });
  it('opens at a conversation search hit: that agent\'s journal, the event highlighted even when it is older than what the list loaded', async () => {
    // the replay list and the journal only hold newer events; the hit is fetched with the events up to it
    const events = vi.fn(async (q: { agentId?: string; before?: number }) => q.before === 1001 ? [ev('old', 1000, { tool: 'Bash', target: 'kubectl rollout undo' })]
      : [ev('n', 4500, { kind: 'narration', snippet: 'All done' })]);
    Element.prototype.scrollIntoView ??= () => {};
    const { container } = render(<HistorySession api={{ session: (api as { session: unknown }).session, events } as never} id="S" onBack={() => {}} at={{ eventId: 'old', agentId: 'main', ts: 1000 }} />);
    await waitFor(() => expect(container.querySelector('.drawer .jr.hl')?.textContent).toContain('kubectl rollout undo'));
    expect(events).toHaveBeenCalledWith(expect.objectContaining({ sessionId: 'S', agentId: 'main', before: 1001 }));
  });
  it('the list narrows by kind and by text on the server, and the card keeps the latest action', async () => {
    const events = vi.fn(async (q: { kinds?: string[]; q?: string }) => q.q ? [ev('n', 4500, { kind: 'narration', snippet: 'nginx is fixed' })]
      : q.kinds?.length === 1 ? [ev('p', 4000, { kind: 'prompt', target: 'make a report' })]
        : [ev('p', 4000, { kind: 'prompt', target: 'make a report' }), ev('b', 3000, { tool: 'Bash', target: 'curl -sI x' })]);
    const { container } = render(<HistorySession api={{ session: (api as { session: unknown }).session, events } as never} id="S" onBack={() => {}} />);
    await screen.findByText('curl -sI x');
    expect(events.mock.calls[0][0]).toMatchObject({ kinds: expect.not.arrayContaining(['tool_result']) });
    fireEvent.click(screen.getByRole('radio', { name: 'Prompts' }));
    await waitFor(() => expect(screen.queryByText('curl -sI x')).toBeNull());
    expect(events).toHaveBeenLastCalledWith(expect.objectContaining({ kinds: ['prompt'] }));
    expect(screen.getByText(/1 matching event/)).toBeInTheDocument();
    expect(container.querySelector('.node.root .lastact')?.textContent).toContain('Bash · curl x');
    fireEvent.click(screen.getByRole('radio', { name: 'All' }));
    fireEvent.change(screen.getByLabelText('Search this session'), { target: { value: 'nginx' } });
    await waitFor(() => expect(events).toHaveBeenLastCalledWith(expect.objectContaining({ q: 'nginx' })));
    expect(await screen.findByText('nginx is fixed')).toBeInTheDocument();
  });
  it('a multi-day session can jump to a day and back to the latest', async () => {
    const d1 = new Date(2026, 10, 2, 9).getTime(), d3 = new Date(2026, 10, 4, 18).getTime();
    const events = vi.fn(async () => [ev('x', d3, { tool: 'Read', target: 'a.ts' })]);
    const a = { session: async () => ({ summary: { id: 'S', name: 'Long', cwd: '/w', branch: '', source: 'cli', startedAt: d1, lastEventAt: d3, endedAt: null, agents: 0, tokens: 1, costUsd: 0 }, agents: [] }), events } as never;
    render(<HistorySession api={a} id="S" onBack={() => {}} retentionDays={30} />);
    const pick = await screen.findByLabelText('Jump to day') as HTMLSelectElement;
    expect([...pick.options].map(o => o.textContent)).toEqual(['Latest', 'Wed, Nov 4', 'Tue, Nov 3', 'Mon, Nov 2']);
    fireEvent.change(pick, { target: { value: String(new Date(2026, 10, 3).getTime()) } });
    await waitFor(() => expect(events).toHaveBeenLastCalledWith(expect.objectContaining({ before: new Date(2026, 10, 4).getTime() })));
    expect(await screen.findByText(/up to the end of Tue, Nov 3/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Back to latest' }));
    await waitFor(() => expect(events).toHaveBeenLastCalledWith(expect.not.objectContaining({ before: expect.anything() })));
  });
  it('right-to-left names keep their own direction', async () => {
    const a = { session: async () => ({ summary: { id: 'S', name: 'שגיאה 502 ב-acme', cwd: '/w', branch: '', source: 'cli', startedAt: 1, lastEventAt: 5000, endedAt: null, agents: 0, tokens: 1, costUsd: 0 }, agents: [] }),
      events: async () => [ev('p', 4000, { kind: 'prompt', target: 'למה יש שגיאה?' })] } as never;
    const { container } = render(<HistorySession api={a} id="S" onBack={() => {}} />);
    await waitFor(() => expect(container.querySelector('.ptitle h1 bdi')?.textContent).toBe('שגיאה 502 ב-acme'));
    await waitFor(() => expect(container.querySelector('.lb .lx')?.getAttribute('dir')).toBe('auto'));
  });
  it('a live session that ran past one page between two looks starts over from the newest page (no silent gap)', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const page = (from: number, n: number) => Array.from({ length: n }, (_, i) => ev(`e${from - i}`, from - i, { tool: 'Bash', target: `cmd ${from - i}` }));
      const events = vi.fn().mockResolvedValueOnce(page(1000, 10)).mockResolvedValue(page(5000, 500));
      const live = { id: 'S', name: 'RSS', cwd: '/w', branch: '', source: 'cli', status: 'running', startedAt: 1, lastEventAt: 9000, tokens: 1, costUsd: 0, agents: [{ id: 'main', parentId: null, type: 'main', description: '', task: '', status: 'running', startedAt: 1, tokens: 0, toolCalls: 0, children: 0 }] };
      render(<HistorySession api={{ session: (api as { session: unknown }).session, events } as never} id="S" onBack={() => {}} live={live as never} />);
      expect(await screen.findByText(/^10 events/)).toBeInTheDocument();
      await vi.advanceTimersByTimeAsync(3100);
      await waitFor(() => expect(screen.getByText(/latest 500 events/)).toBeInTheDocument());
      expect(screen.queryByText('cmd 1000')).toBeNull();
      expect(screen.getByRole('button', { name: /Load older/ })).toBeInTheDocument();
    } finally { vi.useRealTimers(); }
  });
});

describe('HistorySession: an API error', () => {
  it('reads as an API error in the timeline (marked bad), not as an answer', async () => {
    const errApi = { ...(api as object), events: async () => [ev('e', 4500, { kind: 'narration', tool: 'ApiError', snippet: 'Login expired · Please run /login' })] } as never;
    const { container } = render(<HistorySession api={errApi} id="S" onBack={() => {}} />);
    await screen.findByText(/Login expired/);
    const row = container.querySelector('.ll')!;
    expect(row).toHaveClass('bad');
    expect(row.textContent).toContain('API error');
  });
});

describe('HistorySession: a long last command', () => {
  it('the replayed card carries a short line (the whole command stays in the timeline)', async () => {
    const longApi = { ...(api as object), events: async () => [ev('b', 3000, { tool: 'Bash', target: 'echo ' + 'x'.repeat(3990) })] } as never;
    const { container } = render(<HistorySession api={longApi} id="S" onBack={() => {}} />);
    await waitFor(() => expect(container.querySelector('.ll')).not.toBeNull());
    const now = await waitFor(() => { const el = container.querySelector('.rnow'); expect(el).not.toBeNull(); return el!; });
    expect((now.getAttribute('title') ?? '').length).toBeLessThan(400);
  });
});

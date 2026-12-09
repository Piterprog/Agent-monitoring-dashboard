import { describe, it, expect, vi } from 'vitest';
import { act, render, screen, fireEvent, within } from '@testing-library/react';
import type { AvEvent } from '@av/shared';
import { AgentJournal, buildJournal, journalToMarkdown, mdPlain } from './AgentJournal';

const base = { sessionId: 'S', agentId: 'A1' };
const evs: AvEvent[] = [
  { ...base, id: 'n1', ts: 1000, kind: 'narration', snippet: 'Searching issues by reactions' },
  { ...base, id: 'c1', ts: 2000, kind: 'tool_call', tool: 'Bash', target: 'gh search issues', callId: 'tu1' },
  { ...base, id: 'r1', ts: 2100, kind: 'tool_result', callId: 'tu1', ok: false, exitCode: 127, snippet: 'gh: command not found' },
  { ...base, id: 'c2', ts: 3000, kind: 'tool_call', tool: 'Edit', target: 'server/tail.ts', callId: 'tu2' },
  { ...base, id: 'r2', ts: 3200, kind: 'tool_result', callId: 'tu2', ok: true, added: 12, removed: 3 },
  { ...base, id: 'd1', ts: 4000, kind: 'permission_denied', callId: 'tu3', snippet: 'rejected' },
  { ...base, id: 'n2', ts: 5000, kind: 'narration', snippet: 'Top requested: waiting-for-input hook' },
];

describe('AgentJournal', () => {
  it('a slash command comes before its output when both have the same second', () => {
    const j = buildJournal([
      { ...base, id: 'z-out', ts: 7000, kind: 'command_output', snippet: 'Resume cancelled' },
      { ...base, agentId: 'main', id: 'a-cmd', ts: 7000, kind: 'command', target: '/resume' },
    ] as never);
    expect(j.map(r => r.id)).toEqual(['a-cmd', 'z-out']);
    const k = buildJournal([
      { ...base, id: 'a-out', ts: 7000, kind: 'command_output', snippet: 'Resume cancelled' },
      { ...base, agentId: 'main', id: 'z-cmd', ts: 7000, kind: 'command', target: '/resume' },
    ] as never);
    expect(k.map(r => r.id)).toEqual(['z-cmd', 'a-out']);
  });
  it('pairs calls with results (status, duration, ±) in time order', () => {
    const j = buildJournal(evs);
    expect(j.map(r => r.type)).toEqual(['narration', 'tool', 'tool', 'denied', 'narration']);
    expect(j[1]).toMatchObject({ ok: false, exitCode: 127, durationMs: 100, error: 'gh: command not found' });
    expect(j[2]).toMatchObject({ ok: true, added: 12, removed: 3, durationMs: 200 });
  });

  it('filters: Errors and Edits (file changes; the Files row also lists reads)', () => {
    render(<AgentJournal events={evs} done />);
    fireEvent.click(screen.getByRole('radio', { name: /Errors/ }));
    expect(screen.getByText('gh search issues')).toBeInTheDocument();
    expect(screen.queryByText('server/tail.ts')).toBeNull();
    fireEvent.click(screen.getByRole('radio', { name: /^Edits/ }));
    expect(screen.getByText('server/tail.ts')).toBeInTheDocument();
    expect(screen.getByText('+12')).toBeInTheDocument();
  });

  it('shows the final result for a finished agent and exports markdown', () => {
    render(<AgentJournal events={evs} done />);
    expect(screen.getByTestId('journal-result')).toHaveTextContent('Top requested');
    const md = journalToMarkdown('research·github', 'Mine GitHub', buildJournal(evs));
    expect(md).toContain('# research·github');
    expect(md).toContain('✗ `Bash` gh search issues — exit 127');
    expect(md).toContain('+12 −3');
  });

  it('falls back to the hand-back tool text when there is no narration', () => {
    render(<AgentJournal done events={[{ sessionId: 'S', agentId: 'A', id: 'h', ts: 1, kind: 'tool_call', tool: 'SubagentHandback', target: '## Final report: all good' }]} />);
    expect(screen.getByTestId('journal-result')).toHaveTextContent('Final report');
  });

  it('renders the newest 150 rows and loads older on demand', () => {
    const many = Array.from({ length: 400 }, (_, i) => ({ sessionId: 'S', agentId: 'A', id: 'n' + i, ts: i, kind: 'narration' as const, snippet: 'line ' + i }));
    render(<AgentJournal events={many} />);
    expect(document.querySelectorAll('.jr').length).toBe(150);
    fireEvent.click(screen.getByRole('button', { name: /older/ }));
    expect(document.querySelectorAll('.jr').length).toBe(300);
  });
  it('a long answer shows its beginning and expands to the full formatted text', () => {
    const long = 'Checked Jira: nothing new from Sam.\n\n| Ticket | State |\n|---|---|\n| **ABC-663** | waiting |\n\n' + 'More details. '.repeat(40);
    render(<AgentJournal events={[{ id: 'n1', ts: 1, sessionId: 'S', agentId: 'main', kind: 'narration', snippet: long }]} done={false} onExport={() => {}} />);
    const btn = screen.getByRole('button', { name: /Show full answer/ });
    fireEvent.click(btn);
    expect(screen.getByText('ABC-663').tagName).toBe('B');
    expect(screen.getByRole('table')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Show less/ })).toBeInTheDocument();
  });
  it('opens on the event clicked in the activity log: scrolled to and highlighted, even past the first page', () => {
    const evs: AvEvent[] = [];
    for (let i = 0; i < 400; i++) evs.push({ id: `c${i}`, ts: 1000 + i, sessionId: 'S', agentId: 'main', kind: 'tool_call', tool: 'Bash', target: `cmd ${i}`, callId: `t${i}` });
    evs.push({ id: 'r5', ts: 1006, sessionId: 'S', agentId: 'main', kind: 'tool_result', callId: 't5', ok: true });
    const spy = vi.fn(); Element.prototype.scrollIntoView = spy;
    render(<AgentJournal events={evs} done={false} onExport={() => {}} highlightId="r5" />);
    const row = screen.getByText('cmd 5').closest('.jr')!;
    expect(row.className).toContain('hl');
    expect(spy).toHaveBeenCalled();
  });
  it('a written file is not labelled "read"', () => {
    const w: AvEvent[] = [{ ...base, id: 'c', ts: 1, kind: 'tool_call', tool: 'Write', target: '/w/new.txt', callId: 'x' }];
    const { container } = render(<AgentJournal events={w} />);
    expect(container.querySelector('.jfiles')!.textContent).toContain('new.txt (written)');
  });
});

describe('AgentJournal chat view', () => {
  const m = { sessionId: 'S', agentId: 'main' };
  const long = 'Deploy it.\n\n' + 'step '.repeat(60);
  const talk: AvEvent[] = [
    { ...m, id: 'p1', ts: 1000, kind: 'prompt', target: 'Fix the flaky test' },
    { ...m, id: 'c1', ts: 1500, kind: 'tool_call', tool: 'Bash', target: 'npm test', callId: 't1' },
    { ...m, id: 'n1', ts: 2000, kind: 'narration', snippet: 'Found it: a **race** in the setup.' },
    { ...m, id: 'p2', ts: 3000, kind: 'prompt', target: long.slice(0, 200) + '…', snippet: long },
    { ...m, id: 'n2', ts: 4000, kind: 'narration', snippet: 'Deployed.' },
  ];

  it('prompts are journal rows (whole text when it was cut), shown in All and exported', () => {
    const j = buildJournal(talk);
    expect(j.map(r => r.type)).toEqual(['prompt', 'tool', 'narration', 'prompt', 'narration']);
    expect(j[3]).toMatchObject({ type: 'prompt', text: long });
    expect(journalToMarkdown('S', 't', j)).toContain('👤 Fix the flaky test');
  });

  it('a conversation with prompts opens as a chat: you on the right, Claude on the left, oldest first, no tool calls', () => {
    render(<AgentJournal events={talk} />);
    expect(screen.getByRole('radio', { name: /Chat/ }).getAttribute('aria-checked')).toBe('true');
    const log = screen.getByRole('log', { name: 'Conversation' });
    const bubbles = [...log.querySelectorAll('.cb')];
    expect(bubbles.map(b => b.closest('.cg')!.classList.contains('me') ? 'me' : 'ai')).toEqual(['me', 'ai', 'me', 'ai']);
    expect(bubbles[0].querySelector('.cb-c')!.textContent).toBe('Fix the flaky test');
    expect(log.textContent).not.toContain('npm test');
    // Claude's text is formatted (markdown), a prompt keeps its line breaks as typed
    expect(bubbles[1].querySelector('b')!.textContent).toBe('race');
  });

  it('messages in a row from one side are one group, named once with its time; each bubble shows its exact time with its actions on hover (no floating browser tip)', () => {
    const t0 = new Date(2026, 11, 2, 10, 0).getTime();
    const evs2: AvEvent[] = [
      { ...m, id: 'a', ts: t0, kind: 'prompt', target: 'go' },
      { ...m, id: 'b', ts: t0 + 60_000, kind: 'narration', snippet: 'One' },
      { ...m, id: 'c', ts: t0 + 120_000, kind: 'narration', snippet: 'Two' },
    ];
    const { container } = render(<AgentJournal events={evs2} />);
    const groups = [...container.querySelectorAll('.cg')];
    expect(groups.map(g => g.querySelectorAll('.cb').length)).toEqual([1, 2]);
    expect(groups.map(g => g.querySelector('.cg-h')!.textContent)).toEqual(['You · 10:00', 'Claude · 10:01']);
    expect(groups[1].querySelectorAll('.cb')[1].getAttribute('title')).toBeNull();
    expect(groups[1].querySelectorAll('.cb')[1].querySelector('.cb-time')!.textContent).toBe('10:02:00');
  });

  it('a new day starts with a day line', () => {
    const d1 = new Date(2026, 11, 1, 22, 0).getTime(), d2 = new Date(2026, 11, 2, 9, 0).getTime();
    const { container } = render(<AgentJournal events={[{ ...m, id: 'a', ts: d1, kind: 'prompt', target: 'late' }, { ...m, id: 'b', ts: d2, kind: 'prompt', target: 'early' }]} />);
    expect(container.querySelectorAll('.cday')).toHaveLength(2);
  });

  it('a long answer folds with its formatting kept, and opens from a button inside the bubble', () => {
    const md = '**Batch 3 is ready**: PR `#56`.\n\n' + 'more words '.repeat(400);
    render(<AgentJournal events={[...talk, { sessionId: 'S', agentId: 'main', id: 'n3', ts: 5000, kind: 'narration', snippet: md }]} />);
    const last = [...screen.getByRole('log').querySelectorAll('.cb')].at(-1)!;
    const body = last.querySelector('.cb-b')!;
    expect(body.classList.contains('fold')).toBe(true);
    expect(body.querySelector('b')!.textContent).toBe('Batch 3 is ready');
    const more = within(last as HTMLElement).getByRole('button', { name: 'Show more' });
    fireEvent.click(more);
    expect(body.classList.contains('fold')).toBe(false);
    expect(within(last as HTMLElement).getByRole('button', { name: 'Show less' })).toBeInTheDocument();
  });

  it('a long prompt folds the same way and keeps its line breaks', () => {
    render(<AgentJournal events={talk} />);
    const me = [...screen.getByRole('log').querySelectorAll('.cg.me .cb')][1] as HTMLElement;
    expect(me.querySelector('.cb-b')!.classList.contains('fold')).toBe(true);
    expect(me.querySelector('.cb-c')!.textContent).toBe(long);
  });

  it('the Files row (a work detail) is not shown on the Chat tab', () => {
    const withFile: AvEvent[] = [...talk, { ...m, id: 'c9', ts: 4500, kind: 'tool_call', tool: 'Read', target: 'a.ts', callId: 't9' }];
    const { container } = render(<AgentJournal events={withFile} />);
    expect(container.querySelector('.jfiles')).toBeNull();
    fireEvent.click(screen.getByRole('radio', { name: /^All/ }));
    expect(container.querySelector('.jfiles')).not.toBeNull();
  });

  // one scroll: the chat has none of its own (a scroll inside the panel's scroll caught the wheel); "Newest" jumps the panel down
  describe('one scroll, with a jump to the newest message', () => {
    type IOCb = (e: { isIntersecting: boolean }[]) => void;
    let seen: IOCb | null = null;
    const io = () => { (globalThis as unknown as { IntersectionObserver: unknown }).IntersectionObserver = class { constructor(cb: IOCb) { seen = cb; } observe() {} disconnect() {} }; };
    const inPanel = (events: AvEvent[]) => <div className="dscroll"><AgentJournal events={events} /></div>;
    const panel = (c: HTMLElement) => c.querySelector('.dscroll') as HTMLElement;
    const rect = (bottom: number) => ({ bottom, top: bottom - 10, left: 0, right: 0, width: 0, height: 10, x: 0, y: 0, toJSON() {} }) as DOMRect;

    it('opening it scrolls nothing: the panel stays at its top, no scrollIntoView', () => {
      const into = vi.fn(); Element.prototype.scrollIntoView = into;
      const { container } = render(inPanel(talk));
      expect(panel(container).scrollTop).toBe(0);
      expect(into).not.toHaveBeenCalled();
      expect(container.querySelector('.chatlog')!.getAttribute('tabindex')).toBeNull();
    });

    it('"Newest" scrolls the panel to the end of the chat, and hides while the end is in view', () => {
      io();
      const { container } = render(inPanel(talk));
      const p = panel(container);
      p.getBoundingClientRect = () => rect(800);
      Object.defineProperty(p, 'scrollHeight', { configurable: true, value: 3000 });
      fireEvent.click(screen.getByRole('button', { name: /newest message/i }));
      expect(p.scrollTop).toBe(3000);
      act(() => seen!([{ isIntersecting: true }]));
      expect(screen.queryByRole('button', { name: /newest message/i })).toBeNull();
      act(() => seen!([{ isIntersecting: false }]));
      expect(screen.getByRole('button', { name: /newest message/i })).toBeInTheDocument();
    });

    it('reading at the end, a new message keeps you at the end; reading higher up, it does not move you', () => {
      io();
      const { container, rerender } = render(inPanel(talk));
      const p = panel(container);
      p.getBoundingClientRect = () => rect(800);
      Object.defineProperty(p, 'scrollHeight', { configurable: true, value: 3000 });
      act(() => seen!([{ isIntersecting: true }]));
      rerender(inPanel([...talk, { ...m, id: 'n3', ts: 5000, kind: 'narration', snippet: 'And one more.' }]));
      expect(p.scrollTop).toBe(3000);
      p.scrollTop = 0;
      act(() => seen!([{ isIntersecting: false }]));
      rerender(inPanel([...talk, { ...m, id: 'n3', ts: 5000, kind: 'narration', snippet: 'And one more.' }, { ...m, id: 'n4', ts: 6000, kind: 'narration', snippet: 'Last.' }]));
      expect(p.scrollTop).toBe(0);
    });
  });

  it('events that load after the panel opens (Sessions, History) still open it on Chat, unless you picked a tab', () => {
    const { rerender } = render(<AgentJournal events={[]} />);
    rerender(<AgentJournal events={talk} />);
    expect(screen.getByRole('radio', { name: /Chat/ })).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(screen.getByRole('radio', { name: /Errors/ }));
    rerender(<AgentJournal events={[...talk, { ...m, id: 'p9', ts: 9000, kind: 'prompt', target: 'more' }]} />);
    expect(screen.getByRole('radio', { name: /Errors/ })).toHaveAttribute('aria-checked', 'true');
  });

  it('a sub-agent without prompts keeps opening on All, with no Chat tab', () => {
    render(<AgentJournal events={evs} />);
    expect(screen.queryByRole('radio', { name: /Chat/ })).toBeNull();
    expect(screen.getByRole('radio', { name: /All/ }).getAttribute('aria-checked')).toBe('true');
  });

  it('a run of a scheduled job is a message of its own in the chat: "⏱ Scheduled", not "You"', () => {
    const t0 = new Date(2026, 11, 3, 9, 20).getTime();
    const list: AvEvent[] = [
      { sessionId: 'S', agentId: 'main', id: 'p1', ts: t0 - 60_000, kind: 'prompt', target: 'check the collectors every 5 minutes' },
      { sessionId: 'S', agentId: 'main', id: 'f1', ts: t0, kind: 'schedule_fire', sched: { via: 'cron', id: 'j1' }, snippet: 'Check the collectors' },
      { sessionId: 'S', agentId: 'main', id: 'n1', ts: t0 + 5000, kind: 'narration', snippet: 'All 3 collectors are healthy.' },
    ];
    expect(buildJournal(list).map(r => [r.type, 'auto' in r ? r.auto : undefined])).toEqual([['prompt', undefined], ['prompt', true], ['narration', undefined]]);
    expect(journalToMarkdown('n', 't', buildJournal(list))).toMatch(/⏱ Check the collectors/);
    const { container } = render(<AgentJournal events={list} />);
    const heads = [...container.querySelectorAll('.cg .cg-h')].map(h => h.textContent);
    expect(heads).toEqual([expect.stringMatching(/^You · /), '⏱ Scheduled · 09:20', expect.stringMatching(/^Claude · /)]);
    expect(container.querySelector('.cg.auto')!.textContent).toContain('Check the collectors');
  });
});

describe('the chat shows what Claude does between its messages', () => {
  const m = { sessionId: 'S', agentId: 'main' };
  const talk: AvEvent[] = [
    { ...m, id: 'p1', ts: 1000, kind: 'prompt', target: 'Fix the flaky test' },
    { ...m, id: 'c1', ts: 2000, kind: 'tool_call', tool: 'Read', target: 'src/a.ts', callId: 'u1' },
    { ...m, id: 'r1', ts: 2100, kind: 'tool_result', callId: 'u1', ok: true },
    { ...m, id: 'c2', ts: 3000, kind: 'tool_call', tool: 'Bash', target: 'npm test', callId: 'u2' },
    { ...m, id: 'r2', ts: 3500, kind: 'tool_result', callId: 'u2', ok: false, exitCode: 1 },
    { ...m, id: 'c3', ts: 4000, kind: 'tool_call', tool: 'Edit', target: 'src/a.ts', callId: 'u3' },
    { ...m, id: 'r3', ts: 4200, kind: 'tool_result', callId: 'u3', ok: true, added: 2, removed: 1 },
    { ...m, id: 'n1', ts: 5000, kind: 'narration', snippet: 'Fixed it.' },
  ];

  it('the steps between two messages are one folded line; open, they list each step (a file edit stands on its own after them)', () => {
    render(<AgentJournal view="chat" events={talk} getChange={async () => null} />);
    const s = screen.getByRole('button', { name: /2 steps/ });
    expect(s.textContent).toMatch(/Read.*Bash/);
    expect(s.textContent).toMatch(/1 failed/);
    expect(s).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('npm test')).toBeNull();
    fireEvent.click(s);
    const list = screen.getByRole('list', { name: 'Steps' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(2);
    expect(within(list).getByText('npm test')).toBeInTheDocument();
    // the steps sit between your message and the answer, the edit after them
    const log = screen.getByRole('log', { name: 'Conversation' }).textContent!;
    expect(log.indexOf('Fix the flaky test')).toBeLessThan(log.indexOf('2 steps'));
    expect(log.indexOf('2 steps')).toBeLessThan(log.indexOf('Update('));
    expect(log.indexOf('Added 2 lines, removed 1 line')).toBeLessThan(log.indexOf('Fixed it.'));
  });

  it('while Claude works: a live line with what it does now; the steps stay folded until you open them', () => {
    const now = talk.slice(0, 5).concat([{ ...m, id: 'c4', ts: 6000, kind: 'tool_call', tool: 'Bash', target: 'npm run build', callId: 'u4' }]);
    render(<AgentJournal view="chat" events={now} working />);
    const live = screen.getByRole('status', { name: 'Claude is working' });
    expect(live.textContent).toMatch(/Bash/);
    expect(live.textContent).toMatch(/npm run build/);
    expect(screen.getByRole('button', { name: /3 steps/ })).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('list', { name: 'Steps' })).toBeNull();
  });

  it('a long live turn does not cover the chat: folded, and opened it shows every step', () => {
    const calls: AvEvent[] = Array.from({ length: 10 }, (_, i) => ({ ...m, id: `x${i}`, ts: 7000 + i, kind: 'tool_call', tool: 'Bash', target: `cmd-${i}`, callId: `x${i}` }) as AvEvent);
    render(<AgentJournal view="chat" events={talk.slice(0, 1).concat(calls)} working />);
    expect(screen.queryByRole('list', { name: 'Steps' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /10 steps/ }));
    expect(within(screen.getByRole('list', { name: 'Steps' })).getAllByRole('listitem')).toHaveLength(10);
  });

  it('working with no step yet after your message: Thinking…', () => {
    render(<AgentJournal view="chat" events={talk.slice(0, 1)} working />);
    expect(screen.getByRole('status', { name: 'Claude is working' }).textContent).toMatch(/Thinking/);
  });

  it('not working: no live line', () => {
    render(<AgentJournal view="chat" events={talk} />);
    expect(screen.queryByRole('status', { name: 'Claude is working' })).toBeNull();
  });
});

describe('the folded steps line', () => {
  it('names an MCP server once, not each of its tools', () => {
    const m = { sessionId: 'S', agentId: 'main' };
    const ev: AvEvent[] = [
      { ...m, id: 'p', ts: 1, kind: 'prompt', target: 'Check the page' },
      { ...m, id: 'a', ts: 2, kind: 'tool_call', tool: 'mcp__claude-in-chrome__javascript_tool', target: 'x', callId: 'a' },
      { ...m, id: 'b', ts: 3, kind: 'tool_call', tool: 'mcp__claude-in-chrome__browser_batch', target: 'y', callId: 'b' },
      { ...m, id: 'c', ts: 4, kind: 'tool_call', tool: 'Bash', target: 'ls', callId: 'c' },
    ];
    render(<AgentJournal view="chat" events={ev} />);
    const line = screen.getByRole('button', { name: /3 steps/ }).textContent!;
    expect(line).toMatch(/claude-in-chrome, Bash/);
    expect(line).not.toMatch(/javascript_tool/);
  });
});

describe('the chat reads like Claude Code: thinking, step output, compaction', () => {
  const m = { sessionId: 'S', agentId: 'main' };
  const talk: AvEvent[] = [
    { ...m, id: 'p1', ts: 1000, kind: 'prompt', target: 'Fix the flaky test' },
    { ...m, id: 'k1', ts: 1500, kind: 'thinking', snippet: 'I should read a.ts first.\nThen run the tests.' },
    { ...m, id: 'c1', ts: 4500, kind: 'tool_call', tool: 'Read', target: 'src/a.ts', callId: 'u1' },
    { ...m, id: 'r1', ts: 4600, kind: 'tool_result', callId: 'u1', ok: true, output: 'Read 12 lines' },
    { ...m, id: 'c2', ts: 5000, kind: 'tool_call', tool: 'Bash', target: 'npm test', callId: 'u2' },
    { ...m, id: 'r2', ts: 5500, kind: 'tool_result', callId: 'u2', ok: true, output: 'PASS a.test.ts\nPASS b.test.ts\nTests: 2 passed' },
    { ...m, id: 'n1', ts: 6000, kind: 'narration', snippet: 'Fixed it.' },
  ];
  const open = () => fireEvent.click(screen.getByRole('button', { name: /2 steps/ }));

  it('Claude’s thinking sits in the steps as "Thought for Ns": its first line, the whole text when opened', () => {
    render(<AgentJournal view="chat" events={talk} />);
    expect(screen.getByRole('button', { name: /2 steps/ }).textContent).toMatch(/Thought/);
    open();
    const t = screen.getByRole('button', { name: /Thought for 3s/ });
    expect(t.textContent).toMatch(/I should read a\.ts first\./);
    expect(screen.queryByText(/Then run the tests/)).toBeNull();
    fireEvent.click(t);
    expect(t).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText(/Then run the tests/)).toBeInTheDocument();
  });

  it('only a thought between your message and the answer: the line is the thought itself', () => {
    render(<AgentJournal view="chat" events={[talk[0], talk[1], { ...m, id: 'n0', ts: 3500, kind: 'narration', snippet: 'Hi.' }]} />);
    expect(screen.queryByRole('button', { name: /step/ })).toBeNull();
    expect(screen.getByRole('button', { name: /Thought for 2s/ })).toBeInTheDocument();
  });

  it('each step shows the first line of what it printed; opened, the rest', () => {
    render(<AgentJournal view="chat" events={talk} />);
    open();
    expect(screen.getByText('Read 12 lines')).toBeInTheDocument();
    expect(screen.getByText(/PASS a\.test\.ts/)).toBeInTheDocument();
    expect(screen.queryByText(/Tests: 2 passed/)).toBeNull();
    const row = screen.getByRole('button', { name: /Bash.*npm test/ });
    fireEvent.click(row);
    expect(row).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText(/Tests: 2 passed/)).toBeInTheDocument();
  });

  it('a compaction is a line across the chat with what it kept', () => {
    render(<AgentJournal view="chat" events={[...talk, { ...m, id: 'x1', ts: 7000, kind: 'compact', tool: 'Compact', target: 'auto', snippet: 'auto · 400.0k → 30.0k tokens' }]} />);
    const sep = screen.getAllByRole('separator').find(s => /compacted/i.test(s.textContent!))!;
    expect(sep.textContent).toMatch(/Conversation compacted · auto · 400\.0k → 30\.0k tokens/);
  });

  it('Claude Code\'s recap reads in the chat as in the terminal (※ recap), at its time; Activity leaves it out', () => {
    const ev = [...talk, { ...m, id: 'r1', ts: 8000, kind: 'recap', snippet: 'No task yet: you sent a test message. Next: tell me what to work on.' }];
    const { unmount } = render(<AgentJournal view="chat" events={ev as never} />);
    const note = screen.getByRole('note', { name: 'Recap' });
    expect(note.textContent).toBe('※ recap: No task yet: you sent a test message. Next: tell me what to work on.');
    unmount();
    render(<AgentJournal view="activity" events={ev as never} />);
    expect(screen.queryByText(/No task yet/)).toBeNull();
  });

  it('a file edit reads in the chat as in the terminal: Update(path), Added / removed lines, and its diff under it', async () => {
    const ev: AvEvent[] = [...talk.slice(0, 4),
      { ...m, id: 'e1', ts: 5200, kind: 'tool_call', tool: 'Edit', target: '/w/src/a.ts', callId: 'ue' },
      { ...m, id: 'e2', ts: 5300, kind: 'tool_result', callId: 'ue', ok: true, added: 5, removed: 3 },
      { ...m, id: 'n1', ts: 6000, kind: 'narration', snippet: 'Fixed it.' }];
    const getChange = vi.fn(async () => ({ callId: 'ue', diff: '@@ -1,2 +1,2 @@\n-old line\n+new line\n same', added: 5, removed: 3, status: 'ok' }) as never);
    render(<AgentJournal view="chat" events={ev} getChange={getChange} />);
    const edit = screen.getByRole('group', { name: /Update.*a\.ts/ });
    expect(edit.textContent).toMatch(/Update\(.*src\/a\.ts\)/);
    expect(edit.textContent).toMatch(/Added 5 lines, removed 3 lines/);
    expect(getChange).toHaveBeenCalledWith('S', 'ue');
    expect(await within(edit).findByText('new line')).toBeInTheDocument();
    expect(within(edit).getByText('old line')).toBeInTheDocument();
    // the edit is not counted again in the folded steps before it
    expect(screen.getByRole('button', { name: /1 step/ })).toBeInTheDocument();
  });

  it('a new file is Write(path) · Wrote N lines; a failed edit says so and loads no diff', () => {
    const ev: AvEvent[] = [talk[0],
      { ...m, id: 'w1', ts: 2000, kind: 'tool_call', tool: 'Write', target: '/w/new.md', callId: 'uw' },
      { ...m, id: 'w2', ts: 2100, kind: 'tool_result', callId: 'uw', ok: true, added: 12, removed: 0 },
      { ...m, id: 'f1', ts: 3000, kind: 'tool_call', tool: 'Edit', target: '/w/b.ts', callId: 'uf' },
      { ...m, id: 'f2', ts: 3100, kind: 'tool_result', callId: 'uf', ok: false, snippet: 'String to replace not found' }];
    const getChange = vi.fn(async () => null);
    render(<AgentJournal view="chat" events={ev} getChange={getChange} />);
    expect(screen.getByRole('group', { name: /Write.*new\.md/ }).textContent).toMatch(/Wrote 12 lines/);
    expect(screen.getByRole('group', { name: /Update.*b\.ts/ }).textContent).toMatch(/String to replace not found/);
    expect(getChange).toHaveBeenCalledTimes(1);
  });

  it('an answer with no text (only an image, or blank) is no bubble — never a lone time and Copy; the hover bar never wraps', () => {
    render(<AgentJournal view="chat" events={[talk[0], { ...m, id: 'nb', ts: 2000, kind: 'narration', snippet: '  \n' }, { ...m, id: 'n0', ts: 2100, kind: 'narration' }, { ...m, id: 'nc', ts: 2200, kind: 'narration', snippet: '(no content)' }, { ...m, id: 'n9', ts: 3000, kind: 'narration', snippet: 'Real.' }]} />);
    expect(screen.getAllByRole('button', { name: 'Copy message' })).toHaveLength(2); // your prompt and "Real."
    const css = require('node:fs').readFileSync(require('node:path').join(__dirname, '../styles/chats.css'), 'utf8');
    expect(css).toMatch(/\.cb-acts\{[^}]*white-space:nowrap/);
    expect(css).toMatch(/\.cb-acts\{[^}]*width:max-content/); // beside a short bubble it is never squeezed to its width
  });

  it('a slash command you typed (/exit) has Copy but no "Use again"; your bubbles show their hover bar beside them, never over the "You" line', () => {
    render(<AgentJournal view="chat" events={[{ ...m, id: 'x1', ts: 1000, kind: 'command', target: '/exit' }, { ...m, id: 'p2', ts: 2000, kind: 'prompt', target: 'fix it' }]} onReuse={() => {}} />);
    expect(screen.getAllByRole('button', { name: 'Copy message' })).toHaveLength(2);
    expect(screen.getAllByRole('button', { name: 'Use again' })).toHaveLength(1);
    const css = require('node:fs').readFileSync(require('node:path').join(__dirname, '../styles/chats.css'), 'utf8');
    expect(css).toMatch(/\.cg\.me \.cb-acts\{[^}]*right:100%/);
    // the panel's `.drawer *{max-width:100%}` caps the bar at a short bubble's width, and Copy / Use again spill over the text
    const base = require('node:fs').readFileSync(require('node:path').join(__dirname, '../styles.css'), 'utf8');
    expect(base).toMatch(/\.drawer,\.drawer \*\{max-width:100%\}/);
    expect(css).toMatch(/\.drawer \.cb-acts\{[^}]*max-width:none/);
  });

  it('while it thinks, the live line says so with the newest line of its thinking', () => {
    render(<AgentJournal view="chat" events={talk.slice(0, 2)} working />);
    const live = screen.getByRole('status', { name: 'Claude is working' });
    expect(live.textContent).toMatch(/Thinking…/);
    expect(live.textContent).toMatch(/Then run the tests\./);
  });

  it('the live line reads like the terminal\'s: time and tokens written this turn, and a tip under it', () => {
    render(<AgentJournal view="chat" events={talk.slice(0, 1)} working turnTokens={1234} />);
    const live = screen.getByRole('status', { name: 'Claude is working' });
    expect(live.textContent).toMatch(/· ↓ 1\.2k tokens\)/);
    expect(live.querySelector('.cw-tip')!.textContent).toMatch(/^⎿Tip: ./);
  });

  it('the Activity tab keeps to the work: no thoughts there', () => {
    render(<AgentJournal view="activity" events={talk} />);
    expect(screen.queryByText(/I should read a\.ts/)).toBeNull();
  });
});


describe('chat messages: copy, use again, and answers that read whole', () => {
  const m = { sessionId: 'S', agentId: 'main' };
  const ev: AvEvent[] = [
    { ...m, id: 'p1', ts: 1000, kind: 'prompt', target: 'Fix the flaky test' },
    { ...m, id: 'n1', ts: 2000, kind: 'narration', snippet: 'Done: ' + 'word '.repeat(200) },
  ];
  it('an answer of a normal length is shown whole (only very long ones fold)', () => {
    render(<AgentJournal view="chat" events={ev} />);
    expect(screen.queryByRole('button', { name: 'Show more' })).toBeNull();
  });
  it('what a command printed (/context, /usage) is shown whole, however long — it is a report to read, not a reply to skim', () => {
    const table = '## Context Usage\n\n| Category | Tokens | Percentage |\n|---|---|---|\n' + Array.from({ length: 80 }, (_, i) => `| Skill ${i} | 1k | 0.1% |`).join('\n');
    render(<AgentJournal view="chat" events={[{ ...m, id: 'p1', ts: 1000, kind: 'command', target: '/context' }, { ...m, id: 'o1', ts: 2000, kind: 'command_output', snippet: table }]} />);
    expect(screen.queryByRole('button', { name: 'Show more' })).toBeNull();
  });
  it('every message can be copied', async () => {
    const write = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText: write } });
    render(<AgentJournal view="chat" events={ev} />);
    const copy = screen.getAllByRole('button', { name: 'Copy message' });
    expect(copy).toHaveLength(2);
    fireEvent.click(copy[0]);
    expect(write).toHaveBeenCalledWith('Fix the flaky test');
    expect(await screen.findByText('Copied')).toBeInTheDocument();
  });
  it('your message can go back into the box to edit and send again', () => {
    const onReuse = vi.fn();
    render(<AgentJournal view="chat" events={ev} onReuse={onReuse} />);
    expect(screen.getAllByRole('button', { name: 'Use again' })).toHaveLength(1); // only yours
    fireEvent.click(screen.getByRole('button', { name: 'Use again' }));
    expect(onReuse).toHaveBeenCalledWith('Fix the flaky test');
  });
});

describe('code in an answer', () => {
  it('a code block has its own Copy', async () => {
    const write = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText: write } });
    render(<AgentJournal view="chat" events={[{ sessionId: 'S', agentId: 'main', id: 'n1', ts: 1, kind: 'narration', snippet: 'Run:\n\n```sh\nnpm test\n```' }]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Copy code' }));
    expect(write).toHaveBeenCalledWith('npm test\n');
  });
});

describe('the chat goes to its very end', () => {
  it('"↓ Newest" scrolls the panel to the bottom, whatever sits under the last message', () => {
    const m = { sessionId: 'S', agentId: 'main' };
    const ev: AvEvent[] = [{ ...m, id: 'p', ts: 1, kind: 'prompt', target: 'Hi' }, { ...m, id: 'n', ts: 2, kind: 'narration', snippet: 'Hello.' }];
    const { container } = render(<div className="dscroll"><AgentJournal view="chat" events={ev} /></div>);
    const sc = container.querySelector('.dscroll') as HTMLElement;
    Object.defineProperty(sc, 'scrollHeight', { configurable: true, value: 5000 });
    sc.scrollTop = 100;
    fireEvent.click(screen.getByRole('button', { name: 'Jump to the newest message' }));
    expect(sc.scrollTop).toBe(5000);
  });
});

describe('an Agent step', () => {
  it('shows what the agent was asked, not the raw launch text under ⎿', () => {
    const m = { sessionId: 'S', agentId: 'main' };
    const ev: AvEvent[] = [
      { ...m, id: 'p', ts: 1, kind: 'prompt', target: 'Audit it' },
      { ...m, id: 'a', ts: 2, kind: 'tool_call', tool: 'Agent', target: 'UX audit: Chats', callId: 'a' },
      { ...m, id: 'r', ts: 3, kind: 'tool_result', callId: 'a', ok: true, output: 'Async agent launched successfully. (This tool result is internal metadata)' },
    ];
    render(<AgentJournal view="chat" events={ev} />);
    fireEvent.click(screen.getByRole('button', { name: /1 step/ }));
    const list = screen.getByRole('list', { name: 'Steps' });
    expect(within(list).getByText('UX audit: Chats')).toBeInTheDocument();
    expect(list.textContent).not.toMatch(/launched successfully/);
  });
});

describe('a slash command in the chat', () => {
  it('you typed /context: it is your message; what it printed is the answer (markdown)', () => {
    const base = { sessionId: 'S', agentId: 'main' };
    const rows = buildJournal([
      { ...base, id: 'c1:cmd', ts: 1, kind: 'command', target: '/context' },
      { ...base, id: 'o1:out', ts: 2, kind: 'command_output', snippet: '## Context Usage' },
    ] as never);
    expect(rows).toEqual([{ type: 'prompt', id: 'c1:cmd', ts: 1, text: '/context' }, { type: 'narration', id: 'o1:out', ts: 2, text: '## Context Usage', cmd: true }]);
  });
});

describe('AgentJournal: an API error is not an answer', () => {
  const m = { sessionId: 'S', agentId: 'main' };
  const err: AvEvent[] = [
    { ...m, id: 'p1', ts: 1000, kind: 'prompt', target: 'hi' },
    { ...m, id: 'e1', ts: 2000, kind: 'narration', tool: 'ApiError', snippet: 'Login expired · Please run /login' },
  ];
  it('in the chat it is a failure line, not a Claude bubble', () => {
    const { container } = render(<AgentJournal events={err} view="chat" />);
    const row = screen.getByText(/Login expired/).closest('[data-row]')!;
    expect(row).toHaveClass('cfail');
    expect(row.getAttribute('role')).toBeNull(); // old errors are not announced as live alerts when the chat opens
    expect(container.querySelectorAll('.cb').length).toBe(1); // only your message is a bubble
  });
  it('it counts in Errors and is never the Result', () => {
    render(<AgentJournal events={err} done view="activity" />);
    expect(screen.getByRole('radio', { name: /Errors/ }).textContent).toContain('1');
    expect(screen.queryByTestId('journal-result')).toBeNull();
  });
});

describe('AgentJournal: a long command reads in full', () => {
  const long = 'python3 -c "\n' + Array.from({ length: 14 }, (_, i) => `line ${i}`).join('\n') + '\n" && git commit -qm "fix(web): pinned Details is roomier"';
  const evs2: AvEvent[] = [
    { sessionId: 'S', agentId: 'A1', id: 'c1', ts: 1000, kind: 'tool_call', tool: 'Bash', target: long, callId: 't1' },
    { sessionId: 'S', agentId: 'A1', id: 'c2', ts: 2000, kind: 'tool_call', tool: 'Bash', target: 'ls', callId: 't2' },
  ];
  it('folded at first with "Show all"; open, the whole command; a short one has no button', () => {
    const { container } = render(<AgentJournal events={evs2} view="activity" />);
    const btn = screen.getByRole('button', { name: 'Show all' }); // the name is the visible text
    expect(screen.getAllByRole('button', { name: /Show all/ })).toHaveLength(1);
    const box = container.querySelector('[data-row="c1"] .jtarget')!;
    expect(box.textContent).toBe(long);
    expect(box).not.toHaveClass('open');
    fireEvent.click(btn);
    expect(box).toHaveClass('open');
    expect(btn).toHaveAttribute('aria-expanded', 'true');
  });
});

describe('AgentJournal: a long one-line command that the box clips still offers Show all', () => {
  it('measured: the box is taller inside than it shows', () => {
    const sh = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollHeight'), ch = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight');
    Object.defineProperty(HTMLElement.prototype, 'scrollHeight', { configurable: true, get() { return (this as HTMLElement).classList.contains('jtarget') ? 300 : 0; } });
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get() { return (this as HTMLElement).classList.contains('jtarget') ? 120 : 0; } });
    try {
      render(<AgentJournal events={[{ sessionId: 'S', agentId: 'A1', id: 'c1', ts: 1, kind: 'tool_call', tool: 'Bash', target: 'x '.repeat(200), callId: 't' }]} view="activity" />);
      expect(screen.getByRole('button', { name: 'Show all' })).toBeInTheDocument();
    } finally {
      if (sh) Object.defineProperty(HTMLElement.prototype, 'scrollHeight', sh);
      if (ch) Object.defineProperty(HTMLElement.prototype, 'clientHeight', ch);
    }
  });
});

describe('mdPlain (the folded answer preview)', () => {
  it('drops markdown marks and keeps the words', () => {
    expect(mdPlain('## Next steps\n\n**Done.** See `x.ts` and [the docs](http://a.b/c).\n- one\n- two\n> quoted\n| a | b |\n|---|---|\n| 1 | 2 |'))
      .toBe('Next steps Done. See x.ts and the docs. one two quoted a b 1 2');
  });
  it('keeps snake_case and a lone star', () => {
    expect(mdPlain('use my_var_name * 2')).toBe('use my_var_name * 2');
  });
});

describe('agent launches', () => {
  it('a background launch (answers at once) shows no duration; a finished agent shows how long it ran', () => {
    const ev: AvEvent[] = [
      { ...base, id: 's1', ts: 1000, kind: 'agent_spawn', tool: 'Agent', target: 'Bg research', callId: 'a1' },
      { ...base, id: 's1r', ts: 1040, kind: 'tool_result', callId: 'a1', ok: true },
      { ...base, id: 's2', ts: 2000, kind: 'agent_spawn', tool: 'Agent', target: 'Fg review', callId: 'a2' },
      { ...base, id: 's2r', ts: 95_000, kind: 'tool_result', callId: 'a2', ok: true },
    ];
    render(<AgentJournal events={ev} done />);
    const row = (t: string) => screen.getByText(t).closest('.jr') as HTMLElement;
    expect(row('Bg research').textContent).not.toMatch(/\d+ms|\d\.\ds/);
    expect(row('Fg review').textContent).toContain('93.0s');
  });
});

describe('a fork you made: the conversation it was forked from', () => {
  it('reads as the start of the conversation, not as a dashboard chat branch', () => {
    const rows = buildJournal([
      { id: 'o1', ts: 1, sessionId: 'ORIG', agentId: 'main', kind: 'prompt', target: 'remember PINEAPPLE' },
      { id: 'f1', ts: 5, sessionId: 'F', agentId: 'main', kind: 'prompt', target: 'which word?' },
      { id: 'b1', ts: 9, sessionId: 'BRANCH', agentId: 'main', kind: 'prompt', target: 'from a chat copy' },
    ] as never, 'F', true);
    expect(rows.map(r => [r.id, !!r.chat])).toEqual([['o1', false], ['f1', false], ['b1', true]]);
  });
});

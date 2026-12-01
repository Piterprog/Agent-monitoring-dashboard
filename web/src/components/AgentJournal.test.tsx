import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import type { AvEvent } from '@av/shared';
import { AgentJournal, buildJournal, journalToMarkdown } from './AgentJournal';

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
  it('pairs calls with results (status, duration, ±) in time order', () => {
    const j = buildJournal(evs);
    expect(j.map(r => r.type)).toEqual(['narration', 'tool', 'tool', 'denied', 'narration']);
    expect(j[1]).toMatchObject({ ok: false, exitCode: 127, durationMs: 100, error: 'gh: command not found' });
    expect(j[2]).toMatchObject({ ok: true, added: 12, removed: 3, durationMs: 200 });
  });

  it('filters: Errors and File changes', () => {
    render(<AgentJournal events={evs} done />);
    fireEvent.click(screen.getByRole('radio', { name: /Errors/ }));
    expect(screen.getByText('gh search issues')).toBeInTheDocument();
    expect(screen.queryByText('server/tail.ts')).toBeNull();
    fireEvent.click(screen.getByRole('radio', { name: /File changes/ }));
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

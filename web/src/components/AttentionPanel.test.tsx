import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import type { LiveSession } from '@av/shared';
import { AttentionPanel } from './AttentionPanel';
import type { AttItem } from '../attention';

const s = (id: string): LiveSession => ({ id, name: id, cwd: '/w', branch: '', source: 'cli', status: 'idle', startedAt: 0, lastEventAt: 0, tokens: 0, costUsd: 0, agents: [] });
const it2 = (kind: AttItem['kind']): AttItem => ({ session: s(kind), kind, since: Date.now() });

describe('AttentionPanel', () => {
  it('only finished turns: titled as completed, not "Needs input"', () => {
    render(<AttentionPanel items={[it2('turn')]} onShow={() => {}} onClose={() => {}} />);
    expect(screen.getByRole('dialog').textContent).toContain('Completed — your turn');
    expect(screen.getByRole('dialog').textContent).not.toContain('Needs input');
    expect(screen.getByRole('dialog').textContent).not.toContain('Switch to that terminal to answer');
  });
  it('approvals: titled Needs input', () => {
    render(<AttentionPanel items={[it2('approval')]} onShow={() => {}} onClose={() => {}} />);
    expect(screen.getByRole('dialog').textContent).toContain('Needs input');
  });
  it('a row names the state as its card does; any approval makes the title Needs input', () => {
    const ask: AttItem = { session: { ...s('a'), status: 'waiting', waitingFor: 'approve Bash' }, kind: 'approval', since: Date.now() };
    render(<AttentionPanel items={[ask, it2('turn')]} onShow={() => {}} onClose={() => {}} />);
    const d = screen.getByRole('dialog');
    expect(d.textContent).toContain('Approval needed · approve Bash');
    expect(d.textContent).not.toContain('Needs you · approve Bash');
    expect(d.querySelector('.attn-h b')!.textContent).toBe('Needs input');
  });
  it('a click outside the panel closes it, after a short fade', async () => {
    const onClose = vi.fn();
    render(<div><button>elsewhere</button><AttentionPanel items={[it2('turn')]} onShow={() => {}} onClose={onClose} /></div>);
    fireEvent.mouseDown(screen.getByText('elsewhere'));
    expect(screen.getByRole('dialog').className).toContain('closing');
    expect(onClose).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(onClose).toHaveBeenCalled());
  });
  it('a click inside does not close it', () => {
    const onClose = vi.fn();
    render(<AttentionPanel items={[it2('turn')]} onShow={() => {}} onClose={onClose} />);
    fireEvent.mouseDown(screen.getByRole('dialog'));
    expect(screen.getByRole('dialog').className).not.toContain('closing');
  });
  it('the last action reads like the card ("Atlassian (claude.ai) · Search Jira issues"), and the line is sentence case', () => {
    const ses = { ...s('A'), agents: [{ id: 'main', status: 'idle', last: { tool: 'mcp__claude_ai_Atlassian__searchJiraIssuesUsingJql', target: 'acme.atlassian.net', ts: Date.now() } }] } as never;
    const { container } = render(<AttentionPanel items={[{ session: ses, kind: 'turn', since: Date.now() }]} onShow={() => {}} onClose={() => {}} />);
    expect(container.querySelector('.attn-a')!.textContent).not.toContain('mcp__');
    expect(container.querySelector('.attn-m .sub')!.textContent).toMatch(/^Completed · just now$/);
  });
  it('rows are calm: a status dot (no ◆ / ↩ glyphs), a short status line, a quiet chevron; the title row has a count pill', () => {
    const { container } = render(<AttentionPanel items={[it2('turn'), it2('approval')]} onShow={() => {}} onClose={() => {}} />);
    const rows = [...container.querySelectorAll('.attn-row')];
    expect(rows.map(r => r.querySelector('.attn-k')!.className)).toEqual(['attn-k dot', 'attn-k dot']);
    expect(rows[0].querySelector('.attn-k')!.textContent).toBe('');
    expect(rows[0].querySelector('.attn-go')!.textContent).toBe('›');
    expect(container.querySelector('.attn-h .n')!.textContent).toBe('2');
    expect(container.querySelector('.attn-f')!.textContent).toBe('Approve in its terminal · Open a session to reply · reminders in Settings');
  });
});


describe('the bell (replaces the always-lit chip)', () => {
  it('counts only what is new since it was last opened; amber only for a new "needs you"; stays in place with no count', async () => {
    const { AttentionChip, attKey } = await import('./AttentionPanel');
    const a = it2('approval'), t1 = it2('turn');
    const { container, rerender } = render(<AttentionChip items={[t1]} seen={new Set()} open={false} onToggle={() => {}} />);
    const bell = () => container.querySelector('button.bell')!;
    expect(bell().querySelector('.bell-n')!.textContent).toBe('1');
    expect(bell().getAttribute('aria-label')).toBe('1 new: 1 finished — your turn'); // the name holds the number it shows
    expect(bell().classList.contains('urgent')).toBe(false);
    rerender(<AttentionChip items={[a, t1]} seen={new Set([attKey(t1)])} open={false} onToggle={() => {}} />);
    expect(bell().querySelector('.bell-n')!.textContent).toBe('1');
    expect(bell().classList.contains('urgent')).toBe(true);
    rerender(<AttentionChip items={[a, t1]} seen={new Set([attKey(t1), attKey(a)])} open={false} onToggle={() => {}} />);
    expect(bell().querySelector('.bell-n')).toBeNull();
    expect(bell().classList.contains('urgent')).toBe(false);
    rerender(<AttentionChip items={[]} seen={new Set()} open={false} onToggle={() => {}} />);
    expect(bell()).not.toBeNull();
    expect(bell().getAttribute('aria-label')).toBe('Nothing needs you');
  });
});

describe('AttentionPanel closing from the bell', () => {
  it('a second click on the bell (the "av:attn-close" event) closes it with the same fade as Esc', () => {
    vi.useFakeTimers();
    const onClose = vi.fn();
    const { container } = render(<AttentionPanel items={[it2('turn')]} onShow={() => {}} onClose={onClose} />);
    act(() => { window.dispatchEvent(new Event('av:attn-close')); });
    expect(container.querySelector('.attn.closing')).not.toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(200); });
    expect(onClose).toHaveBeenCalled();
    vi.useRealTimers();
  });
});

describe('AttentionPanel clear', () => {
  it('"Clear all" hides what is listed now (approvals stay: they still need you)', () => {
    const onClear = vi.fn();
    render(<AttentionPanel items={[it2('turn')]} onShow={() => {}} onClose={() => {}} onClear={onClear} />);
    fireEvent.click(screen.getByRole('button', { name: 'Clear all' }));
    expect(onClear).toHaveBeenCalled();
  });
  it('no Clear button when only approvals are listed', () => {
    render(<AttentionPanel items={[it2('approval')]} onShow={() => {}} onClose={() => {}} onClear={() => {}} />);
    expect(screen.queryByRole('button', { name: 'Clear all' })).toBeNull();
  });
});

describe('AttentionPanel focus', () => {
  it('focus moves to the first row when it opens and back to the bell when it closes', () => {
    vi.useFakeTimers();
    const bell = document.createElement('button'); bell.className = 'bell'; document.body.appendChild(bell);
    const onClose = vi.fn();
    render(<AttentionPanel items={[it2('turn')]} onShow={() => {}} onClose={onClose} />);
    expect(document.activeElement?.classList.contains('attn-row')).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    act(() => { vi.advanceTimersByTime(200); });
    expect(document.activeElement).toBe(bell);
    bell.remove(); vi.useRealTimers();
  });
});

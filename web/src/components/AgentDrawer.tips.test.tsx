import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import type { AvEvent, LiveSession, Tip } from '@av/shared';

vi.mock('../api', () => ({ api: {
  chatStatus: vi.fn().mockResolvedValue({ available: true, running: [] }),
  get: vi.fn().mockResolvedValue({ models: [] }),
  chat: vi.fn(), chatStop: vi.fn(), chatAnswer: vi.fn(), chatAttach: vi.fn().mockResolvedValue(null), events: vi.fn().mockResolvedValue([]),
} }));
import { AgentDrawer } from './AgentDrawer';

const main = { id: 'main', parentId: null, type: 'main', description: '', task: '', status: 'idle' as const, startedAt: 0, tokens: 0, toolCalls: 0, children: 0 };
const session: LiveSession = { id: 'S', name: 'qa', cwd: '/w', branch: '', source: 'cli', status: 'idle', startedAt: 0, lastEventAt: 0, tokens: 0, costUsd: 0, hasConversation: true, agents: [main] };
const prompt: AvEvent = { id: 'p1', ts: 1, sessionId: 'S', agentId: 'main', kind: 'prompt', target: 'hi' };
const tip: Tip = { key: 'ctx-churn:S:2', rule: 'ctx-churn', level: 'tip', topic: 'context', sessionId: 'S', subject: 'S', title: 'Save progress to a file, then start fresh', why: 'Compacted 2 times', action: { kind: 'prompt', text: 'Write the plan to PROGRESS.md' }, docUrl: 'https://code.claude.com/docs/en/commands', firedAt: 1 };

describe('AgentDrawer tips', () => {
  it('Details starts with the numbers, then the session’s tips; Ask Claude goes to the chat', async () => {
    const onTipAsk = vi.fn();
    render(<AgentDrawer session={session} agent={main} liveEvents={[prompt]} loadEvents={async () => []} onClose={() => {}} tips={[tip]} pane="details" onTipAct={() => {}} onTipMute={() => {}} onTipAsk={onTipAsk} />);
    const panel = document.getElementById('dpane-details')!;
    await waitFor(() => expect(panel.hidden).toBe(false));
    expect(panel.querySelector('.tipcard')!.textContent).toContain('Save progress to a file');
    const stats = panel.querySelector('.stats')!, tips = panel.querySelector('.dtips')!;
    expect(stats.compareDocumentPosition(tips) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Ask Claude' }));
    expect(onTipAsk).toHaveBeenCalledWith(tip);
  });
  it('a draft opens on Chat (in Chats) with the prompt in the box, unsent', async () => {
    const onSent = vi.fn();
    render(<AgentDrawer layout="page" session={session} agent={main} liveEvents={[prompt]} loadEvents={async () => []} onClose={() => {}} pane="chat" draft={{ id: 'd', text: 'Write the plan to PROGRESS.md', onSent }} />);
    await waitFor(() => expect((screen.getByLabelText('Message to this session') as HTMLTextAreaElement).value).toBe('Write the plan to PROGRESS.md'));
    expect(onSent).not.toHaveBeenCalled();
  });
  it('a draft for a session with no chat here says why and offers Copy (never lost silently)', async () => {
    render(<AgentDrawer session={session} agent={main} liveEvents={[]} loadEvents={async () => []} onClose={() => {}} pane="chat" draft={{ id: 'd', text: 'Write the plan to PROGRESS.md' }} />);
    const note = await screen.findByText(/no chat to continue here/);
    expect(note.closest('.ddraft')!.querySelector('code')!.textContent).toBe('Write the plan to PROGRESS.md');
    expect(screen.getByRole('button', { name: /Copy prompt/ })).toBeInTheDocument();
  });
});

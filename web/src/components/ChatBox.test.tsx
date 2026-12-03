import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import type { LiveSession } from '@av/shared';
import { ChatBox } from './ChatBox';
import { CostVisibleContext } from '../plan';

const sess = (p: Partial<LiveSession> = {}): LiveSession => ({ id: 'S', name: 'n', cwd: '/w', branch: '', source: 'cli', status: 'idle', startedAt: 0, lastEventAt: 0, tokens: 0, costUsd: 0, agents: [], model: 'claude-opus-5-5', ...p });
const models = [{ id: 'claude-opus-5-5', label: 'Opus 5.5' }, { id: 'claude-haiku-5-5', label: 'Haiku 5.5' }];
const streamOf = (lines: object[]) => new ReadableStream({ start(c) { for (const l of lines) c.enqueue(new TextEncoder().encode(JSON.stringify(l) + '\n')); c.close(); } });

describe('ChatBox', () => {
  it('sends with the chosen model and mode, shows the streamed reply', async () => {
    const send = vi.fn().mockResolvedValue(streamOf([
      { type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Hi Alex' } } },
      { type: 'result', is_error: false, total_cost_usd: 0.01, duration_ms: 900 },
    ]));
    render(<ChatBox session={sess()} status={{ available: true }} models={models} send={send} stop={vi.fn()} />);
    fireEvent.change(screen.getByLabelText('Model'), { target: { value: 'claude-haiku-5-5' } });
    fireEvent.change(screen.getByLabelText('Message to this session'), { target: { value: 'hello' } });
    fireEvent.click(screen.getByRole('button', { name: /Send/ }));
    expect(send).toHaveBeenCalledWith({ sessionId: 'S', message: 'hello', model: 'claude-haiku-5-5', mode: 'ask' }, expect.anything());
    expect(await screen.findByText('Hi Alex')).toBeInTheDocument();
    expect(await screen.findByText(/\$0\.01/)).toBeInTheDocument();
    expect(screen.getByText('hello')).toBeInTheDocument(); // my message stays visible
  });
  it('a tidy composer: field, model and mode pickers and Send with its Ctrl ↩ hint in one box; each message has a quiet time', async () => {
    const send = vi.fn().mockResolvedValue(streamOf([{ type: 'result', is_error: false, total_cost_usd: 0.01 }]));
    const { container } = render(<ChatBox session={sess()} status={{ available: true }} models={models} send={send} stop={vi.fn()} empty={<p>Say hi</p>} />);
    expect(screen.getByText('Say hi')).toBeInTheDocument();
    const box = container.querySelector('.chat-compose')!;
    expect(box.querySelector('textarea')).not.toBeNull();
    expect(box.querySelectorAll('.chat-sel select').length).toBe(2);
    expect(within(box as HTMLElement).getByRole('button', { name: /Send/ }).querySelector('kbd')!.textContent).toBe('Ctrl ↩');
    fireEvent.change(screen.getByLabelText('Message to this session'), { target: { value: 'hello' } });
    fireEvent.click(screen.getByRole('button', { name: /Send/ }));
    await screen.findByText('hello');
    expect(screen.queryByText('Say hi')).toBeNull();
    expect(container.querySelectorAll('.turn time').length).toBeGreaterThan(0);
  });

  it('$ hidden (a plan without showCost): the reply line keeps ✓ and the time, no $', async () => {
    const send = vi.fn().mockResolvedValue(streamOf([
      { type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Hi' } } },
      { type: 'result', is_error: false, total_cost_usd: 0.01, duration_ms: 900 },
    ]));
    const { container } = render(<CostVisibleContext.Provider value={false}><ChatBox session={sess()} status={{ available: true }} models={models} send={send} stop={vi.fn()} /></CostVisibleContext.Provider>);
    fireEvent.change(screen.getByLabelText('Message to this session'), { target: { value: 'hello' } });
    fireEvent.click(screen.getByRole('button', { name: /Send/ }));
    expect(await screen.findByText(/0\.9s/)).toBeInTheDocument();
    expect(container.querySelector('.meta')!.textContent).not.toContain('$');
  });

  it('locked while the session works; explains how to start the helper when it is off', () => {
    const { rerender, container } = render(<ChatBox session={sess({ status: 'running' })} status={{ available: true }} models={models} send={vi.fn()} stop={vi.fn()} />);
    // nothing to click or type into while it works: no field, no selectors, no Send — one calm line instead
    expect(screen.queryByLabelText('Message to this session')).toBeNull();
    expect(screen.queryByRole('button', { name: /Send/ })).toBeNull();
    expect(screen.queryByLabelText('Model')).toBeNull();
    expect(container.querySelector('.chat-compose.locked')!.textContent).toMatch(/Claude is working — you can reply when it finishes/);
    expect(container.querySelector('.chat-hint')).toBeNull();
    // once it awaits a reply the field is back
    rerender(<ChatBox session={sess()} status={{ available: true }} models={models} send={vi.fn()} stop={vi.fn()} />);
    expect(screen.getByLabelText('Message to this session')).not.toBeDisabled();
    rerender(<ChatBox session={sess()} status={{ available: false, reason: 'not-running' }} models={models} send={vi.fn()} stop={vi.fn()} />);
    expect(screen.getByText(/sh helper\/bridge\.sh/)).toBeInTheDocument();
  });
  it('shows Allow / Deny for a permission question and sends the answer', async () => {
    let push: (o: object) => void = () => {};
    const send = vi.fn().mockResolvedValue(new ReadableStream({ start(c) { push = o => c.enqueue(new TextEncoder().encode(JSON.stringify(o) + '\n')); } }));
    const answer = vi.fn().mockResolvedValue(undefined);
    render(<ChatBox session={sess()} status={{ available: true }} models={models} send={send} stop={vi.fn()} answer={answer} />);
    fireEvent.change(screen.getByLabelText('Message to this session'), { target: { value: 'check pods' } });
    fireEvent.click(screen.getByRole('button', { name: /Send/ }));
    await vi.waitFor(() => expect(send).toHaveBeenCalled());
    push({ type: 'control_request', request_id: 'R9', request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'kubectl get pods' } } });
    fireEvent.click(await screen.findByRole('button', { name: 'Allow' }));
    expect(answer).toHaveBeenCalledWith('S', 'R9', true);
    expect(await screen.findByText(/Allowed/)).toBeInTheDocument();
  });
  it('reports how many permission questions wait, so a minimized chat window can show it', async () => {
    let push: (o: object) => void = () => {};
    const send = vi.fn().mockResolvedValue(new ReadableStream({ start(c) { push = o => c.enqueue(new TextEncoder().encode(JSON.stringify(o) + '\n')); } }));
    const onAsks = vi.fn();
    render(<ChatBox session={sess()} status={{ available: true }} models={models} send={send} stop={vi.fn()} answer={vi.fn()} onAsks={onAsks} />);
    fireEvent.change(screen.getByLabelText('Message to this session'), { target: { value: 'go' } });
    fireEvent.click(screen.getByRole('button', { name: /Send/ }));
    await vi.waitFor(() => expect(send).toHaveBeenCalled());
    push({ type: 'control_request', request_id: 'R1', request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'ls' } } });
    await vi.waitFor(() => expect(onAsks).toHaveBeenLastCalledWith(1));
    fireEvent.click(await screen.findByRole('button', { name: 'Deny' }));
    await vi.waitFor(() => expect(onAsks).toHaveBeenLastCalledWith(0));
  });
  it('a file in the session folder is shown by its relative path, so the file name is never cut off', async () => {
    let push: (o: object) => void = () => {};
    const send = vi.fn().mockResolvedValue(new ReadableStream({ start(c) { push = o => c.enqueue(new TextEncoder().encode(JSON.stringify(o) + '\n')); } }));
    render(<ChatBox session={sess({ cwd: '/Users/me/projects/very/long/folder' })} status={{ available: true }} models={models} send={send} stop={vi.fn()} answer={vi.fn()} />);
    fireEvent.change(screen.getByLabelText('Message to this session'), { target: { value: 'go' } });
    fireEvent.click(screen.getByRole('button', { name: /Send/ }));
    await vi.waitFor(() => expect(send).toHaveBeenCalled());
    push({ type: 'control_request', request_id: 'R1', request: { subtype: 'can_use_tool', tool_name: 'Write', input: { file_path: '/Users/me/projects/very/long/folder/src/qa-probe.txt', content: 'x' } } });
    expect((await screen.findByRole('button', { name: 'Allow' })).closest('.ask')!.querySelector('.ask-c')!.textContent).toBe('Write ./src/qa-probe.txt');
  });
  it('when the connection drops it reconnects and shows the whole reply', async () => {
    const send = vi.fn().mockResolvedValue(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode(JSON.stringify({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'part' } } }) + '\n')); c.error(new TypeError('network error')); } }));
    const attach = vi.fn().mockResolvedValue(streamOf([
      { type: 'bridge_attach', message: 'go' },
      { type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'full answer' } } },
      { type: 'result', is_error: false, total_cost_usd: 0.02 },
    ]));
    render(<ChatBox session={sess()} status={{ available: true }} models={models} send={send} stop={vi.fn()} attach={attach} />);
    fireEvent.change(screen.getByLabelText('Message to this session'), { target: { value: 'go' } });
    fireEvent.click(screen.getByRole('button', { name: /Send/ }));
    expect(await screen.findByText('full answer')).toBeInTheDocument();
    expect(screen.queryByText(/network error/)).toBeNull();
  });

  it('opening the panel while a reply is still running attaches to it', async () => {
    const attach = vi.fn().mockResolvedValue(streamOf([{ type: 'bridge_attach', message: 'earlier question' }, { type: 'result', is_error: false, total_cost_usd: 0.01 }]));
    render(<ChatBox session={sess()} status={{ available: true, running: ['S'] }} models={models} send={vi.fn()} stop={vi.fn()} attach={attach} />);
    expect(await screen.findByText('earlier question')).toBeInTheDocument();
  });
  it('an open session: the header does not promise "this same conversation"; a background one is not called "open in a terminal"', () => {
    const { container, unmount } = render(<ChatBox session={sess({ pid: 42 })} status={{ available: true }} models={models} send={vi.fn()} stop={vi.fn()} />);
    expect(container.querySelector('.chat-h')!.textContent).not.toMatch(/this same conversation/);
    unmount();
    render(<ChatBox session={sess({ pid: 42, kind: 'bg' })} status={{ available: true }} models={models} send={vi.fn()} stop={vi.fn()} />);
    expect(screen.getByText(/running in the background/i)).toBeInTheDocument();
    expect(screen.queryByText(/Open in a terminal right now/)).toBeNull();
  });
  it('a session open in a terminal: the message goes to a branch shown inside this card; every message is sent for this card', async () => {
    const send = vi.fn().mockResolvedValue(streamOf([{ type: 'system', subtype: 'init', model: 'claude-opus-5-5', session_id: 'COPY-1234' }, { type: 'result', is_error: false, total_cost_usd: 0.01 }]));
    render(<ChatBox session={sess({ pid: 42 })} status={{ available: true }} models={models} send={send} stop={vi.fn()} />);
    expect(screen.getByText(/goes to a chat branch shown inside this card/)).toBeInTheDocument();
    expect(screen.queryByText(/own card/)).toBeNull();
    fireEvent.change(screen.getByLabelText('Message to this session'), { target: { value: 'hi' } });
    fireEvent.click(screen.getByRole('button', { name: /Send/ }));
    expect(await screen.findByText(/Continued in a chat branch \(COPY-123\)/)).toBeInTheDocument();
    // the server picks the branch to continue: the browser always talks to the card's own id
    fireEvent.change(screen.getByLabelText('Message to this session'), { target: { value: 'more' } });
    await vi.waitFor(() => expect(screen.getByRole('button', { name: /Send/ })).not.toBeDisabled());
    fireEvent.click(screen.getByRole('button', { name: /Send/ }));
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    expect(send.mock.calls[1][0].sessionId).toBe('S');
  });
  it('a conversation whose newest part is a chat branch says the message continues that branch', () => {
    render(<ChatBox session={sess({ resumeId: 'BR-98765432', branches: [{ id: 'BR-98765432', startedAt: 0, lastEventAt: 1, tokens: 0, costUsd: 0 }] })} status={{ available: true }} models={models} send={vi.fn()} stop={vi.fn()} />);
    expect(screen.getByText(/continues the chat branch \(BR-98765\)/)).toBeInTheDocument();
  });
  it('a background job waiting on a question starts with Claude Code\'s suggested reply in the field (editable)', () => {
    render(<ChatBox session={sess({ kind: 'bg', job: { state: 'blocked', needs: 'Proceed?', suggestedReply: 'yes, go ahead' } })} status={{ available: true }} models={models} send={vi.fn()} stop={vi.fn()} />);
    expect((screen.getByLabelText('Message to this session') as HTMLTextAreaElement).value).toBe('yes, go ahead');
  });
});

// docked in the side panel's Chat tab: the history above is the transcript; the composer sits in a slot under the scroll
describe('ChatBox docked in the Chat tab', () => {
  const slotted = () => { const slot = document.createElement('div'); slot.className = 'slot'; document.body.appendChild(slot); return slot; };

  it('the composer, its hint and the helper notice go to the slot; no "Chat with this session" heading, no empty state', () => {
    const slot = slotted();
    const { container } = render(<ChatBox docked composeInto={slot} session={sess()} status={{ available: true }} models={models} send={vi.fn()} stop={vi.fn()} empty={<p>Say hi</p>} />);
    expect(slot.querySelector('textarea[aria-label="Message to this session"]')).not.toBeNull();
    expect(container.querySelector('.chat-compose')).toBeNull();
    expect(screen.queryByText('Chat with this session')).toBeNull();
    expect(screen.queryByText('Say hi')).toBeNull();
    slot.remove();
  });

  it('a finished message that the transcript already shows is not shown twice; a running one stays', async () => {
    const slot = slotted();
    const send = vi.fn().mockResolvedValue(streamOf([{ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Done it' } } }, { type: 'result', is_error: false }]));
    const seen = vi.fn().mockReturnValue(false);
    const { rerender } = render(<ChatBox docked composeInto={slot} seen={seen} session={sess()} status={{ available: true }} models={models} send={send} stop={vi.fn()} />);
    fireEvent.change(within(slot).getByLabelText('Message to this session'), { target: { value: 'ship it' } });
    fireEvent.click(within(slot).getByRole('button', { name: /Send/ }));
    expect(await screen.findByText('Done it')).toBeInTheDocument();
    seen.mockImplementation((t: string) => t === 'ship it');
    rerender(<ChatBox docked composeInto={slot} seen={seen} session={sess({ lastEventAt: 1 })} status={{ available: true }} models={models} send={send} stop={vi.fn()} />);
    expect(screen.queryByText('Done it')).toBeNull();
    expect(screen.queryByText('ship it')).toBeNull();
    slot.remove();
  });

  it('the hint over the box is one short line; the full explanation is its tooltip', () => {
    const slot = slotted();
    render(<ChatBox docked composeInto={slot} session={sess({ pid: 42 })} status={{ available: true }} models={models} send={vi.fn()} stop={vi.fn()} />);
    const hint = slot.querySelector('.chat-hint') as HTMLElement;
    expect(hint.textContent).toBe('Open in a terminal — this goes to a chat branch; the terminal won’t see it');
    expect(hint.title).toMatch(/with the full history/);
    slot.remove();
  });

  it('"Open in a window" pops the chat out', () => {
    const slot = slotted();
    const onPopOut = vi.fn();
    render(<ChatBox docked composeInto={slot} onPopOut={onPopOut} session={sess()} status={{ available: true }} models={models} send={vi.fn()} stop={vi.fn()} />);
    fireEvent.click(within(slot).getByRole('button', { name: /Open in a window/ }));
    expect(onPopOut).toHaveBeenCalled();
    slot.remove();
  });
});

describe('ChatBox draft (Ask Claude)', () => {
  it('puts the prompt in the box, sends nothing by itself, and reports the send', async () => {
    const send = vi.fn().mockResolvedValue(streamOf([{ type: 'result', is_error: false }]));
    const onSent = vi.fn();
    render(<ChatBox session={sess()} status={{ available: true }} models={models} send={send} stop={vi.fn()} draft={{ id: 'd1', text: 'Write the plan to PROGRESS.md', onSent }} />);
    expect((screen.getByLabelText('Message to this session') as HTMLTextAreaElement).value).toBe('Write the plan to PROGRESS.md');
    expect(send).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /Send/ }));
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ message: 'Write the plan to PROGRESS.md' }), expect.anything());
    expect(onSent).toHaveBeenCalledTimes(1);
  });
});

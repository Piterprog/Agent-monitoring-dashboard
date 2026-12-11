import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import type { LiveSession } from '@av/shared';
import { ChatBox, HelperOff } from './ChatBox';
import { CostVisibleContext } from '../plan';
import { bgChats } from '../bgChats';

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
  it('the message box starts at one line and grows with what you write (up to a limit)', () => {
    render(<ChatBox session={sess()} status={{ available: true }} models={models} send={vi.fn()} stop={vi.fn()} />);
    const box = screen.getByLabelText('Message to this session') as HTMLTextAreaElement;
    expect(box.rows).toBe(1);
    Object.defineProperty(box, 'scrollHeight', { configurable: true, value: 120 });
    fireEvent.change(box, { target: { value: 'one\ntwo\nthree\nfour' } });
    expect(box.style.height).toBe('120px');
    Object.defineProperty(box, 'scrollHeight', { configurable: true, value: 900 });
    fireEvent.change(box, { target: { value: 'long'.repeat(400) } });
    expect(box.style.height).toBe('240px');
  });
  it('a tidy composer: field, model, mode and effort pickers and Send with its ↩ hint in one box; each message has a quiet time', async () => {
    const send = vi.fn().mockResolvedValue(streamOf([{ type: 'result', is_error: false, total_cost_usd: 0.01 }]));
    const { container } = render(<ChatBox session={sess()} status={{ available: true }} models={models} send={send} stop={vi.fn()} empty={<p>Say hi</p>} />);
    expect(screen.getByText('Say hi')).toBeInTheDocument();
    const box = container.querySelector('.chat-compose')!;
    expect(box.querySelector('textarea')).not.toBeNull();
    expect(box.querySelectorAll('.chat-sel select').length).toBe(3);
    expect(within(box as HTMLElement).getByRole('button', { name: /Send/ }).querySelector('kbd')!.textContent).toBe('↩');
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

  it('while the session works you can still write: the message waits in a queue; the helper being off is explained', () => {
    const { rerender, container } = render(<ChatBox session={sess({ status: 'running' })} status={{ available: true }} models={models} send={vi.fn()} stop={vi.fn()} />);
    expect(screen.getByLabelText('Message to this session')).not.toBeDisabled();
    expect(screen.getByLabelText('Message to this session')).toHaveAttribute('placeholder', expect.stringMatching(/goes when Claude finishes/));
    expect(screen.getByRole('button', { name: /Queue/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Send/ })).toBeNull();
    expect(container.querySelector('.chat-hint')).toBeNull();
    rerender(<ChatBox session={sess()} status={{ available: true }} models={models} send={vi.fn()} stop={vi.fn()} />);
    expect(screen.getByLabelText('Message to this session')).not.toBeDisabled();
    rerender(<ChatBox session={sess()} status={{ available: false, reason: 'not-running' }} models={models} send={vi.fn()} stop={vi.fn()} />);
    expect(screen.getByText(/sh helper\/bridge\.sh/)).toBeInTheDocument();
  });
  it('the chat helper states say what is wrong and what to do: server down, token, an older helper', () => {
    const { rerender } = render(<ChatBox session={sess()} status={{ available: false, reason: 'server' }} models={models} send={vi.fn()} stop={vi.fn()} />);
    expect(screen.getByText(/The dashboard server is not answering/)).toBeInTheDocument();
    expect(screen.queryByText(/sh helper\/bridge\.sh/)).toBeNull(); // starting the helper would not help
    rerender(<ChatBox session={sess()} status={{ available: false, reason: 'bad-token' }} models={models} send={vi.fn()} stop={vi.fn()} />);
    expect(screen.getByText(/does not accept the dashboard's key/)).toBeInTheDocument();
    expect(screen.getByText(/sh helper\/bridge\.sh/)).toBeInTheDocument();
    expect(screen.queryByText(/docker compose restart/)).toBeNull();
    rerender(<ChatBox session={sess()} status={{ available: false, reason: 'no-token' }} models={models} send={vi.fn()} stop={vi.fn()} />);
    expect(screen.getByText(/Chat helper is not running/)).toBeInTheDocument();
    expect(screen.getByText(/Settings → Connections/)).toBeInTheDocument();
    rerender(<ChatBox session={sess()} status={{ available: true, outdated: true }} models={models} send={vi.fn()} stop={vi.fn()} />);
    expect(screen.getByText(/started from an older version/)).toBeInTheDocument();
    expect(screen.getByLabelText('Message to this session')).not.toBeDisabled(); // it still works mostly: a warning, not a lock
  });
  it('an answer that does not arrive is never shown as done: a closed question says so, a failed send brings the buttons back', async () => {
    let push: (o: object) => void = () => {};
    const send = vi.fn().mockResolvedValue(new ReadableStream({ start(c) { push = o => c.enqueue(new TextEncoder().encode(JSON.stringify(o) + '\n')); } }));
    const answer = vi.fn().mockRejectedValueOnce(new Error('503 {"error":"chat helper is not running"}')).mockRejectedValueOnce(new Error('404 {"error":"no such question"}'));
    render(<ChatBox session={sess()} status={{ available: true }} models={models} send={send} stop={vi.fn()} answer={answer} />);
    fireEvent.change(screen.getByLabelText('Message to this session'), { target: { value: 'check pods' } });
    fireEvent.click(screen.getByRole('button', { name: /Send/ }));
    await vi.waitFor(() => expect(send).toHaveBeenCalled());
    push({ type: 'control_request', request_id: 'R9', request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'kubectl get pods' } } });
    fireEvent.click(await screen.findByRole('button', { name: 'Allow' }));
    expect(await screen.findByText('Your answer did not reach Claude (chat helper is not running). Try again.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Allow' })).toBeInTheDocument(); // try again
    expect(screen.queryByText('✓ Allowed')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Allow' }));
    expect(await screen.findByText(/no longer open/)).toBeInTheDocument();
    expect(screen.queryByText('✓ Allowed')).toBeNull();
  });
  it('a message that could not be sent says why in words a person reads, and comes back into the box', async () => {
    const send = vi.fn().mockRejectedValueOnce(new Error('chat helper is not running')).mockRejectedValueOnce(new TypeError('Failed to fetch'));
    render(<ChatBox session={sess()} status={{ available: true }} models={models} send={send} stop={vi.fn()} />);
    const box = screen.getByLabelText('Message to this session') as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: 'check pods' } });
    fireEvent.click(screen.getByRole('button', { name: /Send/ }));
    expect(await screen.findByText(/chat helper is not running.*Settings → Connections/i)).toBeInTheDocument();
    await vi.waitFor(() => expect(box.value).toBe('check pods'));
    fireEvent.click(screen.getByRole('button', { name: /Send/ }));
    expect(await screen.findByText(/dashboard server is not answering/i)).toBeInTheDocument();
    await vi.waitFor(() => expect(box.value).toBe('check pods'));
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
    expect(screen.getByText(/goes to a copy of this chat shown inside this card/)).toBeInTheDocument();
    expect(screen.queryByText(/own card/)).toBeNull();
    fireEvent.change(screen.getByLabelText('Message to this session'), { target: { value: 'hi' } });
    fireEvent.click(screen.getByRole('button', { name: /Send/ }));
    expect(await screen.findByText(/Continued in this chat’s own copy \(COPY-123\)/)).toBeInTheDocument();
    // the server picks the branch to continue: the browser always talks to the card's own id
    fireEvent.change(screen.getByLabelText('Message to this session'), { target: { value: 'more' } });
    await vi.waitFor(() => expect(screen.getByRole('button', { name: /Send/ })).not.toBeDisabled());
    fireEvent.click(screen.getByRole('button', { name: /Send/ }));
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    expect(send.mock.calls[1][0].sessionId).toBe('S');
  });
  it('a conversation whose newest part is a chat copy says the message continues that copy ("branch" means git only)', () => {
    render(<ChatBox session={sess({ resumeId: 'BR-98765432', branches: [{ id: 'BR-98765432', startedAt: 0, lastEventAt: 1, tokens: 0, costUsd: 0 }] })} status={{ available: true }} models={models} send={vi.fn()} stop={vi.fn()} />);
    expect(screen.getByText(/continues this chat’s own copy \(BR-98765\)/)).toBeInTheDocument();
  });
  it('a background job that asked in its reply ("Needs you"): the box answers it — the message continues that session; Claude Code\'s suggested reply is one click', async () => {
    const send = vi.fn().mockResolvedValue(streamOf([{ type: 'bridge_bg', sessionId: 'S', copy: false }]));
    render(<ChatBox session={sess({ kind: 'bg', status: 'waiting', pid: 9, job: { state: 'blocked', needs: 'Proceed?', suggestedReply: 'yes, go ahead' } })} status={{ available: true }} models={models} send={send} stop={vi.fn()} />);
    const box = screen.getByLabelText('Message to this session') as HTMLTextAreaElement;
    expect(box.placeholder).toMatch(/yes, go ahead/);
    expect(screen.queryByRole('button', { name: /Queue/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Use suggested reply: yes, go ahead' }));
    expect(box.value).toBe('yes, go ahead');
    fireEvent.click(screen.getByRole('button', { name: /Send/ }));
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(send.mock.calls[0][0]).toMatchObject({ sessionId: 'S', message: 'yes, go ahead' });
  });
  it('Claude Code\'s suggested reply shows in the empty box (grey) and Tab takes it, as in the terminal', () => {
    render(<ChatBox session={sess({ kind: 'bg', status: 'waiting', pid: 9, job: { state: 'blocked', needs: 'Proceed?', suggestedReply: 'yes, go ahead' } })} status={{ available: true }} models={models} send={vi.fn()} stop={vi.fn()} />);
    const box = screen.getByLabelText('Message to this session') as HTMLTextAreaElement;
    expect(box.placeholder).toBe('yes, go ahead  ·  Tab to use it');
    fireEvent.keyDown(box, { key: 'Tab' });
    expect(box.value).toBe('yes, go ahead');
    // with text in the box Tab is left alone
    fireEvent.keyDown(box, { key: 'Tab' });
    expect(box.value).toBe('yes, go ahead');
  });
  it('the same question with a chat helper too old for background sessions: no box to queue into (it would never arrive) — how to answer it, with copy buttons', () => {
    const send = vi.fn();
    render(<ChatBox session={sess({ kind: 'bg', status: 'waiting', pid: 9, job: { state: 'blocked', needs: 'Proceed?', suggestedReply: 'yes, go ahead' } })} status={{ available: true, outdated: true }} models={models} send={send} stop={vi.fn()} />);
    expect(screen.queryByLabelText('Message to this session')).toBeNull();
    expect(screen.queryByRole('button', { name: /Queue/ })).toBeNull();
    expect(screen.getByText(/answer it in the background session/i)).toBeInTheDocument();
    expect(screen.getByText(/^claude attach /)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Copy command' })).toBeInTheDocument();
    expect(screen.getByText(/yes, go ahead/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Copy suggested reply' })).toBeInTheDocument();
  });
  it('a job that was blocked but is closed now (no process): the box is back — a closed session is continued directly', () => {
    render(<ChatBox session={sess({ kind: 'bg', status: 'idle', job: { state: 'blocked', needs: 'Proceed?' } })} status={{ available: true }} models={models} send={vi.fn()} stop={vi.fn()} />);
    expect(screen.getByLabelText('Message to this session')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Copy command' })).toBeNull();
  });
  it('the answer card shows even while the chat helper is down (answering never needed it)', () => {
    render(<ChatBox session={sess({ kind: 'bg', status: 'waiting', pid: 9, job: { state: 'blocked', needs: 'Proceed?' } })} status={{ available: false, reason: 'not-running' }} models={models} send={vi.fn()} stop={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Copy command' })).toBeInTheDocument();
  });
  it('a blocked job with no suggested reply offers only the command', () => {
    render(<ChatBox session={sess({ kind: 'bg', status: 'waiting', pid: 9, job: { state: 'blocked', needs: 'Proceed?' } })} status={{ available: true, outdated: true }} models={models} send={vi.fn()} stop={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Copy command' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Copy suggested reply' })).toBeNull();
  });
});

// docked in the side panel's Chat tab: the history above is the transcript; the composer sits in a slot under the scroll
describe('ChatBox docked in the Chat tab', () => {
  const slotted = () => { const slot = document.createElement('div'); slot.className = 'slot'; document.body.appendChild(slot); return slot; };

  it('Esc in an empty box leaves it, so the app\'s keys (1–9, T, N, P) work again; with text it stays', () => {
    const slot = document.createElement('div'); document.body.appendChild(slot);
    render(<ChatBox docked focusOnOpen composeInto={slot} session={sess()} status={{ available: true }} models={models} send={vi.fn()} stop={vi.fn()} />);
    const box = screen.getByRole('textbox', { name: 'Message to this session' });
    box.focus();
    fireEvent.change(box, { target: { value: 'half a thought' } });
    fireEvent.keyDown(box, { key: 'Escape' });
    expect(document.activeElement).toBe(box);
    fireEvent.change(box, { target: { value: '' } });
    fireEvent.keyDown(box, { key: 'Escape' });
    expect(document.activeElement).not.toBe(box);
    slot.remove();
  });
  it('the message box stays a multi-line text box (a textarea may not take role="combobox"); the / list is tied to it while open', () => {
    const slot = slotted();
    render(<ChatBox docked composeInto={slot} session={sess()} status={{ available: true }} models={models} send={vi.fn()} stop={vi.fn()} />);
    const box = slot.querySelector('textarea')!;
    expect(box.getAttribute('role')).toBeNull();
    expect(box.hasAttribute('aria-expanded')).toBe(false);
    expect(box.getAttribute('aria-autocomplete')).toBe('list');
    slot.remove();
  });
  it('focusOnOpen puts the cursor in the box when the chat opens (typed letters are not the app\'s shortcuts)', () => {
    const slot = slotted();
    render(<ChatBox docked focusOnOpen composeInto={slot} session={sess()} status={{ available: true }} models={models} send={vi.fn()} stop={vi.fn()} />);
    expect(document.activeElement).toBe(slot.querySelector('textarea'));
    slot.remove();
  });
  it('a box that shows up late does not take the cursor from a field you are typing in', () => {
    const slot = slotted();
    const other = document.createElement('input'); document.body.appendChild(other);
    const { rerender } = render(<ChatBox docked focusOnOpen composeInto={slot} session={sess()} status={{ available: false, reason: 'not-running' }} models={models} send={vi.fn()} stop={vi.fn()} />);
    other.focus();
    rerender(<ChatBox docked focusOnOpen composeInto={slot} session={sess()} status={{ available: true }} models={models} send={vi.fn()} stop={vi.fn()} />);
    expect(document.activeElement).toBe(other);
    other.remove(); slot.remove();
  });
  it('without focusOnOpen the box does not take the focus', () => {
    const slot = slotted();
    render(<ChatBox docked composeInto={slot} session={sess()} status={{ available: true }} models={models} send={vi.fn()} stop={vi.fn()} />);
    expect(document.activeElement).not.toBe(slot.querySelector('textarea'));
    slot.remove();
  });
  it('the composer, its hint and the helper notice go to the slot; no "Chat with this session" heading, no empty state', () => {
    const slot = slotted();
    const { container } = render(<ChatBox docked composeInto={slot} session={sess()} status={{ available: true }} models={models} send={vi.fn()} stop={vi.fn()} empty={<p>Say hi</p>} />);
    expect(slot.querySelector('textarea[aria-label="Message to this session"]')).not.toBeNull();
    expect(container.querySelector('.chat-compose')).toBeNull();
    expect(screen.queryByText('Chat with this session')).toBeNull();
    expect(screen.queryByText('Say hi')).toBeNull();
    slot.remove();
  });

  it('while it runs, your message is not repeated in the live reply once the conversation above shows it', async () => {
    const slot = slotted();
    const send = vi.fn().mockResolvedValue(new ReadableStream({ start() {} }));
    let shown = false;
    const seen = () => shown;
    const { container, rerender } = render(<ChatBox docked composeInto={slot} seen={seen} session={sess({ id: 'DUP' })} status={{ available: true }} models={models} send={send} stop={vi.fn()} />);
    fireEvent.change(slot.querySelector('textarea')!, { target: { value: 'check the logs' } });
    fireEvent.keyDown(slot.querySelector('textarea')!, { key: 'Enter' });
    await vi.waitFor(() => expect(container.querySelector('.chat-log .me')?.textContent).toContain('check the logs'));
    shown = true;
    rerender(<ChatBox docked composeInto={slot} seen={seen} session={sess({ id: 'DUP', lastEventAt: 5 })} status={{ available: true }} models={models} send={send} stop={vi.fn()} />);
    expect(container.querySelector('.chat-log .me')).toBeNull();
    expect(container.querySelector('.chat-log .bot')).not.toBeNull(); // the live reply stays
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

  it('the dashboard’s own chat process (the helper runs it) is not called "open in a terminal"', () => {
    const slot = slotted();
    render(<ChatBox docked composeInto={slot} session={sess({ pid: 42, status: 'running' })} status={{ available: true, running: ['S'] }} models={models} send={vi.fn()} stop={vi.fn()} />);
    expect(slot.querySelector('.chat-hint')).toBeNull();
    slot.remove();
  });

  it('an idle background session: the message continues that same Claude Code session (no copy)', () => {
    const slot = slotted();
    render(<ChatBox docked composeInto={slot} session={sess({ pid: 42, kind: 'bg' })} status={{ available: true, approvals: true, background: true }} models={models} send={vi.fn()} stop={vi.fn()} />);
    const hint = slot.querySelector('.chat-hint') as HTMLElement;
    expect(hint.textContent).toBe('In the background — this continues the same session');
    expect(hint.title).toMatch(/claude attach/);
    slot.remove();
  });
  it('answering off: a background session gets a copy (the chat way), and the hint says so', () => {
    const slot = slotted();
    render(<ChatBox docked composeInto={slot} session={sess({ pid: 42, kind: 'bg' })} status={{ available: true }} models={models} send={vi.fn()} stop={vi.fn()} />);
    expect((slot.querySelector('.chat-hint') as HTMLElement).textContent).not.toBe('In the background — this continues the same session');
    slot.remove();
  });
  it('answering on with an old hook: still a copy (the server will not run it in the background)', () => {
    const slot = slotted();
    render(<ChatBox docked composeInto={slot} session={sess({ pid: 42, kind: 'bg' })} status={{ available: true, approvals: true }} models={models} send={vi.fn()} stop={vi.fn()} />);
    expect(slot.querySelector('.chat-hint')?.textContent ?? '').not.toBe('In the background — this continues the same session');
    slot.remove();
  });
  it('approvals off: says Claude Code’s questions wait in the session unless you turn them on here (not while it works)', () => {
    const slot = slotted();
    const { unmount } = render(<ChatBox docked composeInto={slot} session={sess()} status={{ available: true }} models={models} send={vi.fn()} stop={vi.fn()} />);
    const n = slot.querySelector('.chat-hint.appr') as HTMLElement;
    expect(n.textContent).toMatch(/Settings → Connections/);
    expect(n.title).toMatch(/Answer terminal prompts and questions here/);
    unmount();
    render(<ChatBox docked composeInto={slot} session={sess()} status={{ available: true, approvals: true }} models={models} send={vi.fn()} stop={vi.fn()} />);
    expect(slot.querySelector('.chat-hint.appr')).toBeNull();
    slot.remove();
  });
  it('the hint over the box is one short line; the full explanation is its tooltip', () => {
    const slot = slotted();
    render(<ChatBox docked composeInto={slot} session={sess({ pid: 42 })} status={{ available: true }} models={models} send={vi.fn()} stop={vi.fn()} />);
    const hint = slot.querySelector('.chat-hint') as HTMLElement;
    expect(hint.textContent).toBe('Open in a terminal — this goes to a copy of this chat; the terminal won’t see it');
    expect(hint.title).toMatch(/with the full history/);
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
  it('a draft joins what you already wrote (never replaces it); a later draft too', () => {
    const send = vi.fn();
    const box = () => screen.getByLabelText('Message to this session') as HTMLTextAreaElement;
    const { rerender } = render(<ChatBox session={sess()} status={{ available: true }} models={models} send={send} stop={vi.fn()} />);
    fireEvent.change(box(), { target: { value: 'my half-written note' } });
    rerender(<ChatBox session={sess()} status={{ available: true }} models={models} send={send} stop={vi.fn()} draft={{ id: 'd2', text: 'Commit the changes' }} />);
    expect(box().value).toBe('my half-written note\n\nCommit the changes');
  });
  it('the tip counts as acted on only when what you send still holds its text', () => {
    const send = vi.fn().mockResolvedValue(streamOf([{ type: 'result', is_error: false }]));
    const onSent = vi.fn();
    render(<ChatBox session={sess()} status={{ available: true }} models={models} send={send} stop={vi.fn()} draft={{ id: 'd3', text: 'Write the plan', onSent }} />);
    fireEvent.change(screen.getByLabelText('Message to this session'), { target: { value: 'something else entirely' } });
    fireEvent.click(screen.getByRole('button', { name: /Send/ }));
    expect(onSent).not.toHaveBeenCalled();
  });
});


describe('ChatBox: the composer works like Claude Code\'s prompt', () => {
  const type = (v: string) => fireEvent.change(screen.getByLabelText('Message to this session'), { target: { value: v } });
  const enter = (o: object = {}) => fireEvent.keyDown(screen.getByLabelText('Message to this session'), { key: 'Enter', ...o });
  const done = () => streamOf([{ type: 'result', is_error: false }]);

  it('effort: the session default unless you pick a level; the level goes with the message', async () => {
    const send = vi.fn().mockResolvedValue(done());
    render(<ChatBox session={sess({ id: 'E1' })} status={{ available: true }} models={models} send={send} stop={vi.fn()} />);
    const eff = screen.getByLabelText('Effort') as HTMLSelectElement;
    expect([...eff.options].map(o => o.text)).toEqual(['Default effort', 'Low effort', 'Medium effort', 'High effort', 'Extra high effort', 'Max effort']);
    type('first'); enter();
    expect(send.mock.calls[0][0]).not.toHaveProperty('effort');
    await screen.findByText('first');
    fireEvent.change(eff, { target: { value: 'xhigh' } });
    type('second'); enter();
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    expect(send.mock.calls[1][0]).toMatchObject({ message: 'second', effort: 'xhigh' });
  });

  it('Enter sends; Shift+Enter is a new line; Enter while composing (an input method) does not send', () => {
    const send = vi.fn().mockResolvedValue(done());
    render(<ChatBox session={sess({ id: 'E2' })} status={{ available: true }} models={models} send={send} stop={vi.fn()} />);
    type('hi'); enter({ shiftKey: true }); enter({ isComposing: true });
    expect(send).not.toHaveBeenCalled();
    enter();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('a message written while Claude works waits in the queue and goes when it finishes (several go as one)', async () => {
    const send = vi.fn().mockResolvedValue(done());
    const { rerender } = render(<ChatBox session={sess({ id: 'Q1', status: 'running' })} status={{ available: true }} models={models} send={send} stop={vi.fn()} />);
    type('then run the tests'); enter();
    type('and commit'); fireEvent.click(screen.getByRole('button', { name: /Queue/ }));
    expect(send).not.toHaveBeenCalled();
    const q = screen.getByRole('list', { name: 'Queued messages' });
    expect(within(q).getAllByRole('listitem').map(li => li.textContent)).toEqual([expect.stringContaining('then run the tests'), expect.stringContaining('and commit')]);
    expect(screen.getByLabelText('Message to this session')).toHaveValue('');
    rerender(<ChatBox session={sess({ id: 'Q1', status: 'idle' })} status={{ available: true }} models={models} send={send} stop={vi.fn()} />);
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(send.mock.calls[0][0].message).toBe('then run the tests\n\nand commit');
    expect(screen.queryByRole('list', { name: 'Queued messages' })).toBeNull();
  });

  it('Stop takes the queue back into the box (like an interrupt in Claude Code) — it does not go by itself', async () => {
    let push!: (o: object) => void;
    const send = vi.fn().mockResolvedValue(new ReadableStream({ start(c) { push = o => c.enqueue(new TextEncoder().encode(JSON.stringify(o) + '\n')); } }));
    const { rerender } = render(<ChatBox session={sess({ id: 'Q9' })} status={{ available: true }} models={models} send={send} stop={vi.fn()} />);
    type('start'); enter();
    await vi.waitFor(() => expect(push).toBeDefined());
    type('and then this'); enter();
    expect(screen.getByRole('list', { name: 'Queued messages' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Stop/ }));
    rerender(<ChatBox session={sess({ id: 'Q9', status: 'idle' })} status={{ available: true }} models={models} send={send} stop={vi.fn()} />);
    await new Promise(r => setTimeout(r, 20));
    expect(send).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('list', { name: 'Queued messages' })).toBeNull();
    expect(screen.getByLabelText('Message to this session')).toHaveValue('and then this');
  });

  it('while the chat helper is still being checked (switching chats) the box is there — no "not available" flash; it sends once known', () => {
    const send = vi.fn().mockResolvedValue(done());
    const { rerender } = render(<ChatBox session={sess({ id: 'N1' })} status={null} models={models} send={send} stop={vi.fn()} />);
    expect(screen.queryByText(/not available/)).toBeNull();
    type('hi'); enter();
    expect(send).not.toHaveBeenCalled();
    rerender(<ChatBox session={sess({ id: 'N1' })} status={{ available: true }} models={models} send={send} stop={vi.fn()} />);
    enter();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('queueing for a terminal that is busy says where it will go: a copy of this chat the terminal does not see', () => {
    const slot = document.createElement('div'); document.body.appendChild(slot);
    render(<ChatBox docked composeInto={slot} session={sess({ id: 'Q7', status: 'running', pid: 42 })} status={{ available: true }} models={models} send={vi.fn()} stop={vi.fn()} />);
    expect(screen.getByRole('button', { name: /Queue/ })).toBeInTheDocument();
    expect(slot.querySelector('.chat-hint')?.textContent).toMatch(/copy of this chat; the terminal won’t see it/);
    slot.remove();
  });
  it('a closed session says your message continues it', () => {
    render(<ChatBox session={sess({ id: 'Z1', status: 'idle' })} status={{ available: true }} models={models} send={vi.fn()} stop={vi.fn()} />);
    expect(screen.getByLabelText('Message to this session')).toHaveAttribute('placeholder', 'Continue this conversation…');
  });

  it('leaving the chat mid-run lets go of its stream (the run goes on in the helper; coming back re-attaches)', async () => {
    const cancel = vi.fn();
    const body = new ReadableStream({ start() { /* never ends */ }, cancel });
    const stop = vi.fn();
    const { unmount } = render(<ChatBox session={sess({ id: 'L1' })} status={{ available: true }} models={models} send={vi.fn().mockResolvedValue(body)} stop={stop} />);
    type('long job'); enter();
    await new Promise(r => setTimeout(r, 10));
    unmount();
    await vi.waitFor(() => expect(cancel).toHaveBeenCalled());
    expect(stop).not.toHaveBeenCalled();
  });

  it('a run that starts tells the page at once (so its first approval is Allow / Deny here, not "go to the terminal")', async () => {
    const seen = vi.fn(); window.addEventListener('av-chat-started', seen);
    render(<ChatBox session={sess({ id: 'R1' })} status={{ available: true }} models={models} send={vi.fn().mockResolvedValue(new ReadableStream({ start() {} }))} stop={vi.fn()} />);
    type('go'); enter();
    await vi.waitFor(() => expect(seen).toHaveBeenCalledTimes(1));
    window.removeEventListener('av-chat-started', seen);
  });

  it('what you started writing waits for you when you switch chats and come back (this tab only); sending clears it', () => {
    const send = vi.fn().mockResolvedValue(done());
    const a = render(<ChatBox session={sess({ id: 'D1' })} status={{ available: true }} models={models} send={send} stop={vi.fn()} />);
    type('half a thought');
    a.unmount();
    const b = render(<ChatBox session={sess({ id: 'D2' })} status={{ available: true }} models={models} send={send} stop={vi.fn()} />);
    expect(screen.getByLabelText('Message to this session')).toHaveValue('');
    b.unmount();
    render(<ChatBox session={sess({ id: 'D1' })} status={{ available: true }} models={models} send={send} stop={vi.fn()} />);
    expect(screen.getByLabelText('Message to this session')).toHaveValue('half a thought');
    enter();
    expect(sessionStorage.getItem('av-draft:D1')).toBeNull();
  });

  it('the model picker takes the session\'s model once it is known (the chat may open before the snapshot or the account list)', () => {
    const { rerender } = render(<ChatBox session={sess({ id: 'M1', model: undefined })} status={{ available: true }} models={[]} send={vi.fn()} stop={vi.fn()} />);
    rerender(<ChatBox session={sess({ id: 'M1', model: undefined })} status={{ available: true }} models={models} send={vi.fn()} stop={vi.fn()} />);
    const send = vi.fn().mockResolvedValue(done());
    rerender(<ChatBox session={sess({ id: 'M1', model: 'claude-haiku-5-5' })} status={{ available: true }} models={models} send={send} stop={vi.fn()} />);
    expect(screen.getByLabelText('Model')).toHaveValue('claude-haiku-5-5');
    type('hi'); enter();
    expect(send.mock.calls[0][0].model).toBe('claude-haiku-5-5');
  });
  it('a model you picked yourself stays', () => {
    const { rerender } = render(<ChatBox session={sess({ id: 'M2', model: undefined })} status={{ available: true }} models={models} send={vi.fn()} stop={vi.fn()} />);
    fireEvent.change(screen.getByLabelText('Model'), { target: { value: 'claude-opus-5-5' } });
    rerender(<ChatBox session={sess({ id: 'M2', model: 'claude-haiku-5-5' })} status={{ available: true }} models={models} send={vi.fn()} stop={vi.fn()} />);
    expect(screen.getByLabelText('Model')).toHaveValue('claude-opus-5-5');
  });

  it('what you queued comes back into the box when the job turns to a question, and nothing goes by itself later', async () => {
    const send = vi.fn().mockResolvedValue(done());
    const s0 = sess({ id: 'JB', kind: 'bg', status: 'running', pid: 9, job: { state: 'working' } });
    const { rerender } = render(<ChatBox session={s0} status={{ available: true }} models={models} send={send} stop={vi.fn()} />);
    type('after that, run lint'); enter();
    rerender(<ChatBox session={{ ...s0, status: 'waiting', job: { state: 'blocked', needs: 'Proceed?' } }} status={{ available: true }} models={models} send={send} stop={vi.fn()} />);
    rerender(<ChatBox session={{ ...s0, status: 'idle', job: { state: 'done' } }} status={{ available: true }} models={models} send={send} stop={vi.fn()} />);
    await new Promise(r => setTimeout(r, 20));
    expect(send).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Message to this session')).toHaveValue('after that, run lint');
  });
  it('a queue is not lost when the chat helper turns out to be down', () => {
    const s0 = sess({ id: 'QD', status: 'running' });
    const { rerender } = render(<ChatBox session={s0} status={null} models={models} send={vi.fn()} stop={vi.fn()} />);
    type('later'); enter();
    rerender(<ChatBox session={s0} status={{ available: false, reason: 'not-running' }} models={models} send={vi.fn()} stop={vi.fn()} />);
    rerender(<ChatBox session={{ ...s0, status: 'idle' }} status={{ available: true }} models={models} send={vi.fn()} stop={vi.fn()} />);
    expect(screen.getByLabelText('Message to this session')).toHaveValue('later');
  });
  it('↑ in an empty box takes the last queued message back to edit; × drops one', () => {
    render(<ChatBox session={sess({ id: 'Q2', status: 'running' })} status={{ available: true }} models={models} send={vi.fn()} stop={vi.fn()} />);
    type('one'); enter(); type('two'); enter();
    fireEvent.keyDown(screen.getByLabelText('Message to this session'), { key: 'ArrowUp' });
    expect(screen.getByLabelText('Message to this session')).toHaveValue('two');
    expect(within(screen.getByRole('list', { name: 'Queued messages' })).getAllByRole('listitem')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Remove queued message: one' }));
    expect(screen.queryByRole('list', { name: 'Queued messages' })).toBeNull();
  });

  it('the queue survives switching chats; back on a chat that is free by now, it waits in the box instead of going by itself', () => {
    const send = vi.fn().mockResolvedValue(done());
    const a = render(<ChatBox session={sess({ id: 'Q3', status: 'running' })} status={{ available: true }} models={models} send={send} stop={vi.fn()} />);
    type('later please'); enter();
    a.unmount();
    render(<ChatBox session={sess({ id: 'Q3', status: 'idle' })} status={{ available: true }} models={models} send={send} stop={vi.fn()} />);
    expect(send).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Message to this session')).toHaveValue('later please');
  });
});

describe('ChatBox: what the run is doing right now', () => {
  it('Claude Code compacting the conversation is a status line, not silent dots', async () => {
    let push!: (o: object) => void;
    const body = new ReadableStream({ start(c) { push = o => c.enqueue(new TextEncoder().encode(JSON.stringify(o) + '\n')); } });
    render(<ChatBox session={sess({ id: 'C1' })} status={{ available: true }} models={models} send={vi.fn().mockResolvedValue(body)} stop={vi.fn()} />);
    fireEvent.change(screen.getByLabelText('Message to this session'), { target: { value: 'go on' } });
    fireEvent.keyDown(screen.getByLabelText('Message to this session'), { key: 'Enter' });
    await vi.waitFor(() => expect(push).toBeDefined());
    push({ type: 'system', subtype: 'status', status: 'compacting' });
    expect(await screen.findByRole('status', { name: 'Compacting conversation' })).toHaveTextContent(/Compacting conversation…/);
  });
});

describe('ChatBox: Claude asks you — a plan to approve, a question with choices', () => {
  const start = async (answer = vi.fn().mockResolvedValue(undefined)) => {
    let push!: (o: object) => void;
    const body = new ReadableStream({ start(c) { push = o => c.enqueue(new TextEncoder().encode(JSON.stringify(o) + '\n')); } });
    render(<ChatBox session={sess({ id: 'A1' })} status={{ available: true }} models={models} send={vi.fn().mockResolvedValue(body)} stop={vi.fn()} answer={answer} />);
    fireEvent.change(screen.getByLabelText('Message to this session'), { target: { value: 'go' } });
    fireEvent.keyDown(screen.getByLabelText('Message to this session'), { key: 'Enter' });
    await vi.waitFor(() => expect(push).toBeDefined());
    return { push: (o: object) => push(o), answer };
  };

  it('the plan is shown in full; Approve plan lets Claude go on, Keep planning sends it back', async () => {
    const { push, answer } = await start();
    push({ type: 'control_request', request_id: 'P1', request: { subtype: 'can_use_tool', tool_name: 'ExitPlanMode', input: { plan: '## Steps\n1. Read the config\n2. Fix the bug' } } });
    const card = await screen.findByRole('group', { name: 'Plan to approve' });
    expect(within(card).getByText('Read the config')).toBeInTheDocument();
    expect(within(card).queryByRole('button', { name: 'Allow' })).toBeNull();
    fireEvent.click(within(card).getByRole('button', { name: 'Approve plan' }));
    expect(answer).toHaveBeenCalledWith('A1', 'P1', true);
    expect(await within(card).findByText(/Approved/)).toBeInTheDocument();
  });

  it('a question shows its choices; your pick is sent as the answer', async () => {
    const { push, answer } = await start();
    push({ type: 'control_request', request_id: 'Q1', request: { subtype: 'can_use_tool', tool_name: 'AskUserQuestion', input: { questions: [
      { question: 'Which color?', header: 'Color', multiSelect: false, options: [{ label: 'Red', description: 'warm' }, { label: 'Blue', description: 'calm' }] },
      { question: 'Which sizes?', header: 'Size', multiSelect: true, options: [{ label: 'S' }, { label: 'M' }, { label: 'L' }] },
    ] } } });
    const card = await screen.findByRole('group', { name: 'Claude asks you' });
    expect(within(card).getByText('warm')).toBeInTheDocument();
    const send = within(card).getByRole('button', { name: 'Answer' });
    expect(send).toBeDisabled(); // every question needs a pick
    fireEvent.click(within(card).getByRole('radio', { name: /Blue/ }));
    fireEvent.click(within(card).getByRole('checkbox', { name: /^S/ }));
    fireEvent.click(within(card).getByRole('checkbox', { name: /^L/ }));
    fireEvent.click(send);
    expect(answer).toHaveBeenCalledWith('A1', 'Q1', true, { 'Which color?': 'Blue', 'Which sizes?': 'S, L' });
    expect(await within(card).findByText(/Answered/)).toBeInTheDocument();
  });

  it('your own words instead of a choice ("Other")', async () => {
    const { push, answer } = await start();
    push({ type: 'control_request', request_id: 'Q2', request: { subtype: 'can_use_tool', tool_name: 'AskUserQuestion', input: { questions: [
      { question: 'Which color?', header: 'Color', multiSelect: false, options: [{ label: 'Red' }, { label: 'Blue' }] }] } } });
    const card = await screen.findByRole('group', { name: 'Claude asks you' });
    fireEvent.click(within(card).getByRole('radio', { name: /Other/ }));
    fireEvent.change(within(card).getByLabelText('Your answer to: Which color?'), { target: { value: 'Teal' } });
    fireEvent.click(within(card).getByRole('button', { name: 'Answer' }));
    expect(answer).toHaveBeenCalledWith('A1', 'Q2', true, { 'Which color?': 'Teal' });
  });
});

describe('ChatBox: pictures (a pasted screenshot goes to Claude)', () => {
  const png = (name = 'shot.png', size = 10) => new File([new Uint8Array(size).fill(65)], name, { type: 'image/png' });
  const field = () => screen.getByLabelText('Message to this session');
  const done = () => new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode(JSON.stringify({ type: 'result', is_error: false }) + '\n')); c.close(); } });

  it('paste a screenshot: it shows under the text and goes with the message as a picture', async () => {
    const send = vi.fn().mockResolvedValue(done());
    render(<ChatBox session={sess({ id: 'I1' })} status={{ available: true }} models={models} send={send} stop={vi.fn()} />);
    fireEvent.paste(field(), { clipboardData: { files: [png()], getData: () => '' } });
    expect(await screen.findByRole('img', { name: 'Picture 1' })).toBeInTheDocument();
    fireEvent.change(field(), { target: { value: 'what is wrong here?' } });
    fireEvent.keyDown(field(), { key: 'Enter' });
    await vi.waitFor(() => expect(send).toHaveBeenCalled());
    expect(send.mock.calls[0][0]).toMatchObject({ message: 'what is wrong here?', images: [{ mediaType: 'image/png', data: 'QUFBQUFBQUFBQQ==' }] });
    expect(screen.queryByRole('button', { name: 'Remove picture 1' })).toBeNull();
  });

  it('a picture alone can be sent; × takes one off; a file over 5 MB or not a picture is refused with a reason', async () => {
    const send = vi.fn().mockResolvedValue(done());
    render(<ChatBox session={sess({ id: 'I2' })} status={{ available: true }} models={models} send={send} stop={vi.fn()} />);
    const input = screen.getByLabelText('Attach pictures') as HTMLInputElement;
    expect(input).toHaveAttribute('accept', 'image/png,image/jpeg,image/gif,image/webp');
    fireEvent.change(input, { target: { files: [png('a.png'), png('b.png')] } });
    await screen.findByRole('img', { name: 'Picture 2' });
    fireEvent.click(screen.getByRole('button', { name: 'Remove picture 1' }));
    expect(screen.getAllByRole('img', { name: /^Picture/ })).toHaveLength(1);
    fireEvent.change(input, { target: { files: [png('huge.png', 5 * 1024 * 1024 + 1), new File(['x'], 'notes.txt', { type: 'text/plain' })] } });
    expect(await screen.findByText(/huge\.png is over 5 MB/)).toBeInTheDocument();
    expect(screen.getByText(/notes\.txt is not a picture/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Send/ })).not.toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: /Send/ }));
    await vi.waitFor(() => expect(send).toHaveBeenCalled());
    expect(send.mock.calls[0][0].message).toBe('What do you see in this picture?');
  });

  it('at most 5 pictures in one message', async () => {
    render(<ChatBox session={sess({ id: 'I3' })} status={{ available: true }} models={models} send={vi.fn()} stop={vi.fn()} />);
    fireEvent.change(screen.getByLabelText('Attach pictures'), { target: { files: Array.from({ length: 7 }, (_, i) => png(`p${i}.png`)) } });
    await screen.findByRole('img', { name: 'Picture 5' });
    expect(screen.queryByRole('img', { name: 'Picture 6' })).toBeNull();
    expect(screen.getByText(/up to 5 pictures/)).toBeInTheDocument();
  });
});

describe('ChatBox: how much context is left', () => {
  it('shows what is left, as Claude Code does; low gets a warning and says what happens next', () => {
    const { rerender } = render(<ChatBox session={sess({ id: 'X1', contextLeftPct: 62, contextLevel: undefined })} status={{ available: true }} models={models} send={vi.fn()} stop={vi.fn()} />);
    expect(screen.getByText('62% context left')).toBeInTheDocument();
    rerender(<ChatBox session={sess({ id: 'X1', contextLeftPct: 9, contextLevel: 'low' })} status={{ available: true }} models={models} send={vi.fn()} stop={vi.fn()} />);
    const c = screen.getByText('9% context left');
    expect(c).toHaveClass('low');
    expect(c).toHaveAttribute('title', expect.stringMatching(/compact/i));
  });
  it('low context offers /compact in one click (it goes into the box, you send it)', () => {
    const send = vi.fn();
    render(<ChatBox session={sess({ id: 'X3', contextLeftPct: 9, contextLevel: 'low' })} status={{ available: true }} models={models} send={send} stop={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: '/compact' }));
    expect(screen.getByLabelText('Message to this session')).toHaveValue('/compact');
    expect(send).not.toHaveBeenCalled();
  });
  it('the context chip opens a menu of context actions; a pick goes into the box (you send it), focus goes back to the box', () => {
    const send = vi.fn();
    render(<ChatBox session={sess({ id: 'X5', contextLeftPct: 62 })} status={{ available: true }} models={models} send={send} stop={vi.fn()} />);
    const chip = screen.getByRole('button', { name: /62% context left/ });
    expect(chip).toHaveAttribute('aria-haspopup', 'menu');
    expect(chip).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(chip);
    expect(chip).toHaveAttribute('aria-expanded', 'true');
    const menu = screen.getByRole('menu', { name: 'Context' });
    expect(within(menu).getAllByRole('menuitem').map(m => m.textContent)).toEqual([
      expect.stringContaining('/context'), expect.stringContaining('/compact'), expect.stringContaining('/usage')]);
    fireEvent.click(within(menu).getByRole('menuitem', { name: /\/compact/ }));
    expect(screen.queryByRole('menu', { name: 'Context' })).toBeNull();
    const box = screen.getByLabelText('Message to this session');
    expect(box).toHaveValue('/compact ');
    expect(box).toHaveFocus();
    expect(send).not.toHaveBeenCalled();
  });
  it('Esc closes the context menu and puts focus back on the chip', () => {
    render(<ChatBox session={sess({ id: 'X6', contextLeftPct: 62 })} status={{ available: true }} models={models} send={vi.fn()} stop={vi.fn()} />);
    const chip = screen.getByRole('button', { name: /62% context left/ });
    fireEvent.click(chip);
    fireEvent.keyDown(screen.getByRole('menu', { name: 'Context' }), { key: 'Escape' });
    expect(screen.queryByRole('menu', { name: 'Context' })).toBeNull();
    expect(chip).toHaveFocus();
  });
  it('no /compact button while there is room', () => {
    render(<ChatBox session={sess({ id: 'X4', contextLeftPct: 62 })} status={{ available: true }} models={models} send={vi.fn()} stop={vi.fn()} />);
    expect(screen.queryByRole('button', { name: '/compact' })).toBeNull();
  });
  it('shows the git branch the session works on, next to the model and mode (none without one)', () => {
    const { rerender } = render(<ChatBox session={sess({ id: 'B1', branch: 'feat/sso-login' })} status={{ available: true }} models={models} send={vi.fn()} stop={vi.fn()} />);
    const chip = screen.getByLabelText('Git branch: feat/sso-login');
    expect(chip.textContent).toContain('feat/sso-login');
    expect(chip.querySelector('[aria-hidden="true"]')!.textContent).toBe('⎇'); // the glyph is not read aloud
    // it sits with the pickers: right after Effort, before the picture button
    const bar = chip.parentElement!;
    const kids = [...bar.children];
    expect(kids.indexOf(chip)).toBe(kids.indexOf(screen.getByLabelText('Effort').parentElement!) + 1);
    rerender(<ChatBox session={sess({ id: 'B1', branch: '' })} status={{ available: true }} models={models} send={vi.fn()} stop={vi.fn()} />);
    expect(screen.queryByTitle(/Git branch/)).toBeNull();
  });
  it('nothing when it is not known', () => {
    render(<ChatBox session={sess({ id: 'X2' })} status={{ available: true }} models={models} send={vi.fn()} stop={vi.fn()} />);
    expect(screen.queryByText(/context left/)).toBeNull();
  });
});

describe('ChatBox: / shows the commands and skills, like Claude Code', () => {
  const items = [{ name: 'compact', desc: 'Summarize the conversation to free context', kind: 'command' as const }, { name: 'context', desc: 'What fills the context', kind: 'command' as const }, { name: 'design:design-critique', desc: 'Skill', kind: 'skill' as const }];
  const setup = () => {
    const send = vi.fn().mockResolvedValue(streamOf([{ type: 'result', is_error: false }]));
    render(<ChatBox session={sess()} status={{ available: true }} models={models} send={send} stop={vi.fn()} loadCommands={async () => items} />);
    return { box: screen.getByLabelText('Message to this session') as HTMLTextAreaElement, send };
  };
  it('typing / lists them; typing more narrows the list', async () => {
    const { box } = setup();
    fireEvent.change(box, { target: { value: '/' } });
    const list = await screen.findByRole('listbox', { name: 'Commands' });
    expect(within(list).getAllByRole('option')).toHaveLength(3);
    expect(within(list).getByText('Summarize the conversation to free context')).toBeInTheDocument();
    fireEvent.change(box, { target: { value: '/con' } });
    expect(within(screen.getByRole('listbox', { name: 'Commands' })).getAllByRole('option').map(o => o.textContent)).toEqual([expect.stringContaining('/context')]);
  });
  it('↓ and Enter pick one into the box (not sent); Tab too', async () => {
    const { box, send } = setup();
    fireEvent.change(box, { target: { value: '/' } });
    await screen.findByRole('listbox', { name: 'Commands' });
    fireEvent.keyDown(box, { key: 'ArrowDown' });
    expect(screen.getAllByRole('option')[1]).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(box.value).toBe('/context ');
    expect(send).not.toHaveBeenCalled();
    expect(screen.queryByRole('listbox')).toBeNull();
    fireEvent.change(box, { target: { value: '/des' } });
    await screen.findByRole('listbox', { name: 'Commands' });
    fireEvent.keyDown(box, { key: 'Tab' });
    expect(box.value).toBe('/design:design-critique ');
  });
  it('a command typed in full goes with Enter (no second Enter)', async () => {
    const { box, send } = setup();
    fireEvent.change(box, { target: { value: '/compact' } });
    await screen.findByRole('listbox', { name: 'Commands' });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ message: '/compact' }), expect.anything());
  });
  it('the list reads at a glance: Commands and Skills apart, the plugin name quiet, the keys at the bottom', async () => {
    const { box } = setup();
    fireEvent.change(box, { target: { value: '/' } });
    const list = await screen.findByRole('listbox', { name: 'Commands' });
    expect([...list.querySelectorAll('.cc-h')].map(h => h.textContent)).toEqual(['Commands', 'Skills']);
    const skill = within(list).getByRole('option', { name: /design-critique/ });
    expect(skill.querySelector('.cc-p')!.textContent).toBe('design:');
    expect(document.querySelector('.chat-cmds .cc-foot')!.textContent).toMatch(/↑↓ navigate · ↵ select · esc close/);
  });
  it('a click picks one; Esc closes the list and keeps what you typed', async () => {
    const { box } = setup();
    fireEvent.change(box, { target: { value: '/c' } });
    fireEvent.mouseDown(await screen.findByRole('option', { name: /\/compact/ }));
    expect(box.value).toBe('/compact ');
    fireEvent.change(box, { target: { value: '/co' } });
    await screen.findByRole('listbox', { name: 'Commands' });
    fireEvent.keyDown(box, { key: 'Escape' });
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(box.value).toBe('/co');
  });
});

describe('HelperOff', () => {
  it('Linux with ufw: names it and gives the exact rule; keeps the start command', () => {
    const rule = 'sudo ufw allow from 172.18.0.0/16 to 172.17.0.1 port 7421 proto tcp';
    render(<HelperOff reason="no-answer" cmd="sh /r/helper/bridge.sh" host={{ os: 'linux', docker: 'native', from: 'helper', firewall: 'ufw', firewallCmd: rule }} />);
    expect(screen.getByText(/does not answer/)).toBeInTheDocument();
    expect(screen.getByText(/\(ufw\)/)).toBeInTheDocument();
    expect(screen.getByText(rule)).toBeInTheDocument();
    expect(screen.getByText('sh /r/helper/bridge.sh')).toBeInTheDocument();
  });
  it('Linux before the helper said more: the rule for any Docker network', () => {
    render(<HelperOff reason="no-answer" cmd="sh x" host={{ os: 'linux', docker: 'native', from: 'guess' }} />);
    expect(screen.getByText('sudo ufw allow from 172.16.0.0/12 to any port 7421 proto tcp')).toBeInTheDocument();
  });
  it('macOS / Docker Desktop: just restart the helper — no firewall, no Linux', () => {
    const { container } = render(<HelperOff reason="no-answer" cmd="sh /r/helper/bridge.sh" host={{ os: 'mac', docker: 'desktop', from: 'helper' }} />);
    expect(container.textContent).not.toMatch(/ufw|firewall|Linux/i);
    expect(screen.getByText('sh /r/helper/bridge.sh')).toBeInTheDocument();
  });
  it('not running reads as before on every system', () => {
    const { container } = render(<HelperOff reason="not-running" cmd="sh /r/helper/bridge.sh" host={{ os: 'mac', docker: 'desktop', from: 'helper' }} />);
    expect(container.textContent).toMatch(/Chat helper is not running/);
  });
});

describe('ChatBox: the queue, the mode and pictures follow the session', () => {
  const type = (v: string) => fireEvent.change(screen.getByLabelText('Message to this session'), { target: { value: v } });
  const enter = () => fireEvent.keyDown(screen.getByLabelText('Message to this session'), { key: 'Enter' });
  const done = () => streamOf([{ type: 'result', is_error: false }]);
  const bgS = (p: Partial<LiveSession> = {}) => sess({ kind: 'bg', pid: 42, ...p });

  it('a session stopped while you queued (Stop session): the queue comes back into the box, it does not start the session again', async () => {
    const send = vi.fn().mockResolvedValue(done());
    const { rerender } = render(<ChatBox session={sess({ id: 'E1', status: 'running', pid: 9, kind: 'interactive' })} status={{ available: true }} models={models} send={send} stop={vi.fn()} />);
    type('also update the docs'); enter();
    rerender(<ChatBox session={sess({ id: 'E1', status: 'ended' })} status={{ available: true }} models={models} send={send} stop={vi.fn()} />);
    await new Promise(r => setTimeout(r, 20));
    expect(send).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Message to this session')).toHaveValue('also update the docs');
  });

  it('the mode follows the session (a Shift+Tab in its terminal) until you pick one here', () => {
    const send = vi.fn().mockResolvedValue(done());
    const { rerender } = render(<ChatBox session={sess({ id: 'M1', permissionMode: 'default' })} status={{ available: true }} models={models} send={send} stop={vi.fn()} />);
    expect(screen.getByLabelText('Permissions')).toHaveValue('ask');
    rerender(<ChatBox session={sess({ id: 'M1', permissionMode: 'plan' })} status={{ available: true }} models={models} send={send} stop={vi.fn()} />);
    expect(screen.getByLabelText('Permissions')).toHaveValue('plan');
    type('go'); enter();
    expect(send.mock.calls[0][0].mode).toBe('plan');
    fireEvent.change(screen.getByLabelText('Permissions'), { target: { value: 'edits' } });
    rerender(<ChatBox session={sess({ id: 'M1', permissionMode: 'auto' })} status={{ available: true }} models={models} send={send} stop={vi.fn()} />);
    expect(screen.getByLabelText('Permissions')).toHaveValue('edits');
  });

  it('a picture in the box survives switching chats, as the text does', async () => {
    const a = render(<ChatBox session={sess({ id: 'P1' })} status={{ available: true }} models={models} send={vi.fn()} stop={vi.fn()} />);
    const f = new File(['x'], 'shot.png', { type: 'image/png' });
    fireEvent.change(screen.getByLabelText('Attach pictures'), { target: { files: [f] } });
    await screen.findByAltText('Picture 1');
    a.unmount();
    render(<ChatBox session={sess({ id: 'P1' })} status={{ available: true }} models={models} send={vi.fn()} stop={vi.fn()} />);
    expect(screen.getByAltText('Picture 1')).toBeInTheDocument();
  });

  it('a picture for a background session says it goes to a copy (pictures cannot continue the session itself)', async () => {
    render(<ChatBox session={bgS({ id: 'P2' })} status={{ available: true, background: true }} models={models} send={vi.fn()} stop={vi.fn()} docked composeInto={document.body} />);
    expect(screen.getByText('In the background — this continues the same session')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Attach pictures'), { target: { files: [new File(['x'], 'a.png', { type: 'image/png' })] } });
    expect(await screen.findByText(/Pictures go to a copy of this chat/)).toBeInTheDocument();
  });

  it('Write into this session: a session open in a terminal can take the message itself (the terminal closes); the choice is remembered', async () => {
    localStorage.removeItem('av.chat.takeOver');
    const send = vi.fn().mockResolvedValue(streamOf([{ type: 'bridge_bg', sessionId: 'T1', copy: false }]));
    const term = sess({ id: 'T1', pid: 42, kind: 'interactive' });
    const a = render(<ChatBox session={term} status={{ available: true, background: true }} models={models} send={send} stop={vi.fn()} docked composeInto={document.body} />);
    expect(screen.getByText(/Open in a terminal — this goes to a copy/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Write into this session' }));
    expect(screen.getByText(/Goes into this session — Claude Code in the terminal closes first/)).toBeInTheDocument();
    expect(localStorage.getItem('av.chat.takeOver')).toBe('1');
    type('go on'); enter();
    await vi.waitFor(() => expect(send).toHaveBeenCalled());
    expect(send.mock.calls[0][0]).toMatchObject({ sessionId: 'T1', message: 'go on', takeOver: true });
    a.unmount();
    // remembered; a background session or a closed one never offers it (the message goes into it anyway)
    const b = render(<ChatBox session={sess({ id: 'T2', pid: 43, kind: 'interactive' })} status={{ available: true, background: true }} models={models} send={vi.fn()} stop={vi.fn()} docked composeInto={document.body} />);
    fireEvent.click(screen.getByRole('button', { name: 'Use a copy instead' }));
    expect(localStorage.getItem('av.chat.takeOver')).toBeNull();
    b.unmount();
    render(<ChatBox session={bgS({ id: 'T3' })} status={{ available: true, background: true }} models={models} send={vi.fn()} stop={vi.fn()} docked composeInto={document.body} />);
    expect(screen.queryByRole('button', { name: 'Write into this session' })).toBeNull();
  });
  it('Write into this session is not offered without background sessions (an older helper) — the copy way is all there is', () => {
    render(<ChatBox session={sess({ id: 'T4', pid: 42, kind: 'interactive' })} status={{ available: true }} models={models} send={vi.fn()} stop={vi.fn()} docked composeInto={document.body} />);
    expect(screen.queryByRole('button', { name: 'Write into this session' })).toBeNull();
  });

  it('after a background hand-over the queue waits until Claude has worked on the message and finished', async () => {
    const send = vi.fn().mockResolvedValueOnce(streamOf([{ type: 'bridge_bg', sessionId: 'H1', copy: false }])).mockResolvedValue(done());
    const { rerender } = render(<ChatBox session={bgS({ id: 'H1', status: 'idle' })} status={{ available: true, background: true }} models={models} send={send} stop={vi.fn()} />);
    type('first'); enter();
    await screen.findByText(/Claude works on it as a Claude Code background session/);
    expect(bgChats().has('H1')).toBe(true); // the Chats button counts it as running from here while it works
    type('second'); enter();
    expect(screen.getByRole('list', { name: 'Queued messages' })).toBeInTheDocument();
    await new Promise(r => setTimeout(r, 20));
    expect(send).toHaveBeenCalledTimes(1); // the new process does not read as busy yet: the queue still waits
    rerender(<ChatBox session={bgS({ id: 'H1', status: 'running' })} status={{ available: true, background: true }} models={models} send={send} stop={vi.fn()} />);
    rerender(<ChatBox session={bgS({ id: 'H1', status: 'idle' })} status={{ available: true, background: true }} models={models} send={send} stop={vi.fn()} />);
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    expect(send.mock.calls[1][0].message).toBe('second');
  });

  it('a background session at work has a Stop by the box (Ctrl+C to that process); what you queued comes back into the box', async () => {
    const stopSession = vi.fn().mockResolvedValue({});
    render(<ChatBox session={bgS({ id: 'B1', status: 'running' })} status={{ available: true, background: true }} models={models} send={vi.fn()} stop={vi.fn()} stopSession={stopSession} />);
    type('and this'); enter();
    fireEvent.click(screen.getByRole('button', { name: /Stop Claude/ }));
    expect(stopSession).toHaveBeenCalledWith('B1');
    expect(screen.getByLabelText('Message to this session')).toHaveValue('and this');
    expect(await screen.findByText('Stopping…')).toBeInTheDocument();
  });

  it('no box Stop for a session open in a terminal (that would close the terminal), nor while a hand-over runs', () => {
    render(<ChatBox session={sess({ id: 'B2', status: 'running', pid: 7, kind: 'interactive' })} status={{ available: true }} models={models} send={vi.fn()} stop={vi.fn()} stopSession={vi.fn()} />);
    expect(screen.queryByRole('button', { name: /Stop Claude/ })).toBeNull();
  });
});

describe('ChatBox: a background hand-over cannot be stopped half-way', () => {
  it('while a message is handed to a background session there is no ■ Stop that would only pretend to stop it', async () => {
    const send = vi.fn().mockResolvedValue(new ReadableStream({ start() { /* the hand-over takes a while */ } }));
    render(<ChatBox session={sess({ id: 'HS', kind: 'bg', pid: 4 })} status={{ available: true, background: true }} models={models} send={send} stop={vi.fn()} />);
    fireEvent.change(screen.getByLabelText('Message to this session'), { target: { value: 'go' } });
    fireEvent.keyDown(screen.getByLabelText('Message to this session'), { key: 'Enter' });
    await vi.waitFor(() => expect(send).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: /■ Stop/ })).toBeNull();
    expect(screen.getByText(/Handing it to the background session/)).toBeInTheDocument();
  });
  it('a chat run (pictures, or no background sessions) keeps its ■ Stop', async () => {
    const send = vi.fn().mockResolvedValue(new ReadableStream({ start() {} }));
    render(<ChatBox session={sess({ id: 'HS2' })} status={{ available: true }} models={models} send={send} stop={vi.fn()} />);
    fireEvent.change(screen.getByLabelText('Message to this session'), { target: { value: 'go' } });
    fireEvent.keyDown(screen.getByLabelText('Message to this session'), { key: 'Enter' });
    expect(await screen.findByRole('button', { name: /■ Stop/ })).toBeInTheDocument();
  });
});

describe('ChatBox: /clear, /export, /fork are done by the dashboard (Claude Code runs them only in its terminal)', () => {
  const type = (t: string) => {
    fireEvent.change(screen.getByLabelText('Message to this session'), { target: { value: t } });
    fireEvent.click(screen.getByRole('button', { name: /Send/ }));
  };
  it('/clear opens New session in this folder with this chat\'s model and permissions; nothing is sent to Claude', () => {
    const send = vi.fn(), seen = vi.fn();
    window.addEventListener('av:new-session', seen);
    render(<ChatBox session={sess({ cwd: '/w/app', permissionMode: 'plan' })} status={{ available: true }} models={models} send={send} stop={vi.fn()} />);
    type('/clear');
    expect(send).not.toHaveBeenCalled();
    expect((seen.mock.calls[0]![0] as CustomEvent).detail).toMatchObject({ cwd: '/w/app', mode: 'plan', model: expect.any(String) });
    window.removeEventListener('av:new-session', seen);
  });
  it('/fork (/branch) opens Fork for this session; nothing is sent to Claude', () => {
    const send = vi.fn(), seen = vi.fn();
    window.addEventListener('av:fork-session', seen);
    render(<ChatBox session={sess({ id: 'abc-1', name: 'My chat', cwd: '/w/app', permissionMode: 'plan' })} status={{ available: true }} models={models} send={send} stop={vi.fn()} />);
    type('/branch');
    expect(send).not.toHaveBeenCalled();
    expect((seen.mock.calls[0]![0] as CustomEvent).detail).toMatchObject({ id: 'abc-1', name: 'My chat', cwd: '/w/app', permissionMode: 'plan' });
    window.removeEventListener('av:fork-session', seen);
  });
  it('/remote-control (/rc) opens Remote Control for this session; nothing is sent (its menu would wait in the terminal)', () => {
    const send = vi.fn(), seen = vi.fn();
    window.addEventListener('av:remote-control', seen);
    render(<ChatBox session={sess({ id: 'abc-1' })} status={{ available: true }} models={models} send={send} stop={vi.fn()} />);
    type('/remote-control');
    expect(send).not.toHaveBeenCalled();
    expect((seen.mock.calls[0]![0] as CustomEvent).detail).toEqual({ id: 'abc-1' });
    window.removeEventListener('av:remote-control', seen);
  });
  it('/export saves the conversation as a text file', async () => {
    const send = vi.fn();
    const conversation = vi.fn(async () => [{ id: 'e1', sessionId: 'S', agentId: 'main', ts: 1, kind: 'prompt', target: 'hi' }] as never);
    const urls: Blob[] = [];
    URL.createObjectURL = vi.fn((b: Blob) => { urls.push(b); return 'blob:x'; }) as never; URL.revokeObjectURL = vi.fn();
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    render(<ChatBox session={sess({ name: 'My chat' })} status={{ available: true }} models={models} send={send} stop={vi.fn()} conversation={conversation} />);
    type('/export');
    expect(await screen.findByText('Saved My chat.txt to your downloads.')).toBeInTheDocument();
    expect(send).not.toHaveBeenCalled();
    expect(click).toHaveBeenCalled();
    expect(await urls[0]!.text()).toContain('> hi');
    click.mockRestore();
  });
});

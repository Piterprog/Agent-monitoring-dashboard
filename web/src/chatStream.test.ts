import { describe, it, expect } from 'vitest';
import { chatReduce, initialChat, answerAsk } from './chatStream';

const run = (lines: object[]) => lines.reduce(chatReduce, initialChat());

describe('chatReduce', () => {
  it('streams text deltas, records tool calls compactly, finishes with cost', () => {
    const s = run([
      { type: 'system', subtype: 'init', model: 'claude-haiku-5-5', session_id: 'NEW' },
      { type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Hel' } } },
      { type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'lo' } } },
      { type: 'assistant', message: { content: [{ type: 'text', text: 'Hello' }, { type: 'tool_use', name: 'Bash', input: { command: 'ls -la' } }] } },
      { type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Done.' } } },
      { type: 'result', subtype: 'success', is_error: false, total_cost_usd: 0.0123, duration_ms: 4200 },
    ]);
    expect(s.model).toBe('claude-haiku-5-5');
    expect(s.sessionId).toBe('NEW');
    expect(s.parts).toEqual([{ kind: 'text', text: 'Hello' }, { kind: 'tool', text: 'Bash ls -la' }, { kind: 'text', text: 'Done.' }]);
    expect(s.done).toEqual({ ok: true, costUsd: 0.0123, ms: 4200 });
  });

  it('a denied tool and a bridge error are shown, not swallowed', () => {
    const s = run([
      { type: 'user', message: { content: [{ type: 'tool_result', is_error: true, content: 'Permission to use Edit has been denied.' }] } },
      { type: 'bridge_error', code: 1, stderr: 'No conversation found' },
    ]);
    expect(s.parts[0]).toMatchObject({ kind: 'denied' });
    expect(s.error).toMatch(/No conversation found/);
  });
  it('a permission question becomes an ask card that can be answered once', () => {
    let s = run([{ type: 'control_request', request_id: 'R1', request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'kubectl get pods' }, description: 'List pods' } }]);
    expect(s.parts).toEqual([{ kind: 'ask', text: 'Bash kubectl get pods', detail: 'List pods', requestId: 'R1', state: 'pending' }]);
    s = answerAsk(s, 'R1', true);
    expect(s.parts[0]).toMatchObject({ state: 'allowed' });
  });
  it('internal steps are hidden and a question replaces its own tool line (no duplicates)', () => {
    const s = run([
      { type: 'assistant', message: { content: [{ type: 'tool_use', name: 'ToolSearch', input: { query: 'select:x' } }] } },
      { type: 'assistant', message: { content: [{ type: 'tool_use', name: 'mcp__plugin_atlassian_atlassian__getJiraIssue', input: {} }] } },
      { type: 'control_request', request_id: 'R1', request: { subtype: 'can_use_tool', tool_name: 'mcp__plugin_atlassian_atlassian__getJiraIssue', input: {} } },
    ]);
    expect(s.parts.map(p => p.kind)).toEqual(['ask']);
  });
});

describe('Claude Code status in the stream (compacting)', () => {
  it('a compacting status shows until Claude Code clears it', () => {
    const on = run([{ type: 'system', subtype: 'status', status: 'compacting' }]);
    expect(on.status).toBe('compacting');
    expect(run([{ type: 'system', subtype: 'status', status: 'compacting' }, { type: 'system', subtype: 'status', status: null }]).status).toBeUndefined();
    expect(run([{ type: 'system', subtype: 'status', status: 'requesting' }]).status).toBeUndefined();
  });
});

describe('questions that are not about permissions', () => {
  it('a plan to approve (ExitPlanMode) keeps the plan text', () => {
    const s = run([{ type: 'control_request', request_id: 'P1', request: { subtype: 'can_use_tool', tool_name: 'ExitPlanMode', input: { plan: '## Plan\n1. Read\n2. Fix' } } }]);
    expect(s.parts[0]).toMatchObject({ kind: 'ask', requestId: 'P1', plan: '## Plan\n1. Read\n2. Fix', state: 'pending' });
  });
  it('Claude asking you (AskUserQuestion) keeps the questions and their options', () => {
    const questions = [{ question: 'Which color?', header: 'Color', multiSelect: false, options: [{ label: 'Red', description: 'warm' }, { label: 'Blue' }] }];
    const s = run([{ type: 'control_request', request_id: 'Q1', request: { subtype: 'can_use_tool', tool_name: 'AskUserQuestion', input: { questions } } }]);
    expect(s.parts[0]).toMatchObject({ kind: 'ask', requestId: 'Q1', questions });
  });
});

describe('chat errors say what to do', () => {
  const run = (...lines: object[]) => lines.reduce((s: ReturnType<typeof initialChat>, l) => chatReduce(s, l as never), initialChat());
  it("Claude's own error (a usage limit) is kept when the process then exits with code 1", () => {
    const s = run({ type: 'result', is_error: true, result: 'Claude usage limit reached. Your limit will reset at 4pm.' }, { type: 'bridge_error', code: 1, stderr: 'Error: exited' });
    expect(s.error).toMatch(/usage limit reached/);
  });
  it('known failures get the fix next to them', () => {
    expect(run({ type: 'bridge_error', code: 1, stderr: 'Invalid API key · Please run /login' }).error).toMatch(/run `claude` in a terminal and \/login/);
    expect(run({ type: 'bridge_error', code: 1, stderr: "error: unknown option '--thinking-display'" }).error).toMatch(/update Claude Code/i);
    expect(run({ type: 'bridge_error', code: -2, stderr: 'spawn claude ENOENT' }).error).toMatch(/could not find Claude Code/);
    expect(run({ type: 'bridge_error', message: 'Stopped: a question waited 4 h unanswered. Send the message again to continue.' }).error).toBe('Stopped: a question waited 4 h unanswered. Send the message again to continue.');
    expect(run({ type: 'bridge_error', code: null, signal: 'SIGKILL', stderr: '' }).error).toMatch(/Claude stopped unexpectedly \(SIGKILL\)/);
  });
});

describe('a message handed to Claude Code as a background session (bridge_bg)', () => {
  it('the turn is done at once and says where Claude works on it', () => {
    const s = chatReduce(initialChat(), { type: 'bridge_bg', sessionId: '11111111-2222-3333-4444-555555555555', copy: false });
    expect(s.done).toEqual({ ok: true });
    expect(s.background).toEqual({ short: '11111111', copy: false });
    expect(s.sessionId).toBe('11111111-2222-3333-4444-555555555555');
  });
});

describe('chatReduce: an answer recorded by the helper', () => {
  it('a replayed question that was already answered (reconnect, another tab) reads as answered, not pending again', () => {
    const ask = { type: 'control_request', request_id: 'R1', request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'ls' } } };
    let s = chatReduce(initialChat(), ask);
    s = chatReduce(s, { type: 'bridge_answered', request_id: 'R1', allow: false });
    expect(s.parts.find(p => p.kind === 'ask')).toMatchObject({ requestId: 'R1', state: 'denied' });
    s = chatReduce(chatReduce(initialChat(), ask), { type: 'bridge_answered', request_id: 'R1', allow: true });
    expect(s.parts.find(p => p.kind === 'ask')).toMatchObject({ state: 'allowed' });
  });
});

import { describe, it, expect } from 'vitest';
import { parseLine } from '../src/ingest/transcript.js';

const ctx = { sessionId: 'S1', agentId: 'main' };
const ts = '2026-11-30T06:00:00.000Z';
const asst = (content: unknown[], extra: Record<string, unknown> = {}, usage: Record<string, unknown> = { input_tokens: 1, output_tokens: 2, cache_read_input_tokens: 3, cache_creation_input_tokens: 4 }) =>
  JSON.stringify({ type: 'assistant', uuid: 'u1', timestamp: ts, requestId: 'req1', gitBranch: 'main', cwd: '/w/p_x', message: { id: 'msg1', model: 'claude-opus-5-5', content, usage }, ...extra });

describe('parseLine', () => {
  it('a long Bash command is kept whole for the journal (up to 4000 characters), secrets still redacted', () => {
    const cmd = 'cd /repo && ' + 'echo step && '.repeat(60) + 'git commit -qm "fix(web): pinned Details is roomier"';
    const r = parseLine(asst([{ type: 'tool_use', id: 'tu9', name: 'Bash', input: { command: cmd } }]), ctx);
    expect(r.events[0].target).toBe(cmd);
    const huge = parseLine(asst([{ type: 'tool_use', id: 'tu8', name: 'Bash', input: { command: 'x'.repeat(9000) } }]), ctx);
    expect(huge.events[0].target!.length).toBeLessThanOrEqual(4001);
  });
  it('Bash tool_use becomes a redacted tool_call event', () => {
    const r = parseLine(asst([{ type: 'tool_use', id: 'tu1', name: 'Bash', input: { command: 'curl -H "Authorization: Bearer SECRET" x' } }]), ctx);
    expect(r.events).toHaveLength(1);
    expect(r.events[0]).toMatchObject({ id: 'u1:0', kind: 'tool_call', tool: 'Bash', sessionId: 'S1', agentId: 'main', callId: 'tu1' });
    expect(r.events[0].target).not.toContain('SECRET');
    expect(r.ts).toBe(Date.parse(ts));
    expect(r.branch).toBe('main');
    expect(r.cwd).toBe('/w/p_x');
  });

  it('Agent tool_use becomes agent_spawn and records the tool_use id', () => {
    const r = parseLine(asst([{ type: 'tool_use', id: 'toolu_9', name: 'Agent', input: { description: 'Research dashboards', prompt: 'long…' } }]), ctx);
    expect(r.events[0]).toMatchObject({ kind: 'agent_spawn', tool: 'Agent', target: 'Research dashboards' });
    expect(r.toolUseIds).toEqual(['toolu_9']);
  });

  it('targets per tool', () => {
    const r = parseLine(asst([
      { type: 'tool_use', id: 'a', name: 'WebFetch', input: { url: 'https://h.com/p?token=1' } },
      { type: 'tool_use', id: 'b', name: 'Read', input: { file_path: '/x/y.ts' } },
      { type: 'tool_use', id: 'c', name: 'Grep', input: { pattern: 'foo' } },
      { type: 'tool_use', id: 'd', name: 'WebSearch', input: { query: 'q' } },
    ]), ctx);
    expect(r.events.map(e => e.target)).toEqual(['https://h.com/p', '/x/y.ts', 'foo', 'q']);
  });

  it('usage keyed by message id + request id, with 5m/1h cache split', () => {
    const line = asst([{ type: 'text', text: 'hi' }], {}, { input_tokens: 1, output_tokens: 2, cache_read_input_tokens: 3, cache_creation_input_tokens: 10, cache_creation: { ephemeral_5m_input_tokens: 4, ephemeral_1h_input_tokens: 6 }, speed: 'fast', service_tier: 'standard' });
    const a = parseLine(line, ctx), b = parseLine(line, ctx);
    expect(a.usage).toMatchObject({ key: 'msg1:req1', model: 'claude-opus-5-5', input: 1, output: 2, cacheRead: 3, cacheWrite: 4, cacheWrite1h: 6, speed: 'fast', serviceTier: 'standard' });
    expect(a.usage!.key).toBe(b.usage!.key);
  });

  it('without cache_creation breakdown all writes count as 5-minute', () => {
    expect(parseLine(asst([]), ctx).usage).toMatchObject({ cacheWrite: 4, cacheWrite1h: 0 });
  });

  it('<synthetic> model has no usage', () => {
    const line = JSON.stringify({ type: 'assistant', uuid: 'u', timestamp: ts, message: { id: 'm', model: '<synthetic>', content: [], usage: { input_tokens: 1 } } });
    expect(parseLine(line, ctx).usage).toBeUndefined();
  });

  it('garbage and unknown types are ignored', () => {
    expect(parseLine('{not json', ctx)).toEqual({ events: [], toolUseIds: [], invalid: true });
    expect(parseLine(JSON.stringify({ type: 'api-request-blob', timestamp: ts }), ctx).events).toEqual([]);
  });

  it('user prompt in main becomes a prompt event capped at 200 chars', () => {
    const line = JSON.stringify({ type: 'user', uuid: 'p1', timestamp: ts, message: { role: 'user', content: 'x'.repeat(500) } });
    const r = parseLine(line, ctx);
    expect(r.events[0]).toMatchObject({ kind: 'prompt', id: 'p1' });
    expect(r.events[0].target!.length).toBeLessThanOrEqual(201);
  });

  it('a long prompt keeps its whole text (up to 8000, redacted, line breaks kept) for the journal chat; a short one needs none', () => {
    const text = 'Please deploy.\n\ncurl -H "Authorization: Bearer SECRET" x\n' + 'y'.repeat(9000);
    const r = parseLine(JSON.stringify({ type: 'user', uuid: 'p2', timestamp: ts, message: { role: 'user', content: text } }), ctx);
    const full = r.events[0].snippet!;
    expect(full.startsWith('Please deploy.\n\ncurl')).toBe(true);
    expect(full).not.toContain('SECRET');
    expect(full.length).toBeLessThanOrEqual(8001);
    const short = parseLine(JSON.stringify({ type: 'user', uuid: 'p3', timestamp: ts, message: { role: 'user', content: 'hi there' } }), ctx);
    expect(short.events[0].snippet).toBeUndefined();
  });

  it('user prompt inside a sub-agent is not a prompt event', () => {
    const line = JSON.stringify({ type: 'user', uuid: 'p1', timestamp: ts, message: { role: 'user', content: 'do the task' } });
    expect(parseLine(line, { sessionId: 'S1', agentId: 'A1' }).events).toEqual([]);
  });

  it('meta user lines and tool_result-only user lines are not prompts', () => {
    expect(parseLine(JSON.stringify({ type: 'user', uuid: 'm', isMeta: true, timestamp: ts, message: { content: 'x' } }), ctx).events).toEqual([]);
    const tr = JSON.stringify({ type: 'user', uuid: 't', timestamp: ts, message: { content: [{ type: 'tool_result', tool_use_id: 'tu1', content: 'ok' }] } });
    expect(parseLine(tr, ctx).events.filter(e => e.kind === 'prompt')).toEqual([]);
  });

  it('a compaction summary is not a prompt (and not a sub-agent task)', () => {
    const line = JSON.stringify({ type: 'user', uuid: 'c', timestamp: ts, isCompactSummary: true, isVisibleInTranscriptOnly: true,
      message: { role: 'user', content: 'This session is being continued from a previous conversation that ran out of context. Summary…' } });
    const r = parseLine(line, ctx);
    expect(r.events).toEqual([]);
    expect(r.userText).toBeUndefined();
  });

  it('a finished turn becomes a turn event with its duration; a recap ("while you were away") keeps its text, redacted', () => {
    const turn = parseLine(JSON.stringify({ type: 'system', subtype: 'turn_duration', uuid: 'td1', timestamp: ts, durationMs: 452574, messageCount: 326 }), ctx);
    expect(turn.events).toEqual([{ id: 'td1:turn', ts: Date.parse(ts), sessionId: 'S1', agentId: 'main', kind: 'turn', durationMs: 452574 }]);
    const recap = parseLine(JSON.stringify({ type: 'system', subtype: 'away_summary', uuid: 'as1', timestamp: ts, content: 'Goal: ship the dashboard. Next: reload the tab. token=sk-ant-abcdefghijk12345 (turn off recaps in /config)' }), ctx);
    expect(recap.events[0]).toMatchObject({ id: 'as1:recap', kind: 'recap' });
    expect(recap.events[0].snippet).toContain('Goal: ship the dashboard. Next: reload the tab.');
    expect(recap.events[0].snippet).not.toContain('sk-ant');
    expect(recap.events[0].snippet).not.toContain('/config'); // Claude Code's own footer
  });

  it("what a slash command printed (Claude Code ran it itself) is kept for the chat: tags and colors stripped, secrets redacted", () => {
    const sys = (content: string, o: Record<string, unknown> = {}) => JSON.stringify({ type: 'system', subtype: 'local_command', uuid: 'o1', timestamp: ts, content, level: 'info', ...o });
    const r = parseLine(sys('<local-command-stdout>## Context Usage\n\n**Tokens:** 17.9k\u001b[1m bold\u001b[22m key sk-ant-api03-abcdefghijklmnopqrstuvwxyz</local-command-stdout>'), ctx);
    expect(r.events).toEqual([{ id: 'o1:out', ts: Date.parse(ts), sessionId: 'S1', agentId: 'main', kind: 'command_output', snippet: expect.stringMatching(/^## Context Usage\n\n\*\*Tokens:\*\* 17\.9k bold key /) }]);
    expect(r.events[0].snippet).not.toContain('sk-ant-api03-abc');
    // older Claude Code wrote it as a user line; an error goes too; empty output and a sub-agent's line do not
    const user = (content: string) => JSON.stringify({ type: 'user', uuid: 'u1', timestamp: ts, message: { role: 'user', content } });
    expect(parseLine(user('<local-command-stdout>Done</local-command-stdout>'), ctx).events).toEqual([expect.objectContaining({ kind: 'command_output', snippet: 'Done' })]);
    expect(parseLine(sys('<local-command-stderr>Unknown command</local-command-stderr>'), ctx).events[0]).toMatchObject({ snippet: 'Unknown command' });
    expect(parseLine(sys('<local-command-stdout></local-command-stdout>'), ctx).events).toEqual([]);
    expect(parseLine(sys('<local-command-stdout>x</local-command-stdout>'), { sessionId: 'S1', agentId: 'a1' }).events).toEqual([]);
  });

  it('an API error Claude Code shows as its reply (isApiErrorMessage) is marked, so it never reads as an answer', () => {
    const line = JSON.stringify({ type: 'assistant', uuid: 'e1', timestamp: ts, isApiErrorMessage: true, error: 'authentication_failed', message: { model: '<synthetic>', role: 'assistant', content: [{ type: 'text', text: 'Login expired · Please run /login' }] } });
    expect(parseLine(line, ctx).events).toEqual([expect.objectContaining({ id: 'e1:t0', kind: 'narration', tool: 'ApiError', snippet: 'Login expired · Please run /login' })]);
    const ok = JSON.stringify({ type: 'assistant', uuid: 'e2', timestamp: ts, message: { role: 'assistant', content: [{ type: 'text', text: 'Done.' }] } });
    expect(parseLine(ok, ctx).events[0].tool).toBeUndefined();
  });

  it('a slash command you typed becomes a command event with its name only (never its arguments); still no prompt', () => {
    const line = (content: string, o: Record<string, unknown> = {}) => JSON.stringify({ type: 'user', uuid: 'c1', timestamp: ts, message: { role: 'user', content }, ...o });
    const r = parseLine(line('<command-name>/clear</command-name>\n<command-message>clear</command-message>\n<command-args></command-args>'), ctx);
    expect(r.events).toEqual([{ id: 'c1:cmd', ts: Date.parse(ts), sessionId: 'S1', agentId: 'main', kind: 'command', target: '/clear' }]);
    const withArgs = parseLine(line('<command-name>/compact</command-name><command-args>keep the token sk-ant-secret123</command-args>'), ctx);
    expect(withArgs.events).toEqual([expect.objectContaining({ kind: 'command', target: '/compact' })]);
    expect(JSON.stringify(withArgs.events)).not.toContain('secret');
    expect(parseLine(line('<command-name>/plugin:skill-x</command-name>'), ctx).events[0]).toMatchObject({ target: '/plugin:skill-x' });
    // a sub-agent's line, a name that is not a command, command output: nothing
    expect(parseLine(line('<command-name>/clear</command-name>'), { sessionId: 'S1', agentId: 'a1' }).events).toEqual([]);
    expect(parseLine(line('<command-name>rm -rf /</command-name>'), ctx).events).toEqual([]);
  });

  it('a compact_boundary line becomes a compact event with trigger and token counts (nothing else of its metadata)', () => {
    const line = JSON.stringify({ type: 'system', subtype: 'compact_boundary', uuid: 'cb1', timestamp: ts, content: 'Conversation compacted', level: 'info', isSidechain: false,
      compactMetadata: { trigger: 'auto', preTokens: 969189, postTokens: 49098, durationMs: 72557, preCompactOrganizations: ['org-secret'], preCompactDiscoveredTools: ['mcp__x__y'] } });
    const r = parseLine(line, ctx);
    expect(r.events).toEqual([{ id: 'cb1:compact', ts: Date.parse(ts), sessionId: 'S1', agentId: 'main', kind: 'compact', tool: 'Compact', target: 'auto', snippet: 'auto · 969.2k → 49.1k tokens' }]);
    expect(JSON.stringify(r)).not.toContain('org-secret');
    const manual = parseLine(JSON.stringify({ type: 'system', subtype: 'compact_boundary', uuid: 'cb2', timestamp: ts, compactMetadata: { trigger: 'manual' } }), ctx);
    expect(manual.events[0]).toMatchObject({ kind: 'compact', target: 'manual', snippet: 'manual' });
    const bare = parseLine(JSON.stringify({ type: 'system', subtype: 'compact_boundary', uuid: 'cb3', timestamp: ts }), ctx);
    expect(bare.events[0]).toMatchObject({ kind: 'compact' });
    expect(bare.events[0].target).toBeUndefined();
    // not a real exchange
    expect(manual.usage).toBeUndefined();
  });

  it('a dragged-in screenshot path is shortened to its file name, so the question itself fits in the prompt', () => {
    const text = "'/var/folders/pd/nv7pz_g96mx3frnfsdwgf7pc0000gn/T/TemporaryItems/NSIRD_screencaptureui_DV1zI4/Screenshot 2026-11-30 at 13.16.26.png' why are the tiles different sizes";
    const line = JSON.stringify({ type: 'user', uuid: 'q', timestamp: ts, message: { role: 'user', content: text } });
    expect(parseLine(line, ctx).events[0].target).toBe('[Screenshot 2026-11-30 at 13.16.26.png] why are the tiles different sizes');
    const two = JSON.stringify({ type: 'user', uuid: 'q2', timestamp: ts, message: { role: 'user', content: '/var/folders/x/T/a.png /var/folders/x/T/b.png compare' } });
    expect(parseLine(two, ctx).events[0].target).toBe('[a.png] [b.png] compare');
  });

  it('Claude Code interrupt markers are not prompts', () => {
    for (const t of ['[Request interrupted by user]', '[Request interrupted by user for tool use]']) {
      const line = JSON.stringify({ type: 'user', uuid: 'i', timestamp: ts, message: { role: 'user', content: [{ type: 'text', text: t }] } });
      expect(parseLine(line, ctx).events).toEqual([]);
    }
  });

  it('a Write that creates a file counts its lines as added', () => {
    const line = JSON.stringify({ type: 'user', uuid: 'w', timestamp: ts, message: { content: [{ type: 'tool_result', tool_use_id: 'tw', content: 'File created' }] },
      toolUseResult: { type: 'create', filePath: '/w/a.txt', content: 'one\ntwo\nthree\n', structuredPatch: [] } });
    expect(parseLine(line, ctx).events[0]).toMatchObject({ kind: 'tool_result', added: 3, removed: 0 });
  });

  it('ai-title yields a title', () => {
    expect(parseLine(JSON.stringify({ type: 'ai-title', aiTitle: 'Fix nginx', timestamp: ts }), ctx).title).toBe('Fix nginx');
  });

  it('entrypoint maps to a source', () => {
    expect(parseLine(asst([], { entrypoint: 'cli' }), ctx).source).toBe('cli');
    expect(parseLine(asst([], { entrypoint: 'sdk-cli' }), ctx).source).toBe('sdk');
    expect(parseLine(asst([], { entrypoint: 'claude-desktop' }), ctx).source).toBe('desktop');
  });

  it('custom-title / agent-name are the user\'s own session name', () => {
    expect(parseLine(JSON.stringify({ type: 'custom-title', customTitle: 'check service with-out pods', timestamp: ts }), ctx).customTitle).toBe('check service with-out pods');
    expect(parseLine(JSON.stringify({ type: 'agent-name', agentName: 'renamed', timestamp: ts }), ctx).customTitle).toBe('renamed');
  });
  it('permission-mode lines report the mode the session runs in', () => {
    expect(parseLine(JSON.stringify({ type: 'permission-mode', permissionMode: 'auto', sessionId: 'S1' }), ctx).permissionMode).toBe('auto');
    expect(parseLine(JSON.stringify({ type: 'permission-mode', permissionMode: 'rm -rf' }), ctx).permissionMode).toBeUndefined();
  });
  it('lines carried over from another session reveal which session this one continues', () => {
    expect(parseLine(asst([], { requestSessionId: 'OLD-ID' }), ctx).continuesFrom).toBe('OLD-ID');
    expect(parseLine(asst([], { requestSessionId: 'S1' }), ctx).continuesFrom).toBeUndefined();
  });
  it('narration keeps the whole answer with its line breaks (long answers are not cut to a teaser)', () => {
    const text = 'Line one\n\n| a | b |\n|---|---|\n| 1 | 2 |\n' + 'x'.repeat(3000);
    const r = parseLine(asst([{ type: 'text', text }]), ctx);
    const n = r.events.find(e => e.kind === 'narration')!;
    expect(n.snippet).toContain('| a | b |\n|---|---|');
    expect(n.snippet!.length).toBeGreaterThan(3000);
  });
});

describe('agentStops', () => {
  it('reads background agents stopped (killed / failed) from a task notification, in any line shape', async () => {
    const { agentStops } = await import('../src/ingest/transcript.js');
    const q = JSON.stringify({ type: 'queue-operation', timestamp: '2026-12-01T07:44:00.000Z', content: '<task-notification>\n<task-id>abad0e0587b0d59ce</task-id>\n<tool-use-id>toolu_1</tool-use-id>\n<output-file>/tmp/x.output</output-file>\n<status>killed</status>\n<summary>Agent "A" was stopped</summary>\n</task-notification>' });
    expect(agentStops(q)).toEqual([{ id: 'abad0e0587b0d59ce', ts: Date.parse('2026-12-01T07:44:00.000Z') }]);
    const f = JSON.stringify({ type: 'user', timestamp: '2026-12-01T07:45:00.000Z', message: { content: '<task-notification><task-id>b1</task-id><status>failed</status></task-notification>' } });
    expect(agentStops(f)).toEqual([{ id: 'b1', ts: Date.parse('2026-12-01T07:45:00.000Z') }]);
    // completed ones are read from the agent's own meta file; anything else is no stop
    expect(agentStops(JSON.stringify({ type: 'user', timestamp: 'x', message: { content: '<task-notification><task-id>c1</task-id><status>completed</status></task-notification>' } }))).toEqual([]);
    expect(agentStops('{"type":"assistant"}')).toEqual([]);
  });
});

describe('pasted text in a prompt', () => {
  it('the <pasted_content> wrapper Claude Code adds is not shown — the pasted text is, marked as pasted', async () => {
    const { cleanPrompt } = await import('../src/ingest/transcript.js');
    expect(cleanPrompt('<pasted_content id="8060">\n AlexK ~ 11:33\n❯ ! sh install.sh\n</pasted_content id="8060">')).toBe('[pasted] AlexK ~ 11:33 ❯ ! sh install.sh');
    expect(cleanPrompt('see this <pasted_content id="1">log line</pasted_content id="1"> please')).toBe('see this [pasted] log line please');
    expect(cleanPrompt('plain')).toBe('plain');
  });
});

// scheduled agents: CronCreate / CronDelete / ScheduleWakeup (/loop) and each scheduled run
describe('parseLine: schedules', () => {
  const user = (content: unknown[], extra: Record<string, unknown> = {}) => JSON.stringify({ type: 'user', uuid: 'u2', timestamp: ts, message: { role: 'user', content }, ...extra });
  const sched = (r: { events: { kind: string }[] }) => r.events.filter(e => e.kind === 'schedule' || e.kind === 'schedule_fire');

  it('CronCreate: the call keeps the cron, whether it repeats, and the prompt (redacted); the result adds its id, words and first run', () => {
    const call = parseLine(asst([{ type: 'tool_use', id: 'tc1', name: 'CronCreate', input: { cron: '*/5 * * * *', recurring: true, prompt: 'check the collectors, token=sk-ant-api03-SECRETSECRETSECRET' } }]), ctx);
    expect(sched(call)).toEqual([expect.objectContaining({ kind: 'schedule', callId: 'tc1', sched: { via: 'cron', cron: '*/5 * * * *', recurring: true } })]);
    expect((sched(call)[0] as { snippet: string }).snippet).toMatch(/^check the collectors/);
    expect((sched(call)[0] as { snippet: string }).snippet).not.toContain('SECRETSECRET');
    const res = parseLine(user([{ type: 'tool_result', tool_use_id: 'tc1', content: 'Scheduled recurring job 68df0ab0 (Every 5 minutes).' }],
      { toolUseResult: { id: '68df0ab0', humanSchedule: 'Every 5 minutes', recurring: true, durable: false, nextFireAt: 1796282360697, maxAgeMs: 2592000000 } }), ctx);
    expect(sched(res)).toEqual([expect.objectContaining({ kind: 'schedule', callId: 'tc1', sched: { via: 'cron', id: '68df0ab0', human: 'Every 5 minutes', recurring: true, durable: false, nextAt: 1796282360697, maxAgeMs: 2592000000 } })]);
  });

  it('CronDelete stops that job; ScheduleWakeup arms (or stops) the /loop', () => {
    expect(sched(parseLine(asst([{ type: 'tool_use', id: 'td', name: 'CronDelete', input: { id: '68df0ab0' } }]), ctx))[0]).toMatchObject({ sched: { via: 'cron', id: '68df0ab0', stop: true } });
    const arm = parseLine(asst([{ type: 'tool_use', id: 'tw', name: 'ScheduleWakeup', input: { delaySeconds: 1800, reason: 'waiting for the deploy', prompt: '/loop watch RS-1' } }]), ctx);
    expect(sched(arm)[0]).toMatchObject({ kind: 'schedule', callId: 'tw', snippet: '/loop watch RS-1', sched: { via: 'loop', id: 'loop', delaySec: 1800, reason: 'waiting for the deploy' } });
    const armed = parseLine(user([{ type: 'tool_result', tool_use_id: 'tw', content: 'ok' }], { toolUseResult: { scheduledFor: 1796200000000, clampedDelaySeconds: 1800, wasClamped: false } }), ctx);
    expect(sched(armed)[0]).toMatchObject({ sched: { via: 'loop', id: 'loop', nextAt: 1796200000000 } });
    expect(sched(parseLine(asst([{ type: 'tool_use', id: 'ts', name: 'ScheduleWakeup', input: { stop: true } }]), ctx))[0]).toMatchObject({ sched: { via: 'loop', id: 'loop', stop: true } });
  });

  it('a scheduled run (and a /loop wake-up) is a schedule_fire, not a prompt', () => {
    const fire = parseLine(user([{ type: 'text', text: 'Check the repo for anything new' }], { isMeta: true, scheduledTaskId: 'b7ec5407', scheduledFireId: 'f1', turnOrigin: 'scheduled', wakeupSource: 'schedule_wakeup' }), ctx);
    expect(fire.events).toEqual([expect.objectContaining({ kind: 'schedule_fire', sched: { via: 'cron', id: 'b7ec5407' }, snippet: 'Check the repo for anything new' })]);
    const wake = parseLine(user([{ type: 'text', text: '<command-message>loop</command-message>\n<command-name>/loop</command-name>\n<command-args>watch RS-1</command-args>' }], { scheduledTaskId: '7e66fc65', turnOrigin: 'scheduled', wakeupSource: 'loop_wakeup' }), ctx);
    expect(wake.events).toEqual([expect.objectContaining({ kind: 'schedule_fire', sched: { via: 'loop', id: 'loop' }, snippet: '/loop watch RS-1' })]);
  });
});

// the chat shows what Claude thought and what each step printed, as Claude Code's terminal does
describe('parseLine: thinking and step output', () => {
  const user = (content: unknown[], extra: Record<string, unknown> = {}) => JSON.stringify({ type: 'user', uuid: 'u3', timestamp: ts, message: { role: 'user', content }, ...extra });

  it('a thinking block is a thinking event with its text (redacted, capped); empty or hidden thinking is skipped', () => {
    const r = parseLine(asst([
      { type: 'thinking', thinking: '  Let me check the config.\nThe key is sk-ant-api03-SECRETSECRETSECRET.  ', signature: 'sig' },
      { type: 'thinking', thinking: '   ' },
      { type: 'redacted_thinking', data: 'opaque' },
      { type: 'text', text: 'Done.' },
    ]), ctx);
    const k = r.events.filter(e => e.kind === 'thinking');
    expect(k).toHaveLength(1);
    expect(k[0]).toMatchObject({ id: 'u1:k0', kind: 'thinking', sessionId: 'S1', agentId: 'main' });
    expect(k[0].snippet).toMatch(/^Let me check the config\.\nThe key is \[REDACTED\]\.$/);
    const long = parseLine(asst([{ type: 'thinking', thinking: 'y'.repeat(9000) }]), ctx).events[0];
    expect(long.snippet!.length).toBeLessThanOrEqual(4001);
  });

  it('a step that worked keeps the first lines of what it printed (redacted)', () => {
    const out = ['line 1', 'TOKEN=abc123secret', 'line 3', 'line 4', 'line 5', 'line 6', 'line 7', 'line 8'].join('\n');
    const e = parseLine(user([{ type: 'tool_result', tool_use_id: 't1', content: out }]), ctx).events[0];
    expect(e).toMatchObject({ kind: 'tool_result', ok: true });
    expect(e.output).toBe('line 1\nTOKEN=[REDACTED]\nline 3\nline 4\nline 5\nline 6\n… +2 lines');
    expect(e.snippet).toBeUndefined(); // snippet stays the error text of a failed step
  });

  it('a secret that crosses the 160-character cut is masked whole, never a fragment of it', () => {
    const tok = 'a1b2c3d4'.repeat(8); // 64 hex-ish characters, opaque
    const line = 'x'.repeat(125) + ' ' + tok;
    const e = parseLine(user([{ type: 'tool_result', tool_use_id: 't9', content: line }]), ctx).events[0];
    expect(e.output).not.toContain(tok.slice(0, 20));
  });

  it('a Read keeps how many lines it read, not the file', () => {
    const e = parseLine(user([{ type: 'tool_result', tool_use_id: 't2', content: '     1\tsecret file body' }], { toolUseResult: { type: 'text', file: { filePath: '/w/a.ts', content: 'secret file body', numLines: 120, startLine: 1, totalLines: 120 } } }), ctx).events[0];
    expect(e.output).toBe('Read 120 lines');
  });

  it('pull requests a command made or touched: Claude Code’s own gitOperation record, and PR links the command printed', () => {
    const made = parseLine(user([{ type: 'tool_result', tool_use_id: 'p1', content: 'remote: \nhttps://github.com/acme/app/pull/89\nhint: …' }],
      { toolUseResult: { stdout: 'remote: \nhttps://github.com/acme/app/pull/89\nhint: …', gitOperation: { pr: { number: 89, url: 'https://github.com/acme/app/pull/89', action: 'created' } } } }), ctx).events[0];
    expect(made.prs).toEqual([{ url: 'https://github.com/acme/app/pull/89', number: 89, action: 'created' }]);
    // merged by number only (Claude Code writes no url then); a list of PRs printed by gh / glab
    const merged = parseLine(user([{ type: 'tool_result', tool_use_id: 'p2', content: 'ok' }], { toolUseResult: { stdout: '', gitOperation: { pr: { number: 89, action: 'merged' } } } }), ctx).events[0];
    expect(merged.prs).toEqual([{ number: 89, action: 'merged' }]);
    // a link printed on a line of its own (gh pr create, glab mr create) counts; one inside other text (grep, cat of a file) does not
    const listed = parseLine(user([{ type: 'tool_result', tool_use_id: 'p3', content: 'x' }], { toolUseResult: { stdout: 'Creating pull request\n  https://github.com/a/b/pull/7  \nhttps://gitlab.example.com/g/sub/p/-/merge_requests/3\nhttps://github.com/a/b/issues/2\ntest.ts:12: snippet: \'https://github.com/acme/app/pull/42\'' } }), ctx).events[0];
    expect(listed.prs).toEqual([{ url: 'https://github.com/a/b/pull/7' }, { url: 'https://gitlab.example.com/g/sub/p/-/merge_requests/3' }]);
    // odd values are left out; a file read never counts (only a command's own output)
    const odd = parseLine(user([{ type: 'tool_result', tool_use_id: 'p4', content: 'x' }], { toolUseResult: { gitOperation: { pr: { number: -1, url: 'javascript:alert(1)', action: 'deleted' } } } }), ctx).events[0];
    expect(odd.prs).toBeUndefined();
    const read = parseLine(user([{ type: 'tool_result', tool_use_id: 'p5', content: 'https://github.com/a/b/pull/1' }], { toolUseResult: { type: 'text', file: { filePath: '/w/CHANGELOG.md', content: 'https://github.com/a/b/pull/1', numLines: 1 } } }), ctx).events[0];
    expect(read.prs).toBeUndefined();
  });

  it('an edit has no output (its +/- line counts say it); an empty result has none either', () => {
    const ed = parseLine(user([{ type: 'tool_result', tool_use_id: 't3', content: 'The file was updated' }], { toolUseResult: { structuredPatch: [{ lines: ['+a', '-b'] }] } }), ctx).events[0];
    expect(ed.output).toBeUndefined();
    expect(parseLine(user([{ type: 'tool_result', tool_use_id: 't4', content: '' }]), ctx).events[0].output).toBeUndefined();
  });
});

describe('parseLine: a prompt with pictures', () => {
  const img = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'iVBORw0KGgo=' } };
  const user = (content: unknown[]) => JSON.stringify({ type: 'user', uuid: 'u9', timestamp: ts, message: { role: 'user', content } });
  it('says how many pictures came with it (never their data)', () => {
    expect(parseLine(user([img, { type: 'text', text: 'what is wrong here?' }]), ctx).events[0].target).toBe('[Image] what is wrong here?');
    expect(parseLine(user([img, img, { type: 'text', text: 'compare' }]), ctx).events[0].target).toBe('[Image ×2] compare');
    // Claude Code's own paste already names it in the text
    expect(parseLine(user([img, { type: 'text', text: '[Image #1] look' }]), ctx).events[0].target).toBe('[Image #1] look');
  });
});

describe('plans and task lists, for the chat side panel', () => {
  it('TodoWrite keeps the list as lines ([ ] pending, [>] in progress, [x] done), redacted; the target counts done', () => {
    const r = parseLine(asst([{ type: 'tool_use', id: 'tw1', name: 'TodoWrite', input: { todos: [
      { content: 'Write tests', status: 'completed', activeForm: 'Writing tests' },
      { content: 'Call api with token sk-ant-api03-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', status: 'in_progress' },
      { content: 'Ship it', status: 'pending' },
    ] } }]), ctx);
    const e = r.events[0];
    expect(e.target).toBe('1/3 done');
    expect(e.snippet!.split('\n')[0]).toBe('[x] Write tests');
    expect(e.snippet!.split('\n')[1]).toMatch(/^\[>\] Call api with token /);
    expect(e.snippet).not.toContain('AAAAAAAAAAAAAAAA');
    expect(e.snippet!.split('\n')[2]).toBe('[ ] Ship it');
  });
  it('an emptied TodoWrite list is kept as empty (it replaces the old list)', () => {
    const r = parseLine(asst([{ type: 'tool_use', id: 'tw0', name: 'TodoWrite', input: { todos: [] } }]), ctx);
    expect(r.events[0]).toMatchObject({ target: '0/0 done', snippet: '' });
  });
  it('TaskUpdate keeps a short task id', () => {
    const r = parseLine(asst([{ type: 'tool_use', id: 'tu3', name: 'TaskUpdate', input: { taskId: 'x'.repeat(500), status: 'completed' } }]), ctx);
    expect(r.events[0].target!.length).toBeLessThanOrEqual(41);
  });
  it('TaskUpdate keeps the new status next to the task id', () => {
    const r = parseLine(asst([{ type: 'tool_use', id: 'tu2', name: 'TaskUpdate', input: { taskId: '3', status: 'completed' } }]), ctx);
    expect(r.events[0]).toMatchObject({ target: '3', snippet: 'completed' });
  });
  it('ExitPlanMode keeps the plan text (redacted, capped at 8000)', () => {
    const r = parseLine(asst([{ type: 'tool_use', id: 'pm1', name: 'ExitPlanMode', input: { plan: '# Plan\n\n1. Add panel\n2. Test' } }]), ctx);
    expect(r.events[0]).toMatchObject({ target: 'Plan', snippet: '# Plan\n\n1. Add panel\n2. Test' });
    const big = parseLine(asst([{ type: 'tool_use', id: 'pm2', name: 'ExitPlanMode', input: { plan: 'p'.repeat(20000) } }]), ctx);
    expect(big.events[0].snippet!.length).toBeLessThanOrEqual(8001);
  });
});

describe('targetOf: Workflow and newer tools', () => {
  it('a Workflow call shows the workflow\'s name, never the script or its path', async () => {
    const { targetOf } = await import('../src/ingest/transcript.js');
    expect(targetOf('Workflow', { script: "export const meta = {\n  name: 'audit-all',\n  description: 'x',\n}\nconst SECRET = 1" })).toBe('audit-all');
    expect(targetOf('Workflow', { scriptPath: '/Users/me/.claude/projects/-x/abc/workflows/scripts/fix-all-wf_eff3d085-b4f.js' })).toBe('fix-all');
    expect(targetOf('Workflow', { name: 'review-changes', args: { a: 1 } })).toBe('review-changes');
    expect(targetOf('SomeNewTool', { path: '/Users/me/x', description: 'Do the thing' })).toBe('Do the thing');
  });
});

describe('a message typed while Claude works (queued, then delivered mid-turn)', () => {
  // Claude Code writes it as an attachment line, not as a user line
  const queued = (prompt: string, over: Record<string, unknown> = {}, line: Record<string, unknown> = {}) => JSON.stringify({
    type: 'attachment', uuid: 'q1', timestamp: '2026-12-08T22:11:07.000Z', sessionId: 'S1',
    attachment: { type: 'queued_command', prompt, commandMode: 'prompt', origin: { kind: 'human' }, humanTurn: true, timestamp: '2026-12-08T22:11:06.205Z', ...over }, ...line,
  });
  it('is your prompt in the chat, like one sent while Claude waited', () => {
    const r = parseLine(queued('check the tips too'), ctx);
    expect(r.events).toEqual([expect.objectContaining({ kind: 'prompt', id: 'q1', target: 'check the tips too', ts: Date.parse('2026-12-08T22:11:07.000Z') })]);
  });
  it('a long one keeps its whole text; secrets are masked', () => {
    const r = parseLine(queued(`deploy with token ghp_${'a'.repeat(36)} ` + 'x'.repeat(300)), ctx);
    expect(r.events[0]!.target).not.toContain('ghp_aaaa');
    expect(r.events[0]!.snippet!.length).toBeGreaterThan(300);
  });
  it('task notifications, sub-agent hand-backs and meta lines are not your prompts', () => {
    expect(parseLine(queued('<task-notification>…', { commandMode: 'task-notification', origin: { kind: 'task-notification' } }), ctx).events).toEqual([]);
    expect(parseLine(queued('<agent-message from="a1">…', { origin: { kind: 'peer', from: 'a1' }, isMeta: true }), ctx).events).toEqual([]);
    expect(parseLine(queued('hello', {}, { isSidechain: true }), { sessionId: 'S1', agentId: 'a1' }).events).toEqual([]);
  });
  it('other attachments stay ignored', () => {
    expect(parseLine(JSON.stringify({ type: 'attachment', uuid: 'x', attachment: { type: 'hook_additional_context', content: 'hi' } }), ctx)).toMatchObject({ events: [] });
  });
});

describe('a command Claude Code ran itself (/resume, /model, /context …), written as a system line', () => {
  const sys = (content: string) => JSON.stringify({ type: 'system', subtype: 'local_command', uuid: 'c1', timestamp: '2026-12-08T10:00:00.000Z', content, level: 'info' });
  it('is a command event, by name only (its arguments are never kept)', () => {
    const r = parseLine(sys('<command-name>/resume</command-name>\n            <command-message>resume</command-message>\n            <command-args>my secret plan</command-args>'), ctx);
    expect(r.events).toEqual([expect.objectContaining({ id: 'c1:cmd', kind: 'command', target: '/resume' })]);
    expect(JSON.stringify(r.events)).not.toContain('secret');
  });
  it('a sub-agent line or an odd name is not one', () => {
    expect(parseLine(sys('<command-name>/resume</command-name>'), { sessionId: 'S1', agentId: 'a1' }).events).toEqual([]);
    expect(parseLine(sys('<command-name>/rm -rf x</command-name>'), ctx).events).toEqual([]);
  });
});

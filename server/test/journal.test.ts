import { describe, it, expect } from 'vitest';
import { parseLine } from '../src/ingest/transcript.js';

const ctx = { sessionId: 'S', agentId: 'A1' };
const ts = '2026-11-30T06:00:00.000Z';
const user = (content: unknown[], toolUseResult?: unknown) => JSON.stringify({ type: 'user', uuid: 'u9', timestamp: ts, message: { role: 'user', content }, ...(toolUseResult ? { toolUseResult } : {}) });

describe('journal parsing', () => {
  it('assistant text becomes redacted narration capped at 8000', () => {
    const line = JSON.stringify({ type: 'assistant', uuid: 'a', timestamp: ts, message: { id: 'm', model: '<synthetic>', content: [{ type: 'text', text: 'Now I will check the config. token=abc123 ' + 'x'.repeat(9000) }] } });
    const [e] = parseLine(line, ctx).events;
    expect(e).toMatchObject({ id: 'a:t0', kind: 'narration' });
    expect(e.snippet!.length).toBeLessThanOrEqual(8001);
    expect(e.snippet).not.toContain('abc123');
  });

  it('failed Bash result: ok=false, exit code, stderr redacted and capped', () => {
    const line = user([{ type: 'tool_result', tool_use_id: 'tu1', is_error: true, content: 'Exit code 127\nsh: gh: command not found' }], { stdout: '', stderr: 'sh: gh: command not found password=hunter2 ' + 'e'.repeat(400), interrupted: false });
    const [e] = parseLine(line, ctx).events;
    expect(e).toMatchObject({ kind: 'tool_result', callId: 'tu1', ok: false, exitCode: 127 });
    expect(e.snippet).toContain('command not found');
    expect(e.snippet).not.toContain('hunter2');
    expect(e.snippet!.length).toBeLessThanOrEqual(301);
  });

  it('Edit result counts added/removed lines from structuredPatch', () => {
    const line = user([{ type: 'tool_result', tool_use_id: 'tu2', content: 'ok' }], { filePath: '/a.ts', structuredPatch: [{ lines: [' ctx', '-old', '+new1', '+new2'] }] });
    expect(parseLine(line, ctx).events[0]).toMatchObject({ kind: 'tool_result', ok: true, added: 2, removed: 1 });
  });

  it('interrupted / timed out flags', () => {
    const line = user([{ type: 'tool_result', tool_use_id: 'tu3', is_error: true, content: 'x' }], { interrupted: true, timedOutAfterMs: 120000, stderr: '' });
    expect(parseLine(line, ctx).events[0]).toMatchObject({ interrupted: true, timedOut: true });
  });

  it('permission denial is its own kind', () => {
    const line = user([{ type: 'tool_result', tool_use_id: 'tu4', is_error: true, content: "The user doesn't want to proceed with this tool use. The tool use was rejected." }]);
    expect(parseLine(line, ctx).events[0]).toMatchObject({ kind: 'permission_denied', callId: 'tu4' });
  });
});

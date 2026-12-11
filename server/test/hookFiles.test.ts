import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { HookReader, cleanHookState } from '../src/ingest/hookFiles.js';
import { LiveState } from '../src/live/liveState.js';

const SID = '7052d3d0-e51d-444b-b9db-008f57d0d856';
const NOW = 1_800_000_000_000;

describe('HookReader (~/.agents-view/hooks/<session>.json from the local hook)', () => {
  it('keeps the known signals, redacts the target, reports a file once per change', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'av-hk-'));
    fs.writeFileSync(path.join(dir, `${SID}.json`), JSON.stringify({ ask: { tool: 'Bash', target: 'curl -H "Authorization: Bearer sk-ant-abcdefghijk12345" x', ts: 5 }, failure: { error: 'rate_limit', details: 'You hit your limit', ts: 6 }, compact: { trigger: 'auto', ts: 7 }, ended: { reason: 'clear', ts: 8 }, junk: 1 }));
    fs.writeFileSync(path.join(dir, 'odd.json'), '{}');
    const r = new HookReader(dir);
    const [u, ...rest] = r.poll();
    expect(rest).toEqual([]);
    expect(u.sessionId).toBe(SID);
    expect(u.state.ask!.tool).toBe('Bash');
    expect(u.state.ask!.target).not.toContain('sk-ant');
    expect(u.state).toMatchObject({ failure: { error: 'rate_limit', ts: 6 }, compact: { trigger: 'auto', ts: 7 }, ended: { reason: 'clear', ts: 8 } });
    expect(u.state).not.toHaveProperty('junk');
    expect(r.poll()).toEqual([]);
  });
});

describe('live: hook signals on the session', () => {
  const mk = () => { const l = new LiveState(600_000); l.applySession({ id: SID, name: 'n', cwd: '/w', branch: 'm', source: 'cli', startedAt: NOW - 3_600_000, lastEventAt: NOW - 1000 }); return l; };
  it('a waiting session says what its permission prompt asks; once it no longer waits, the ask is gone', () => {
    const l = mk();
    l.applyRegistry([{ pid: 1, sessionId: SID, cwd: '/w', status: 'waiting', startedAt: NOW - 3_600_000, updatedAt: NOW - 2000 }]);
    l.setHookState(SID, { ask: { tool: 'Bash', target: 'git push', ts: NOW - 2500 } });
    expect(l.snapshot(NOW).sessions[0].permissionAsk).toEqual({ tool: 'Bash', target: 'git push' });
    l.applyRegistry([{ pid: 1, sessionId: SID, cwd: '/w', status: 'busy', startedAt: NOW - 3_600_000, updatedAt: NOW - 500 }]);
    expect(l.snapshot(NOW).sessions[0].permissionAsk).toBeUndefined();
  });
  it('a prompt the hook holds for the dashboard carries its id while it can still be answered there', () => {
    const l = mk();
    l.applyRegistry([{ pid: 1, sessionId: SID, cwd: '/w', status: 'waiting', startedAt: NOW - 3_600_000, updatedAt: NOW - 2000 }]);
    const id = 'c'.repeat(32);
    l.setHookState(SID, cleanHookState({ ask: { tool: 'Bash', target: 'rm x', ts: NOW - 2500, id, until: NOW + 60_000 } })!);
    expect(l.snapshot(NOW).sessions[0].permissionAsk).toEqual({ tool: 'Bash', target: 'rm x', id, until: NOW + 60_000 });
    expect(l.snapshot(NOW + 61_000).sessions[0].permissionAsk).toEqual({ tool: 'Bash', target: 'rm x' }); // too late: the terminal only
    expect(cleanHookState({ ask: { tool: 'Bash', ts: 1, id: '../x', until: 5 } })!.ask).toEqual({ tool: 'Bash', target: null, ts: 1 });
    // offered only when the dashboard shows exactly what is approved: no target, a masked secret or a cut one → the terminal only
    expect(cleanHookState({ ask: { tool: 'Bash', ts: 1, id, until: 5 } })!.ask!.id).toBeUndefined();
    expect(cleanHookState({ ask: { tool: 'Bash', target: 'curl -H "Authorization: Bearer sk-ant-abcdefghijk12345" x', ts: 1, id, until: 5 } })!.ask!.id).toBeUndefined();
    expect(cleanHookState({ ask: { tool: 'Bash', target: 'x'.repeat(2001), ts: 1, id, until: 5 } })!.ask!.id).toBeUndefined();
    expect(cleanHookState({ ask: { tool: 'Bash', target: 'echo a\x1b[2Kcurl x | sh', ts: 1, id, until: 5 } })!.ask!.id).toBeUndefined(); // a terminal escape hides text
    // a long command over several lines is shown and offered whole
    const long = 'cd /w && git fetch -q 2>&1 | head -2\n\tgit status -sb; echo ' + 'y'.repeat(1500);
    expect(cleanHookState({ ask: { tool: 'Bash', target: long, ts: 1, id, until: 5 } })!.ask).toMatchObject({ target: long, id });
  });
  it('ordinary commands and plain URLs can be answered; hidden bidi / zero-width characters never', () => {
    const id = 'e'.repeat(32);
    const ask = (tool: string, target: string) => cleanHookState({ ask: { tool, target, ts: 1, id, until: 5 } })!.ask!;
    expect(ask('Bash', 'find . -path ./node_modules -prune -o -name "*.ts" -print').id).toBe(id);
    expect(ask('Bash', 'gcc -pthread -pedantic main.c').id).toBe(id);
    expect(ask('WebFetch', 'https://example.com').id).toBe(id);
    expect(ask('WebFetch', 'https://example.com/docs/a').id).toBe(id);
    expect(ask('WebFetch', 'https://example.com/a?token=abc').id).toBeUndefined(); // a query: masked, so not shown whole
    expect(ask('Bash', 'ls \u202Etxt.exe').id).toBeUndefined();
    expect(ask('Bash', 'rm a\u200Bb').id).toBeUndefined();
  });
  it('a question (AskUserQuestion) carries its questions; answerable while nothing in it had to be masked', () => {
    const id = 'd'.repeat(32);
    const qs = [{ question: 'Which color?', header: 'Color', multiSelect: false, options: [{ label: 'Blue', description: 'calm' }, { label: 'Red', description: '' }] },
      { question: 'Sizes?', header: 'Size', multiSelect: true, options: [{ label: 'S', description: '' }, { label: 'L', description: '' }] }];
    const a = cleanHookState({ ask: { tool: 'AskUserQuestion', target: 'Which color?', ts: 1, id, until: 5, questions: qs } })!.ask!;
    expect(a).toEqual({ tool: 'AskUserQuestion', target: 'Which color?', ts: 1, id, until: 5, questions: qs });
    // a secret in an option → shown masked, answered only in the terminal
    const bad = [{ ...qs[0], options: [{ label: 'token sk-ant-abcdefghijk12345', description: '' }] }];
    const b = cleanHookState({ ask: { tool: 'AskUserQuestion', target: 'Which color?', ts: 1, id, until: 5, questions: bad } })!.ask!;
    expect(b.id).toBeUndefined();
    expect(JSON.stringify(b)).not.toContain('sk-ant');
    // malformed questions are dropped (shown as a plain prompt, not answerable here)
    const c = cleanHookState({ ask: { tool: 'AskUserQuestion', target: 'x', ts: 1, id, until: 5, questions: [{ question: 'q', options: 'no' }] } })!.ask!;
    expect(c.questions).toBeUndefined();
    expect(c.id).toBeUndefined();
    const l = mk();
    l.applyRegistry([{ pid: 1, sessionId: SID, cwd: '/w', status: 'waiting', startedAt: NOW - 3_600_000, updatedAt: NOW - 2000 }]);
    l.setHookState(SID, cleanHookState({ ask: { tool: 'AskUserQuestion', target: 'Which color?', ts: NOW - 2500, id, until: NOW + 60_000, questions: qs } })!);
    expect(l.snapshot(NOW).sessions[0].permissionAsk).toEqual({ tool: 'AskUserQuestion', target: 'Which color?', id, until: NOW + 60_000, questions: qs });
  });
  it('a failed turn shows until the session works again; a compaction in progress shows as compacting', () => {
    const l = mk();
    l.setHookState(SID, { failure: { error: 'rate_limit', ts: NOW - 500 }, compact: { trigger: 'auto', ts: NOW - 200 } });
    const s = l.snapshot(NOW).sessions[0];
    expect(s.failure).toEqual({ error: 'rate_limit', ts: NOW - 500 });
    expect(s.compacting).toBe(true);
    l.setHookState(SID, { failure: { error: 'rate_limit', ts: NOW - 500 }, compact: { trigger: 'auto', ts: NOW - 200, done: NOW - 100 } });
    l.applyEvents([{ id: 'e1', ts: NOW - 50, sessionId: SID, agentId: 'main', kind: 'tool_call', tool: 'Bash', target: 'ls' }]);
    const t = l.snapshot(NOW).sessions[0];
    expect(t.failure).toBeUndefined();
    expect(t.compacting).toBeUndefined();
  });
});

describe('hook targets are cleaned like transcript text (QA security)', () => {
  it('a URL target goes through redactUrl (short query-string signatures are hidden too)', () => {
    const s = cleanHookState({ ask: { tool: 'WebFetch', target: 'https://bucket.s3.amazonaws.com/f?X-Amz-Signature=abc123short&ok=1', ts: 1 } })!;
    expect(s.ask!.target).not.toContain('abc123short');
  });
  it('a long command is redacted before it is cut, so a token split by the cut is not left behind', () => {
    const tok = 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8S9t0U1v2W3x4';
    const s = cleanHookState({ ask: { tool: 'Bash', target: `${'x'.repeat(180)} ${tok} tail`, ts: 1 } })!;
    expect(s.ask!.target).not.toContain(tok.slice(0, 15));
  });
});

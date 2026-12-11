import { describe, it, expect } from 'vitest';
import type { AvEvent } from '@av/shared';
import { localCommand, conversationText, exportName } from './localCommands';

const ev = (o: Partial<AvEvent>): AvEvent => ({ id: Math.random().toString(36), sessionId: 's1', agentId: 'main', ts: 1, kind: 'prompt', ...o } as AvEvent);

describe('commands the dashboard does itself', () => {
  it('knows /clear (/new, /reset), /export [file] and /fork (/branch); anything else goes to Claude Code', () => {
    expect(localCommand('/clear')).toEqual({ kind: 'clear' });
    expect(localCommand('/new')).toEqual({ kind: 'clear' });
    expect(localCommand('/reset old work')).toEqual({ kind: 'clear' });
    expect(localCommand('/export')).toEqual({ kind: 'export' });
    expect(localCommand('/export notes.txt')).toEqual({ kind: 'export', file: 'notes.txt' });
    expect(localCommand('/branch')).toEqual({ kind: 'fork' });
    expect(localCommand('/fork')).toEqual({ kind: 'fork' });
    expect(localCommand('/remote-control')).toEqual({ kind: 'remote' });
    expect(localCommand('/rc')).toEqual({ kind: 'remote' });
    expect(localCommand('/compact')).toBeNull();
    expect(localCommand('/clearly not')).toBeNull();
    expect(localCommand('please /clear')).toBeNull();
  });
  it('exports the conversation as plain text: yours after ">", Claude\'s after "⏺", oldest first, sub-agents and tools left out', () => {
    const t = conversationText([
      ev({ ts: 3, kind: 'narration', snippet: 'Done.\nTwo files.' }),
      ev({ ts: 1, kind: 'prompt', target: 'fix the bug' }),
      ev({ ts: 2, kind: 'tool_call', tool: 'Bash', target: 'npm test' }),
      ev({ ts: 2, kind: 'narration', agentId: 'a1', snippet: 'sub-agent text' }),
      ev({ ts: 4, kind: 'command', target: 'usage' }),
    ], { name: 'Bug fix', cwd: '/h/app', id: 's1' });
    expect(t).toContain('> fix the bug\n\n⏺ Done.\n  Two files.\n\n> /usage');
    expect(t).not.toContain('npm test');
    expect(t).not.toContain('sub-agent');
    expect(t.startsWith('Bug fix\n/h/app · session s1')).toBe(true);
  });
  it('a long prompt is exported whole (its snippet), not its one-line title', () => {
    expect(conversationText([ev({ target: 'first line…', snippet: 'first line\nand the rest' })], { name: 'x', cwd: '/', id: 's' })).toContain('> first line\n  and the rest');
  });
  it('the file name is safe and ends in .txt', () => {
    expect(exportName({ name: 'Fix: a/b?' })).toBe('Fix- a-b-.txt');
    expect(exportName({ name: 'x' }, 'notes.md')).toBe('notes.md');
    expect(exportName({ name: '' }, '../../etc/passwd')).toBe('-..-etc-passwd.txt');
  });
});

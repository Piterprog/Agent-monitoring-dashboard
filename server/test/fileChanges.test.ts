import { describe, it, expect } from 'vitest';
import { parseLine } from '../src/ingest/transcript.js';
import { DIFF_CAP, buildDiff } from '../src/ingest/fileChanges.js';

const ctx = { sessionId: 'S1', agentId: 'main' };
const ts = '2026-11-30T06:00:00.000Z';
const asst = (content: unknown[]) => JSON.stringify({ type: 'assistant', uuid: 'u1', timestamp: ts, message: { id: 'm1', model: 'claude-opus-5-5', content } });
const result = (callId: string, opts: { text?: string; isError?: boolean; r?: unknown }) => JSON.stringify({
  type: 'user', uuid: 'r1', timestamp: '2026-11-30T06:00:05.000Z',
  message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: callId, content: opts.text ?? 'ok', ...(opts.isError ? { is_error: true } : {}) }] },
  ...(opts.r !== undefined ? { toolUseResult: opts.r } : {}),
});
const FAKE = 'sk-ant-api03-ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';

describe('file changes from tool calls', () => {
  it('Edit: old/new strings become a -/+ diff with counts', () => {
    const r = parseLine(asst([{ type: 'tool_use', id: 'e1', name: 'Edit', input: { file_path: '/w/a.ts', old_string: 'one\ntwo', new_string: 'one\nTWO\nthree' } }]), ctx);
    expect(r.fileCalls).toHaveLength(1);
    const c = r.fileCalls![0];
    expect(c).toMatchObject({ sessionId: 'S1', agentId: 'main', callId: 'e1', path: '/w/a.ts', tool: 'Edit', kind: 'edit', added: 3, removed: 2, ts: Date.parse(ts) });
    expect(c.diff).toBe('-one\n-two\n+one\n+TWO\n+three');
    expect(c.truncated).toBeFalsy();
  });

  it('Edit with replace_all is labelled', () => {
    const r = parseLine(asst([{ type: 'tool_use', id: 'e2', name: 'Edit', input: { file_path: '/w/a.ts', old_string: 'x', new_string: 'y', replace_all: true } }]), ctx);
    expect(r.fileCalls![0].diff).toBe('@@ replace all @@\n-x\n+y');
  });

  it('MultiEdit: one change with a labelled hunk per edit', () => {
    const r = parseLine(asst([{ type: 'tool_use', id: 'm1', name: 'MultiEdit', input: { file_path: '/w/b.ts', edits: [{ old_string: 'a', new_string: 'b' }, { old_string: 'c', new_string: 'd\ne', replace_all: true }] } }]), ctx);
    const c = r.fileCalls![0];
    expect(c).toMatchObject({ kind: 'multiedit', tool: 'MultiEdit', added: 3, removed: 2 });
    expect(c.diff).toBe('@@ edit 1 of 2 @@\n-a\n+b\n@@ edit 2 of 2 · replace all @@\n-c\n+d\n+e');
  });

  it('Write: content lines are all added (kind unknown until the result)', () => {
    const r = parseLine(asst([{ type: 'tool_use', id: 'w1', name: 'Write', input: { file_path: '/w/new.md', content: '# T\n\nbody\n' } }]), ctx);
    expect(r.fileCalls![0]).toMatchObject({ kind: 'write', added: 3, removed: 0, diff: '+# T\n+\n+body' });
  });

  it('NotebookEdit: the cell source, labelled with the cell and mode', () => {
    const r = parseLine(asst([{ type: 'tool_use', id: 'n1', name: 'NotebookEdit', input: { notebook_path: '/w/n.ipynb', cell_id: 'c7', new_source: 'print(1)\nx = 2', edit_mode: 'insert' } }]), ctx);
    expect(r.fileCalls![0]).toMatchObject({ path: '/w/n.ipynb', kind: 'notebook', added: 2, removed: 0, diff: '@@ cell c7 · insert @@\n+print(1)\n+x = 2' });
    const d = parseLine(asst([{ type: 'tool_use', id: 'n2', name: 'NotebookEdit', input: { notebook_path: '/w/n.ipynb', cell_id: 'c7', new_source: '', edit_mode: 'delete' } }]), ctx);
    expect(d.fileCalls![0]).toMatchObject({ added: 0, diff: '@@ cell c7 · delete @@' });
  });

  it('other tools and inputs without a path give nothing', () => {
    expect(parseLine(asst([{ type: 'tool_use', id: 'b', name: 'Bash', input: { command: 'ls' } }]), ctx).fileCalls ?? []).toEqual([]);
    expect(parseLine(asst([{ type: 'tool_use', id: 'e', name: 'Edit', input: { old_string: 'a' } }]), ctx).fileCalls ?? []).toEqual([]);
  });

  it('a secret inside the diff is redacted before it is stored', () => {
    const r = parseLine(asst([{ type: 'tool_use', id: 'e3', name: 'Edit', input: { file_path: '/w/.env', old_string: 'API_KEY=old', new_string: `API_KEY=${FAKE}\nprint(1)` } }]), ctx);
    const d = r.fileCalls![0].diff;
    expect(d).not.toContain(FAKE);
    expect(d).not.toContain('old');
    expect(d).toContain('[REDACTED]');
    // a removed line starting with "p" is not mistaken for a "-pPASSWORD" flag
    const p = parseLine(asst([{ type: 'tool_use', id: 'e4', name: 'Edit', input: { file_path: '/w/x.py', old_string: 'print(1)', new_string: 'print(2)' } }]), ctx);
    expect(p.fileCalls![0].diff).toBe('-print(1)\n+print(2)');
  });

  it('a private key block is masked line by line', () => {
    const key = '-----BEGIN RSA PRIVATE KEY-----\nMIIEow/IBAAKCAQEA+abc\nqwe/rty+uio\n-----END RSA PRIVATE KEY-----';
    const r = parseLine(asst([{ type: 'tool_use', id: 'k', name: 'Write', input: { file_path: '/w/id_rsa', content: key } }]), ctx);
    const d = r.fileCalls![0].diff;
    expect(d).not.toContain('MIIEow');
    expect(d).not.toContain('qwe/rty');
    expect(r.fileCalls![0].added).toBe(4);
  });

  it('a huge diff is capped and marked truncated; counts stay whole', () => {
    const content = Array.from({ length: 5000 }, (_, i) => `line ${i} ${'x'.repeat(30)}`).join('\n');
    const r = parseLine(asst([{ type: 'tool_use', id: 'big', name: 'Write', input: { file_path: '/w/big.txt', content } }]), ctx);
    const c = r.fileCalls![0];
    expect(c.added).toBe(5000);
    expect(c.truncated).toBe(true);
    expect(c.diff.length).toBeLessThanOrEqual(DIFF_CAP);
    expect(c.diff.endsWith('\n')).toBe(false);
  });
});

describe('file change results', () => {
  it('success with a structuredPatch: the real patch (with line numbers) replaces the input diff', () => {
    const r = parseLine(result('e1', { text: 'The file /w/a.ts has been updated successfully.', r: { filePath: '/w/a.ts', structuredPatch: [{ oldStart: 10, oldLines: 3, newStart: 10, newLines: 4, lines: [' ctx', '-two', '+TWO', '+three', ' end'] }] } }), ctx);
    expect(r.fileResults).toEqual([{ sessionId: 'S1', callId: 'e1', status: 'ok', patch: { diff: '@@ -10,3 +10,4 @@\n ctx\n-two\n+TWO\n+three\n end', added: 2, removed: 1 } }]);
  });

  it('Write create / update results set the kind', () => {
    const c = parseLine(result('w1', { text: 'File created successfully at: /w/new.md', r: { type: 'create', filePath: '/w/new.md', content: 'a\nb', structuredPatch: [] } }), ctx);
    expect(c.fileResults![0]).toMatchObject({ status: 'ok', kind: 'create' });
    expect(c.fileResults![0].patch).toBeUndefined();
    const u = parseLine(result('w2', { r: { type: 'update', filePath: '/w/x', content: 'z', structuredPatch: [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines: ['-y', '+z'] }] } }), ctx);
    expect(u.fileResults![0]).toMatchObject({ kind: 'overwrite', patch: { diff: '@@ -1,1 +1,1 @@\n-y\n+z', added: 1, removed: 1 } });
    // no structured result: the text tells
    const t = parseLine(result('w3', { text: 'File created successfully at: /w/q' }), ctx);
    expect(t.fileResults![0]).toMatchObject({ status: 'ok', kind: 'create' });
  });

  it('denied and failed results carry the reason', () => {
    const d = parseLine(result('e1', { isError: true, text: "The user doesn't want to proceed with this tool use. The tool use was rejected (eg. if it was a file edit, the new_string was NOT written to the file)." }), ctx);
    expect(d.fileResults![0]).toMatchObject({ status: 'denied' });
    expect(d.fileResults![0].reason).toContain("doesn't want to proceed");
    const f = parseLine(result('e2', { isError: true, text: '<tool_use_error>File has been modified since read, either by the user or by a linter.</tool_use_error>' }), ctx);
    expect(f.fileResults![0]).toMatchObject({ status: 'failed', reason: 'File has been modified since read, either by the user or by a linter.' });
  });

  it('a secret inside a structured patch is redacted', () => {
    const r = parseLine(result('e1', { r: { structuredPatch: [{ oldStart: 1, oldLines: 0, newStart: 1, newLines: 1, lines: [`+TOKEN=${FAKE}`] }] } }), ctx);
    expect(r.fileResults![0].patch!.diff).not.toContain(FAKE);
  });
});

describe('buildDiff', () => {
  it('keeps the prefixes and redacts only the line bodies', () => {
    expect(buildDiff([['-', 'password: hunter2'], ['+', 'ok']]).diff).toBe('-password: [REDACTED]\n+ok');
  });
});

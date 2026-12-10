import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { JobsReader, bgJobsSince } from '../src/ingest/jobs.js';

const SID = '14236d49-1111-2222-3333-444444444444';
const job = (dir: string, id: string, state: object) => { fs.mkdirSync(path.join(dir, id), { recursive: true }); fs.writeFileSync(path.join(dir, id, 'state.json'), JSON.stringify(state)); };

describe('JobsReader (Claude Code background jobs: ~/.claude/jobs/<id>/state.json)', () => {
  it('reads only the safe fields, redacts text, reports changes once', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'av-jobs-'));
    job(dir, '14236d49', { state: 'blocked', tempo: 'blocked', detail: 'Start now? token=sk-ant-abcdefghijk12345', needs: 'Start now?', suggestedReply: 'yes', sessionId: SID, name: 'ABC-420 : Replace driver', cwd: '/w', createdAt: '2026-10-30T10:00:00Z', updatedAt: '2026-10-30T11:00:00Z', providerEnv: { ANTHROPIC_API_KEY: 'sk-ant-secret' }, output: { result: 'x' } });
    job(dir, 'broken', {}); fs.writeFileSync(path.join(dir, 'broken', 'state.json'), '{');
    const r = new JobsReader(dir);
    const [j, ...rest] = r.poll();
    expect(rest).toEqual([]);
    expect(j).toEqual({ sessionId: SID, name: 'ABC-420 : Replace driver', cwd: '/w', state: 'blocked', tempo: 'blocked', detail: expect.stringContaining('Start now?'), needs: 'Start now?', suggestedReply: 'yes', createdAt: Date.parse('2026-10-30T10:00:00Z'), updatedAt: Date.parse('2026-10-30T11:00:00Z') });
    expect(JSON.stringify(j)).not.toContain('sk-ant');
    expect(r.poll()).toEqual([]);
    expect(new JobsReader(path.join(dir, 'none')).poll()).toEqual([]);
  });
  it('carries the work still in flight (tasks running, queued) and keeps a suggested reply short and redacted', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'av-jobs-'));
    job(dir, 'a1', { state: 'working', sessionId: SID, name: 'n', cwd: '/w', inFlight: { tasks: 2, queued: 1, kinds: ['x'] }, suggestedReply: 'yes token=sk-ant-abcdefghijk12345', createdAt: '2026-10-30T10:00:00Z', updatedAt: '2026-10-30T11:00:00Z' });
    const [j] = new JobsReader(dir).poll();
    expect(j.inFlight).toEqual({ tasks: 2, queued: 1 });
    expect(j.suggestedReply).toContain('yes');
    expect(j.suggestedReply).not.toContain('sk-ant');
    job(dir, 'a2', { state: 'working', sessionId: SID.replace('1111', '9999'), name: 'n', cwd: '/w', inFlight: { tasks: 0, queued: 0 }, createdAt: '2026-10-30T10:00:00Z', updatedAt: '2026-10-30T11:00:00Z' });
    const js = new JobsReader(dir).poll();
    expect(js.find(x => x.sessionId.includes('9999'))!.inFlight).toBeUndefined();
  });

  it('bgJobsSince counts the background sessions created since a time (createdAt only; no folder → 0)', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'av-jobs-'));
    job(dir, 'a1111111', { state: 'done', sessionId: SID, createdAt: '2026-12-01T10:00:00Z' });
    job(dir, 'b2222222', { state: 'working', sessionId: SID, createdAt: '2026-11-01T10:00:00Z' });
    job(dir, 'c3333333', { state: 'odd', sessionId: SID, createdAt: '2026-12-01T10:00:00Z' });
    expect(bgJobsSince(dir, Date.parse('2026-11-20T00:00:00Z'))).toBe(1);
    expect(bgJobsSince(path.join(dir, 'none'), 0)).toBe(0);
  });
});

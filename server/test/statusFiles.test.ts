import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { StatusReader } from '../src/ingest/statusFiles.js';
import { LiveState } from '../src/live/liveState.js';

const SID = '7052d3d0-e51d-444b-b9db-008f57d0d856';

describe('StatusReader (~/.agents-view/status/<session>.json from the statusline helper)', () => {
  it('keeps only the known fields with sane types; reports a file once per change; ignores odd names', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'av-st-'));
    fs.writeFileSync(path.join(dir, `${SID}.json`), JSON.stringify({ ts: 5, effort: 'high', thinking: true, fast: false, lines: { added: 3, removed: 1 }, apiMs: 900, contextLeftPct: 59, exceeds200k: false,
      cache: { warm: true, expiresAt: 1764503600, hitRatio: 0.97 }, worktree: { name: 'fix', branch: 'wt-fix', originalBranch: 'main' }, pr: { number: 42, url: 'https://github.com/o/r/pull/42', reviewState: 'approved' }, junk: 'x', effortX: 1 }));
    fs.writeFileSync(path.join(dir, 'not-a-session.json'), '{}');
    fs.writeFileSync(path.join(dir, `${SID.replace('7', '8')}.json`), '{bad');
    const r = new StatusReader(dir);
    const [u, ...rest] = r.poll();
    expect(rest).toEqual([]);
    expect(u.sessionId).toBe(SID);
    expect(u.status).toEqual({ ts: 5, effort: 'high', thinking: true, fast: false, lines: { added: 3, removed: 1 }, apiMs: 900, contextLeftPct: 59, exceeds200k: false,
      cache: { warm: true, expiresAt: 1764503600_000, hitRatio: 0.97 }, worktree: { name: 'fix', branch: 'wt-fix', originalBranch: 'main' }, pr: { number: 42, url: 'https://github.com/o/r/pull/42', reviewState: 'approved' } });
    expect(r.poll()).toEqual([]);
  });
  it('the live snapshot carries it on the session', () => {
    const l = new LiveState(600_000);
    l.applySession({ id: SID, name: 'n', cwd: '/w', branch: 'main', source: 'cli', startedAt: 1, lastEventAt: 2 });
    l.setStatusline(SID, { ts: 5, effort: 'max', thinking: false });
    expect(l.snapshot(10).sessions[0].statusline).toEqual({ ts: 5, effort: 'max', thinking: false });
  });
});

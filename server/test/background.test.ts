import { describe, it, expect } from 'vitest';
import { isBackgroundCwd } from '@av/shared';

describe('isBackgroundCwd: runs started in a system temp folder or in Agent Monitor\'s own folder are background runs', () => {
  it('system temp folders (macOS and Linux)', () => {
    expect(isBackgroundCwd('/var/folders/ab/xyz123/T/remember-summarizer-cwd-d1vtj0ar')).toBe(true);
    expect(isBackgroundCwd('/private/var/folders/ab/xyz/T/x')).toBe(true);
    expect(isBackgroundCwd('/private/tmp/claude-501/s/1/scratchpad/routing-runs/n1/repo')).toBe(true);
    expect(isBackgroundCwd('/tmp/eval/smoke')).toBe(true);
    expect(isBackgroundCwd('/tmp')).toBe(true);
  });
  it('Agent Monitor\'s own folder (throwaway test sessions)', () => {
    expect(isBackgroundCwd('/Users/alex/.agents-view/av-probe')).toBe(true);
    expect(isBackgroundCwd('/home/alex/.agents-view/demo/docs-site')).toBe(true);
  });
  it('real project folders are not', () => {
    for (const c of ['/Users/alex/projects/api', '/home/alex/tmp/project', '/Users/alex/my-tmp', '/var/www/site', '/Users/alex/.agents-view-old/x', '/opt/tmp/x', ''])
      expect(isBackgroundCwd(c), c).toBe(false);
  });
});

import { openDb } from '../src/db/db.js';
import { Repo } from '../src/db/repo.js';
import { LiveState } from '../src/live/liveState.js';
import { usageReport } from '../src/api/usage.js';
import { FALLBACK_PRICES } from '../src/ingest/pricing.js';
import type { AvEvent, UsageRec } from '@av/shared';

const NOW = Date.parse('2026-12-10T10:00:00Z');
const TMP = '/var/folders/pd/x/T/remember-summarizer-cwd-ab12';
const ses = (id: string, cwd: string) => ({ id, name: id, cwd, branch: '', source: 'sdk' as const, startedAt: NOW - 60_000, lastEventAt: NOW - 1000 });
const ev = (id: string, sessionId: string): AvEvent => ({ id, ts: NOW - 2000, sessionId, agentId: 'main', kind: 'tool_call', tool: 'Bash', target: 'ls' });
const us = (key: string, sessionId: string, costUsd: number): UsageRec => ({ key, ts: NOW - 2000, sessionId, agentId: 'main', model: 'claude-haiku-5-5', input: 10, output: 20, cacheWrite: 0, cacheWrite1h: 0, cacheRead: 0, costUsd, speed: null } as unknown as UsageRec);

describe('background runs in the dashboard DB', () => {
  const mk = () => {
    const repo = new Repo(openDb(':memory:'));
    repo.upsertSession(ses('P', '/Users/alex/projects/api'));
    repo.upsertSession(ses('T', TMP));
    repo.upsertSession(ses('E', '/private/tmp/claude-501/s/1/scratchpad/routing-runs/n1/repo'));
    repo.insertEvents([ev('e1', 'P'), ev('e2', 'T'), ev('e3', 'E')]);
    repo.insertUsage([us('u1', 'P', 1), us('u2', 'T', 0.25), us('u3', 'E', 0.5)]);
    return repo;
  };
  it('hidden from every list (like an archive), journal dropped, cost kept; never listed as archived', () => {
    const repo = mk();
    expect(repo.hideBackground()).toEqual(['E', 'T']);
    expect(repo.listSessions({ limit: 50 }).map(s => s.id)).toEqual(['P']);
    expect(repo.listEvents({ limit: 50 }).map(e => e.sessionId)).toEqual(['P']);
    expect(repo.archivedSessions()).toEqual([]);
    expect(repo.recentFolders().map(f => f.cwd)).toEqual(['/Users/alex/projects/api']);
    expect(usageReport(repo, { days: 7, now: NOW, tzOffsetMin: 0, prices: FALLBACK_PRICES }).totals.today.costUsd).toBeCloseTo(1.75);
    expect(repo.hideBackground()).toEqual([]); // nothing new
  });
  it('a project folder that only contains .agents-view deeper down is a real project (SQL agrees with isBackgroundCwd)', () => {
    const repo = mk();
    repo.upsertSession(ses('D', '/Users/alex/code/proj/.agents-view'));
    repo.insertEvents([ev('e9', 'D')]);
    expect(repo.hideBackground()).toEqual(['E', 'T']);
    expect(repo.listEvents({ limit: 50 }).map(e => e.sessionId).sort()).toEqual(['D', 'P']);
  });
  it('a background run you archived yourself stays archived when Show background runs is turned on', () => {
    const repo = mk();
    repo.hideSession('T', NOW);
    repo.hideBackground();
    repo.showBackground();
    expect(repo.hiddenSessions().map(h => h.id)).toEqual(['T']);
  });
  it("a plan window's biggest users name background runs as one row", () => {
    const repo = mk();
    const r = usageReport(repo, { days: 7, now: NOW, tzOffsetMin: 0, prices: FALLBACK_PRICES, windows: { fiveHour: NOW - 3_600_000 } });
    expect(r.windowTop.fiveHour!.map(x => [x.id, x.name])).toEqual([['P', 'P'], ['background', 'Background runs']]);
  });
  it('stays hidden when the run goes on (new lines are dropped too); "show" brings them all back', () => {
    const repo = mk();
    repo.hideBackground();
    repo.upsertSession({ ...ses('T', TMP), lastEventAt: NOW + 5000 });
    repo.insertEvents([ev('e4', 'T')]);
    repo.hideBackground();
    expect(repo.listSessions({ limit: 50 }).map(s => s.id)).toEqual(['P']);
    expect(repo.listEvents({ limit: 50 }).map(e => e.id)).toEqual(['e1']);
    repo.showBackground();
    expect(repo.listSessions({ limit: 50 }).map(s => s.id).sort()).toEqual(['E', 'P', 'T']);
  });
  it('Usage puts every background run in one row: one project, one session, one task', () => {
    const repo = mk();
    const r = usageReport(repo, { days: 7, now: NOW, tzOffsetMin: 0, prices: FALLBACK_PRICES });
    expect(r.byProject).toEqual([['/Users/alex/projects/api', 1], ['Background runs', 0.75]]);
    expect(r.bySession.map(s => [s.name, s.costUsd])).toEqual([['P', 1], ['Background runs', 0.75]]);
    expect(r.byTask.today.map(t => t.label)).toContain('Background runs');
    expect(r.byTask.today.find(t => t.label === 'Background runs')!.sessions).toHaveLength(1);
  });
});

describe('background runs in the live model', () => {
  it('never a card (even while it runs, even with no transcript), unless "show background runs" is on', () => {
    const l = new LiveState(600_000);
    l.applySession(ses('P', '/Users/alex/projects/api'));
    l.applyRegistry([{ pid: 2, sessionId: 'R', cwd: TMP, status: 'busy', startedAt: NOW - 5000, updatedAt: NOW - 1000 } as never, { pid: 1, sessionId: 'P', cwd: '/Users/alex/projects/api', status: 'idle', startedAt: NOW - 1e6, updatedAt: NOW - 1000 } as never]);
    expect(l.snapshot(NOW).sessions.map(s => s.id)).toEqual(['P']);
    l.setShowBackground(true);
    expect(l.snapshot(NOW).sessions.map(s => s.id).sort()).toEqual(['P', 'R']);
  });
});

describe('the SQL test and the code test agree', () => {
  it('on every case', () => {
    const cases = ['/var/folders/pd/x/T/a', '/private/var/folders/a/b', '/private/tmp/x', '/tmp/x', '/tmp', '/private/tmp', '/Users/a/.agents-view/p', '/home/a/.agents-view', '/root/.agents-view/x',
      '/Users/a/projects/api', '/home/a/tmp/p', '/Users/a/my-tmp', '/var/www', '/Users/a/.agents-view-old/x', '/opt/tmp/x', '/tmpfoo', '/var/foldersx/y'];
    const repo = new Repo(openDb(':memory:'));
    cases.forEach((c, i) => repo.upsertSession(ses(`S${String(i).padStart(2, '0')}`, c)));
    const sql = new Set(repo.hideBackground());
    for (const [i, c] of cases.entries()) expect(sql.has(`S${String(i).padStart(2, '0')}`), c).toBe(isBackgroundCwd(c));
  });
});

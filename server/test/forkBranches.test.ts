import { describe, it, expect, beforeEach } from 'vitest';
import { LiveState } from '../src/live/liveState.js';
import { openDb } from '../src/db/db.js';
import { Repo } from '../src/db/repo.js';
import { hydrate } from '../src/index.js';
import type { AvEvent, UsageRec } from '@av/shared';
import type { SessionRegistryEntry } from '../src/ingest/registry.js';

// A dashboard chat with a session open in a terminal runs in a copy (--fork-session, new id).
// The copy is one conversation with its original: one card / one History row, the copy shown as a branch inside it.
const NOW = Date.parse('2026-11-30T12:00:00Z');
const reg = (sessionId: string, status: SessionRegistryEntry['status'], pid = 1): SessionRegistryEntry => ({ pid, sessionId, cwd: '/w', status, startedAt: NOW - 1e6, updatedAt: NOW - 60_000 });
const sess = (id: string, last = NOW - 1000) => ({ id, name: id, cwd: '/w', branch: 'main', source: 'cli' as const, startedAt: NOW - 1e6, lastEventAt: last });
const use = (p: Partial<UsageRec>): UsageRec => ({ key: Math.random().toString(), ts: NOW - 1000, sessionId: 'ORIG', agentId: 'main', model: 'claude-opus-5-5', input: 10, output: 100, cacheWrite: 0, cacheWrite1h: 0, cacheRead: 890, costUsd: 0.5, ...p });

function liveWithBranch() {
  const l = new LiveState(600_000);
  l.applySession(sess('ORIG', NOW - 30 * 60_000));
  l.applyRegistry([reg('ORIG', 'idle')]); // open in a terminal
  l.setForkOf('COPY', 'ORIG');
  l.applySession({ ...sess('COPY', NOW - 5000), source: 'sdk', continuesFrom: 'ORIG' });
  l.applyUsage([use({ sessionId: 'ORIG', costUsd: 2 }), use({ sessionId: 'COPY', costUsd: 0.25, model: 'claude-haiku-5-5' })]);
  return l;
}

describe('LiveState: a dashboard copy is a branch of its original, not a card', () => {
  it('a Workflow run started in the copy shows on the one card, with its agents', () => {
    const l = liveWithBranch();
    l.applyWorkflow('COPY', { id: 'wf_c0py0000-001', name: 'audit', status: 'running', startedAt: NOW - 60_000, phases: ['Find'], agents: {} });
    l.applyAgent('COPY', { id: 'w1', parentId: 'main', type: 'workflow', description: 'find:a', task: '', startedAt: NOW - 50_000, finished: false, workflowRun: 'wf_c0py0000-001', workflowPhase: 'Find' });
    const s = l.snapshot(NOW).sessions[0];
    expect(s.id).toBe('ORIG');
    expect(s.workflows?.map(r => [r.name, r.agents])).toEqual([['audit', 1]]);
  });
  it('shows one card: the original, with the copy as a branch and totals that add up', () => {
    const snap = liveWithBranch().snapshot(NOW);
    expect(snap.sessions.map(s => s.id)).toEqual(['ORIG']);
    const s = snap.sessions[0];
    expect(s.forkOf).toBeUndefined();
    expect(s.branches).toEqual([expect.objectContaining({ id: 'COPY', tokens: 110, costUsd: 0.25, cacheReadTokens: 890 })]);
    expect(s.tokens).toBe(220);
    expect(s.costUsd).toBeCloseTo(2.25);
    expect(s.cacheReadTokens).toBe(1780);
    // the card still is the terminal session: its process, its mode
    expect(s.pid).toBe(1);
    // the chat branch is the newest part of the conversation: its model, and the id to continue from
    expect(s.model).toBe('claude-haiku-5-5');
    expect(s.resumeId).toBe('COPY');
  });

  it('works if either works: a running chat in the branch makes the card Working', () => {
    const l = liveWithBranch();
    l.setChat('COPY', true, NOW - 2000);
    const s = l.snapshot(NOW).sessions[0];
    expect(s.id).toBe('ORIG');
    expect(s.status).toBe('running');
    expect(s.statusSince).toBe(NOW - 2000);
    expect(s.branches![0].status).toBe('running');
    // and the terminal working while the branch is quiet is Working too
    const l2 = liveWithBranch();
    l2.applyRegistry([reg('ORIG', 'running')]);
    expect(l2.snapshot(NOW).sessions[0].status).toBe('running');
  });

  it('a sub-agent started in the branch hangs under the card, and says which session holds its events', () => {
    const l = liveWithBranch();
    l.applyAgent('COPY', { id: 'agent-x', parentId: 'main', type: 'Explore', description: 'look', task: '', startedAt: NOW - 3000 });
    const s = l.snapshot(NOW).sessions[0];
    const a = s.agents.find(x => x.id === 'agent-x')!;
    expect(a).toMatchObject({ sessionId: 'COPY', parentId: 'main' });
    expect(s.agents.filter(x => x.id === 'main')).toHaveLength(1);
    expect(s.agents.find(x => x.id === 'main')!.children).toBe(1);
  });

  it('the branch keeps the conversation on the dashboard after the original ended long ago, and a removed card stays removed', () => {
    const l = new LiveState(600_000);
    l.applySession(sess('ORIG', NOW - 3 * 86_400_000)); // closed, older than a day
    l.setForkOf('COPY', 'ORIG');
    l.applySession(sess('COPY', NOW - 5000));
    expect(l.snapshot(NOW).sessions.map(s => s.id)).toEqual(['ORIG']);
    l.hide('ORIG', NOW - 1000);
    expect(l.snapshot(NOW).sessions).toEqual([]);
    // new activity in the branch brings the conversation back
    l.applySession(sess('COPY', NOW - 10));
    expect(l.snapshot(NOW).sessions.map(s => s.id)).toEqual(['ORIG']);
  });

  it('a copy whose original is not known here still shows on its own, marked as a copy', () => {
    const l = new LiveState(600_000);
    l.setForkOf('COPY', 'GONE');
    l.applySession(sess('COPY'));
    expect(l.snapshot(NOW).sessions.map(s => [s.id, s.forkOf])).toEqual([['COPY', 'GONE']]);
  });

  it('a copy of a copy folds into the first original', () => {
    const l = liveWithBranch();
    l.setForkOf('COPY2', 'COPY');
    l.applySession(sess('COPY2', NOW - 100));
    const snap = l.snapshot(NOW);
    expect(snap.sessions.map(s => s.id)).toEqual(['ORIG']);
    expect(snap.sessions[0].branches!.map(b => b.id).sort()).toEqual(['COPY', 'COPY2']);
    expect(snap.sessions[0].resumeId).toBe('COPY2');
  });

  it('needs-you KPI counts the conversation once', () => {
    const l = liveWithBranch();
    l.applyRegistry([reg('ORIG', 'waiting')]);
    const snap = l.snapshot(NOW);
    expect(snap.kpis.needsYou).toBe(1);
    expect(snap.sessions[0].status).toBe('waiting');
  });
});

describe('LiveState.chatTarget: where the next dashboard message goes', () => {
  it('original open in a terminal and newer than any branch → a new copy of the original', () => {
    const l = new LiveState(600_000);
    l.applySession(sess('ORIG')); l.applyRegistry([reg('ORIG', 'idle')]);
    expect(l.chatTarget('ORIG')).toEqual({ root: 'ORIG', resume: 'ORIG', fork: true });
  });

  it('a branch newer than the terminal (not open anywhere) → continue that branch in place, no new copy', () => {
    const l = liveWithBranch();
    expect(l.chatTarget('ORIG')).toEqual({ root: 'ORIG', resume: 'COPY', fork: false });
    // asking with the branch id resolves the same conversation
    expect(l.chatTarget('COPY')).toEqual({ root: 'ORIG', resume: 'COPY', fork: false });
  });

  it('the terminal wrote after the branch → copy the original again (its newest turns win)', () => {
    const l = liveWithBranch();
    l.applySession(sess('ORIG', NOW - 100));
    expect(l.chatTarget('ORIG')).toEqual({ root: 'ORIG', resume: 'ORIG', fork: true });
  });

  it('terminal closed: continue the newest part in place — the original when it is newer, else the branch', () => {
    const l = liveWithBranch();
    l.applyRegistry([]);
    expect(l.chatTarget('ORIG')).toEqual({ root: 'ORIG', resume: 'COPY', fork: false });
    l.applySession(sess('ORIG', NOW - 100));
    expect(l.chatTarget('ORIG')).toEqual({ root: 'ORIG', resume: 'ORIG', fork: false });
  });

  it('unknown session → null', () => {
    expect(new LiveState(600_000).chatTarget('NOPE')).toBeNull();
  });
});

describe('Repo: History shows a dashboard copy inside its original', () => {
  let repo: Repo;
  const us = (key: string, ts: number, p: Partial<UsageRec> = {}): UsageRec => ({ key, ts, sessionId: 'ORIG', agentId: 'main', model: 'claude-opus-5-5', input: 10, output: 20, cacheWrite: 0, cacheWrite1h: 0, cacheRead: 100, costUsd: 0.5, ...p });
  const ev = (id: string, ts: number, sessionId: string): AvEvent => ({ id, ts, sessionId, agentId: 'main', kind: 'prompt', target: id });
  beforeEach(() => {
    repo = new Repo(openDb(':memory:'));
    repo.upsertSession({ id: 'ORIG', name: 'orig', cwd: '/c', branch: 'main', source: 'cli', startedAt: 10, lastEventAt: 50 });
    repo.upsertSession({ id: 'COPY', name: 'orig', cwd: '/c', branch: 'main', source: 'sdk', startedAt: 10, lastEventAt: 90 });
    repo.upsertSession({ id: 'OTHER', name: 'other', cwd: '/c', branch: 'main', source: 'cli', startedAt: 20, lastEventAt: 70 });
    repo.setForkOf('COPY', 'ORIG');
    // the copy's file repeats the original's requests (same message id:requestId) — stored once, under the original
    repo.insertUsage([us('m1:r1', 20), us('m2:r2', 40)]);
    repo.insertUsage([us('m1:r1', 20, { sessionId: 'COPY' }), us('m2:r2', 40, { sessionId: 'COPY' }), us('m3:r3', 85, { sessionId: 'COPY', costUsd: 0.25 })]);
    repo.upsertAgent('COPY', { id: 'agent-x', parentId: 'main', type: 'Explore', description: 'd', task: '', startedAt: 86 });
  });

  it('one row per conversation, totals counted once, newest activity of either', () => {
    const rows = repo.listSessions({ limit: 10 });
    expect(rows.map(r => r.id)).toEqual(['ORIG', 'OTHER']); // ordered by the branch's newer activity
    const o = rows[0];
    expect(o).toMatchObject({ lastEventAt: 90, tokens: 90, cacheReadTokens: 300, agents: 1, resumeId: 'COPY' });
    expect(o.costUsd).toBeCloseTo(1.25);
    expect(o.forkOf).toBeUndefined();
    expect(o.branches).toEqual([{ id: 'COPY', startedAt: 10, lastEventAt: 90, tokens: 30, cacheReadTokens: 100, costUsd: 0.25 }]);
    // the whole usage total is unchanged by folding
    const total = repo.raw.prepare('SELECT SUM(cost_usd) AS c FROM usage').get() as { c: number };
    expect(rows.reduce((n, r) => n + r.costUsd, 0)).toBeCloseTo(total.c);
  });

  it('the period filter and cost follow the whole conversation', () => {
    const rows = repo.listSessions({ from: 80, limit: 10 });
    expect(rows.map(r => r.id)).toEqual(['ORIG']);
    expect(rows[0].periodCostUsd).toBeCloseTo(0.25);
  });

  it('the summary of the original — or of its copy — is the folded conversation', () => {
    const o = repo.getSessionSummary('ORIG')!;
    expect(o).toEqual(repo.listSessions({ limit: 10 }).find(r => r.id === 'ORIG'));
    expect(repo.getSessionSummary('COPY')).toEqual(o);
  });

  it('the unfolded list (for rebuilding the live model) still has every session', () => {
    const rows = repo.listSessions({ limit: 10 }, { fold: false });
    expect(rows.map(r => r.id).sort()).toEqual(['COPY', 'ORIG', 'OTHER']);
    expect(rows.find(r => r.id === 'COPY')).toMatchObject({ forkOf: 'ORIG', tokens: 30 });
  });

  it('the journal of the original includes its branches when asked', () => {
    repo.insertEvents([ev('e1', 30, 'ORIG'), ev('e2', 87, 'COPY'), ev('e3', 60, 'OTHER')]);
    expect(repo.listEvents({ sessionId: 'ORIG', limit: 10 }).map(e => e.id)).toEqual(['e1']);
    expect(repo.listEvents({ sessionId: 'ORIG', limit: 10 }, { withBranches: true }).map(e => e.id)).toEqual(['e2', 'e1']);
  });

  it('asked for a branch itself, the journal is that branch (a sub-agent that ran in the chat loads it this way)', () => {
    repo.insertEvents([ev('e1', 30, 'ORIG'), ev('e2', 87, 'COPY')]);
    expect(repo.listEvents({ sessionId: 'COPY', limit: 10 }, { withBranches: true }).map(e => e.id)).toEqual(['e2']);
  });

  it('an archived branch leaves the original\'s totals (like the live card); the original stays', () => {
    repo.raw.prepare('INSERT INTO hidden_sessions (id, hidden_at) VALUES (?, ?)').run('COPY', 100);
    const o = repo.listSessions({ limit: 10 }).find(r => r.id === 'ORIG')!;
    expect(o.tokens).toBe(60);
    expect(o.costUsd).toBeCloseTo(1);
    expect(o.branches).toBeUndefined();
  });
  it('removing the conversation removes its branches too, until new activity', () => {
    repo.insertEvents([ev('e2', 87, 'COPY')]);
    repo.hideSession('ORIG', 100);
    expect(repo.listSessions({ limit: 10 }).map(r => r.id)).toEqual(['OTHER']);
    expect(repo.listEvents({ sessionId: 'COPY', limit: 10 })).toEqual([]);
    repo.upsertSession({ id: 'COPY', name: 'orig', cwd: '/c', branch: 'main', source: 'sdk', startedAt: 10, lastEventAt: 120 });
    expect(repo.listSessions({ limit: 10 }).map(r => r.id)).toEqual(['ORIG', 'OTHER']);
  });

  it('chatTarget from History: the newest part of the stored conversation, never a copy (nothing is open)', () => {
    expect(repo.chatTarget('ORIG')).toEqual({ root: 'ORIG', resume: 'COPY', cwd: '/c' });
    expect(repo.chatTarget('COPY')).toEqual({ root: 'ORIG', resume: 'COPY', cwd: '/c' });
    expect(repo.chatTarget('OTHER')).toEqual({ root: 'OTHER', resume: 'OTHER', cwd: '/c' });
    expect(repo.chatTarget('NOPE')).toBeNull();
  });

  it('a copy whose original is gone is its own row, marked as a copy', () => {
    repo.setForkOf('LONE', 'GONE');
    repo.upsertSession({ id: 'LONE', name: 'lone', cwd: '/c', branch: '', source: 'sdk', startedAt: 1, lastEventAt: 200 });
    expect(repo.listSessions({ limit: 10 })[0]).toMatchObject({ id: 'LONE', forkOf: 'GONE' });
  });
});

describe('after a restart', () => {
  it('the live model rebuilt from the DB shows the conversation once, with the branch and totals counted once', () => {
    const T = Date.now();
    const repo = new Repo(openDb(':memory:'));
    repo.upsertSession({ id: 'ORIG', name: 'orig', cwd: '/c', branch: 'main', source: 'cli', startedAt: T - 5000, lastEventAt: T - 4000 });
    repo.upsertSession({ id: 'COPY', name: 'orig', cwd: '/c', branch: 'main', source: 'sdk', startedAt: T - 5000, lastEventAt: T - 1000 });
    repo.setForkOf('COPY', 'ORIG');
    repo.insertUsage([use({ key: 'a', ts: T - 4500, sessionId: 'ORIG', costUsd: 1 }), use({ key: 'a', ts: T - 4500, sessionId: 'COPY', costUsd: 1 }), use({ key: 'b', ts: T - 1000, sessionId: 'COPY', costUsd: 0.5 })]);
    const live = new LiveState(600_000);
    hydrate(repo, live, T, 30);
    const snap = live.snapshot(T);
    expect(snap.sessions.map(s => s.id)).toEqual(['ORIG']);
    expect(snap.sessions[0].costUsd).toBeCloseTo(1.5);
    expect(snap.sessions[0].branches).toEqual([expect.objectContaining({ id: 'COPY', costUsd: 0.5 })]);
    expect(snap.sessions[0].resumeId).toBe('COPY');
  });

  it('a branch removed from the dashboard is not listed under its original (no placeholder that "started just now")', () => {
    const T = Date.now();
    const repo = new Repo(openDb(':memory:'));
    repo.upsertSession({ id: 'ORIG', name: 'orig', cwd: '/c', branch: 'main', source: 'cli', startedAt: T - 9 * 3_600_000, lastEventAt: T - 1000 });
    repo.upsertSession({ id: 'GONE', name: 'orig', cwd: '/c', branch: 'main', source: 'sdk', startedAt: T - 9 * 3_600_000, lastEventAt: T - 6 * 3_600_000 });
    repo.upsertSession({ id: 'KEPT', name: 'orig', cwd: '/c', branch: 'main', source: 'sdk', startedAt: T - 9 * 3_600_000, lastEventAt: T - 5 * 3_600_000 });
    repo.setForkOf('GONE', 'ORIG'); repo.setForkOf('KEPT', 'ORIG');
    repo.hideSession('GONE', T - 6 * 3_600_000 + 1000);
    const live = new LiveState(600_000);
    hydrate(repo, live, T, 30);
    const card = live.snapshot(T).sessions.find(s => s.id === 'ORIG')!;
    expect(card.branches?.map(b => b.id)).toEqual(['KEPT']);
    expect(card.branches?.[0]).toMatchObject({ startedAt: T - 9 * 3_600_000, lastEventAt: T - 5 * 3_600_000 });
    expect(repo.listSessions({ limit: 10 }).find(r => r.id === 'ORIG')?.branches?.map(b => b.id)).toEqual(['KEPT']);
  });
});

import { describe, it, expect } from 'vitest';
import { LiveState } from '../src/live/liveState.js';
import type { AvEvent, UsageRec } from '@av/shared';
import type { SessionRegistryEntry } from '../src/ingest/registry.js';

const NOW = Date.parse('2026-11-30T12:00:00Z');
const reg = (sessionId: string, status: SessionRegistryEntry['status']): SessionRegistryEntry => ({ pid: 1, sessionId, cwd: '/w', status, startedAt: NOW - 1e6, updatedAt: NOW - 1000 });
const sess = (id: string, last = NOW - 1000) => ({ id, name: id, cwd: '/w', branch: 'main', source: 'cli' as const, startedAt: NOW - 1e6, lastEventAt: last });
const use = (p: Partial<UsageRec>): UsageRec => ({ key: Math.random().toString(), ts: NOW - 1000, sessionId: 'A', agentId: 'main', model: 'claude-opus-5-5', input: 10, output: 100, cacheWrite: 0, cacheWrite1h: 0, cacheRead: 890, costUsd: 0.5, ...p });

function mk() {
  const l = new LiveState(600_000);
  l.applySession(sess('A')); l.applySession(sess('B')); l.applySession(sess('C', NOW - 20 * 60_000));
  l.applyRegistry([reg('A', 'running'), reg('B', 'waiting'), reg('C', 'stale')]);
  return l;
}

describe('LiveState', () => {
  it('a card\'s last action carries a short command (the whole one is in the journal): snapshots stay light', () => {
    const l = mk();
    l.applyEvents([{ id: 'e1', ts: NOW - 10, sessionId: 'A', agentId: 'main', kind: 'tool_call', tool: 'Bash', target: 'x'.repeat(4000) }]);
    const last = l.snapshot(NOW).sessions.find(s => s.id === 'A')!.agents.find(a => a.id === 'main')!.last!;
    expect(last.target!.length).toBeLessThanOrEqual(301);
  });

  it('orders waiting before running before stale', () => {
    expect(mk().snapshot(NOW).sessions.map(s => s.id)).toEqual(['B', 'A', 'C']);
  });

  it('sub-agents of a stale session are stale; finished ones are done', () => {
    const l = mk();
    l.applyAgent('C', { id: 'X', parentId: 'main', type: 'Explore', description: 'd', task: 't', startedAt: NOW - 5000, finished: false });
    l.applyAgent('A', { id: 'Y', parentId: 'main', type: 'Plan', description: 'd', task: 't', startedAt: NOW - 5000, endedAt: NOW - 100, finished: true });
    const snap = l.snapshot(NOW);
    expect(snap.sessions.find(s => s.id === 'C')!.agents.find(a => a.id === 'X')!.status).toBe('stale');
    expect(snap.sessions.find(s => s.id === 'A')!.agents.find(a => a.id === 'Y')!.status).toBe('done');
    expect(snap.sessions.find(s => s.id === 'A')!.agents.find(a => a.id === 'main')!.status).toBe('running');
  });

  it('live sessions keep their first real source', () => {
    const l = new LiveState(600_000);
    l.applySession({ ...sess('X'), source: 'cli' });
    l.applySession({ ...sess('X'), source: 'sdk' });
    expect(l.snapshot(NOW).sessions[0].source).toBe('cli');
  });

  it('a chat from the dashboard makes the session Working, then Your turn (also for idle or closed sessions)', () => {
    const l = new LiveState(600_000);
    l.applySession(sess('I', NOW - 3 * 86_400_000));
    l.applyRegistry([{ ...reg('I', 'idle'), updatedAt: NOW - 3 * 86_400_000 }]);
    l.applySession(sess('C', NOW - 3 * 86_400_000)); // not in the registry: closed
    const st = (id: string) => l.snapshot(NOW).sessions.find(s => s.id === id)!;
    expect(st('I').statusSince).toBe(NOW - 3 * 86_400_000);
    l.setChat('I', true, NOW - 5000); l.setChat('C', true, NOW - 5000);
    expect(st('I')).toMatchObject({ status: 'running', statusSince: NOW - 5000 });
    expect(st('C')).toMatchObject({ status: 'running' });
    l.setChat('I', false, NOW - 1000); l.setChat('C', false, NOW - 1000);
    expect(st('I')).toMatchObject({ status: 'idle', statusSince: NOW - 1000 });
    expect(st('C')).toMatchObject({ status: 'idle', statusSince: NOW - 1000 });
  });

  it('a dashboard chat waiting for an Allow / Deny is Approval needed, then Working again after the answer', () => {
    const l = new LiveState(600_000);
    l.applySession(sess('W', NOW - 60_000));
    l.applyRegistry([{ ...reg('W', 'idle'), updatedAt: NOW - 60_000 }]);
    const st = () => l.snapshot(NOW).sessions.find(s => s.id === 'W')!;
    l.setChat('W', true, NOW - 5000);
    expect(st().status).toBe('running');
    // the bridge streamed a can_use_tool control_request
    l.setChatWaiting('W', true, NOW - 3000);
    expect(st()).toMatchObject({ status: 'waiting', statusSince: NOW - 3000, waitingFor: 'permission prompt' });
    expect(l.snapshot(NOW).kpis.needsYou).toBe(1);
    // the alert / attention list sees it like any other approval wait
    l.setAlertConfig({ stuckMin: 10, waitMin: 1 });
    expect(l.snapshot(NOW + 120_000).alerts.map(a => [a.kind, a.sessionId])).toContainEqual(['waiting', 'W']);
    // answered (Allow)
    l.setChatWaiting('W', false, NOW - 1000);
    expect(st()).toMatchObject({ status: 'running' });
    expect(st().waitingFor).toBeUndefined();
    // the run ends: any leftover question is gone
    l.setChatWaiting('W', true, NOW - 900); l.setChat('W', false, NOW - 500);
    expect(st().status).toBe('idle');
  });

  it('a dashboard chat whose process the registry reports waiting is Approval needed (question seen by the registry, not the stream)', () => {
    const l = new LiveState(600_000);
    l.applySession(sess('R', NOW - 60_000));
    l.applyRegistry([{ ...reg('R', 'idle'), updatedAt: NOW - 60_000 }]);
    l.setChat('R', true, NOW - 5000);
    l.applyRegistry([{ ...reg('R', 'waiting'), waitingFor: 'permission prompt', updatedAt: NOW - 2000 }]);
    expect(l.snapshot(NOW).sessions[0]).toMatchObject({ status: 'waiting', waitingFor: 'permission prompt' });
  });

  it('a chat waiting in its copy makes the conversation card Approval needed', () => {
    const l = new LiveState(600_000);
    l.applySession(sess('O', NOW - 60_000));
    l.applyRegistry([{ ...reg('O', 'idle'), updatedAt: NOW - 60_000 }]);
    l.setForkOf('K', 'O'); l.applySession({ ...sess('K', NOW - 100), source: 'sdk' });
    l.setChat('O', true, NOW - 5000); l.setChat('K', true, NOW - 5000);
    l.setChatWaiting('K', true, NOW - 2000);
    expect(l.snapshot(NOW).sessions.map(s => [s.id, s.status])).toEqual([['O', 'waiting']]);
  });

  it('a background copy that asks (the original is closed): the card carries its prompt, process and kind, with the copy id to answer / stop it', () => {
    const l = new LiveState(600_000);
    l.applySession(sess('O', NOW - 60_000));
    l.setForkOf('K', 'O'); l.applySession(sess('K', NOW - 100));
    l.applyRegistry([{ ...reg('K', 'waiting'), pid: 77, kind: 'bg', updatedAt: NOW - 2000 }]);
    l.setHookMode('K', 'default', NOW - 3000);
    l.setHookState('K', { ask: { tool: 'Bash', target: 'npm test', ts: NOW - 1500, id: 'a'.repeat(32), until: NOW + 60_000 } });
    const card = l.snapshot(NOW).sessions.find(s => s.id === 'O')!;
    expect(card.status).toBe('waiting');
    expect(card.permissionAsk).toMatchObject({ tool: 'Bash', target: 'npm test', id: 'a'.repeat(32), sessionId: 'K' });
    expect(card).toMatchObject({ pid: 77, kind: 'bg', stopId: 'K', stopKind: 'bg', hooked: true });
  });

  it('a background job asking for permission (file: working + tempo blocked, registry: waiting) is Approval needed with the hook\'s prompt, not Working', () => {
    const l = new LiveState(600_000);
    l.applySession(sess('P', NOW - 60_000));
    l.applyJobs([{ sessionId: 'P', name: 'P', cwd: '/w', state: 'working', tempo: 'blocked', needs: 'approve Bash: git fetch -q', createdAt: NOW - 1e5, updatedAt: NOW - 1500 } as never]);
    l.applyRegistry([{ ...reg('P', 'waiting'), waitingFor: 'permission prompt', pid: 77, kind: 'bg', updatedAt: NOW - 1500 }]);
    l.setHookState('P', { ask: { tool: 'Bash', target: 'git fetch -q', ts: NOW - 1500, id: 'b'.repeat(32), until: NOW + 500_000 } });
    const card = l.snapshot(NOW).sessions.find(s => s.id === 'P')!;
    expect(card.status).toBe('waiting');
    expect(card.waitingFor).toBe('permission prompt');
    expect(card.permissionAsk).toMatchObject({ tool: 'Bash', target: 'git fetch -q', id: 'b'.repeat(32) });
    // answered: the job works again and the registry says busy → Working
    l.applyJobs([{ sessionId: 'P', name: 'P', cwd: '/w', state: 'working', tempo: 'active', createdAt: NOW - 1e5, updatedAt: NOW - 500 } as never]);
    l.applyRegistry([{ ...reg('P', 'busy'), pid: 77, kind: 'bg', updatedAt: NOW - 500 }]);
    expect(l.snapshot(NOW).sessions.find(s => s.id === 'P')!.status).toBe('running');
  });

  it('an open session carries the Claude Code version its process runs; it goes when the process ends', () => {
    const l = new LiveState(600_000);
    l.applySession(sess('V', NOW - 60_000));
    l.applyRegistry([{ ...reg('V', 'idle'), kind: 'bg', version: '2.1.337' }]);
    expect(l.snapshot(NOW).sessions.find(s => s.id === 'V')!.ccVersion).toBe('2.1.337');
    l.applyRegistry([]);
    expect(l.snapshot(NOW).sessions.find(s => s.id === 'V')).not.toHaveProperty('ccVersion');
  });

  it('a background copy running for a closed original gives the card its version (the process that runs)', () => {
    const l = new LiveState(600_000);
    l.applySession(sess('O', NOW - 60_000));
    l.setForkOf('K', 'O'); l.applySession(sess('K', NOW - 100));
    l.applyRegistry([{ ...reg('K', 'idle'), pid: 77, kind: 'bg', version: '2.1.339' }]);
    expect(l.snapshot(NOW).sessions.find(s => s.id === 'O')).toMatchObject({ ccVersion: '2.1.339', stopId: 'K' });
  });

  it('Remote Control: an open session connected to claude.ai carries its link; it goes when the process ends', () => {
    const l = new LiveState(600_000);
    l.applySession(sess('R', NOW - 60_000));
    l.applyRegistry([{ ...reg('R', 'idle'), kind: 'bg', bridgeSessionId: 'session_01TestRemoteSession0000' }]);
    expect(l.snapshot(NOW).sessions.find(s => s.id === 'R')!.remoteUrl).toBe('https://claude.ai/code/session_01TestRemoteSession0000');
    l.applyRegistry([]);
    expect(l.snapshot(NOW).sessions.find(s => s.id === 'R')).not.toHaveProperty('remoteUrl');
  });
  it('Remote Control: a connected background copy gives its link to the original\'s card', () => {
    const l = new LiveState(600_000);
    l.applySession(sess('O', NOW - 60_000));
    l.setForkOf('K', 'O'); l.applySession(sess('K', NOW - 100));
    l.applyRegistry([{ ...reg('K', 'idle'), pid: 77, kind: 'bg', bridgeSessionId: 'session_01ABCDEFGHIJ' }]);
    expect(l.snapshot(NOW).sessions.find(s => s.id === 'O')!.remoteUrl).toBe('https://claude.ai/code/session_01ABCDEFGHIJ');
  });

  it('a background copy with a question while the original is open in a terminal: the card carries the copy question (its id) and Stop reaches the copy, not the terminal', () => {
    const l = new LiveState(600_000);
    l.applySession(sess('O', NOW - 60_000));
    l.setForkOf('K', 'O'); l.applySession(sess('K', NOW - 100));
    l.applyRegistry([{ ...reg('O', 'idle'), pid: 11, kind: 'interactive', updatedAt: NOW - 60_000 }, { ...reg('K', 'idle'), pid: 77, kind: 'bg', updatedAt: NOW - 2000 }]);
    l.applyJobs([{ sessionId: 'K', name: 'k', cwd: '/w', state: 'blocked', needs: 'push the commit?', createdAt: NOW - 1e5, updatedAt: NOW - 1000 } as never]);
    const card = l.snapshot(NOW).sessions.find(s => s.id === 'O')!;
    expect(card.status).toBe('waiting');
    expect(card.job).toMatchObject({ state: 'blocked', needs: 'push the commit?', sessionId: 'K' });
    expect(card).toMatchObject({ pid: 11, kind: 'interactive', stopId: 'K', stopKind: 'bg' });
    expect(l.answersJob('O')).toBe(true); // a reply from the chat goes on (to the copy)
  });

  it('a removed background session without a conversation stays removed when only its registry heartbeat moves', () => {
    const l = new LiveState(600_000);
    l.applyRegistry([{ ...reg('BG', 'idle'), kind: 'bg', updatedAt: NOW - 60_000 }]);
    l.hide('BG', NOW - 30_000);
    l.applyRegistry([{ ...reg('BG', 'idle'), kind: 'bg', updatedAt: NOW - 1000 }]);
    expect(l.snapshot(NOW).sessions.map(s => s.id)).not.toContain('BG');
    // a hydrated (restarted) state sees the same: still hidden
    const l2 = new LiveState(600_000);
    l2.hide('BG', NOW - 30_000);
    l2.applyRegistry([{ ...reg('BG', 'idle'), kind: 'bg', updatedAt: NOW - 1000 }]);
    expect(l2.snapshot(NOW).sessions.map(s => s.id)).not.toContain('BG');
  });

  it('the permission mode is shown and survives a meta update without one', () => {
    const l = new LiveState(600_000);
    l.applySession({ ...sess('M'), permissionMode: 'auto' });
    l.applySession(sess('M'));
    expect(l.snapshot(NOW).sessions[0].permissionMode).toBe('auto');
  });

  it('a session continued under a new id (moved to the background) shows once — the newer one', () => {
    const l = new LiveState(600_000);
    l.applySession({ ...sess('OLD', NOW - 30 * 60_000), startedAt: NOW - 3_600_000 });
    l.applySession({ ...sess('NEW', NOW - 1000), startedAt: NOW - 2 * 3_600_000, continuesFrom: 'OLD' }); // copied history: old start time
    l.applyRegistry([reg('OLD', 'idle'), { ...reg('NEW', 'running'), kind: 'bg' }]); // moved to the background
    const ids = l.snapshot(NOW).sessions.map(s => s.id);
    expect(ids).toContain('NEW'); expect(ids).not.toContain('OLD');
    expect(l.snapshot(NOW).sessions.find(s => s.id === 'NEW')!.continuesFrom).toBe('OLD');
    // but a dashboard copy (fork) never hides its original: it is shown inside it, as a branch
    const l2 = new LiveState(600_000);
    l2.applySession(sess('ORIG', NOW - 30 * 60_000));
    l2.applySession({ ...sess('COPY', NOW - 1000), continuesFrom: 'ORIG' });
    l2.setForkOf('COPY', 'ORIG');
    expect(l2.snapshot(NOW).sessions.map(s => s.id)).toEqual(['ORIG']);
    expect(l2.snapshot(NOW).sessions[0].branches?.map(b => b.id)).toEqual(['COPY']);
    // and if the old one is used again after the move, both show
    l.applySession({ ...sess('OLD', NOW - 500) });
    expect(l.snapshot(NOW).sessions.map(s => s.id)).toContain('OLD');
  });

  it('hooked: an open session whose process the hook has reported since it started (Claude Code loads hooks at start-up)', () => {
    const l = new LiveState(600_000);
    l.applySession(sess('H')); l.applySession(sess('X')); l.applySession(sess('Z'));
    l.applyRegistry([reg('H', 'waiting'), reg('X', 'waiting')]);
    l.setHookMode('H', 'default', NOW - 5000);
    l.setHookMode('X', 'default', NOW - 2e6); // from before this process started: an older run had the hook, this one not
    const by = (id: string) => l.snapshot(NOW).sessions.find(s => s.id === id)!;
    expect(by('H').hooked).toBe(true);
    expect(by('X').hooked).toBe(false);
    expect(by('Z').hooked).toBeUndefined(); // closed: no process to ask about
    l.setHookState('X', { ask: { tool: 'Bash', target: 'ls', ts: NOW - 100 } });
    expect(by('X').hooked).toBe(true);
  });

  it('a live mode from the hook wins over the transcript until the transcript reports a newer change', () => {
    const l = new LiveState(600_000);
    l.applySession({ ...sess('M'), permissionMode: 'auto' }, NOW - 60_000);
    l.setHookMode('M', 'default', NOW - 1000); // you pressed Shift+Tab
    expect(l.snapshot(NOW).sessions[0].permissionMode).toBe('default');
    l.applySession({ ...sess('M'), permissionMode: 'auto' }, NOW - 500); // same value again: no change, hook still wins
    expect(l.snapshot(NOW).sessions[0].permissionMode).toBe('default');
    l.applySession({ ...sess('M'), permissionMode: 'plan' }, NOW - 100); // a real newer change
    expect(l.snapshot(NOW).sessions[0].permissionMode).toBe('plan');
  });

  it('background jobs drive the status like `claude agents` — but only while the session really runs', () => {
    const l = new LiveState(600_000);
    const J = (sessionId: string, state: string, extra: object = {}) => ({ sessionId, name: sessionId, cwd: '/w', state, createdAt: NOW - 40 * 86_400_000, updatedAt: NOW - 1000, ...extra });
    l.applyJobs([J('B', 'blocked', { needs: 'Proceed?', detail: 'Proceed?' }), J('W', 'working', { detail: 'checking backups' }), J('D', 'done', { detail: 'Jenkins ok', updatedAt: NOW - 60_000 }),
      J('OLD', 'blocked', { needs: 'Start now?', updatedAt: NOW - 31 * 86_400_000 })]);
    l.applyRegistry([reg('B', 'idle'), reg('W', 'idle'), reg('D', 'idle')]); // OLD has no process any more
    const s = (id: string) => l.snapshot(NOW).sessions.find(x => x.id === id);
    expect(s('B')).toMatchObject({ status: 'waiting', waitingFor: 'Proceed?', job: { state: 'blocked', needs: 'Proceed?' }, kind: 'bg' });
    l.applyJobs([J('B', 'blocked', { needs: 'Proceed?', suggestedReply: 'yes', inFlight: { tasks: 2, queued: 1 } })]);
    expect(s('B')!.job).toMatchObject({ suggestedReply: 'yes', inFlight: { tasks: 2, queued: 1 } });
    expect(s('W')).toMatchObject({ status: 'running', job: { state: 'working', detail: 'checking backups' } });
    expect(s('D')).toMatchObject({ status: 'idle', statusSince: NOW - 60_000, job: { state: 'done', detail: 'Jenkins ok' } });
    // a month-old closed session whose job file still says "blocked" is not "needs input" — it is closed history
    expect(s('OLD')).toBeUndefined();
    // like `claude agents`: tempo "active" means working, even when the state says blocked
    l.applyJobs([J('A', 'blocked', { tempo: 'active', detail: 'reading files' })]);
    l.applyRegistry([reg('B', 'idle'), reg('W', 'idle'), reg('D', 'idle'), reg('A', 'idle')]);
    expect(s('A')).toMatchObject({ status: 'running', job: { state: 'working' } });
    // continued with no message (Remote Control): Claude Code's file says working, its tempo and the registry say it waits
    l.applyJobs([J('R', 'working', { tempo: 'blocked', detail: '(idle — send a prompt to start)', needs: 'send a prompt to start' })]);
    l.applyRegistry([reg('B', 'idle'), reg('W', 'idle'), reg('D', 'idle'), reg('A', 'idle'), reg('R', 'idle')]);
    expect(s('R')!.status).toBe('idle');
  });

  it('a closed background job keeps no question on its card (nothing can answer it); an answered one is no reason for a later prompt', () => {
    const l = new LiveState(600_000);
    l.applySession(sess('C', NOW - 60_000));
    l.applyJobs([{ sessionId: 'C', name: 'C', cwd: '/w', state: 'blocked', needs: 'Which env?', suggestedReply: 'prod', createdAt: NOW - 1e5, updatedAt: NOW - 50_000 } as never]);
    l.applyRegistry([]); // its process ended
    const c = l.snapshot(NOW).sessions.find(x => x.id === 'C')!;
    expect(c.status).toBe('ended');
    expect(c.job?.state).not.toBe('blocked');
    expect(c.job?.needs).toBeUndefined();
    expect(c.waitingFor).toBeUndefined();
    // open again, the question answered (a prompt after the file), then a permission prompt: that prompt is the reason
    const l2 = new LiveState(600_000);
    l2.applySession(sess('Q', NOW - 60_000));
    l2.applyJobs([{ sessionId: 'Q', name: 'Q', cwd: '/w', state: 'blocked', needs: 'Which env?', createdAt: NOW - 1e5, updatedAt: NOW - 50_000 } as never]);
    l2.applyEvents([{ id: 'p', ts: NOW - 40_000, sessionId: 'Q', agentId: 'main', kind: 'prompt', target: 'prod' }]);
    l2.applyRegistry([{ ...reg('Q', 'waiting'), waitingFor: 'approve Bash' } as never]);
    expect(l2.snapshot(NOW).sessions.find(x => x.id === 'Q')!.waitingFor).toBe('approve Bash');
  });

  it('a job file that still says "blocked" after the session moved on (you answered in the terminal) is not "Needs you"', () => {
    const l = new LiveState(600_000);
    l.applyJobs([{ sessionId: 'S', name: 'S', cwd: '/w', state: 'blocked', tempo: 'blocked', needs: 'reply yes to push', detail: 'awaiting yes', createdAt: NOW - 3 * 86_400_000, updatedAt: NOW - 2 * 86_400_000 }]);
    l.applyRegistry([reg('S', 'running')]);
    const s = () => l.snapshot(NOW).sessions.find(x => x.id === 'S')!;
    // nothing newer than the job file yet: it still waits for you
    expect(s()).toMatchObject({ status: 'waiting', job: { state: 'blocked', needs: 'reply yes to push' } });
    // your prompt and Claude's work after it: the question was answered, the stale question is gone
    l.applyEvents([{ id: 'p', ts: NOW - 60_000, sessionId: 'S', agentId: 'main', kind: 'prompt', target: 'go on' }, { id: 't', ts: NOW - 5000, sessionId: 'S', agentId: 'main', kind: 'tool_call', tool: 'Bash' }]);
    expect(s().status).toBe('running');
    expect(s().job?.state).not.toBe('blocked');
    expect(s().job?.needs).toBeUndefined();
    // answered and the turn finished, the file still unchanged: the process decides (idle → not working, not needs you)
    l.applyRegistry([reg('S', 'idle')]);
    expect(['idle', 'done']).toContain(s().status);
    l.applyRegistry([reg('S', 'running')]);
    // the job file catches up and asks again: needs you again
    l.applyJobs([{ sessionId: 'S', name: 'S', cwd: '/w', state: 'blocked', tempo: 'blocked', needs: 'push now?', createdAt: NOW - 3 * 86_400_000, updatedAt: NOW - 1000 }]);
    expect(s()).toMatchObject({ status: 'waiting', job: { state: 'blocked', needs: 'push now?' } });
  });

  it('a working background job counts "Working" from when it started working, not from its last event', () => {
    const l = new LiveState(600_000);
    l.applyJobs([{ sessionId: 'W', name: 'W', cwd: '/w', state: 'working', createdAt: NOW - 86_400_000, updatedAt: NOW - 30_000 }]);
    l.applyRegistry([{ ...reg('W', 'running'), updatedAt: NOW - 600_000 }]);
    l.applyEvents([{ id: 'e', ts: NOW - 2000, sessionId: 'W', agentId: 'main', kind: 'tool_call', tool: 'Bash' }]);
    expect(l.snapshot(NOW).sessions.find(s => s.id === 'W')).toMatchObject({ status: 'running', statusSince: NOW - 600_000 });
  });

  it('a session still open in a terminal is never hidden, even if a newer copy continues it', () => {
    const l = new LiveState(600_000);
    l.applySession(sess('A', NOW - 30 * 60_000));
    l.applySession({ ...sess('B', NOW - 1000), continuesFrom: 'A' });
    l.applyRegistry([reg('A', 'idle'), reg('B', 'running')]);
    expect(l.snapshot(NOW).sessions.map(x => x.id)).toEqual(expect.arrayContaining(['A', 'B']));
  });

  it('after a restart the hook mode (newer than the transcript line) still wins', () => {
    const l = new LiveState(600_000);
    l.applySession({ ...sess('M', NOW - 3_600_000), permissionMode: 'auto' }); // hydrate: transcript last touched an hour ago
    l.setHookMode('M', 'plan', NOW - 60_000);
    expect(l.snapshot(NOW).sessions[0].permissionMode).toBe('plan');
  });

  it('hidden sessions leave the snapshot until they show new activity', () => {
    const l = mk();
    l.hide('B', NOW - 500);
    expect(l.snapshot(NOW).sessions.map(s => s.id)).not.toContain('B');
    l.applySession(sess('B', NOW - 100));
    expect(l.snapshot(NOW).sessions.map(s => s.id)).toContain('B');
  });

  it('sessions missing from the registry are ended and drop out after 24 h', () => {
    const l = new LiveState(600_000);
    l.applySession(sess('OLD', NOW - 25 * 3_600_000));
    l.applySession(sess('RECENT', NOW - 3_600_000));
    l.applyRegistry([]);
    const s = l.snapshot(NOW).sessions;
    expect(s.map(x => [x.id, x.status])).toEqual([['RECENT', 'ended']]);
  });

  it('while it works, the card says how many tokens Claude wrote this turn (output since your last prompt), as the terminal\'s ↓ count', () => {
    const l = mk();
    l.applyEvents([{ id: 'p1', ts: NOW - 30_000, sessionId: 'A', agentId: 'main', kind: 'prompt', target: 'fix it' }]);
    l.applyUsage([use({ ts: NOW - 40_000, output: 999 }), use({ ts: NOW - 20_000, output: 700 }), use({ ts: NOW - 10_000, output: 500, agentId: 'sub1' })]);
    expect(l.snapshot(NOW).sessions.find(s => s.id === 'A')!.turnOutputTokens).toBe(1200);
    // a new prompt starts again
    l.applyEvents([{ id: 'p2', ts: NOW - 5000, sessionId: 'A', agentId: 'main', kind: 'prompt', target: 'and this' }]);
    l.applyUsage([use({ ts: NOW - 2000, output: 40 })]);
    expect(l.snapshot(NOW).sessions.find(s => s.id === 'A')!.turnOutputTokens).toBe(40);
    // not working: not shown
    expect(l.snapshot(NOW).sessions.find(s => s.id === 'C')!.turnOutputTokens).toBeUndefined();
  });

  it('tokensPerMin counts only the last 60 s; needsYou counts waiting', () => {
    const l = mk();
    l.applyUsage([use({}), use({ ts: NOW - 120_000 })]);
    const k = l.snapshot(NOW).kpis;
    expect(k.tokensPerMin).toBe(110); // input + output (+ cache writes); cache reads excluded
    expect(k.needsYou).toBe(1);
  });

  it('events update agent toolCalls/last and session lastEventAt', () => {
    const l = mk();
    const e: AvEvent = { id: 'e', ts: NOW - 10, sessionId: 'A', agentId: 'main', kind: 'tool_call', tool: 'Bash', target: 'ls' };
    l.applyEvents([e]);
    const a = l.snapshot(NOW).sessions.find(s => s.id === 'A')!;
    expect(a.lastEventAt).toBe(NOW - 10);
    expect(a.agents.find(x => x.id === 'main')).toMatchObject({ toolCalls: 1, last: { tool: 'Bash', target: 'ls' } });
  });

  it('session and agent tokens count new tokens only; cache reads are tracked separately', () => {
    const l = mk();
    l.applyUsage([use({}), use({ cacheWrite: 40, cacheWrite1h: 2 })]);
    const s = l.snapshot(NOW).sessions.find(x => x.id === 'A')!;
    expect(s.tokens).toBe(110 + 152);
    expect(s.cacheReadTokens).toBe(2 * 890);
    expect(s.agents.find(a => a.id === 'main')!.tokens).toBe(262);
    expect(l.snapshot(NOW).kpis.tokensToday).toBe(262);
  });

  it('seedTotals can also seed tool calls, overriding what the replayed events counted', () => {
    const l = mk();
    l.applyAgent('A', { id: 'Y', parentId: 'main', type: 'Plan', description: 'd', task: 't', startedAt: NOW - 5000, finished: true, endedAt: NOW - 100 });
    l.applyEvents([{ id: 'e', ts: NOW - 200, sessionId: 'A', agentId: 'Y', kind: 'tool_call', tool: 'Bash' }]);
    l.seedTotals('A', 'Y', 5000, 20);
    expect(l.snapshot(NOW).sessions.find(x => x.id === 'A')!.agents.find(a => a.id === 'Y')!.toolCalls).toBe(20);
  });

  it('context % uses the model\'s window: a 200k model (Haiku 4.5) is not read against 1M', () => {
    const l = mk();
    l.applyUsage([use({ model: 'claude-haiku-4-5-20251001', input: 0, cacheRead: 180_000, cacheWrite: 0 })]);
    expect(l.snapshot(NOW).sessions.find(s => s.id === 'A')!.contextPct).toBeCloseTo(90);
  });

  describe('context window per session', () => {
    const ctxOf = (l: LiveState) => l.snapshot(NOW).sessions.find(s => s.id === 'A')!.contextPct;
    const req = (model: string, c: number, ts = NOW - 1000) => use({ model, ts, input: 0, cacheRead: c, cacheWrite: 0 });

    it('older models without native 1M are read against 200k (Sonnet 4.6, Haiku 4.5, Opus 4.5 / 4.6)', () => {
      for (const m of ['claude-sonnet-4-6', 'claude-sonnet-4-20250514', 'claude-haiku-4-5-20251001', 'claude-opus-4-5-20251101', 'claude-opus-4-6']) {
        const l = mk(); l.applyUsage([req(m, 150_000)]);
        expect(ctxOf(l), m).toBeCloseTo(75);
      }
    });
    it('a session that once used more than 200k is on a 1M window', () => {
      const l = mk(); l.applyUsage([req('claude-sonnet-4-6', 400_000, NOW - 2000), req('claude-sonnet-4-6', 300_000)]);
      expect(ctxOf(l)).toBeCloseTo(30);
    });
    it('native 1M models are read against 1M (Opus 4.7+, Sonnet 5+, Haiku 5+, Fable, Mythos)', () => {
      for (const m of ['claude-opus-5-5', 'claude-opus-4-7', 'claude-sonnet-5', 'claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-fable-5-1', 'claude-mythos-5']) {
        const l = mk(); l.applyUsage([req(m, 150_000)]);
        expect(ctxOf(l), m).toBeCloseTo(15);
      }
    });
    it('a [1m] model id is read against 1M', () => {
      const l = mk(); l.applyUsage([req('claude-sonnet-4-6[1m]', 300_000)]);
      expect(ctxOf(l)).toBeCloseTo(30);
    });
    it('an older big request arriving later still moves the session to 1M', () => {
      const l = mk(); l.applyUsage([req('claude-sonnet-4-6', 150_000)]); l.applyUsage([req('claude-sonnet-4-6', 400_000, NOW - 5000)]);
      expect(ctxOf(l)).toBeCloseTo(15);
    });
    it('seedContext takes the session max: Sonnet 4.6 at 150k after a 400k peak is 15%', () => {
      const l = mk(); l.seedContext('A', NOW - 3 * 86_400_000, 'claude-sonnet-4-6', 150_000, 400_000);
      expect(ctxOf(l)).toBeCloseTo(15);
      const l2 = mk(); l2.seedContext('A', NOW - 3 * 86_400_000, 'claude-sonnet-4-6', 150_000, 150_000);
      expect(ctxOf(l2)).toBeCloseTo(75);
    });
  });

  describe('context limit and compaction', () => {
    const snapA = (l: LiveState, now = NOW) => l.snapshot(now).sessions.find(s => s.id === 'A')!;
    const req = (model: string, c: number, ts = NOW - 60_000) => use({ model, ts, input: 0, cacheRead: c, cacheWrite: 0 });
    const compact = (ts: number, trigger = 'auto', agentId = 'main'): AvEvent => ({ id: `c${ts}`, ts, sessionId: 'A', agentId, kind: 'compact', tool: 'Compact', target: trigger, snippet: `${trigger} · 969.2k → 49.1k tokens` });

    it('contextLevel follows Claude Code: low from window - 53k, full from the auto-compact threshold (window - 33k)', () => {
      const lvl = (model: string, c: number) => { const l = mk(); l.applyUsage([req(model, c)]); const s = snapA(l); return [s.contextLevel, s.contextLeftPct]; };
      // the % is /context's Free space: (window − used − 33k autocompact buffer) / window
      expect(lvl('claude-sonnet-4-6', 146_000)).toEqual([undefined, 11]);
      expect(lvl('claude-sonnet-4-6', 147_000)).toEqual(['low', 10]);
      expect(lvl('claude-sonnet-4-6', 167_000)).toEqual(['full', 0]);
      expect(lvl('claude-haiku-5-5', 150_000)).toEqual([undefined, 82]);
      expect(lvl('claude-opus-5-5', 946_000)).toEqual([undefined, 2]);
      expect(lvl('claude-opus-5-5', 950_000)).toEqual(['low', 2]);
      expect(lvl('claude-opus-5-5', 990_000)).toEqual(['full', 0]);
    });

    it('a compaction after the last main request clears the stale %, then the next request brings the real one', () => {
      const l = mk();
      l.applyUsage([req('claude-opus-5-5', 970_000, NOW - 120_000)]);
      expect(snapA(l).contextLevel).toBe('full');
      l.applyEvents([compact(NOW - 60_000)]);
      let s = snapA(l);
      expect(s.contextPct).toBeUndefined();
      expect(s.contextLevel).toBeUndefined();
      expect(s.compaction).toEqual({ at: NOW - 60_000, trigger: 'auto', pending: true });
      l.applyUsage([req('claude-opus-5-5', 107_000, NOW - 30_000)]);
      s = snapA(l);
      expect(s.contextPct).toBeCloseTo(10.7);
      expect(s.contextLevel).toBeUndefined();
      expect(s.compaction).toEqual({ at: NOW - 60_000, trigger: 'auto' });
    });

    it('an older compaction (replayed events) does not hide a newer request; a sub-agent compaction is not the session\'s', () => {
      const l = mk();
      l.applyUsage([req('claude-opus-5-5', 500_000, NOW - 1000)]);
      l.applyEvents([compact(NOW - 3_600_000, 'manual'), compact(NOW - 500, 'auto', 'sub1')]);
      const s = snapA(l);
      expect(s.contextPct).toBeCloseTo(50);
      expect(s.compaction).toEqual({ at: NOW - 3_600_000, trigger: 'manual' });
    });

    it('matches /context: 115.8k of a 400k window = 29% used, Free space 63%; 86.2k = 22% used, 70% free', () => {
      for (const [t, left, used, free] of [[115_800, 71, 29, 63], [86_200, 78, 22, 70]]) {
        const l = mk();
        l.applyUsage([req('claude-opus-5-5', t, NOW - 60_000)]);
        l.setStatusline('A', { ts: NOW - 50_000, contextLeftPct: left });
        const s = snapA(l);
        expect(s.contextPct).toBeCloseTo(used);
        expect(s.contextLeftPct).toBe(free);
        expect(s.contextTokens).toBe(t);
        expect(s.contextWindow).toBe(400_000);
      }
    });
    it("Claude Code's own statusline wins when it is as new as the last request (a smaller auto-compact window)", () => {
      const l = mk();
      l.applyUsage([req('claude-opus-5-5', 73_800, NOW - 60_000)]);
      expect(snapA(l).contextLeftPct).toBe(89); // read against 1M: (1M − 73.8k − 33k) / 1M
      l.setStatusline('A', { ts: NOW - 50_000, contextLeftPct: 82 });
      expect(snapA(l).contextLeftPct).toBe(74); // 82 % left less the 33k buffer of a ~410k window
      expect(snapA(l)).toMatchObject({ contextTokens: 73_800 });
      expect(snapA(l).contextPct).toBeCloseTo(18);
    });

    it('the window learned from the statusline carries to later requests it has not seen yet', () => {
      const l = mk();
      l.applyUsage([req('claude-opus-5-5', 72_000, NOW - 60_000)]);
      l.setStatusline('A', { ts: NOW - 50_000, contextLeftPct: 82 }); // 72k = 18% → a 400k window
      l.applyUsage([req('claude-opus-5-5', 200_000, NOW - 10_000)]);
      const s = snapA(l);
      expect(s.contextPct).toBeCloseTo(50);
      expect(s.contextLeftPct).toBe(42); // (400k − 200k − 33k) / 400k
      expect(s).toMatchObject({ contextTokens: 200_000, contextWindow: 400_000 });
      expect(s.contextLevel).toBeUndefined();
      l.applyUsage([req('claude-opus-5-5', 350_000, NOW - 5_000)]); // within 53k of 400k
      expect(snapA(l).contextLevel).toBe('low');
      l.applyUsage([req('claude-opus-5-5', 370_000, NOW - 4_000)]); // within 33k
      expect(snapA(l).contextLevel).toBe('full');
    });

    it('a statusline read before its request is ingested is paired with that request, not the one before', () => {
      const l = mk();
      l.applyUsage([req('claude-opus-5-5', 100_000, NOW - 60_000)]);
      l.setStatusline('A', { ts: NOW - 29_000, contextLeftPct: 50 }); // shows R2, which the ingester has not read yet
      l.applyUsage([req('claude-opus-5-5', 200_000, NOW - 30_000)]);   // R2: 200k = 50% of 400k
      const s = snapA(l);
      expect(s.contextLeftPct).toBe(42);
      expect(s.contextLevel).toBeUndefined();
      l.applyUsage([req('claude-opus-5-5', 300_000, NOW - 10_000)]);
      expect(snapA(l).contextLeftPct).toBe(17);
    });

    it('nothing is learned while a compaction waits for its first request, or from a small context', () => {
      const l = mk();
      l.applyUsage([req('claude-opus-5-5', 600_000, NOW - 60_000)]);
      l.applyEvents([compact(NOW - 50_000)]);
      l.setStatusline('A', { ts: NOW - 40_000, contextLeftPct: 92 });
      l.applyUsage([req('claude-opus-5-5', 300_000, NOW - 10_000)]);
      expect(snapA(l).contextPct).toBeCloseTo(30); // the model's 1M, not 600k / 8%
      const l2 = mk();
      l2.applyUsage([req('claude-opus-5-5', 20_000, NOW - 60_000)]);
      l2.setStatusline('A', { ts: NOW - 50_000, contextLeftPct: 95 });
      l2.applyUsage([req('claude-opus-5-5', 370_000, NOW - 10_000)]);
      expect(snapA(l2).contextPct).toBeCloseTo(37);
    });

    it('a switch to another model forgets the learned window', () => {
      const l = mk();
      l.applyUsage([req('claude-opus-5-5', 72_000, NOW - 60_000)]);
      l.setStatusline('A', { ts: NOW - 50_000, contextLeftPct: 82 });
      l.applyUsage([req('claude-sonnet-5-5', 100_000, NOW - 10_000)]);
      expect(snapA(l).contextPct).toBeCloseTo(10);
    });

    it('a statusline older than the last request (and nothing learned) leaves the computed value', () => {
      const l = mk();
      l.setStatusline('A', { ts: NOW - 90_000 });
      l.applyUsage([req('claude-opus-5-5', 73_800, NOW - 60_000)]);
      l.setStatusline('A', { ts: NOW - 70_000, contextLeftPct: 50 });
      expect(snapA(l).contextLeftPct).toBe(89); // (1M − 73.8k − 33k) / 1M
    });

    it('a compaction seen before the seeded context (hydrate order) still wins when it is newer', () => {
      const l = mk();
      l.applyEvents([compact(NOW - 60_000)]);
      l.seedContext('A', NOW - 120_000, 'claude-opus-5-5', 970_000);
      expect(snapA(l).contextPct).toBeUndefined();
      expect(snapA(l).compaction?.pending).toBe(true);
    });
  });

  it('seedContext restores context % for sessions idle longer than the usage replay window', () => {
    const l = mk();
    l.seedContext('NOPE', NOW, 'claude-opus-5-5', 1);
    expect(l.snapshot(NOW).sessions.some(s => s.id === 'NOPE')).toBe(false);
    l.seedContext('A', NOW - 3 * 86_400_000, 'claude-opus-5-5', 500_000);
    expect(l.snapshot(NOW).sessions.find(s => s.id === 'A')!.contextPct).toBeCloseTo(50);
  });

  it('an idle session counts its idle time from its last real activity, not from an old registry status', () => {
    const l = new LiveState(600_000);
    l.applySession(sess('A', NOW - 3 * 3_600_000));
    l.applyRegistry([{ ...reg('A', 'idle'), updatedAt: NOW - 4 * 86_400_000 }]);
    l.applyEvents([{ id: 'e', ts: NOW - 3 * 3_600_000, sessionId: 'A', agentId: 'main', kind: 'tool_call', tool: 'Bash' }]);
    expect(l.snapshot(NOW).sessions.find(s => s.id === 'A')!.statusSince).toBe(NOW - 3 * 3_600_000);
  });

  it('a finished sub-agent that wakes up again (its own background work) counts as running until it goes quiet', () => {
    const l = mk();
    l.applyAgent('A', { id: 'Y', parentId: 'main', type: 'general-purpose', description: 'watcher', task: '', startedAt: NOW - 3_600_000, endedAt: NOW - 1_800_000, finished: true });
    l.applyEvents([{ id: 'e', ts: NOW - 120_000, sessionId: 'A', agentId: 'Y', kind: 'narration', snippet: 'still waiting on builds' }]);
    const st = (now: number) => l.snapshot(now).sessions.find(s => s.id === 'A')!.agents.find(a => a.id === 'Y')!.status;
    expect(st(NOW)).toBe('running');
    expect(st(NOW + 15 * 60_000)).toBe('done'); // quiet for long enough: done again, not "no response"
  });

  it('a sub-agent woken again that finished again is done, also when its first done event is replayed after it', () => {
    const l = mk();
    l.applyAgent('A', { id: 'Y', parentId: 'main', type: 'general-purpose', description: 'qa', task: '', startedAt: NOW - 600_000, endedAt: NOW - 1000, finished: true });
    l.applyEvents([
      { id: 'e', ts: NOW - 1500, sessionId: 'A', agentId: 'Y', kind: 'tool_call', tool: 'SubagentHandback' },
      { id: 'Y:done', ts: NOW - 60_000, sessionId: 'A', agentId: 'Y', kind: 'agent_done', tool: 'Done' }, // the first end, replayed after a restart
    ]);
    expect(l.snapshot(NOW).sessions.find(s => s.id === 'A')!.agents.find(a => a.id === 'Y')!.status).toBe('done');
  });

  it('context % from the latest main usage over a 1M window', () => {
    const l = mk();
    l.applyUsage([use({ input: 1000, cacheRead: 199_000, cacheWrite: 50_000 })]);
    expect(l.snapshot(NOW).sessions.find(s => s.id === 'A')!.contextPct).toBeCloseTo(25);
  });

  it('seeded totals survive and window-only usage does not double count', () => {
    const l = mk();
    l.applyAgent('A', { id: 'Y', parentId: 'main', type: 'Plan', description: 'd', task: 't', startedAt: NOW - 5000, finished: false });
    l.seedTotals('A', 'Y', 5000);
    l.seedSessionTotals('A', 9000, 2.5);
    l.applyUsage([use({ agentId: 'Y' })], { totals: false });
    const s = l.snapshot(NOW).sessions.find(x => x.id === 'A')!;
    expect(s.agents.find(a => a.id === 'Y')!.tokens).toBe(5000);
    expect(s.tokens).toBe(9000);
    expect(l.snapshot(NOW).kpis.tokensPerMin).toBe(110);
  });

  it('registry-stale but transcript still active → running', () => {
    const l = new LiveState(600_000);
    l.applySession(sess('A', NOW - 5_000));
    l.applyRegistry([reg('A', 'stale')]);
    l.applyEvents([{ id: 'x', ts: NOW - 5_000, sessionId: 'A', agentId: 'main', kind: 'tool_call', tool: 'Bash' }]);
    expect(l.snapshot(NOW).sessions[0].status).toBe('running');
    expect(l.snapshot(NOW + 20 * 60_000).sessions[0].status).toBe('stale');
  });

  it('order is stable within a status group (by start time), not by last event', () => {
    const l = new LiveState(600_000);
    l.applySession({ ...sess('OLD'), startedAt: NOW - 9e6 }); l.applySession({ ...sess('NEW'), startedAt: NOW - 1e6 });
    l.applyRegistry([reg('OLD', 'running'), reg('NEW', 'running')]);
    const first = l.snapshot(NOW).sessions.map(s => s.id);
    l.applyEvents([{ id: 'z', ts: NOW, sessionId: 'OLD', agentId: 'main', kind: 'tool_call', tool: 'Bash' }]);
    expect(l.snapshot(NOW).sessions.map(s => s.id)).toEqual(first);
    expect(first).toEqual(['NEW', 'OLD']);
  });

  it('tracks skills and MCP servers per agent and per session', () => {
    const l = mk();
    const e = (id: string, tool: string, target?: string) => ({ id, ts: NOW - 5, sessionId: 'A', agentId: 'main', kind: 'tool_call' as const, tool, ...(target ? { target } : {}) });
    l.applyEvents([e('1', 'Skill', 'dataviz'), e('2', 'mcp__jenkins__getJob'), e('3', 'mcp__jenkins__getBuild'), e('4', 'Skill', 'pdf'), e('5', 'Bash', 'ls')]);
    const s = l.snapshot(NOW).sessions.find(x => x.id === 'A')!;
    expect(s.agents.find(a => a.id === 'main')).toMatchObject({ skills: ['dataviz', 'pdf'], mcpServers: ['jenkins'] });
    expect(s).toMatchObject({ skills: ['dataviz', 'pdf'], mcpServers: ['jenkins'] });
  });

  it('statusSince tracks when the current status began', () => {
    const l = new LiveState(600_000);
    l.applySession(sess('A'));
    l.applyRegistry([{ ...reg('A', 'running'), updatedAt: NOW - 50_000 }]);
    l.applyRegistry([{ ...reg('A', 'waiting'), updatedAt: NOW - 20_000 }]);
    l.applyRegistry([{ ...reg('A', 'waiting'), updatedAt: NOW - 1_000 }]);
    expect(l.snapshot(NOW).sessions[0]).toMatchObject({ status: 'waiting', statusSince: NOW - 20_000 });
  });

  it('main agent starts when the session starts (not when it was first seen)', () => {
    const l = new LiveState(600_000);
    l.applyEvents([{ id: 'x', ts: NOW, sessionId: 'A', agentId: 'main', kind: 'tool_call', tool: 'Bash' }]);
    l.applySession({ ...sess('A'), startedAt: NOW - 3_600_000 });
    expect(l.snapshot(NOW).sessions[0].agents.find(a => a.id === 'main')!.startedAt).toBe(NOW - 3_600_000);
  });

  it('keeps how long the last turn took, and Claude Code\'s recap until you write again', () => {
    const l = mk();
    l.applyEvents([{ id: 't1', ts: NOW - 900, sessionId: 'A', agentId: 'main', kind: 'turn', durationMs: 30_000 }, { id: 't2', ts: NOW - 500, sessionId: 'A', agentId: 'main', kind: 'turn', durationMs: 452_574 },
      { id: 'r1', ts: NOW - 400, sessionId: 'A', agentId: 'main', kind: 'recap', snippet: 'Goal: ship it. Next: reload.' }]);
    const a = () => l.snapshot(NOW).sessions.find(s => s.id === 'A')!;
    expect(a().lastTurn).toEqual({ ms: 452_574, ts: NOW - 500 });
    expect(a().recap).toEqual({ text: 'Goal: ship it. Next: reload.', ts: NOW - 400 });
    // you wrote again: the recap is old news
    l.applyEvents([{ id: 'p9', ts: NOW - 100, sessionId: 'A', agentId: 'main', kind: 'prompt', target: 'next thing' }]);
    expect(a().recap).toBeUndefined();
  });

  it('keeps the latest user prompt per session', () => {
    const l = mk();
    l.applyEvents([{ id: 'p1', ts: NOW - 50, sessionId: 'A', agentId: 'main', kind: 'prompt', target: 'first ask' }, { id: 'p2', ts: NOW - 10, sessionId: 'A', agentId: 'main', kind: 'prompt', target: 'fix the drawer' }]);
    expect(l.snapshot(NOW).sessions.find(s => s.id === 'A')!.lastPrompt).toEqual({ text: 'fix the drawer', ts: NOW - 10 });
  });

  it('a compaction summary or interrupt marker already stored as a prompt never becomes the last prompt', () => {
    const l = mk();
    l.applyEvents([
      { id: 'p1', ts: NOW - 50, sessionId: 'A', agentId: 'main', kind: 'prompt', target: 'fix the drawer' },
      { id: 'p2', ts: NOW - 40, sessionId: 'A', agentId: 'main', kind: 'prompt', target: 'This session is being continued from a previous conversation that ran out of context. The summary below…' },
      { id: 'p3', ts: NOW - 30, sessionId: 'A', agentId: 'main', kind: 'prompt', target: '[Request interrupted by user for tool use]' },
    ]);
    expect(l.snapshot(NOW).sessions.find(s => s.id === 'A')!.lastPrompt).toEqual({ text: 'fix the drawer', ts: NOW - 50 });
  });

  it('an older stored prompt with a dragged-in screenshot path shows just the file name', () => {
    const l = mk();
    l.applyEvents([{ id: 'p1', ts: NOW - 50, sessionId: 'A', agentId: 'main', kind: 'prompt', target: "'/var/folders/pd/x/T/TemporaryItems/N/Screenshot 1.png' why" }]);
    expect(l.snapshot(NOW).sessions.find(s => s.id === 'A')!.lastPrompt!.text).toBe('[Screenshot 1.png] why');
  });

  it('registry does not overwrite a user-chosen session name', () => {
    const l = new LiveState(600_000);
    l.applySession({ ...sess('A'), name: 'My own name', customName: true });
    l.applyRegistry([{ ...reg('A', 'idle'), name: 'derived-name', nameSource: 'derived' }]);
    expect(l.snapshot(NOW).sessions[0].name).toBe('My own name');
  });

  it('an automatic registry name (derived) never replaces the name the transcript gave, so it does not flip while running', () => {
    const l = new LiveState(600_000);
    l.applySession({ ...sess('A'), name: 'qa-chat' });
    l.applyRegistry([{ ...reg('A', 'running'), name: 'qa-chat-1e', nameSource: 'derived' }]);
    expect(l.snapshot(NOW).sessions[0].name).toBe('qa-chat');
    l.applySession({ ...sess('A'), name: 'qa-chat' });
    expect(l.snapshot(NOW).sessions[0].name).toBe('qa-chat');
    l.applyRegistry([{ ...reg('A', 'running'), name: 'Picked by me', nameSource: 'user' }]);
    expect(l.snapshot(NOW).sessions[0].name).toBe('Picked by me');
  });

  it('shows registry sessions that have no transcript yet (e.g. stuck on a dialog)', () => {
    const l = new LiveState(600_000);
    l.applyRegistry([{ pid: 7, sessionId: 'NEW', cwd: '/w/repo', name: 'platform-ops-fd', status: 'waiting', waitingFor: 'dialog open', kind: 'interactive', startedAt: NOW - 5000, updatedAt: NOW - 4000 }]);
    const s = l.snapshot(NOW).sessions.find(x => x.id === 'NEW')!;
    expect(s).toMatchObject({ name: 'platform-ops-fd', cwd: '/w/repo', status: 'waiting', waitingFor: 'dialog open', kind: 'interactive', hasConversation: false, pid: 7 });
    expect(l.snapshot(NOW).kpis.needsYou).toBe(1);
  });

  it('sessions seen in transcripts have a conversation', () => {
    const l = mk();
    expect(l.snapshot(NOW).sessions.find(x => x.id === 'A')!.hasConversation).toBe(true);
  });
  it('session and agents report the model of their latest request (fast mode flagged)', () => {
    const l = mk();
    l.applyAgent('A', { id: 'S1', parentId: 'main', type: 'Explore', description: 'd', task: 't', startedAt: NOW - 5000, finished: false });
    l.applyUsage([
      use({ ts: NOW - 3000, model: 'claude-sonnet-5-5' }),
      use({ ts: NOW - 1000, model: 'claude-opus-5-5', speed: 'fast' }),
      use({ ts: NOW - 2000, model: 'claude-fable-5-2' }), // older, arrives late: ignored
      use({ ts: NOW - 500, agentId: 'S1', model: 'claude-haiku-5-5' }),
    ], { totals: false });
    const a = l.snapshot(NOW).sessions.find(s => s.id === 'A')!;
    expect(a.model).toBe('claude-opus-5-5');
    expect(a.fast).toBe(true);
    expect(a.agents.find(x => x.id === 'S1')!.model).toBe('claude-haiku-5-5');
    // usage can arrive before the sub-agent's meta, and meta re-applies must not drop the model
    l.applyUsage([use({ ts: NOW - 400, agentId: 'S2', model: 'claude-sonnet-5-5' })], { totals: false });
    l.applyAgent('A', { id: 'S2', parentId: 'main', type: 'Plan', description: 'd', task: 't', startedAt: NOW - 5000, finished: false });
    l.applyAgent('A', { id: 'S1', parentId: 'main', type: 'Explore', description: 'd', task: 't', startedAt: NOW - 5000, finished: false });
    const a2 = l.snapshot(NOW).sessions.find(s => s.id === 'A')!;
    expect(a2.agents.find(x => x.id === 'S2')!.model).toBe('claude-sonnet-5-5');
    expect(a2.agents.find(x => x.id === 'S1')!.model).toBe('claude-haiku-5-5');
    l.seedModel('B', 'main', 'claude-sonnet-5-5', NOW - 9000);
    expect(l.snapshot(NOW).sessions.find(s => s.id === 'B')!.model).toBe('claude-sonnet-5-5');
    l.seedModel('LATER', 'main', 'claude-fable-5-2', NOW - 9000);
    expect(l.snapshot(NOW).sessions.find(s => s.id === 'LATER')).toBeUndefined();
    l.applySession(sess('LATER'));
    expect(l.snapshot(NOW).sessions.find(s => s.id === 'LATER')!.model).toBe('claude-fable-5-2');
  });
});

describe('file conflicts between open sessions', () => {
  it('two open sessions that edited the same file in the last 30 minutes are flagged on both; a closed one or an old edit is not', () => {
    const l = new LiveState(600_000);
    for (const id of ['A', 'B', 'C']) l.applySession({ id, name: id, cwd: '/w', branch: 'm', source: 'cli', startedAt: NOW - 3_600_000, lastEventAt: NOW - 1000 });
    l.applyRegistry([{ pid: 1, sessionId: 'A', cwd: '/w', status: 'busy', startedAt: NOW - 1e6, updatedAt: NOW - 1000 }, { pid: 2, sessionId: 'B', cwd: '/w', status: 'idle', startedAt: NOW - 1e6, updatedAt: NOW - 1000 }]);
    const edit = (id: string, sid: string, file: string, ago: number, tool = 'Edit') => ({ id, ts: NOW - ago, sessionId: sid, agentId: 'main', kind: 'tool_call' as const, tool, target: file });
    l.applyEvents([edit('1', 'A', '/w/src/app.ts', 60_000), edit('2', 'B', '/w/src/app.ts', 120_000, 'Write'), edit('3', 'C', '/w/src/app.ts', 60_000), edit('4', 'A', '/w/old.ts', 40 * 60_000), edit('5', 'B', '/w/old.ts', 35 * 60_000), edit('6', 'A', '/w/read.ts', 1000, 'Read'), edit('7', 'B', '/w/read.ts', 1000, 'Read')]);
    const snap = l.snapshot(NOW);
    const of = (id: string) => snap.sessions.find(s => s.id === id)!;
    expect(of('A').conflicts).toEqual([{ file: '/w/src/app.ts', with: ['B'] }]);
    expect(of('B').conflicts).toEqual([{ file: '/w/src/app.ts', with: ['A'] }]);
    expect(of('C').conflicts).toBeUndefined(); // not open: no process
  });
});

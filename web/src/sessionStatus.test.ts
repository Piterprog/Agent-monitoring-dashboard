import { describe, it, expect } from 'vitest';
import type { LiveSession } from '@av/shared';
import { sessionState, isActiveSession, dotFor, bucketOf } from './sessionStatus';

const NOW = 10_000_000_000;
const s = (status: LiveSession['status'], sinceAgo: number): LiveSession => ({ id: 'x', name: 'x', cwd: '', branch: '', source: 'cli', status, statusSince: NOW - sinceAgo, startedAt: 0, lastEventAt: NOW - sinceAgo, tokens: 0, costUsd: 0, agents: [] });

describe('sessionState', () => {
  it('maps raw statuses to human states', () => {
    expect(sessionState(s('running', 5000), NOW)).toMatchObject({ key: 'working', label: 'Working' });
    expect(sessionState(s('waiting', 5000), NOW)).toMatchObject({ key: 'approval', label: 'Approval needed' });
    expect(sessionState(s('idle', 60_000), NOW)).toMatchObject({ key: 'turn', label: 'Completed' });
    expect(sessionState(s('idle', 3 * 3_600_000), NOW)).toMatchObject({ key: 'inactive', label: 'Idle' });
    expect(sessionState(s('stale', 1), NOW)).toMatchObject({ key: 'noresponse', label: 'No response' });
    expect(sessionState(s('ended', 1), NOW)).toMatchObject({ key: 'closed', label: 'Closed' });
  });
  it('active = working, approval, your turn, no response', () => {
    expect(isActiveSession(s('idle', 60_000), NOW)).toBe(true);
    expect(isActiveSession(s('idle', 3 * 3_600_000), NOW)).toBe(false);
    expect(isActiveSession(s('ended', 1), NOW)).toBe(false);
  });

  it('dotFor: main follows the session state, sub-agents their own status', () => {
    const sess = { ...s('idle', 60_000), agents: [] };
    expect(dotFor(sess, { id: 'main', status: 'idle' } as never, NOW)).toBe('turn');
    expect(dotFor({ ...sess, status: 'running' }, { id: 'main', status: 'running' } as never, NOW)).toBe('running');
    expect(dotFor({ ...sess, status: 'waiting' }, { id: 'main', status: 'waiting' } as never, NOW)).toBe('waiting');
    expect(dotFor(sess, { id: 'A1', status: 'done' } as never, NOW)).toBe('done');
    expect(dotFor(sess, { id: 'A1', status: 'running' } as never, NOW)).toBe('running');
  });

  it('approval label says what it waits for', () => {
    expect(sessionState({ ...s('waiting', 1000), waitingFor: 'dialog open' }, NOW).label).toBe('Approval needed · dialog open');
    // Claude asks you something (AskUserQuestion) → Claude Code's own word, not a permission
    expect(sessionState({ ...s('waiting', 1000), waitingFor: 'approve AskUserQuestion', permissionAsk: { tool: 'AskUserQuestion', target: 'Which color?' } }, NOW).label).toBe('Needs you · a question');
  });
  it('a background job that asks a question needs input, and that group is where it lives', () => {
    const blocked = { ...s('waiting', 1000), waitingFor: 'Proceed?', job: { state: 'blocked', needs: 'Proceed?' } };
    expect(sessionState(blocked, NOW).label).toBe('Needs you · Proceed?'); // Claude Code's row word for a question
    expect(sessionState({ ...blocked, waitingFor: undefined }, NOW).label).toBe('Needs you');
    expect(bucketOf(blocked, NOW)).toBe('you');
    expect(bucketOf(s('idle', 60_000), NOW)).toBe('quiet'); // finished turn → Completed, like claude agents
    expect(bucketOf(s('waiting', 1000), NOW)).toBe('you');   // permission prompt
  });
});

import { BUCKETS, GROUPS } from './sessionStatus';
describe('Claude Code vocabulary (claude agents 2.1.333)', () => {
  it('buckets in Claude Code order: Needs input, Working, Completed', () => {
    expect(BUCKETS.map(b => b.label)).toEqual(['Needs input', 'Working', 'Completed']);
  });
  it('group hints for you / work are Claude Code subtitles', () => {
    expect(GROUPS.find(g => g.key === 'you')!.hint).toBe('Sessions that have a question or need your decision land here');
    expect(GROUPS.find(g => g.key === 'work')!.hint).toBe('Sessions at work, even after you exit');
  });
});

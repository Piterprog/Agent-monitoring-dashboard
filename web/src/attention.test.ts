import { describe, it, expect } from 'vitest';
import type { LiveSession } from '@av/shared';
import { attentionList, attentionChanges } from './attention';

const NOW = 1_000_000_000;
const s = (id: string, status: LiveSession['status'], since: number, last = since): LiveSession => ({ id, name: 'n-' + id, cwd: '/w', branch: 'm', source: 'cli', status, statusSince: since, startedAt: 0, lastEventAt: last, tokens: 0, costUsd: 0, agents: [] });

describe('attention', () => {
  it('lists approvals first, then recently finished (your turn), oldest wait first', () => {
    const l = attentionList([s('a', 'idle', NOW - 60_000), s('b', 'waiting', NOW - 30_000), s('c', 'waiting', NOW - 90_000), s('old', 'idle', NOW - 5 * 3_600_000), s('r', 'running', NOW)], NOW);
    expect(l.map(x => [x.session.id, x.kind])).toEqual([['c', 'approval'], ['b', 'approval'], ['a', 'turn']]);
  });

  it('fires on transitions and reminds while still waiting', () => {
    const prev = new Map<string, { status: string; notifiedAt: number }>([['a', { status: 'running', notifiedAt: 0 }], ['b', { status: 'running', notifiedAt: 0 }]]);
    const r1 = attentionChanges(prev, [s('a', 'waiting', NOW), s('b', 'idle', NOW)], NOW, { approval: true, finished: true, remindMs: 300_000 });
    expect(r1.map(n => [n.sessionId, n.kind, n.reminder])).toEqual([['a', 'approval', false], ['b', 'turn', false]]);
    const r2 = attentionChanges(prev, [s('a', 'waiting', NOW), s('b', 'idle', NOW)], NOW + 60_000, { approval: true, finished: true, remindMs: 300_000 });
    expect(r2).toEqual([]);
    const r3 = attentionChanges(prev, [s('a', 'waiting', NOW), s('b', 'idle', NOW)], NOW + 301_000, { approval: true, finished: true, remindMs: 300_000 });
    expect(r3.map(n => [n.sessionId, n.reminder])).toEqual([['a', true]]);
  });

  it('respects switches and does not fire for sessions first seen already waiting on load', () => {
    const prev = new Map();
    expect(attentionChanges(prev, [s('a', 'waiting', NOW)], NOW, { approval: true, finished: true, remindMs: 0 })).toEqual([]);
    const p2 = new Map([['a', { status: 'running', notifiedAt: 0 }]]);
    expect(attentionChanges(p2, [s('a', 'waiting', NOW)], NOW, { approval: false, finished: true, remindMs: 0 })).toEqual([]);
  });
});

import type { LiveAlert } from '@av/shared';
import { alertChanges, alertTitle, presenceReport } from './attention';

const al = (key: string, kind: LiveAlert['kind'] = 'stuck'): LiveAlert => ({ key, kind, sessionId: 's-' + key, since: NOW, text: 't-' + key });

describe('stuck / waiting alerts', () => {
  it('alerts already there when the tab opens are not notified; each new key fires once', () => {
    const seen = { ready: false, keys: new Set<string>() };
    const on = { stuck: true, waiting: true };
    expect(alertChanges(seen, [al('a')], on)).toEqual([]);
    expect(alertChanges(seen, [al('a'), al('b', 'waiting')], on).map(a => a.key)).toEqual(['b']);
    expect(alertChanges(seen, [al('a'), al('b', 'waiting')], on)).toEqual([]);
    // a new stall of the same session is a new key → fires again
    expect(alertChanges(seen, [al('a2')], on).map(a => a.key)).toEqual(['a2']);
  });

  it('respects the per-kind switches (a kind turned off is skipped, not queued)', () => {
    const seen = { ready: true, keys: new Set<string>() };
    expect(alertChanges(seen, [al('a'), al('b', 'waiting')], { stuck: false, waiting: true }).map(a => a.key)).toEqual(['b']);
    expect(alertChanges(seen, [al('a')], { stuck: true, waiting: true })).toEqual([]);
  });

  it('titles name the kind', () => {
    expect(alertTitle(al('a'))).toMatch(/stuck/i);
    expect(alertTitle(al('b', 'waiting'))).toMatch(/waiting/i);
  });

  it('presence: reported every 10 s while the tab is in view or shows notifications itself, never otherwise', () => {
    const last = { at: 0 };
    expect(presenceReport(last, NOW, { visible: true, notify: false })).toEqual({ visible: true, notify: false });
    expect(presenceReport(last, NOW + 5_000, { visible: true, notify: false })).toBeNull();
    expect(presenceReport(last, NOW + 10_000, { visible: false, notify: true })).toEqual({ visible: false, notify: true });
    expect(presenceReport(last, NOW + 30_000, { visible: false, notify: false })).toBeNull();
  });
});

import { notDismissed } from './attention';
describe('clearing the bell', () => {
  it('a cleared item stays hidden; a new finished turn or a new wait (new key) shows again', () => {
    const s = { id: 'a' } as never;
    const items = [{ session: s, kind: 'turn' as const, since: 1 }, { session: s, kind: 'turn' as const, since: 2 }];
    expect(notDismissed(items, new Set(['a:turn:1']))).toEqual([items[1]]);
  });
});

describe('chimeOnce (one sound per event, not one per open tab)', () => {
  it('the first tab to claim an event plays it; another tab with the same event stays quiet; a hidden tab waits its turn', async () => {
    const { chimeOnce } = await import('./attention');
    localStorage.clear();
    const play = vi.fn(), later: (() => void)[] = [];
    chimeOnce('approval', 'S:approval:1', true, play);
    chimeOnce('approval', 'S:approval:1', true, play); // the same event in a second tab
    expect(play).toHaveBeenCalledTimes(1);
    chimeOnce('turn', 'S:turn:2', false, play, fn => later.push(fn)); // hidden: not at once
    expect(play).toHaveBeenCalledTimes(1);
    later.forEach(f => f());
    expect(play).toHaveBeenCalledTimes(2); // nobody else took it: the hidden tab plays it
  });
});

import { noteText } from './attention';
describe('noteText: a notification says what the session needs, as its card does', () => {
  const base = { sessionId: 'S', name: 'Deploy', kind: 'approval' as const, reminder: false, since: 1 };
  const s = (p: Partial<LiveSession>) => ({ id: 'S', status: 'waiting', ...p }) as LiveSession;
  it('a permission prompt: needs your approval, with what it wants to do', () => {
    expect(noteText(base, s({ waitingFor: 'Bash · npm test' }))).toEqual({ title: '◆ Deploy needs your approval', body: 'Bash · npm test' });
  });
  it('a question (AskUserQuestion) or a background job\'s question: needs you, with the question', () => {
    expect(noteText(base, s({ permissionAsk: { tool: 'AskUserQuestion', target: 'Which env?' } as never }))).toEqual({ title: '◆ Deploy asks you a question', body: 'Click to open Agent Monitor' });
    expect(noteText(base, s({ job: { state: 'blocked', needs: 'Which env?' }, waitingFor: 'Which env?' }))).toEqual({ title: '◆ Deploy needs you', body: 'Which env?' });
  });
  it('a reminder says so; a finished turn keeps its words', () => {
    expect(noteText({ ...base, reminder: true }, s({})).body).toBe('Still waiting — reminder from Agent Monitor');
    expect(noteText({ ...base, kind: 'turn' }, s({ status: 'idle' }))).toEqual({ title: '↩ Deploy completed — waiting for your next message', body: 'Click to open Agent Monitor' });
  });
});

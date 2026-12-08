import { describe, it, expect } from 'vitest';
import type { Tip } from '@av/shared';
import { cardTip, tipsBySession, tipsByRule } from './tips';

const tip = (o: Partial<Tip>): Tip => ({ key: 'k', rule: 'r', level: 'tip', topic: 'context', subject: '*', title: 't', why: 'w', action: { kind: 'command', text: '/x' }, docUrl: 'https://code.claude.com/docs/en/x', firedAt: 1, ...o });

describe('cardTip', () => {
  it('picks the urgent tip of a session over an older plain one', () => {
    const tips = [tip({ key: 'a', sessionId: 'S', firedAt: 5 }), tip({ key: 'b', sessionId: 'S', level: 'urgent', firedAt: 1 }), tip({ key: 'c', sessionId: 'X', level: 'urgent' })];
    expect(cardTip(tips, 'S')!.key).toBe('b');
  });
  it('then the newest', () => {
    expect(cardTip([tip({ key: 'a', sessionId: 'S', firedAt: 1 }), tip({ key: 'b', sessionId: 'S', firedAt: 9 })], 'S')!.key).toBe('b');
  });
  it('ideas and account-wide tips never go on a card', () => {
    expect(cardTip([tip({ sessionId: 'S', level: 'idea' }), tip({ level: 'urgent' })], 'S')).toBeNull();
    expect(cardTip(undefined, 'S')).toBeNull();
  });
});

describe('tipsBySession', () => {
  it('groups session tips and keeps account-wide ones apart, urgent first', () => {
    const g = tipsBySession([tip({ key: 'a', sessionId: 'S' }), tip({ key: 'b' }), tip({ key: 'c', sessionId: 'S', level: 'urgent' })]);
    expect(g.sessions).toEqual([{ sessionId: 'S', tips: [expect.objectContaining({ key: 'c' }), expect.objectContaining({ key: 'a' })] }]);
    expect(g.account.map(t => t.key)).toEqual(['b']);
  });
});

describe('tipsByRule', () => {
  it('one card per tip (rule + title: the same advice, whatever it was about), listing every session it fired in; the strongest first; across-sessions tips have none', () => {
    const tips = [
      tip({ key: 'a', rule: 'retry', subject: 'npm test', sessionId: 'S1', firedAt: 3 }), tip({ key: 'b', rule: 'retry', subject: 'gh pr', sessionId: 'S2', firedAt: 5 }),
      tip({ key: 'c', rule: 'save', sessionId: 'S1', level: 'urgent', firedAt: 1 }), tip({ key: 'd', rule: 'plugin', subject: 'lsp' }),
    ];
    const g = tipsByRule(tips);
    expect(g.map(x => [x.tip.rule, x.sessionIds])).toEqual([['save', ['S1']], ['retry', ['S2', 'S1']], ['plugin', []]]);
    expect(g.map(x => x.keys)).toEqual([['c'], ['b', 'a'], ['d']]); // Got it / Not now act on every one of them
  });
  it('a card for several sessions does not say "this session": its numbers are the first one\'s', () => {
    const g = tipsByRule([tip({ key: 'a', rule: 'ctx', sessionId: 'S1', firedAt: 5, why: 'This session was compacted 8 times. Bash failed 3 times in this session' }), tip({ key: 'b', rule: 'ctx', sessionId: 'S2', firedAt: 3, why: 'This session was compacted 2 times' })]);
    expect(g[0]!.tip.why).toBe('The first session listed was compacted 8 times. Bash failed 3 times in the first session listed');
    expect(tipsByRule([tip({ key: 'a', rule: 'ctx', sessionId: 'S1', why: 'This session was compacted 8 times' })])[0]!.tip.why).toBe('This session was compacted 8 times');
  });
  it('a card for several sessions names the one its numbers are from, when its name is known', () => {
    const g = tipsByRule([tip({ key: 'a', rule: 'ctx', sessionId: 'S1', firedAt: 5, why: 'This session was compacted 8 times. Bash failed 3 times in this session' }), tip({ key: 'b', rule: 'ctx', sessionId: 'S2', firedAt: 3, why: 'x' })],
      id => (id === 'S1' ? 'fix login' : undefined));
    expect(g[0]!.tip.why).toBe('“fix login” was compacted 8 times. Bash failed 3 times in “fix login”');
  });
});

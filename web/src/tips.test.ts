import { describe, it, expect } from 'vitest';
import type { Tip } from '@av/shared';
import { cardTip, tipsBySession } from './tips';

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

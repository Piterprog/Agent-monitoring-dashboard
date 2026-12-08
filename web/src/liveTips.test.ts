import { describe, it, expect } from 'vitest';
import { LIVE_TIPS, liveTip } from './liveTips';

const ids = Array.from({ length: 60 }, (_, i) => `msg-${i}`);
const habitOf = (text: string) => LIVE_TIPS.find(t => t.text === text)!.habit;

describe('the tip under the live line', () => {
  it('never suggests a habit you already have', () => {
    const doing = new Set(['plan-mode', 'clear', 'context', 'model-mix']);
    for (const id of ids) expect(['plan-mode', 'clear', 'context', 'model-mix']).not.toContain(habitOf(liveTip(id, doing)));
  });
  it('prefers a habit you do not have yet over a general tip', () => {
    const all = new Set(LIVE_TIPS.flatMap(t => (t.habit ? [t.habit] : [])));
    all.delete('compact-manual');
    for (const id of ids) expect(habitOf(liveTip(id, all))).toBe('compact-manual');
  });
  it('with every habit in place, a general tip; before your habits are known, a general one too', () => {
    const all = new Set(LIVE_TIPS.flatMap(t => (t.habit ? [t.habit] : [])));
    for (const id of ids) expect(habitOf(liveTip(id, all))).toBeUndefined();
    for (const id of ids) expect(habitOf(liveTip(id, undefined))).toBeUndefined();
  });
  it('the same message keeps the same tip', () => {
    const d = new Set(['clear']);
    expect(liveTip('abc', d)).toBe(liveTip('abc', d));
  });
});

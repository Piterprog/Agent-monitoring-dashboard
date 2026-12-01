import { describe, it, expect } from 'vitest';
import { labelEvery } from './ModelMix';

describe('labelEvery: day labels under the daily charts never crowd', () => {
  it('labels every day only when there is room for a label (~72 px)', () => {
    expect(labelEvery(80)).toBe(1);
    expect(labelEvery(47)).toBe(2); // 30 days on a ~1500 px screen: every other day
    expect(labelEvery(20)).toBe(4);
  });
  it('never divides by nothing', () => { expect(labelEvery(0)).toBeGreaterThanOrEqual(1); });
});

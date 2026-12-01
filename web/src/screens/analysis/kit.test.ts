import { describe, it, expect } from 'vitest';
import { pctShare } from './kit';

describe('pctShare', () => {
  it('never claims 100% while something else has a share', () => {
    expect(pctShare(0.996)).toBe('>99%');
    expect(pctShare(0.9999)).toBe('>99%');
    expect(pctShare(1)).toBe('100%');
  });
  it('keeps the existing rounding elsewhere', () => {
    expect(pctShare(0)).toBe('0%');
    expect(pctShare(0.004)).toBe('<1%');
    expect(pctShare(0.052)).toBe('5.2%');
    expect(pctShare(0.37)).toBe('37%');
    expect(pctShare(0.99)).toBe('99%');
  });
});

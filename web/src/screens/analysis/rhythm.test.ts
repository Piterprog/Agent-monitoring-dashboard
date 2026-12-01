import { describe, it, expect } from 'vitest';
import { rhythmVerdict } from './Rhythm';

const grid = (f: (d: number, h: number) => number) => Array.from({ length: 7 }, (_, d) => Array.from({ length: 24 }, (_, h) => f(d, h)));

describe('rhythmVerdict: the rhythm in words', () => {
  it('names the working days, the hours most prompts fall in, and the busiest hour', () => {
    const prompts = grid((d, h) => (d <= 3 && h >= 10 && h < 16 ? (d === 1 && h === 11 ? 32 : 5) : 0));
    expect(rhythmVerdict({ days: [], prompts, hot: [], totalPrompts: prompts.flat().reduce((a, b) => a + b, 0) }))
      .toBe('Most of your prompts go out Mon–Thu, between 10:00 and 15:00 · busiest hour: Tue 11:00 (32 prompts).');
  });
  it('lists days that are not next to each other', () => {
    const prompts = grid((d, h) => ((d === 0 || d === 6) && h === 9 ? 10 : 0));
    expect(rhythmVerdict({ days: [], prompts, hot: [], totalPrompts: 20 })).toMatch(/^Most of your prompts go out Mon, Sun, between 09:00 and 10:00/);
  });
  it('says nothing without prompts', () => {
    expect(rhythmVerdict({ days: [], prompts: grid(() => 0), hot: [], totalPrompts: 0 })).toBeNull();
  });
});

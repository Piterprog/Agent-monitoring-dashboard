import { describe, it, expect } from 'vitest';
import { labelEvery, mixVerdict } from './ModelMix';

describe('labelEvery: day labels under the daily charts never crowd', () => {
  it('labels every day only when there is room for a label (~72 px)', () => {
    expect(labelEvery(80)).toBe(1);
    expect(labelEvery(47)).toBe(2); // 30 days on a ~1500 px screen: every other day
    expect(labelEvery(20)).toBe(4);
  });
  it('never divides by nothing', () => { expect(labelEvery(0)).toBeGreaterThanOrEqual(1); });
});

describe('mixVerdict', () => {
  const fam = (opus: number, sonnet = 0) => ({ opus, sonnet, haiku: 0, fable: 0, other: 0 });
  it('names read-only Opus work when there is some', () => {
    expect(mixVerdict({ days: [], total: fam(0.9, 0.1), burnKnown: false, opusWork: [{ type: 'Explore', share: 0.2, runs: 3, light: true }] })).toMatch(/^20% of the period's usage was Opus doing read-only work/);
  });
  it('otherwise says how much ran on Opus', () => {
    expect(mixVerdict({ days: [], total: fam(0.9, 0.1), burnKnown: false, opusWork: [{ type: 'main', share: 0.9, runs: 1, light: false }] })).toMatch(/^Opus did 90% of the usage/);
    expect(mixVerdict({ days: [], total: fam(0.3, 0.7), burnKnown: false, opusWork: [] })).toBe('Sonnet did the most (70%); Opus 30%.');
    // Opus on top: name the runner-up instead of repeating Opus
    expect(mixVerdict({ days: [], total: fam(0.72, 0.28), burnKnown: false, opusWork: [] })).toBe('Opus did the most (72%); Sonnet 28%.');
  });
});

describe('projectName', () => {
  it('names the home folder instead of a bare ~', async () => {
    const { projectName } = await import('./WeekSplit');
    expect(projectName('~')).toBe('Home folder (~)');
    expect(projectName('/Users/someone')).toBe('Home folder (~)');
    expect(projectName('/Users/someone/repo')).toBe('~/repo');
    expect(projectName('Temporary folders')).toBe('Temporary folders');
  });
});

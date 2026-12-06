import { describe, it, expect } from 'vitest';
import type { LibraryEntry } from '@av/shared';
import { habitProgress, filterLibrary } from './library';

const e = (o: Partial<LibraryEntry>): LibraryEntry => ({ id: 'x', kind: 'guide', level: 'basics', topic: 'context', title: 'T', body: 'B', docUrl: 'https://code.claude.com/docs/en/x', verified: 'v', ...o });
const lib = [
  e({ id: 'a', habit: 'compact-manual', title: 'Compact' }),
  e({ id: 'b', habit: 'plan-mode', level: 'daily', title: 'Plan', steps: ['press shift tab'] }),
  e({ id: 'c', level: 'power', habit: 'hooks', title: 'Hooks' }),
  e({ id: 'r', kind: 'recipe', title: 'Debug', action: { kind: 'prompt', text: 'reproduce first' } }),
];
const habits = { 'compact-manual': { doing: true, evidence: 'x' }, 'plan-mode': { doing: false, evidence: 'y' } };

describe('habitProgress', () => {
  it('counts the habits in use per level, only those the data can see', () => {
    expect(habitProgress(lib, habits)).toEqual({ doing: 1, total: 2, levels: { basics: { doing: 1, total: 1 }, daily: { doing: 0, total: 1 }, power: { doing: 0, total: 0 } } });
  });
});

describe('filterLibrary', () => {
  it('by kind, by words in the title, body, steps or prompt, and only what is new for you', () => {
    expect(filterLibrary(lib, { kind: 'guide', q: '', onlyNew: false, habits }).map(x => x.id)).toEqual(['a', 'b', 'c']);
    expect(filterLibrary(lib, { kind: 'guide', q: 'shift', onlyNew: false, habits }).map(x => x.id)).toEqual(['b']);
    expect(filterLibrary(lib, { kind: 'recipe', q: 'reproduce', onlyNew: false, habits }).map(x => x.id)).toEqual(['r']);
    expect(filterLibrary(lib, { kind: 'guide', q: '', onlyNew: true, habits }).map(x => x.id)).toEqual(['b']);
  });
});

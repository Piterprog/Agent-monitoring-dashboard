import { describe, it, expect } from 'vitest';
import { slashItems, slashMatch } from './slash';

describe('slashItems', () => {
  it('before Claude Code reported its list: the built-in commands and your skills', () => {
    const items = slashItems([], ['superpowers:brainstorming']);
    expect(items.find(i => i.name === 'compact')).toMatchObject({ kind: 'command', desc: expect.stringMatching(/context/i) });
    expect(items.find(i => i.name === 'superpowers:brainstorming')).toMatchObject({ kind: 'skill' });
  });
  it("once it did: only what Claude Code says it has, with the known descriptions", () => {
    const items = slashItems(['compact', 'my-cmd', 'design:design-critique'], ['other:skill']);
    expect(items.map(i => i.name)).toEqual(['compact', 'my-cmd', 'design:design-critique']);
    expect(items[0].desc).toMatch(/context/i);
    expect(items[2].kind).toBe('skill');
  });
});

describe('slashMatch', () => {
  const items = slashItems([], ['design:design-critique', 'superpowers:brainstorming']);
  it('only while the message is a bare /word (no space yet)', () => {
    expect(slashMatch('hello', items)).toBeNull();
    expect(slashMatch('/compact now', items)).toBeNull();
    expect(slashMatch('/', items)!.length).toBeGreaterThan(3);
  });
  it('names that start with it come first, then a skill by its own name, then the rest that contain it', () => {
    const m = slashMatch('/c', items)!.map(i => i.name);
    expect(m[0]).toMatch(/^c/);
    expect(slashMatch('/design-c', items)!.map(i => i.name)).toEqual(['design:design-critique']);
    expect(slashMatch('/brain', items)!.map(i => i.name)).toEqual(['superpowers:brainstorming']);
    expect(slashMatch('/zzz', items)).toEqual([]);
  });
});
